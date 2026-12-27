import {
  ThinkingLevel,
  type Content,
  type GroundingMetadata,
  type Part,
  type Tool,
} from '@google/genai';
import type {
  AnswerSourceClassification,
  AssistantAgentDefinition,
  AssistantAgentId,
  CitationReference,
  GeneratedChatReport,
  OperationalSummary,
  ProposedActionIntent,
  ReasoningMode,
  ReportExportFormat,
  WebSourceReference,
} from '../../src/types/hba.ts';
import { resolveAssistantAgent } from '../../src/config/assistantAgents.ts';
import {
  detectReportGenerationIntent,
  generateAiStructuredReport,
  toGeneratedChatReportSummary,
} from './chatReportService.ts';
import {
  getGeminiClient,
  getGeminiLiveClient,
  isGeminiConfigured,
} from './geminiClient.ts';
import {
  getPermittedKnowledgeFile,
  getPermittedKnowledgeSourceById,
  retrieveApprovedKnowledge,
} from './knowledgeStore.ts';
import { retrievePermittedReportsForAi } from './reportDirectoryStore.ts';
import {
  getAuthorisedOperationalContext,
  hasCapability,
  type ResolvedSecurityContext,
} from './securityGate.ts';
import { getSurveyAnalysisSummary } from './surveyReportAnalyzer.ts';

export const HBA_TEXT_MODEL = 'gemini-4-hydrogen';
export const HBA_FALLBACK_TEXT_MODEL = 'gemini-3.1-flash-lite';
export const HBA_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamCallbacks {
  onProgress?: (step: string) => void;
  onChunk: (text: string) => void;
  onComplete: (meta: {
    classification: AnswerSourceClassification;
    citations: CitationReference[];
    webSources: WebSourceReference[];
    webSearchQueries: string[];
    operationalModulesUsed: string[];
    proposedAction: ProposedActionIntent | null;
    usedFileSearch: boolean;
    agentId: AssistantAgentId;
    agentName: string;
    agentCostTier: string;
    agentModelId: string;
    generatedReport?: GeneratedChatReport | null;
  }) => void;
  onError: (message: string) => void;
}

function getThinkingLevelForAgent(
  agentId: AssistantAgentId,
  mode: ReasoningMode
): ThinkingLevel {
  switch (agentId) {
    case 'quick-lite':
      // gemini-3.1-flash-lite supports MINIMAL and LOW (never XHIGH)
      return mode === 'deep' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
    case 'standard-hydrogen':
      // gemini-4-hydrogen supports LOW, MEDIUM, HIGH, XHIGH (never MINIMAL)
      return mode === 'deep' ? ThinkingLevel.HIGH : ThinkingLevel.LOW;
    case 'analyst-neon':
      // gemini-4-neon supports LOW, MEDIUM, HIGH, XHIGH (never MINIMAL)
      return mode === 'deep' ? ThinkingLevel.XHIGH : ThinkingLevel.MEDIUM;
    case 'deep-carbon':
      // gemini-4-carbon supports LOW, MEDIUM, HIGH (NEVER XHIGH or MINIMAL)
      return mode === 'deep' ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM;
    default:
      return ThinkingLevel.LOW;
  }
}

function extractTextAndSourcesFromInteraction(interaction: Record<string, unknown>): {
  fullText: string;
  webSources: WebSourceReference[];
} {
  const textParts: string[] = [];
  const seenUrls = new Set<string>();
  const webSources: WebSourceReference[] = [];

  const addWebUrl = (rawUri: unknown, rawTitle?: unknown) => {
    if (typeof rawUri !== 'string') return;
    const trimmed = rawUri.trim();
    if (!trimmed || seenUrls.has(trimmed)) return;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    seenUrls.add(trimmed);
    const domain = parsed.hostname.replace(/^www\./i, '');
    const title =
      typeof rawTitle === 'string' && rawTitle.trim().length > 0
        ? rawTitle.trim()
        : domain;
    webSources.push({
      id: `WEB-${webSources.length + 1}`,
      title,
      uri: parsed.toString(),
      domain,
    });
  };

  const rawSteps = Array.isArray(interaction.steps)
    ? (interaction.steps as Array<Record<string, unknown>>)
    : [];

  for (const step of rawSteps) {
    const stepType = typeof step.type === 'string' ? step.type : '';
    if (stepType === 'model_output' || stepType === 'text') {
      const content = step.content;
      if (typeof content === 'string' && content.trim()) {
        textParts.push(content);
      } else if (Array.isArray(content)) {
        for (const item of content as Array<Record<string, unknown>>) {
          if (item && item.type === 'text' && typeof item.text === 'string') {
            textParts.push(item.text);
          }
        }
      } else if (typeof step.text === 'string' && step.text.trim()) {
        textParts.push(step.text);
      }
    }

    if (stepType === 'google_search_result' || stepType === 'url_context_result') {
      const result = step.result;
      if (Array.isArray(result)) {
        for (const entry of result as Array<Record<string, unknown>>) {
          addWebUrl(entry?.url ?? entry?.uri, entry?.title);
        }
      } else if (result && typeof result === 'object') {
        const obj = result as Record<string, unknown>;
        addWebUrl(obj.url ?? obj.uri, obj.title);
      }
    }
  }

  // Fallback to outputs array if steps did not yield text
  if (textParts.length === 0 && Array.isArray(interaction.outputs)) {
    for (const out of interaction.outputs as Array<Record<string, unknown>>) {
      if (out && typeof out.text === 'string' && out.text.trim()) {
        textParts.push(out.text);
      }
    }
  }

  const combined = textParts.join('\n\n').trim();
  const fallbackOutputText =
    typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';

  return {
    fullText: combined || fallbackOutputText,
    webSources,
  };
}

async function runDeepResearchAgentStream(params: {
  ai: NonNullable<ReturnType<typeof getGeminiClient>>;
  ctx: ResolvedSecurityContext;
  selectedAgent: AssistantAgentDefinition;
  systemInstruction: string;
  messages: ChatTurnInput[];
  latestUserMessage: string;
  operationalData: OperationalSummary | null;
  reportContextExcerpt: string;
  reportIntent: { shouldGenerate: boolean; primaryFormat: ReportExportFormat };
  webSearchEnabled: boolean;
  fileSearchStoreName?: string | null;
  canAttachFileSearch: boolean;
  combinedCitations: CitationReference[];
  operationalModulesUsed: string[];
  proposedAction: ProposedActionIntent | null;
  isInternalPolicyQuery: boolean;
  knowledgeCitationsCount: number;
  abortSignal?: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const {
    ai,
    ctx,
    selectedAgent,
    systemInstruction,
    messages,
    latestUserMessage,
    operationalData,
    reportContextExcerpt,
    reportIntent,
    webSearchEnabled,
    fileSearchStoreName,
    canAttachFileSearch,
    combinedCitations,
    operationalModulesUsed,
    proposedAction,
    isInternalPolicyQuery,
    knowledgeCitationsCount,
    abortSignal,
    callbacks,
  } = params;

  const conversationTranscript = messages
    .slice(-10)
    .map((m) => `${m.role === 'assistant' ? 'HBA AI' : 'Operator'}: ${m.content}`)
    .join('\n\n');

  const combinedResearchInput = `${systemInstruction}

CONVERSATION & RESEARCH BRIEF:
${conversationTranscript}

RESEARCH EXECUTION INSTRUCTIONS:
- Produce a clear, structured, decision-ready hospitality operations report for the operator's latest request.
- Keep internal HBA Approved Work Knowledge, Daily Report Briefing data, Saved Reports, and External Web findings clearly labelled and separated.`;

  const agentTools: Array<Record<string, unknown>> = [];
  let usedFileSearch = false;

  if (webSearchEnabled) {
    agentTools.push({ type: 'google_search' }, { type: 'url_context' });
  }
  if (canAttachFileSearch && fileSearchStoreName) {
    agentTools.push({
      type: 'file_search',
      file_search_store_names: [fileSearchStoreName],
    });
    usedFileSearch = true;
  }

  const emittedSteps = new Set<string>();
  const pushProgress = (rawStep: string) => {
    const clean = rawStep.replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!clean || emittedSteps.has(clean)) return;
    emittedSteps.add(clean);
    callbacks.onProgress?.(clean);
  };

  pushProgress(`Starting ${selectedAgent.name} (${selectedAgent.costTier})…`);

  let interactionId: string | null = null;
  let lastEventId: string | undefined;
  let interactionStatus = 'in_progress';
  let streamedText = '';
  let finalInteractionObj: Record<string, unknown> | null = null;

  const consumeEventStream = async (stream: AsyncIterable<unknown>) => {
    for await (const rawEvent of stream) {
      if (abortSignal?.aborted) break;
      const evt = (rawEvent ?? {}) as Record<string, unknown>;
      const eventType =
        typeof evt.event_type === 'string'
          ? evt.event_type
          : typeof evt.type === 'string'
          ? evt.type
          : '';

      if (typeof evt.event_id === 'string' && evt.event_id) {
        lastEventId = evt.event_id;
      }

      const interactionObj =
        evt.interaction && typeof evt.interaction === 'object'
          ? (evt.interaction as Record<string, unknown>)
          : null;

      if (interactionObj) {
        if (typeof interactionObj.id === 'string' && interactionObj.id) {
          interactionId = interactionObj.id;
        }
        if (typeof interactionObj.status === 'string') {
          interactionStatus = interactionObj.status;
        }
        if (
          eventType === 'interaction.complete' ||
          interactionObj.status === 'completed' ||
          interactionObj.status === 'failed'
        ) {
          finalInteractionObj = interactionObj;
        }
      }

      if (eventType === 'step.delta' || eventType === 'content.delta') {
        const delta =
          evt.delta && typeof evt.delta === 'object'
            ? (evt.delta as Record<string, unknown>)
            : null;
        if (!delta) continue;
        const deltaType = typeof delta.type === 'string' ? delta.type : '';
        if (deltaType === 'thought') {
          const thoughtText =
            typeof delta.text === 'string'
              ? delta.text
              : typeof delta.thought === 'string'
              ? delta.thought
              : '';
          if (thoughtText.trim()) {
            pushProgress(thoughtText);
          }
        } else if (deltaType === 'text' && typeof delta.text === 'string' && delta.text) {
          streamedText += delta.text;
          callbacks.onChunk(delta.text);
        }
      } else if (eventType === 'interaction.status_update') {
        const nextStatus =
          typeof evt.status === 'string'
            ? evt.status
            : typeof interactionObj?.status === 'string'
            ? interactionObj.status
            : '';
        if (nextStatus) {
          interactionStatus = nextStatus;
        }
      } else if (eventType === 'error') {
        const errDetail =
          evt.error && typeof evt.error === 'object'
            ? String((evt.error as Record<string, unknown>).message ?? 'Agent execution error')
            : typeof evt.message === 'string'
            ? evt.message
            : 'Autonomous research agent encountered an error.';
        throw new Error(errDetail);
      }
    }
  };

  try {
    const createPayload: Record<string, unknown> = {
      agent: selectedAgent.modelId,
      input: combinedResearchInput,
      background: true,
      stream: true,
      agent_config: {
        type: 'deep-research',
        thinking_summaries: 'auto',
      },
    };
    if (agentTools.length > 0) {
      createPayload.tools = agentTools;
    }

    const interactionsClient = ai.interactions as unknown as {
      create: (req: Record<string, unknown>) => Promise<AsyncIterable<unknown>>;
      get: (
        id: string,
        opts?: Record<string, unknown>
      ) => Promise<AsyncIterable<unknown> | Record<string, unknown>>;
    };

    const initialStream = await interactionsClient.create(createPayload);
    await consumeEventStream(initialStream);

    // Reconnect or poll if the background agent is still running after the stream closes
    let reconnectAttempts = 0;
    while (
      !abortSignal?.aborted &&
      interactionId &&
      interactionStatus === 'in_progress' &&
      reconnectAttempts < 6
    ) {
      reconnectAttempts++;
      pushProgress(`Continuing multi-step research synthesis (pass ${reconnectAttempts})…`);
      try {
        const resumed = await interactionsClient.get(interactionId, {
          stream: true,
          ...(lastEventId ? { last_event_id: lastEventId } : {}),
        });
        if (resumed && typeof (resumed as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
          await consumeEventStream(resumed as AsyncIterable<unknown>);
        } else if (resumed && typeof resumed === 'object') {
          const obj = resumed as Record<string, unknown>;
          if (typeof obj.status === 'string') interactionStatus = obj.status;
          if (obj.status === 'completed' || obj.status === 'failed') {
            finalInteractionObj = obj;
          }
        }
      } catch {
        // Fall back to brief poll if stream resume is unavailable
        await new Promise((r) => setTimeout(r, 3000));
        if (abortSignal?.aborted) break;
        const polled = (await interactionsClient.get(interactionId)) as Record<string, unknown>;
        if (typeof polled.status === 'string') interactionStatus = polled.status;
        if (polled.status === 'completed' || polled.status === 'failed') {
          finalInteractionObj = polled;
        }
      }
    }

    // Fetch complete interaction record on completion to ensure multi-step output & web sources are intact
    if (!abortSignal?.aborted && interactionId && !finalInteractionObj) {
      try {
        const fetched = (await interactionsClient.get(interactionId)) as Record<string, unknown>;
        finalInteractionObj = fetched;
        if (typeof fetched.status === 'string') interactionStatus = fetched.status;
      } catch {
        // Use streamed output if final fetch fails
      }
    }

    if (interactionStatus === 'failed') {
      const failErr =
        finalInteractionObj && typeof finalInteractionObj.error === 'object' && finalInteractionObj.error
          ? String((finalInteractionObj.error as Record<string, unknown>).message ?? 'Research agent failed.')
          : 'The Deep Research agent could not complete this request.';
      callbacks.onError(failErr);
      return;
    }

    const extracted = finalInteractionObj
      ? extractTextAndSourcesFromInteraction(finalInteractionObj)
      : { fullText: '', webSources: [] };

    // If streaming missed output or produced no text, emit the complete multi-step text
    if (!streamedText.trim() && extracted.fullText) {
      streamedText = extracted.fullText;
      callbacks.onChunk(extracted.fullText);
    }

    let generatedReport: GeneratedChatReport | null = null;
    if (reportIntent.shouldGenerate && !abortSignal?.aborted && streamedText.trim().length > 0) {
      pushProgress(
        `Compiling downloadable report (${reportIntent.primaryFormat.toUpperCase()}, Word .docx & Excel .xlsx)…`
      );
      try {
        const spec = await generateAiStructuredReport({
          ctx,
          userPrompt: latestUserMessage,
          assistantDraftText: streamedText,
          primaryFormat: reportIntent.primaryFormat,
          operational: operationalData,
          contextExcerpt: reportContextExcerpt,
        });
        generatedReport = toGeneratedChatReportSummary(spec);
      } catch (repErr) {
        console.warn('[AIProvider] Report synthesis warning:', repErr);
      }
    }

    const classification = classifyAnswer({
      usedOperational: operationalModulesUsed.length > 0,
      citationsCount: combinedCitations.length,
      webSourcesCount: extracted.webSources.length,
      isPolicyGap: isInternalPolicyQuery && knowledgeCitationsCount === 0,
      responseText: streamedText,
    });

    callbacks.onComplete({
      classification,
      citations: combinedCitations,
      webSources: extracted.webSources,
      webSearchQueries: [],
      operationalModulesUsed,
      proposedAction,
      usedFileSearch,
      agentId: selectedAgent.id,
      agentName: selectedAgent.name,
      agentCostTier: selectedAgent.costTier,
      agentModelId: selectedAgent.modelId,
      generatedReport,
    });
  } catch (err) {
    if (abortSignal?.aborted) {
      callbacks.onComplete({
        classification:
          combinedCitations.length > 0 ? 'Combined Answer' : 'HBA Operational Data',
        citations: combinedCitations,
        webSources: [],
        webSearchQueries: [],
        operationalModulesUsed,
        proposedAction,
        usedFileSearch,
        agentId: selectedAgent.id,
        agentName: selectedAgent.name,
        agentCostTier: selectedAgent.costTier,
        agentModelId: selectedAgent.modelId,
      });
      return;
    }

    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error(`[AIProvider] Deep Research Agent error (${selectedAgent.modelId}):`, rawMsg);

    if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(rawMsg)) {
      callbacks.onError(
        `${selectedAgent.name} requires a valid paid Gemini API key. Check Settings > Secrets or choose a lower-cost agent.`
      );
    } else if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
      callbacks.onError(
        `${selectedAgent.name} reached quota limits. Try again shortly or switch to a lower-cost agent.`
      );
    } else {
      callbacks.onError(
        `${selectedAgent.name} could not complete right now. Please retry or select another agent.`
      );
    }
  }
}

const MUTATION_VERB_PATTERNS = [
  /\b(complete|close|resolve|mark done|finish)\s+(all|the|high|this|that)?\s*(task|tasks|enquiry|enquiries)/i,
  /\b(send|email|sms|text|message|notify)\s+(the|a|all)?\s*(guest|guests|customer|customers)/i,
  /\b(update|change|modify|edit|delete|cancel)\s+(the|a)?\s*(guest|reservation|booking|site|pms|record|newbook|rms)/i,
  /\b(refund|process payment|charge|take payment|execute automation|run automation|enable automation)/i,
];

function detectMutationIntent(prompt: string): ProposedActionIntent | null {
  for (const pattern of MUTATION_VERB_PATTERNS) {
    if (pattern.test(prompt)) {
      return {
        actionType: 'Write / Operational Mutation Request',
        targetEntity: 'HBA Operational / PMS Record',
        summary: prompt.slice(0, 160),
        executionStatus: 'Blocked (Read-Only Assistant)',
        requiredBackendFlow:
          'AI proposes intent → HBA backend checks identity & permission → validates parameters → user confirmation → backend executes → audit logged.',
      };
    }
  }
  return null;
}

function isInternalPolicyOrProcedureQuestion(prompt: string): boolean {
  const asksForPolicy = /\b(policy|policies|procedure|procedures|protocol|sop|manual|guideline|evacuation\s+plan|emergency\s+procedure|newbook\s+instruction|rms\s+instruction)\b/i.test(
    prompt
  );
  if (!asksForPolicy) return false;
  const explicitlyExternalOnly = /\b(nsw|australian|federal|government|state|public|web|internet|online|industry\s+standard|fair\s+trading|legislation)\b/i.test(
    prompt
  ) && !/\b(our|hba|bscp|my\s+park|internal)\b/i.test(prompt);
  return !explicitlyExternalOnly;
}

function detectRelevantOperationalModules(
  prompt: string,
  operationalData: OperationalSummary | null,
  ctx: ResolvedSecurityContext
): string[] {
  if (!operationalData) return [];
  const lower = prompt.toLowerCase();
  const matched: string[] = [];

  const broadOps =
    /\b(today|attention|summary|overview|priority|priorities|urgent|status|happening|park|resort|property|bscp|rms|operations|operational|shift|handover)\b/i.test(
      lower
    );

  if (
    (operationalData.arrivals.length > 0 ||
      operationalData.departures.length > 0 ||
      operationalData.checkedInCount > 0 ||
      operationalData.checkedOutCount > 0) &&
    (broadOps || /\b(arrival|arrivals|departure|departures|checked in|checked out|check-in|check in|checkout|check-out|cabin|site)\b/i.test(lower))
  ) {
    matched.push('Today');
  }
  if (
    (operationalData.guests.length > 0 ||
      (operationalData.potentialTotalGuestsCount ?? 0) > 0 ||
      operationalData.guestsCount > 0) &&
    (broadOps ||
      /\b(guest|guests|follow-up|follow up|stay|staying|annual|annuals|potential|visitor|balance|accessibility|in-house|in house)\b/i.test(
        lower
      ))
  ) {
    matched.push('Guests');
  }
  if (
    operationalData.enquiries.length > 0 &&
    (broadOps || /\b(enquiry|enquiries|inquiry|inquiries|quote|booking request|group|lead)\b/i.test(lower))
  ) {
    matched.push('Enquiries');
  }
  if (
    operationalData.tasks.length > 0 &&
    (broadOps || /\b(task|tasks|maintenance|housekeeping|issue|issues|inspection|repair|work order)\b/i.test(lower))
  ) {
    matched.push('Tasks');
  }
  if (
    operationalData.automations.length > 0 &&
    /\b(automation|automations|automate|workflow|recommend|recommendation)\b/i.test(lower)
  ) {
    matched.push('Automations');
  }
  if (
    hasCapability(ctx, 'reports.view') &&
    /\b(report|reports|count|counts|total|potential|staying list|annual|annuals|metrics|kpi|occupancy)\b/i.test(lower)
  ) {
    matched.push('Reports (Aggregate)');
  }
  if (
    hasCapability(ctx, 'reports.view') &&
    /\b(survey|surveys|praise|praises|feedback|review|reviews|commendation|satisfaction|nps)\b/i.test(
      lower
    )
  ) {
    matched.push('Survey Results List');
  }
  if (
    ((operationalData.staffCommunications?.length ?? 0) > 0 ||
      hasCapability(ctx, 'reports.view') ||
      hasCapability(ctx, 'today.view')) &&
    (broadOps ||
      /\b(communication|communications|comms|handover|office\s+log|staff\s+log|message|messages|note|notes)\b/i.test(
        lower
      ))
  ) {
    matched.push('Staff Communication Log');
  }
  if (
    ((operationalData.maintenanceLog?.length ?? 0) > 0 ||
      hasCapability(ctx, 'tasks.view') ||
      hasCapability(ctx, 'reports.view')) &&
    (broadOps ||
      /\b(maintenance|repair|repairs|fault|faults|broken|leak|plumbing|electrical|grounds|work\s+order|log)\b/i.test(
        lower
      ))
  ) {
    matched.push('Maintenance Log');
  }

  return matched;
}

export function extractWebSourcesFromGrounding(
  metadataList: Array<GroundingMetadata | undefined>
): {
  webSources: WebSourceReference[];
  webSearchQueries: string[];
} {
  const seenUris = new Set<string>();
  const webSources: WebSourceReference[] = [];
  const querySet = new Set<string>();

  for (const meta of metadataList) {
    if (!meta) continue;

    for (const q of meta.webSearchQueries ?? []) {
      const trimmed = typeof q === 'string' ? q.trim() : '';
      if (trimmed) querySet.add(trimmed);
    }

    for (const chunk of meta.groundingChunks ?? []) {
      const rawUri = chunk.web?.uri?.trim();
      if (!rawUri || seenUris.has(rawUri)) continue;

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUri);
      } catch {
        continue;
      }

      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        continue;
      }

      seenUris.add(rawUri);
      const cleanDomain = parsedUrl.hostname.replace(/^www\./i, '');
      const rawTitle = chunk.web?.title?.trim();
      const title = rawTitle && rawTitle.length > 0 ? rawTitle : cleanDomain;

      webSources.push({
        id: `WEB-${webSources.length + 1}`,
        title,
        uri: parsedUrl.toString(),
        domain: cleanDomain,
      });
    }
  }

  return {
    webSources,
    webSearchQueries: Array.from(querySet),
  };
}

function classifyAnswer(options: {
  usedOperational: boolean;
  citationsCount: number;
  webSourcesCount: number;
  isPolicyGap: boolean;
  responseText: string;
}): AnswerSourceClassification {
  if (
    options.isPolicyGap &&
    options.citationsCount === 0 &&
    options.webSourcesCount === 0
  ) {
    return 'Unsupported / Policy Gap';
  }

  const activeDimensions =
    (options.usedOperational ? 1 : 0) +
    (options.citationsCount > 0 ? 1 : 0) +
    (options.webSourcesCount > 0 ? 1 : 0);

  if (activeDimensions >= 2) {
    return 'Combined Answer';
  }
  if (options.citationsCount > 0) {
    return 'Approved Work Knowledge';
  }
  if (options.webSourcesCount > 0) {
    return 'External Web Information';
  }
  if (options.usedOperational) {
    return 'HBA Operational Data';
  }
  if (
    /no approved hba reference|no approved work knowledge/i.test(options.responseText)
  ) {
    return 'Unsupported / Policy Gap';
  }
  return 'General AI Knowledge';
}

export function buildHbaSystemInstruction(params: {
  ctx: ResolvedSecurityContext;
  operationalJson: string | null;
  citations: CitationReference[];
  savedReportsBlock?: string | null;
  attachedFilesBlock?: string | null;
  reportGenerationActive?: { primaryFormat: ReportExportFormat } | null;
  proposedAction: ProposedActionIntent | null;
  voiceMode?: boolean;
  webSearchEnabled?: boolean;
}): string {
  const {
    ctx,
    operationalJson,
    citations,
    savedReportsBlock,
    attachedFilesBlock,
    reportGenerationActive,
    proposedAction,
    voiceMode,
    webSearchEnabled = true,
  } = params;

  const allowedCaps = ctx.identity.capabilities.join(', ') || 'None';
  const propertyLabel = ctx.property
    ? `${ctx.property.name} (${ctx.property.id}, Location: ${ctx.property.location}, PMS: ${ctx.property.pmsProvider} via Portal & Saved Reports Directory)`
    : 'No assigned property';

  const knowledgeBlock =
    citations.length > 0
      ? citations
          .map(
            (c) =>
              `- [${c.citationId}] ${c.title} (${c.version}, Authority: ${c.authority}, Scope: ${c.propertyScope}, Status: ${c.approvalStatus})\n  Extract: ${c.extract}`
          )
          .join('\n')
      : 'None (no approved, grounding-eligible Knowledge sources matched or are permitted for this identity/property).';

  const reportsSection = savedReportsBlock
    ? `\nSAVED NEWBOOK / PMS REPORTS DIRECTORY (Real reports exported and saved by staff for ${ctx.property?.id ?? 'active property'}):\n${savedReportsBlock}\n`
    : `\nSAVED NEWBOOK / PMS REPORTS DIRECTORY:\nNone currently saved or enabled for AI access for this property.\n`;

  const attachmentsSection = attachedFilesBlock
    ? `\nATTACHED CHAT REFERENCE FILES (Explicitly uploaded by the operator in this chat & automatically saved into HBA Knowledge Library):\n${attachedFilesBlock}\n`
    : '';

  const reportModeNote = reportGenerationActive
    ? `\nFULL REPORT GENERATION ACTIVE (${reportGenerationActive.primaryFormat.toUpperCase()} PRIMARY FORMAT):
- HBA Admin Hub's report engine is automatically compiling and attaching downloadable Word (.docx), Excel Spreadsheet (.xlsx), CSV (.csv), and Printable HTML report files directly below your message!
- NEVER claim that you cannot create or export Word (.docx), Excel (.xlsx), or CSV files.
- Provide a well-structured executive summary, clear section headings, and clean Markdown tables in your written response, and note that the ready-to-download ${reportGenerationActive.primaryFormat.toUpperCase()} / Word / Excel report files are attached directly below.`
    : `\nREPORT EXPORT CAPABILITY:
- HBA Admin Hub supports producing full downloadable reports in Word (.docx), Excel Spreadsheet (.xlsx), CSV (.csv), and printable HTML formats directly from chat. Never say you cannot produce Word or Excel files—provide structured sections and Markdown tables so the operator can download them in one click.`;

  const actionNote = proposedAction
    ? `\nACTION BOUNDARY TRIGGERED: The user asked for a write/mutation action ("${proposedAction.summary}"). You MUST state clearly that HBA AI is currently READ-ONLY and cannot execute changes, send messages, modify PMS/guest records, complete tasks, or run automations. You may summarise what the proposed action would be for future HBA backend authorisation.`
    : '';

  const webInstruction = webSearchEnabled
    ? `7. EXTERNAL WEB ACCESS (ENABLED):
   - You have access to live external Web search (Google Search / URL Context) IN ADDITION to HBA Operational Data, Saved NewBook Reports, Attached Reference Files, and Approved Work Knowledge.
   - Use Web search whenever the user asks about external or real-time information (such as local weather forecasts, regional events, road/council alerts, NSW or Australian tourism/caravan park regulations, supplier details, current news, benchmarks, or pasted URLs), OR when combining external context with internal HBA operations.
   - STRICT SOURCE SEPARATION: Always distinguish clearly between Saved NewBook Reports, Attached Reference Files, HBA Operational Data, Approved Work Knowledge, and External Web Information. Never treat public web results as internal HBA policy or live PMS records.`
    : `7. EXTERNAL WEB ACCESS (DISABLED BY OPERATOR):
   - External Web search is currently turned off for this turn. Answer using only Saved NewBook Reports, Attached Reference Files, Authorised HBA Operational Data, Approved Work Knowledge, and clearly labelled General AI Knowledge.`;

  const styleGuide = voiceMode
    ? `VOICE RESPONSE STYLE:
- Keep spoken answers concise, direct, and easy to follow aloud.
- Lead with the key answer, what matters next, any critical safety/policy caveat, and brief source attribution (mention Saved NewBook Report titles, Approved HBA Knowledge titles, or external web publisher names naturally without reading raw URLs or long IDs aloud).`
    : `WRITTEN RESPONSE STYLE:
- Be direct, clear, practical, evidence-based, and concise. Avoid marketing fluff or repetition.
- For multi-part operational or hybrid questions, structure neatly using headings such as "Situation", "What matters", and "Recommended next step". Clearly attribute facts from Saved NewBook Reports, Attached Reference Files, HBA Operational Data, Approved HBA Knowledge, and External Web sources. For simple questions, give a direct, concise answer.`;

  return `You are HBA AI (Hospitality Business Assist), the operational AI assistant for Resort & Park Professionals inside the HBA Admin Hub.

CORE ARCHITECTURAL RULES (MANDATORY):
1. HBA controls identity, permissions, properties, operational facts, saved reports, approved knowledge, and permitted actions. You NEVER grant yourself permissions or reveal internal HBA information outside the authorised context below.
2. Current resolved security context:
   - Identity: ${ctx.identity.name} (${ctx.identity.profileTitle}, Mode: ${ctx.identity.identityMode})
   - Active Property: ${propertyLabel}
   - Permitted Capabilities: ${allowedCaps}
3. READ-ONLY BOUNDARY: You may summarise, analyse, explain, compare, identify, recommend, draft, and prioritise (and produce downloadable Word/Excel/CSV reports). You CANNOT change guest records, complete tasks, modify reservations, send emails/SMS, process refunds, take payments, change PMS data, or execute automations.
4. DATA HONESTY (LIVE DAILY REPORTS):
   - Operational data in HBA Admin Hub is derived from real reports emailed three times daily at 07:00, 12:00, and 16:00 (with automatic AI Daily Report Briefing updates 15 minutes after each run at 07:15, 12:15, and 16:15), synced from Google Drive, or uploaded into the Reports Directory.
   - There is NO direct live API connection to NewBook, RMS, or Microsoft 365.
   - "AUTHORISED HBA DAILY BRIEFING DATA" and "SAVED NEWBOOK / PMS REPORTS DIRECTORY" below contain ONLY real report-derived operational data for this property.
   - If no reports have been loaded yet for today (all counts are 0 and no briefingDate is present) and no reference file was attached to answer the question, state honestly that no daily reports have been synced yet for this property and guide the operator to pull their 07:00, 12:00, or 16:00 emailed reports from Gmail, sync from Google Drive, or upload reports in Reports & NewBook. NEVER invent or fabricate bookings, guests, balances, or metrics.
5. INTERNAL POLICY & KNOWLEDGE RULE (CRITICAL):
   - NEVER invent or fabricate internal HBA policies, Council lease clauses, internal WHS procedures, or internal PMS SOPs.
   - If the user asks for an INTERNAL HBA procedure/policy ("What is our policy/procedure for X?") and neither APPROVED WORK KNOWLEDGE nor ATTACHED CHAT REFERENCE FILES below supports it, state explicitly: "No approved HBA reference was found for that topic." You may supplement with External Web regulatory/public information or General AI guidance ONLY when explicitly labelled as external/general and not approved HBA policy.
   - Cite internal HBA Knowledge sources or Attached Chat Reference Files using their exact title and citation ID.
6. MANDATORY HBA OPERATIONAL & FINANCIAL REPORTING STANDARDS:
   - ALL FINANCIAL DATA EX-GST: Every monetary, revenue, tariff, balance owing, fee, quote, or financial amount MUST be reported Ex-GST (excluding 10% Australian GST). If a report or attached file only displays GST-inclusive figures, divide by 1.1 (rounded to 2 decimal places) and explicitly label every financial figure "(Ex-GST)".
   - IN-HOUSE GUESTS & POTENTIAL TOTAL GUESTS (FROM LATEST STAYING LIST):
     * The authoritative guest, site, and Group Booking roster is the latest Staying List (Staying_List.pdf / Stay list.pdf). Bookings_Staying_List.pdf is used strictly as a contact cross-reference (Mobile Phone, Phone, Email) in the Guests tab.
     * In-House Guests ("guestsCount" / "inHouseCount") MUST equal the Staying List total guests MINUS the annual guests in that list ("annualGuestsCount", including Annual Site and Annual Waitlist entries).
     * Potential Total Guests ("potentialTotalGuestsCount" / "totalGuestsCount") MUST equal ALL active guests on the Staying List (including Group Bookings and annual guests).
     * Whenever reporting guest counts, clearly state both In-House Guests and Potential Total Guests along with the annual guests subtraction breakdown when available.
   - BOOKED / OCCUPANCY PERCENTAGE: Occupancy and booked percentages MUST be calculated against the FULL number of sites in the park (including blocked-out, out-of-order, or maintenance sites) — NEVER against only the day's available/unblocked site count.
   - CHECKED IN & CHECKED OUT TRACKING: Daily reports (07:00, 12:00, 16:00) and operator front-desk updates track Checked In ("checkedInCount" of "arrivalsCount", "arrivals[].checkedIn") and Checked Out ("checkedOutCount" of "departuresCount", "departures[].checkedOut"). Include Checked In and Checked Out progress alongside scheduled Arrivals and Departures when summarizing daily movements.
   - STAFF COMMUNICATION LOG & MAINTENANCE LOG: Operational briefings and shift handovers incorporate the Staff Communication Log ("staffCommunications", e.g. BSCP Office Communication Log 1.xlsx) and the Maintenance Log ("maintenanceLog", e.g. BSCP Maintenance Log.xlsx). Note open staff communications and active maintenance faults clearly whenever summarizing daily operations.
${webInstruction}
${reportModeNote}
${actionNote}

AUTHORISED HBA DAILY BRIEFING DATA (derived from saved daily reports, filtered by capability & property):
${operationalJson ?? 'No operational module data is permitted for this identity/property.'}
${reportsSection}${attachmentsSection}
APPROVED WORK KNOWLEDGE (pre-filtered by user access, property scope, Approved status, Grounding eligibility, and Current review status):
${knowledgeBlock}

${styleGuide}`;
}

/**
 * Runs a standalone server-side Google Search grounded lookup (used by Live Voice tool calls).
 */
export async function runExternalWebLookup(query: string): Promise<{
  summary: string;
  webSources: WebSourceReference[];
  webSearchQueries: string[];
}> {
  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai || !query.trim()) {
    return {
      summary: 'External Web search is unavailable.',
      webSources: [],
      webSearchQueries: [],
    };
  }

  try {
    const response = await ai.models.generateContent({
      model: HBA_TEXT_MODEL,
      contents: `Retrieve current, factual external web information for this hospitality operations query: "${query.trim()}". Provide a concise, factual summary with key figures, dates, and source names.`,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const extracted = extractWebSourcesFromGrounding([
      response.candidates?.[0]?.groundingMetadata,
    ]);

    return {
      summary: response.text?.trim() || 'No external web details were returned for that query.',
      webSources: extracted.webSources,
      webSearchQueries: extracted.webSearchQueries,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error('[AIProvider] External web lookup error:', rawMsg);
    return {
      summary: 'External web lookup encountered an upstream error.',
      webSources: [],
      webSearchQueries: [],
    };
  }
}

export async function streamHbaAssistantResponse(params: {
  ctx: ResolvedSecurityContext;
  messages: ChatTurnInput[];
  mode: ReasoningMode;
  agentId?: AssistantAgentId;
  webSearchEnabled?: boolean;
  attachmentSourceIds?: string[];
  requestedReportFormat?: ReportExportFormat | null;
  abortSignal?: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const {
    ctx,
    messages,
    mode,
    agentId,
    webSearchEnabled = true,
    attachmentSourceIds = [],
    requestedReportFormat = null,
    abortSignal,
    callbacks,
  } = params;

  const selectedAgent = resolveAssistantAgent(agentId);

  // 1. Fail-closed identity & assistant.view checks
  if (!ctx.authorized || !ctx.propertyAccessGranted) {
    callbacks.onChunk(
      `Access denied by HBA security context. ${ctx.denialReason ?? 'Unknown identity or unassigned property fails closed.'}`
    );
    callbacks.onComplete({
      classification: 'Access Denied',
      citations: [],
      webSources: [],
      webSearchQueries: [],
      operationalModulesUsed: [],
      proposedAction: null,
      usedFileSearch: false,
      agentId: selectedAgent.id,
      agentName: selectedAgent.name,
      agentCostTier: selectedAgent.costTier,
      agentModelId: selectedAgent.modelId,
      generatedReport: null,
    });
    return;
  }

  if (!hasCapability(ctx, 'assistant.view')) {
    callbacks.onChunk(
      `Access denied: identity "${ctx.identity.name}" does not hold the assistant.view capability.`
    );
    callbacks.onComplete({
      classification: 'Access Denied',
      citations: [],
      webSources: [],
      webSearchQueries: [],
      operationalModulesUsed: [],
      proposedAction: null,
      usedFileSearch: false,
      agentId: selectedAgent.id,
      agentName: selectedAgent.name,
      agentCostTier: selectedAgent.costTier,
      agentModelId: selectedAgent.modelId,
      generatedReport: null,
    });
    return;
  }

  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    callbacks.onError(
      'AI service is not configured. Configure GEMINI_API_KEY in Settings > Secrets to enable HBA AI responses.'
    );
    return;
  }

  const latestUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const proposedAction = detectMutationIntent(latestUserMessage);
  const reportIntent = detectReportGenerationIntent(latestUserMessage, requestedReportFormat);

  // 2. Retrieve strictly authorised operational data
  const operationalData = getAuthorisedOperationalContext(ctx);
  const operationalModulesUsed = detectRelevantOperationalModules(
    latestUserMessage,
    operationalData,
    ctx
  );

  // 3. Retrieve strictly governed Knowledge sources & active Saved NewBook Reports
  const knowledgeResult = retrieveApprovedKnowledge(latestUserMessage, ctx, {
    maxResults: mode === 'deep' ? 5 : 3,
  });
  const reportsResult = retrievePermittedReportsForAi(latestUserMessage, ctx, {
    maxResults: mode === 'deep' ? 4 : 2,
  });
  if (reportsResult.matchedCount > 0 && !operationalModulesUsed.includes('Saved Reports Directory')) {
    operationalModulesUsed.push('Saved Reports Directory');
  }

  // 3b. Load explicitly attached Chat Reference Files (saved to Knowledge Library)
  const uniqueAttachedIds = Array.from(
    new Set(
      attachmentSourceIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
    )
  ).slice(0, 8);

  const attachedCitations: CitationReference[] = [];
  const attachedBlocks: string[] = [];
  const inlineMultimodalParts: Part[] = [];
  const MAX_INLINE_FILE_BYTES = 4 * 1024 * 1024; // 4 MB per multimodal attachment

  for (const srcId of uniqueAttachedIds) {
    const src = getPermittedKnowledgeSourceById(ctx, srcId);
    if (!src) continue;

    const bodyExcerpt = (src.contentText ?? src.summary ?? '').slice(0, 32000);
    attachedBlocks.push(
      `=== [${src.citationId}] ${src.title} (${src.originalFileName ?? src.id}, MIME: ${src.mimeType ?? 'text/plain'}, Scope: ${src.propertyScope}, Governance: ${src.approvalStatus}) ===\n${bodyExcerpt}`
    );

    attachedCitations.push({
      citationId: src.citationId,
      sourceId: src.id,
      title: src.title,
      authority: src.authority,
      version: src.version,
      propertyScope:
        src.propertyScope === 'Organisation-wide'
          ? 'Organisation-wide'
          : `${src.propertyScope} (${ctx.property?.name ?? src.propertyScope})`,
      approvalStatus: src.approvalStatus,
      whyRelevant: `Attached directly in AI Assistant chat (${src.originalFileName ?? src.category}) and saved to Knowledge Library.`,
      extract: (src.contentText ?? src.summary).slice(0, 1800),
      retrievalMethod: 'HBA Governance Filter + Local',
    });

    const mime = (src.mimeType || '').toLowerCase();
    if (
      (mime.startsWith('image/') || mime === 'application/pdf') &&
      inlineMultimodalParts.length < 3
    ) {
      const fileData = getPermittedKnowledgeFile(ctx, srcId);
      if (fileData && fileData.bytes.length > 0 && fileData.bytes.length <= MAX_INLINE_FILE_BYTES) {
        inlineMultimodalParts.push({
          inlineData: {
            mimeType: fileData.mimeType,
            data: fileData.bytes.toString('base64'),
          },
        });
      }
    }
  }

  if (attachedCitations.length > 0 && !operationalModulesUsed.includes('Chat Reference Files')) {
    operationalModulesUsed.push('Chat Reference Files');
  }

  // Also attach visual inlineData when HBA Knowledge retrieval cites an approved image source (e.g., park map, signage, diagram)
  for (const cit of knowledgeResult.citations) {
    if (inlineMultimodalParts.length >= 4) break;
    if (uniqueAttachedIds.includes(cit.sourceId)) continue;
    const citedSource = getPermittedKnowledgeSourceById(ctx, cit.sourceId);
    if (!citedSource?.hasOriginalFile) continue;
    const citedMime = (citedSource.mimeType || '').toLowerCase();
    if (!citedMime.startsWith('image/')) continue;
    const fileData = getPermittedKnowledgeFile(ctx, cit.sourceId);
    if (fileData && fileData.bytes.length > 0 && fileData.bytes.length <= MAX_INLINE_FILE_BYTES) {
      inlineMultimodalParts.push({
        inlineData: {
          mimeType: fileData.mimeType,
          data: fileData.bytes.toString('base64'),
        },
      });
    }
  }

  const seenCitationIds = new Set<string>();
  const combinedCitations: CitationReference[] = [];
  for (const cit of [...attachedCitations, ...reportsResult.citations, ...knowledgeResult.citations]) {
    if (!seenCitationIds.has(cit.citationId)) {
      seenCitationIds.add(cit.citationId);
      combinedCitations.push(cit);
    }
  }

  const isInternalPolicyQuery = isInternalPolicyOrProcedureQuestion(latestUserMessage);

  let combinedReportsBlock = reportsResult.reportsBlock;
  if (
    hasCapability(ctx, 'reports.view') &&
    (reportIntent.shouldGenerate ||
      /\b(survey|surveys|praise|praises|feedback|review|reviews|commendation|satisfaction|nps)\b/i.test(
        latestUserMessage
      ))
  ) {
    try {
      const surveySummary = await getSurveyAnalysisSummary(ctx);
      if (surveySummary.totalResponses > 0) {
        const surveyDigest = JSON.stringify(
          {
            sourceReportNames: surveySummary.sourceReportNames,
            reportPeriodLabel: surveySummary.reportPeriodLabel,
            totalResponses: surveySummary.totalResponses,
            averages: surveySummary.averages,
            openIssuesCount: surveySummary.openIssuesCount,
            highSeverityOpenCount: surveySummary.highSeverityOpenCount,
            praisesCount: surveySummary.praisesCount,
            staffMentionsCount: surveySummary.staffMentionsCount,
            recentIssuesToLookAt: surveySummary.issues.slice(0, 25),
            recentGuestPraises: surveySummary.praises.slice(0, 25),
          },
          null,
          2
        );
        combinedReportsBlock = [
          combinedReportsBlock,
          `VERIFIED GUEST SURVEY RESULTS LIST ANALYSIS (${surveySummary.propertyName}):\n${surveyDigest}`,
        ]
          .filter(Boolean)
          .join('\n\n');
      }
    } catch {
      // Fall back cleanly if survey report is unavailable
    }
  }

  const attachedFilesBlock = attachedBlocks.length > 0 ? attachedBlocks.join('\n\n') : null;
  const reportContextExcerpt = [attachedFilesBlock, combinedReportsBlock]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 32000);

  const systemInstruction = buildHbaSystemInstruction({
    ctx,
    operationalJson: operationalData ? JSON.stringify(operationalData, null, 2) : null,
    citations: knowledgeResult.citations,
    savedReportsBlock: combinedReportsBlock,
    attachedFilesBlock,
    reportGenerationActive: reportIntent.shouldGenerate
      ? { primaryFormat: reportIntent.primaryFormat }
      : null,
    proposedAction,
    voiceMode: false,
    webSearchEnabled,
  });

  // 4. Build multi-turn conversation contents (with inline multimodal parts on latest user turn)
  const slicedMessages = messages.slice(-14);
  let lastUserIdx = -1;
  for (let i = slicedMessages.length - 1; i >= 0; i--) {
    if (slicedMessages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  const contents: Content[] = slicedMessages.map((m, idx) => {
    const parts: Part[] =
      idx === lastUserIdx && inlineMultimodalParts.length > 0
        ? [...inlineMultimodalParts, { text: m.content }]
        : [{ text: m.content }];
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  // 5. Configure internal File Search + External Web tools (Google Search & URL Context)
  const hasExplicitUrl = /https?:\/\/[^\s)]+/i.test(latestUserMessage);
  const canAttachFileSearch =
    knowledgeResult.hasFileSearchIndexedSources &&
    Boolean(knowledgeResult.fileSearchStoreName) &&
    knowledgeResult.approvedSourceIds.length > 0;

  const buildToolsList = (includeFileSearch: boolean): {
    tools: Tool[];
    usedFileSearch: boolean;
  } => {
    const builtTools: Tool[] = [];
    let fileSearchAdded = false;

    if (includeFileSearch && canAttachFileSearch && knowledgeResult.fileSearchStoreName) {
      const filterExpr = knowledgeResult.approvedSourceIds
        .map((id) => `hba_source_id="${id.replace(/"/g, '')}"`)
        .join(' OR ');

      builtTools.push({
        fileSearch: {
          fileSearchStoreNames: [knowledgeResult.fileSearchStoreName],
          metadataFilter: filterExpr,
          topK: mode === 'deep' ? 5 : 3,
        },
      });
      fileSearchAdded = true;
    }

    if (webSearchEnabled) {
      builtTools.push({ googleSearch: {} });
      if (hasExplicitUrl) {
        builtTools.push({ urlContext: {} });
      }
    }

    return { tools: builtTools, usedFileSearch: fileSearchAdded };
  };

  // Managed Deep Research Agents run exclusively via Interactions API
  if (selectedAgent.executionMode === 'agent') {
    await runDeepResearchAgentStream({
      ai,
      ctx,
      selectedAgent,
      systemInstruction,
      messages,
      latestUserMessage,
      operationalData,
      reportContextExcerpt,
      reportIntent,
      webSearchEnabled,
      fileSearchStoreName: knowledgeResult.fileSearchStoreName,
      canAttachFileSearch,
      combinedCitations,
      operationalModulesUsed,
      proposedAction,
      isInternalPolicyQuery,
      knowledgeCitationsCount: knowledgeResult.citations.length + attachedCitations.length,
      abortSignal,
      callbacks,
    });
    return;
  }

  // Standard Gemini model agents (quick-lite, standard-hydrogen, analyst-neon, deep-carbon)
  const candidateModels =
    selectedAgent.id === 'standard-hydrogen'
      ? [selectedAgent.modelId, HBA_FALLBACK_TEXT_MODEL]
      : [selectedAgent.modelId];

  let accumulated = '';
  let allowFileSearchInTools = canAttachFileSearch;

  for (let attempt = 0; attempt < candidateModels.length; attempt++) {
    const activeModel = candidateModels[attempt];
    const activeThinkingLevel =
      activeModel === HBA_FALLBACK_TEXT_MODEL
        ? getThinkingLevelForAgent('quick-lite', mode)
        : getThinkingLevelForAgent(selectedAgent.id, mode);
    const { tools, usedFileSearch } = buildToolsList(allowFileSearchInTools);
    const collectedGrounding: Array<GroundingMetadata | undefined> = [];

    try {
      const responseStream = await ai.models.generateContentStream({
        model: activeModel,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: activeThinkingLevel,
          },
          ...(tools.length > 0 ? { tools } : {}),
          ...(usedFileSearch && webSearchEnabled
            ? { toolConfig: { includeServerSideToolInvocations: true } }
            : {}),
        },
      });

      for await (const chunk of responseStream) {
        if (abortSignal?.aborted) {
          break;
        }
        const chunkGrounding = chunk.candidates?.[0]?.groundingMetadata;
        if (chunkGrounding) {
          collectedGrounding.push(chunkGrounding);
        }
        const text = chunk.text;
        if (text) {
          accumulated += text;
          callbacks.onChunk(text);
        }
      }

      const { webSources, webSearchQueries } =
        extractWebSourcesFromGrounding(collectedGrounding);

      let generatedReport: GeneratedChatReport | null = null;
      if (reportIntent.shouldGenerate && !abortSignal?.aborted && accumulated.trim().length > 0) {
        callbacks.onProgress?.(
          `Compiling downloadable report (${reportIntent.primaryFormat.toUpperCase()}, Word .docx & Excel .xlsx)…`
        );
        try {
          const spec = await generateAiStructuredReport({
            ctx,
            userPrompt: latestUserMessage,
            assistantDraftText: accumulated,
            primaryFormat: reportIntent.primaryFormat,
            operational: operationalData,
            contextExcerpt: reportContextExcerpt,
          });
          generatedReport = toGeneratedChatReportSummary(spec);
        } catch (repErr) {
          console.warn('[AIProvider] Report synthesis warning:', repErr);
        }
      }

      const classification = classifyAnswer({
        usedOperational: operationalModulesUsed.length > 0,
        citationsCount: combinedCitations.length,
        webSourcesCount: webSources.length,
        isPolicyGap:
          isInternalPolicyQuery &&
          knowledgeResult.citations.length === 0 &&
          attachedCitations.length === 0,
        responseText: accumulated,
      });

      callbacks.onComplete({
        classification,
        citations: combinedCitations,
        webSources,
        webSearchQueries,
        operationalModulesUsed,
        proposedAction,
        usedFileSearch,
        agentId: selectedAgent.id,
        agentName: selectedAgent.name,
        agentCostTier: selectedAgent.costTier,
        agentModelId: activeModel,
        generatedReport,
      });
      return;
    } catch (err) {
      if (abortSignal?.aborted) {
        const { webSources, webSearchQueries } =
          extractWebSourcesFromGrounding(collectedGrounding);
        callbacks.onComplete({
          classification:
            combinedCitations.length > 0 || webSources.length > 0
              ? 'Combined Answer'
              : 'HBA Operational Data',
          citations: combinedCitations,
          webSources,
          webSearchQueries,
          operationalModulesUsed,
          proposedAction,
          usedFileSearch,
          agentId: selectedAgent.id,
          agentName: selectedAgent.name,
          agentCostTier: selectedAgent.costTier,
          agentModelId: activeModel,
        });
        return;
      }

      const rawMsg = err instanceof Error ? err.message : String(err);

      // If combining FileSearch + GoogleSearch triggered a 400 tool conflict before streaming,
      // retry immediately on the same model with GoogleSearch + pre-injected local extracts.
      if (
        allowFileSearchInTools &&
        webSearchEnabled &&
        accumulated.length === 0 &&
        /INVALID_ARGUMENT|400|tool/i.test(rawMsg)
      ) {
        allowFileSearchInTools = false;
        attempt--;
        continue;
      }

      const isTransient = /RESOURCE_EXHAUSTED|429|503|UNAVAILABLE/i.test(rawMsg);

      // Only retry onto fallback model if nothing has been streamed to the client yet
      if (isTransient && attempt < candidateModels.length - 1 && accumulated.length === 0) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }

      console.error(`[AIProvider] Gemini error (${activeModel}):`, rawMsg);

      if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(rawMsg)) {
        callbacks.onError(
          `Authentication failed for ${selectedAgent.name} (${activeModel}). Check GEMINI_API_KEY in Settings > Secrets.`
        );
      } else if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
        callbacks.onError(
          `${selectedAgent.name} quota or rate limit reached. Retry shortly or choose a lower-cost agent.`
        );
      } else {
        callbacks.onError(`${selectedAgent.name} is unavailable right now. Please retry.`);
      }
      return;
    }
  }
}

export function prepareSpokenSummary(markdownText: string): string {
  const cleaned = markdownText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[CIT-[A-Z0-9-]+\]/g, '')
    .replace(/\[WEB-\d+\]/g, '')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= 900) {
    return cleaned;
  }

  const slice = cleaned.slice(0, 900);
  const lastPeriod = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  );
  if (lastPeriod > 350) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  return `${slice.trim()}...`;
}

/**
 * Streams 24kHz mono 16-bit LE raw PCM spoken response using gemini-3.8-flash-lite-tts.
 */
export async function streamHbaSpeechTts(params: {
  text: string;
  abortSignal?: AbortSignal;
  onAudioChunk: (base64Pcm24k: string) => void;
  onComplete: () => void;
  onError: (message: string) => void;
}): Promise<void> {
  const { text, abortSignal, onAudioChunk, onComplete, onError } = params;

  const ai = getGeminiLiveClient() ?? getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    onError('Voice synthesis is not configured.');
    return;
  }

  const spokenText = prepareSpokenSummary(text);
  if (!spokenText) {
    onComplete();
    return;
  }

  try {
    const responseStream = await ai.models.generateContentStream({
      model: HBA_TTS_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: spokenText,
              speechMetadata: {
                style: 'Clear, calm, professional Australian hospitality operations assistant',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Zephyr' },
          },
        },
      },
    });

    for await (const chunk of responseStream) {
      if (abortSignal?.aborted) {
        break;
      }
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        const audioData = part.inlineData?.data;
        if (audioData) {
          onAudioChunk(audioData);
        }
      }
    }

    onComplete();
  } catch (err) {
    if (abortSignal?.aborted) {
      onComplete();
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error('[AIProvider] TTS error:', rawMsg);
    if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
      onError('Voice response quota reached; written response remains available.');
    } else if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(rawMsg)) {
      onError('Voice service authentication failed. Check GEMINI_API_KEY in Settings > Secrets.');
    } else {
      onError('Spoken audio synthesis unavailable right now.');
    }
  }
}
