import type {
  AnswerSourceClassification,
  AssistantAgentId,
  ChatAttachmentRef,
  CitationReference,
  GeneratedChatReport,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
  ProposedActionIntent,
  ReasoningMode,
  ReportExportFormat,
  WebSourceReference,
} from '../types/hba';
import { buildAuthHeaders } from './authHeaders';
import { notifyModelUsageUpdated } from './modelUsageService';

export interface StreamCompletionMeta {
  classification: AnswerSourceClassification;
  citations: CitationReference[];
  webSources: WebSourceReference[];
  webSearchQueries: string[];
  operationalModulesUsed: string[];
  proposedAction: ProposedActionIntent | null;
  usedFileSearch: boolean;
  agentId?: AssistantAgentId;
  agentName?: string;
  agentCostTier?: string;
  agentModelId?: string;
  generatedReport?: GeneratedChatReport | null;
}

export interface StreamChatParams {
  userId: string;
  propertyId: string;
  mode: ReasoningMode;
  agentId: AssistantAgentId;
  webSearchEnabled?: boolean;
  attachmentSourceIds?: string[];
  requestedReportFormat?: ReportExportFormat | null;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal: AbortSignal;
  onProgress?: (step: string) => void;
  onChunk: (text: string) => void;
  onComplete: (meta: StreamCompletionMeta) => void;
  onError: (message: string) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export const aiService = {
  async uploadChatAttachment(params: {
    userId: string;
    propertyId: string;
    file: File;
    propertyScope?: 'Organisation-wide' | PropertyId;
  }): Promise<{
    attachment: ChatAttachmentRef;
    source: KnowledgeSource;
    revision: KnowledgeRevision;
  }> {
    if (params.file.size > 10 * 1024 * 1024) {
      throw new Error(`"${params.file.name}" exceeds the 10 MB maximum file size limit.`);
    }

    const fileBase64 = await readFileAsBase64(params.file);
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/chat/attachments', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        fileName: params.file.name,
        mimeType: params.file.type || undefined,
        fileBase64,
        propertyScope: params.propertyScope ?? params.propertyId,
      }),
    });

    const data = (await res.json()) as {
      attachment?: ChatAttachmentRef;
      source?: KnowledgeSource;
      revision?: KnowledgeRevision;
      error?: string;
    };

    if (!res.ok || !data.attachment || !data.source || !data.revision) {
      throw new Error(data.error ?? `Unable to attach "${params.file.name}".`);
    }

    return {
      attachment: data.attachment,
      source: data.source,
      revision: data.revision,
    };
  },

  async generateReportFromMessage(params: {
    userId: string;
    propertyId: string;
    primaryFormat: ReportExportFormat;
    mode: 'instant' | 'ai_full';
    titleHint?: string;
    userPrompt?: string;
    assistantText: string;
    attachmentSourceIds?: string[];
  }): Promise<GeneratedChatReport> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/chat/reports/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });

    const data = (await res.json()) as {
      report?: GeneratedChatReport;
      error?: string;
    };

    if (!res.ok || !data.report) {
      throw new Error(data.error ?? 'Unable to generate downloadable report.');
    }

    return data.report;
  },

  async downloadGeneratedReport(params: {
    userId: string;
    propertyId: string;
    reportId: string;
    format: ReportExportFormat;
    fileNameBase: string;
  }): Promise<void> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      format: params.format,
    });

    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/chat/reports/${encodeURIComponent(params.reportId)}/download?${search.toString()}`,
      { headers }
    );

    if (!res.ok) {
      let errMsg = 'Unable to download generated report.';
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) errMsg = body.error;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(errMsg);
    }

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = `${params.fileNameBase}.${params.format}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  },

  async streamChat(params: StreamChatParams): Promise<void> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        mode: params.mode,
        agentId: params.agentId,
        webSearchEnabled: params.webSearchEnabled ?? true,
        attachmentSourceIds: params.attachmentSourceIds ?? [],
        requestedReportFormat: params.requestedReportFormat ?? null,
        messages: params.messages,
      }),
      signal: params.signal,
    });

    if (!response.ok || !response.body) {
      let msg = 'AI service unavailable.';
      try {
        const errBody = (await response.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        // ignore JSON parse error
      }
      params.onError(msg);
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    const processEventBlock = (block: string) => {
      const lines = block.split('\n');
      let eventType = 'message';
      let dataLine = '';

      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }

      if (!dataLine) return;
      try {
        const parsed = JSON.parse(dataLine) as Record<string, unknown>;
        if (eventType === 'progress' && typeof parsed.step === 'string') {
          params.onProgress?.(parsed.step);
        } else if (eventType === 'chunk' && typeof parsed.text === 'string') {
          params.onChunk(parsed.text);
        } else if (eventType === 'done') {
          completed = true;
          const rawMeta = parsed as unknown as Partial<StreamCompletionMeta>;
          params.onComplete({
            classification: rawMeta.classification ?? 'HBA Operational Data',
            citations: Array.isArray(rawMeta.citations) ? rawMeta.citations : [],
            webSources: Array.isArray(rawMeta.webSources) ? rawMeta.webSources : [],
            webSearchQueries: Array.isArray(rawMeta.webSearchQueries)
              ? rawMeta.webSearchQueries
              : [],
            operationalModulesUsed: Array.isArray(rawMeta.operationalModulesUsed)
              ? rawMeta.operationalModulesUsed
              : [],
            proposedAction: rawMeta.proposedAction ?? null,
            usedFileSearch: Boolean(rawMeta.usedFileSearch),
            agentId: rawMeta.agentId,
            agentName: rawMeta.agentName,
            agentCostTier: rawMeta.agentCostTier,
            agentModelId: rawMeta.agentModelId,
            generatedReport: rawMeta.generatedReport ?? null,
          });
        } else if (eventType === 'error' && typeof parsed.message === 'string') {
          completed = true;
          params.onError(parsed.message);
        }
      } catch {
        // ignore malformed SSE chunk
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const b of blocks) {
          if (b.trim()) processEventBlock(b);
        }
      }
      if (buffer.trim()) {
        processEventBlock(buffer);
      }
      if (!completed && !params.signal.aborted) {
        params.onComplete({
          classification: 'HBA Operational Data',
          citations: [],
          webSources: [],
          webSearchQueries: [],
          operationalModulesUsed: [],
          proposedAction: null,
          usedFileSearch: false,
        });
      }
    } catch (err) {
      if (params.signal.aborted) {
        return;
      }
      params.onError(err instanceof Error ? err.message : 'Streaming connection interrupted.');
    } finally {
      notifyModelUsageUpdated();
    }
  },

  async streamSpeech(params: {
    userId: string;
    propertyId: string;
    text: string;
    signal: AbortSignal;
    onAudioChunk: (base64Pcm24k: string) => void;
    onError?: (message: string) => void;
  }): Promise<void> {
    let response: Response;
    try {
      const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
      response = await fetch('/api/tts/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          text: params.text,
        }),
        signal: params.signal,
      });
    } catch (err) {
      if (params.signal.aborted) return;
      params.onError?.(err instanceof Error ? err.message : 'Voice stream failed.');
      return;
    }

    if (!response.ok || !response.body) {
      let msg = 'Voice response unavailable.';
      try {
        const errBody = (await response.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        // ignore
      }
      params.onError?.(msg);
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const processEventBlock = (block: string) => {
      const lines = block.split('\n');
      let eventType = 'message';
      let dataLine = '';

      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }

      if (!dataLine) return;
      try {
        const parsed = JSON.parse(dataLine) as Record<string, unknown>;
        if (eventType === 'audio' && typeof parsed.data === 'string') {
          params.onAudioChunk(parsed.data);
        } else if (eventType === 'error' && typeof parsed.message === 'string') {
          params.onError?.(parsed.message);
        }
      } catch {
        // ignore malformed block
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const b of blocks) {
          if (b.trim()) processEventBlock(b);
        }
      }
      if (buffer.trim()) {
        processEventBlock(buffer);
      }
    } catch (err) {
      if (params.signal.aborted) return;
      params.onError?.(err instanceof Error ? err.message : 'Voice stream interrupted.');
    } finally {
      notifyModelUsageUpdated();
    }
  },
};
