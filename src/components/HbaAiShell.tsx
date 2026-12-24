import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveAssistantAgent } from '../config/assistantAgents';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { aiService } from '../services/aiService';
import { AudioPlaybackService } from '../services/audioPlaybackService';
import { firebaseCloudService } from '../services/firebaseCloudService';
import { knowledgeService } from '../services/knowledgeService';
import { localPersistence } from '../services/localPersistence';
import { VoiceService } from '../services/voiceService';
import { useBscpJsonAutoSync } from '../hooks/useBscpJsonAutoSync';
import type {
  ActiveWorkspaceView,
  AnswerSourceClassification,
  AssistantAgentId,
  AssistantReportOutputMode,
  AudioState,
  ChatAttachmentRef,
  ChatMessage,
  CitationReference,
  GeneratedChatReport,
  ReasoningMode,
  ReportExportFormat,
  WebSourceReference,
} from '../types/hba';
import { ShieldCheck } from 'lucide-react';
import { AccessAndStatusView } from './AccessAndStatusView';
import { BudgetRecommendationsView } from './BudgetRecommendationsView';
import { AiWorkingGauge } from './AiWorkingGauge';
import { AppUpdateBanner } from './AppUpdateBanner';
import { ConversationView } from './ConversationView';
import { GoogleSignInButton } from './GoogleSignInButton';
import { HbaHeader } from './HbaHeader';
import { KnowledgeLibrary } from './KnowledgeLibrary';
import { HbaCaptureView } from './HbaCaptureView';
import { NavRail } from './NavRail';
import { NotesWorkspaceView } from './NotesWorkspaceView';
import { OfflineIndicator } from './OfflineIndicator';
import { ParkPlanningMapView } from './ParkPlanningMapView';
import { SourcesPanel } from './SourcesPanel';
import { StaffCommunicationsMirrorView } from './StaffCommunicationsMirrorView';
import { SurveyResultsView } from './SurveyResultsView';
import { WorkspaceInboxDriveView } from './WorkspaceInboxDriveView';
import { HubDashboardView } from '../hub/HubDashboardView';
import { HubHistoryView } from '../hub/HubHistoryView';
import { HubModulePlaceholder } from '../hub/HubModulePlaceholder';
import { HubReportsCombinedView } from '../hub/HubReportsCombinedView';
import { HubViewHost, type HubSelectionState } from '../hub/HubViewHost';
import { STUDIO_NAV_COLLAPSED_STORAGE_KEY } from '../theme/studioTokens';
import { StudioCard, StudioErrorBanner, StudioLoadingState } from './studio';

function formatTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const HbaAiShell: React.FC = () => {
  const {
    activeIdentity,
    activePropertyId,
    connectionState,
    contextRevision,
    authReady,
    firebaseUser,
    authBusy,
    authError,
    signInWithGoogle,
    signInBasicGoogle,
    isUpdatingOperational,
    autoBriefingSyncing,
  } = useSecurityContext();

  useBscpJsonAutoSync();

  const initialPrefs = useMemo(() => localPersistence.loadPrefs(), []);

  const [activeView, setActiveView] = useState<ActiveWorkspaceView>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('hba_last_active_view_v1');
      if (saved) return saved as ActiveWorkspaceView;
    }
    return 'dashboard';
  });
  const [hubSelection, setHubSelection] = useState<HubSelectionState>({
    guestId: null,
    enquiryId: null,
    taskId: null,
    automationId: null,
  });
  const [viewHistory, setViewHistory] = useState<ActiveWorkspaceView[]>(() => [activeView]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [reasoningMode, setReasoningMode] = useState<ReasoningMode>(
    initialPrefs.reasoningMode === 'deep' ? 'deep' : 'fast'
  );
  const [selectedAgentId, setSelectedAgentId] = useState<AssistantAgentId>(
    () => resolveAssistantAgent(initialPrefs.assistantAgentId).id
  );
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(
    typeof initialPrefs.webSearchEnabled === 'boolean' ? initialPrefs.webSearchEnabled : true
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    localPersistence.loadConversation(activeIdentity.id, activePropertyId)
  );
  const [promptInput, setPromptInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  // Chat reference attachments & report output mode
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentRef[]>([]);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [reportOutputMode, setReportOutputMode] = useState<AssistantReportOutputMode>('auto');

  // Navigation rail collapse & mobile drawers
  const [navCollapsed, setNavCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(STUDIO_NAV_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileSourcesOpen, setMobileSourcesOpen] = useState(false);

  const handleToggleNavCollapsed = useCallback(() => {
    setNavCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(STUDIO_NAV_COLLAPSED_STORAGE_KEY, String(next));
        } catch {
          // Ignore storage restrictions
        }
      }
      return next;
    });
  }, []);

  // Citations, Web Grounding & evidence state
  const [activeClassification, setActiveClassification] =
    useState<AnswerSourceClassification | null>(null);
  const [activeOperationalModules, setActiveOperationalModules] = useState<string[]>([]);
  const [activeCitations, setActiveCitations] = useState<CitationReference[]>([]);
  const [selectedCitation, setSelectedCitation] = useState<CitationReference | null>(null);
  const [activeWebSources, setActiveWebSources] = useState<WebSourceReference[]>([]);
  const [activeWebQueries, setActiveWebQueries] = useState<string[]>([]);

  // Voice & Audio state
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState<boolean>(
    typeof initialPrefs.isMuted === 'boolean' ? initialPrefs.isMuted : false
  );
  const [isStoppedExplicit, setIsStoppedExplicit] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [isSynthesizingSpeech, setIsSynthesizingSpeech] = useState(false);
  const [volume, setVolume] = useState<number>(
    typeof initialPrefs.volume === 'number' &&
      initialPrefs.volume >= 0 &&
      initialPrefs.volume <= 100
      ? initialPrefs.volume
      : 70
  );
  const [micLevel, setMicLevel] = useState(0);
  const [voiceResponseEnabled, setVoiceResponseEnabled] = useState<boolean>(
    typeof initialPrefs.voiceResponseEnabled === 'boolean'
      ? initialPrefs.voiceResponseEnabled
      : true
  );
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const voiceResponseEnabledRef = useRef<boolean>(voiceResponseEnabled);
  const webSearchEnabledRef = useRef<boolean>(webSearchEnabled);
  const pendingAttachmentsRef = useRef<ChatAttachmentRef[]>(pendingAttachments);
  const reportOutputModeRef = useRef<AssistantReportOutputMode>(reportOutputMode);
  const playbackRef = useRef<AudioPlaybackService | null>(null);
  const voiceRef = useRef<VoiceService | null>(null);
  const activeVoiceUserMsgIdRef = useRef<string | null>(null);
  const activeVoiceAssistantMsgIdRef = useRef<string | null>(null);
  const pendingVoiceCitationsRef = useRef<CitationReference[] | null>(null);
  const pendingVoiceWebSourcesRef = useRef<{
    webSources: WebSourceReference[];
    webSearchQueries: string[];
  } | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  useEffect(() => {
    reportOutputModeRef.current = reportOutputMode;
  }, [reportOutputMode]);

  useEffect(() => {
    messagesRef.current = messages;
    if (!isStreaming) {
      localPersistence.saveConversation(activeIdentity.id, activePropertyId, messages);
    }
  }, [messages, isStreaming, activeIdentity.id, activePropertyId]);

  useEffect(() => {
    localPersistence.savePrefs({ reasoningMode });
  }, [reasoningMode]);

  useEffect(() => {
    localPersistence.savePrefs({ assistantAgentId: selectedAgentId });
  }, [selectedAgentId]);

  useEffect(() => {
    voiceResponseEnabledRef.current = voiceResponseEnabled;
    localPersistence.savePrefs({ voiceResponseEnabled });
  }, [voiceResponseEnabled]);

  useEffect(() => {
    webSearchEnabledRef.current = webSearchEnabled;
    voiceRef.current?.setWebSearchEnabled(webSearchEnabled);
    localPersistence.savePrefs({ webSearchEnabled });
  }, [webSearchEnabled]);

  // Initialize audio playback & voice service once
  useEffect(() => {
    const playback = new AudioPlaybackService();
    playback.setVolume(volume);
    playback.setMuted(isMuted);
    playback.setPlaybackListener((speaking) => {
      setIsSpeaking(speaking);
      if (speaking) {
        setIsProcessingVoice(false);
        setIsStoppedExplicit(false);
      }
    });
    playbackRef.current = playback;
    voiceRef.current = new VoiceService();

    return () => {
      voiceRef.current?.stopListening();
      void playback.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch/isolate conversation & active sessions whenever identity or property changes.
  // Restores ONLY the active user + property's own saved transcript so reloads/updates preserve data
  // while previous user's Assistant result is NEVER visible to the next user.
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    voiceRef.current?.stopListening();
    playbackRef.current?.stop();

    setIsStreaming(false);
    setIsListening(false);
    setIsSpeaking(false);
    setIsPaused(false);
    setIsProcessingVoice(false);
    setIsSynthesizingSpeech(false);
    setMicLevel(0);
    setVoiceError(null);
    setPendingAttachments([]);
    setIsUploadingFiles(false);
    setAttachmentError(null);
    setReportOutputMode('auto');
    activeVoiceUserMsgIdRef.current = null;
    activeVoiceAssistantMsgIdRef.current = null;
    pendingVoiceCitationsRef.current = null;
    pendingVoiceWebSourcesRef.current = null;

    const scopedMessages = localPersistence.loadConversation(activeIdentity.id, activePropertyId);
    setMessages(scopedMessages);

    const lastAssistant = [...scopedMessages].reverse().find((m) => m.role === 'assistant');
    setActiveClassification(lastAssistant?.classification ?? null);
    setActiveOperationalModules(lastAssistant?.operationalModulesUsed ?? []);
    setActiveCitations(lastAssistant?.citations ?? []);
    setSelectedCitation(lastAssistant?.citations?.[0] ?? null);
    setActiveWebSources(lastAssistant?.webSources ?? []);
    setActiveWebQueries(lastAssistant?.webSearchQueries ?? []);
    setHubSelection({
      guestId: null,
      enquiryId: null,
      taskId: null,
      automationId: null,
    });
  }, [contextRevision, activeIdentity.id, activePropertyId]);

  const navigateToView = useCallback(
    (nextView: ActiveWorkspaceView, nextSelection?: Partial<HubSelectionState>) => {
      if (nextSelection) {
        setHubSelection((prev) => ({ ...prev, ...nextSelection }));
      }
      setActiveView(nextView);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('hba_last_active_view_v1', nextView);
        } catch {
          // Ignore storage restrictions
        }
      }
      setViewHistory((prev) => {
        const current = prev[historyIndex];
        if (current === nextView) return prev;
        const nextList = [...prev.slice(0, historyIndex + 1), nextView];
        setHistoryIndex(nextList.length - 1);
        return nextList;
      });
    },
    [historyIndex]
  );

  const handleHistoryBack = useCallback(() => {
    if (historyIndex <= 0) return;
    const prevIdx = historyIndex - 1;
    setHistoryIndex(prevIdx);
    setActiveView(viewHistory[prevIdx]);
  }, [historyIndex, viewHistory]);

  const handleHistoryForward = useCallback(() => {
    if (historyIndex >= viewHistory.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setActiveView(viewHistory[nextIdx]);
  }, [historyIndex, viewHistory]);

  const handleUpdateHubSelection = useCallback((patch: Partial<HubSelectionState>) => {
    setHubSelection((prev) => ({ ...prev, ...patch }));
  }, []);

  const audioState: AudioState = useMemo(() => {
    if (voiceError) return 'error';
    if (isPaused) return 'paused';
    if (isSpeaking) return isMuted ? 'muted' : 'speaking';
    if (isProcessingVoice || isStreaming || isSynthesizingSpeech) return 'processing';
    if (isListening) return 'listening';
    if (isMuted) return 'muted';
    if (isStoppedExplicit) return 'stopped';
    return 'idle';
  }, [
    voiceError,
    isPaused,
    isSpeaking,
    isMuted,
    isProcessingVoice,
    isStreaming,
    isSynthesizingSpeech,
    isListening,
    isStoppedExplicit,
  ]);

  const handleSelectCitation = useCallback((citation: CitationReference) => {
    setSelectedCitation(citation);
    setMobileSourcesOpen(true);
  }, []);

  const handleNewConversation = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    playbackRef.current?.stop();
    setIsStreaming(false);
    setIsSynthesizingSpeech(false);
    setIsPaused(false);
    setIsStoppedExplicit(false);
    setVoiceError(null);
    setPendingAttachments([]);
    setAttachmentError(null);
    setReportOutputMode('auto');
    setMessages([]);
    localPersistence.clearConversation(activeIdentity.id, activePropertyId);
    setActiveClassification(null);
    setActiveOperationalModules([]);
    setActiveCitations([]);
    setSelectedCitation(null);
    setActiveWebSources([]);
    setActiveWebQueries([]);
    activeVoiceUserMsgIdRef.current = null;
    activeVoiceAssistantMsgIdRef.current = null;
    pendingVoiceCitationsRef.current = null;
    pendingVoiceWebSourcesRef.current = null;
  }, [activeIdentity.id, activePropertyId]);

  const handleToggleWebSearch = useCallback((nextValue?: boolean) => {
    setWebSearchEnabled((prev) => {
      const next = typeof nextValue === 'boolean' ? nextValue : !prev;
      webSearchEnabledRef.current = next;
      voiceRef.current?.setWebSearchEnabled(next);
      return next;
    });
  }, []);

  const handleAttachFiles = useCallback(
    async (incoming: FileList | File[]) => {
      const files = Array.from(incoming).slice(0, 6);
      if (files.length === 0) return;

      setAttachmentError(null);
      setIsUploadingFiles(true);
      const errors: string[] = [];

      try {
        for (const file of files) {
          try {
            const { attachment, source, revision } = await aiService.uploadChatAttachment({
              userId: activeIdentity.id,
              propertyId: activePropertyId,
              file,
            });

            setPendingAttachments((prev) => {
              if (prev.some((item) => item.sourceId === attachment.sourceId)) return prev;
              return [...prev, attachment];
            });

            const previewCitation: CitationReference = {
              citationId: source.citationId,
              sourceId: source.id,
              title: source.title,
              authority: source.authority,
              version: source.version,
              propertyScope: source.propertyScope,
              approvalStatus: source.approvalStatus,
              retrievalMethod: 'Attached Chat Reference (Auto-Saved to Knowledge Library)',
              extract: (source.contentText || source.summary || '').slice(0, 650),
              whyRelevant:
                'Uploaded directly into AI Assistant chat and automatically saved into the Knowledge Library.',
            };
            setActiveCitations((prev) => [
              previewCitation,
              ...prev.filter((c) => c.sourceId !== source.id),
            ]);
            setSelectedCitation(previewCitation);

            // Mirror to Firestore Cloud Knowledge Library when signed in as Admin or Manager
            if (
              firebaseUser &&
              (activeIdentity.role === 'admin' || activeIdentity.role === 'manager')
            ) {
              void (async () => {
                try {
                  await firebaseCloudService.upsertKnowledgeDocument(source, firebaseUser);
                  await firebaseCloudService.writeKnowledgeRevision(revision, firebaseUser);
                  await firebaseCloudService.writeAuditLog(
                    {
                      action: 'knowledge.upload',
                      propertyId: activePropertyId,
                      targetId: source.id,
                      targetTitle: source.title,
                      detail: `Auto-saved chat reference attachment (${attachment.fileName}) into Knowledge Library.`,
                    },
                    firebaseUser
                  );
                } catch (cloudErr) {
                  console.warn('Cloud mirror for chat attachment skipped:', cloudErr);
                }
              })();
            }
          } catch (err) {
            errors.push(
              err instanceof Error ? err.message : `Unable to attach "${file.name}".`
            );
          }
        }
      } finally {
        setIsUploadingFiles(false);
      }

      if (errors.length > 0) {
        setAttachmentError(errors.join(' '));
      }
    },
    [activeIdentity.id, activeIdentity.role, activePropertyId, firebaseUser]
  );

  const handleRemoveAttachment = useCallback((sourceId: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.sourceId !== sourceId));
  }, []);

  const handleDownloadAttachment = useCallback(
    async (attachment: ChatAttachmentRef) => {
      await knowledgeService.downloadAttachedFile({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        sourceId: attachment.sourceId,
        fileName: attachment.fileName,
      });
    },
    [activeIdentity.id, activePropertyId]
  );

  const handleDownloadReport = useCallback(
    async (report: GeneratedChatReport, format: ReportExportFormat) => {
      await aiService.downloadGeneratedReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.reportId,
        format,
        fileNameBase: report.fileNameBase,
      });
    },
    [activeIdentity.id, activePropertyId]
  );

  const handleExportMessageReport = useCallback(
    async (
      message: ChatMessage,
      format: ReportExportFormat,
      mode: 'instant' | 'ai_full'
    ) => {
      const allMsgs = messagesRef.current;
      const msgIdx = allMsgs.findIndex((m) => m.id === message.id);
      let precedingUserPrompt: string | undefined;
      if (msgIdx > 0) {
        for (let i = msgIdx - 1; i >= 0; i--) {
          if (allMsgs[i].role === 'user' && allMsgs[i].content.trim()) {
            precedingUserPrompt = allMsgs[i].content;
            break;
          }
        }
      }

      const relevantSlice = msgIdx >= 0 ? allMsgs.slice(0, msgIdx + 1) : allMsgs;
      const seenSourceIds = new Set<string>();
      const attachmentSourceIds: string[] = [];
      for (let i = relevantSlice.length - 1; i >= 0; i--) {
        for (const att of relevantSlice[i].attachments ?? []) {
          if (!seenSourceIds.has(att.sourceId) && attachmentSourceIds.length < 8) {
            seenSourceIds.add(att.sourceId);
            attachmentSourceIds.push(att.sourceId);
          }
        }
      }

      const report = await aiService.generateReportFromMessage({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        primaryFormat: format,
        mode,
        userPrompt: precedingUserPrompt,
        assistantText: message.content,
        attachmentSourceIds,
      });

      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, generatedReport: report } : m))
      );

      await aiService.downloadGeneratedReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.reportId,
        format,
        fileNameBase: report.fileNameBase,
      });
    },
    [activeIdentity.id, activePropertyId]
  );

  const sendTextTurn = useCallback(
    async (
      textToSend: string,
      existingHistory?: ChatMessage[],
      overrideAttachments?: ChatAttachmentRef[],
      overrideReportFormat?: ReportExportFormat | null
    ) => {
      const attachmentsForTurn =
        overrideAttachments ?? (existingHistory ? [] : pendingAttachmentsRef.current);
      const effectiveReportFormat: ReportExportFormat | null =
        overrideReportFormat !== undefined
          ? overrideReportFormat
          : !existingHistory && reportOutputModeRef.current !== 'auto'
          ? reportOutputModeRef.current
          : null;

      const rawTrimmed = textToSend.trim();
      if ((rawTrimmed.length === 0 && attachmentsForTurn.length === 0) || isStreaming) {
        return;
      }

      const trimmed =
        rawTrimmed.length > 0
          ? rawTrimmed
          : effectiveReportFormat
          ? `Please review the attached reference file(s) (${attachmentsForTurn
              .map((a) => a.fileName)
              .join(', ')}) and produce a full .${effectiveReportFormat} operational report (all financial figures Ex-GST).`
          : `Please review the attached reference file(s) (${attachmentsForTurn
              .map((a) => a.fileName)
              .join(', ')}) and summarise the key operational details, figures (Ex-GST), and action items.`;

      setVoiceError(null);
      setIsStoppedExplicit(false);
      setIsPaused(false);
      if (!existingHistory) {
        setPendingAttachments([]);
        setAttachmentError(null);
        setReportOutputMode('auto');
      }

      // Cancel any ongoing spoken playback from the previous turn and unlock AudioContext on gesture
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;
      setIsSynthesizingSpeech(false);
      playbackRef.current?.stop();
      if (voiceResponseEnabledRef.current) {
        void playbackRef.current?.warmup();
      }

      const userMsg: ChatMessage = {
        id: makeId('msg-user'),
        role: 'user',
        modality: 'text',
        content: trimmed,
        timestamp: formatTime(),
        ...(attachmentsForTurn.length > 0 ? { attachments: attachmentsForTurn } : {}),
        ...(effectiveReportFormat ? { requestedReportFormat: effectiveReportFormat } : {}),
      };

      const baseHistory = existingHistory ?? messagesRef.current;
      const nextHistory = [...baseHistory, userMsg];

      // Unified Text + Voice session: if Live Voice is connected and no files/reports are requested, send into Live session
      if (
        !existingHistory &&
        attachmentsForTurn.length === 0 &&
        !effectiveReportFormat &&
        isListening &&
        voiceRef.current?.isConnected()
      ) {
        activeVoiceUserMsgIdRef.current = null;
        activeVoiceAssistantMsgIdRef.current = null;
        pendingVoiceCitationsRef.current = null;
        pendingVoiceWebSourcesRef.current = null;
        setMessages(nextHistory);
        setPromptInput('');
        setIsProcessingVoice(true);
        const sentToLive = voiceRef.current.sendText(trimmed);
        if (sentToLive) {
          return;
        }
        setIsProcessingVoice(false);
      }

      // Collect deduplicated attachment source IDs across the conversation (latest turn first, up to 8)
      const seenAttachmentIds = new Set<string>();
      const conversationAttachmentSourceIds: string[] = [];
      for (const att of attachmentsForTurn) {
        if (!seenAttachmentIds.has(att.sourceId) && conversationAttachmentSourceIds.length < 8) {
          seenAttachmentIds.add(att.sourceId);
          conversationAttachmentSourceIds.push(att.sourceId);
        }
      }
      for (let i = baseHistory.length - 1; i >= 0; i--) {
        for (const att of baseHistory[i].attachments ?? []) {
          if (!seenAttachmentIds.has(att.sourceId) && conversationAttachmentSourceIds.length < 8) {
            seenAttachmentIds.add(att.sourceId);
            conversationAttachmentSourceIds.push(att.sourceId);
          }
        }
      }

      const selectedAgent = resolveAssistantAgent(selectedAgentId);
      const assistantMsgId = makeId('msg-ai');
      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        modality: 'text',
        content: '',
        timestamp: formatTime(),
        isStreaming: true,
        reasoningMode,
        agentId: selectedAgent.id,
        agentName: selectedAgent.name,
        agentCostTier: selectedAgent.costTier,
        agentModelId: selectedAgent.modelId,
        agentSteps: [],
      };

      setMessages([...nextHistory, assistantPlaceholder]);
      setPromptInput('');
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let fullAssistantText = '';

      await aiService.streamChat({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        mode: reasoningMode,
        agentId: selectedAgent.id,
        webSearchEnabled: webSearchEnabledRef.current,
        attachmentSourceIds: conversationAttachmentSourceIds,
        requestedReportFormat: effectiveReportFormat,
        messages: nextHistory
          .filter((m) => !m.error && m.content.trim().length > 0)
          .map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
          })),
        signal: controller.signal,
        onProgress: (step) => {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantMsgId) return m;
              const existingSteps = m.agentSteps ?? [];
              if (existingSteps[existingSteps.length - 1] === step) return m;
              return { ...m, agentSteps: [...existingSteps.slice(-11), step] };
            })
          );
        },
        onChunk: (chunkText) => {
          fullAssistantText += chunkText;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content: m.content + chunkText } : m
            )
          );
        },
        onComplete: (meta) => {
          setIsStreaming(false);
          abortRef.current = null;
          setActiveClassification(meta.classification);
          setActiveOperationalModules(meta.operationalModulesUsed);
          setActiveCitations(meta.citations);
          setActiveWebSources(meta.webSources);
          setActiveWebQueries(meta.webSearchQueries);
          if (meta.citations.length > 0) {
            setSelectedCitation(meta.citations[0]);
          } else {
            setSelectedCitation(null);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    isStreaming: false,
                    classification: meta.classification,
                    citations: meta.citations,
                    webSources: meta.webSources,
                    webSearchQueries: meta.webSearchQueries,
                    operationalModulesUsed: meta.operationalModulesUsed,
                    proposedAction: meta.proposedAction,
                    generatedReport: meta.generatedReport ?? null,
                    agentId: meta.agentId ?? m.agentId,
                    agentName: meta.agentName ?? m.agentName,
                    agentCostTier: meta.agentCostTier ?? m.agentCostTier,
                    agentModelId: meta.agentModelId ?? m.agentModelId,
                  }
                : m
            )
          );

          // Speak the assistant response when "Voice response: On" is active
          if (
            !controller.signal.aborted &&
            voiceResponseEnabledRef.current &&
            fullAssistantText.trim().length > 0 &&
            meta.classification !== 'Access Denied'
          ) {
            const ttsController = new AbortController();
            ttsAbortRef.current = ttsController;
            setIsSynthesizingSpeech(true);

            void aiService
              .streamSpeech({
                userId: activeIdentity.id,
                propertyId: activePropertyId,
                text: fullAssistantText,
                signal: ttsController.signal,
                onAudioChunk: (base64Pcm24k) => {
                  if (!ttsController.signal.aborted && voiceResponseEnabledRef.current) {
                    playbackRef.current?.enqueuePcm24k(base64Pcm24k);
                  }
                },
                onError: (ttsErr) => {
                  if (!ttsController.signal.aborted) {
                    setVoiceError(ttsErr);
                  }
                },
              })
              .finally(() => {
                if (ttsAbortRef.current === ttsController) {
                  ttsAbortRef.current = null;
                }
                setIsSynthesizingSpeech(false);
              });
          }
        },
        onError: (errMsg) => {
          setIsStreaming(false);
          abortRef.current = null;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    isStreaming: false,
                    error: errMsg,
                  }
                : m
            )
          );
        },
      });
    },
    [activeIdentity.id, activePropertyId, isListening, isStreaming, reasoningMode, selectedAgentId]
  );

  const handleSend = useCallback(
    (overrideText?: string) => {
      const target = typeof overrideText === 'string' ? overrideText : promptInput;
      void sendTextTurn(target);
    },
    [promptInput, sendTextTurn]
  );

  const handleStopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    setIsStreaming(false);
    setIsSynthesizingSpeech(false);
    setMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
  }, []);

  const handleRetryMessage = useCallback(
    (failedAssistantId: string) => {
      const idx = messagesRef.current.findIndex((m) => m.id === failedAssistantId);
      if (idx <= 0) return;
      // Find preceding user message
      let userIdx = idx - 1;
      while (userIdx >= 0 && messagesRef.current[userIdx].role !== 'user') {
        userIdx--;
      }
      if (userIdx < 0) return;
      const targetUserMsg = messagesRef.current[userIdx];
      const trimmedHistory = messagesRef.current.slice(0, userIdx);
      void sendTextTurn(
        targetUserMsg.content,
        trimmedHistory,
        targetUserMsg.attachments ?? [],
        targetUserMsg.requestedReportFormat ?? null
      );
    },
    [sendTextTurn]
  );

  // Voice Control Handlers
  const handleToggleListening = useCallback(async () => {
    const voice = voiceRef.current;
    const playback = playbackRef.current;
    if (!voice || !playback) return;

    setVoiceError(null);

    if (isListening) {
      voice.stopListening();
      setIsListening(false);
      setIsProcessingVoice(false);
      setMicLevel(0);
      activeVoiceUserMsgIdRef.current = null;
      activeVoiceAssistantMsgIdRef.current = null;
      return;
    }

    setIsStoppedExplicit(false);
    setIsPaused(false);
    setIsProcessingVoice(true);

    const historySummary = messagesRef.current
      .slice(-8)
      .filter((m) => !m.error && m.content.trim())
      .map((m) => `${m.role === 'user' ? 'Operator' : 'HBA AI'}: ${m.content}`)
      .join('\n');

    await voice.startListening({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      historySummary,
      webSearchEnabled: webSearchEnabledRef.current,
      playback,
      callbacks: {
        onReady: (initialCitations) => {
          setIsListening(true);
          setIsProcessingVoice(false);
          if (initialCitations.length > 0) {
            setActiveCitations(initialCitations);
            setSelectedCitation(initialCitations[0]);
          }
        },
        onInputTranscript: (textChunk) => {
          // If AI was speaking and user started talking, reset assistant active turn cleanly
          activeVoiceAssistantMsgIdRef.current = null;
          setIsProcessingVoice(true);
          if (!activeVoiceUserMsgIdRef.current) {
            const id = makeId('voice-user');
            activeVoiceUserMsgIdRef.current = id;
            pendingVoiceCitationsRef.current = null;
            pendingVoiceWebSourcesRef.current = null;
            setMessages((prev) => [
              ...prev,
              {
                id,
                role: 'user',
                modality: 'voice',
                content: textChunk,
                timestamp: formatTime(),
              },
            ]);
          } else {
            const targetId = activeVoiceUserMsgIdRef.current;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId ? { ...m, content: m.content + textChunk } : m
              )
            );
          }
        },
        onOutputTranscript: (textChunk) => {
          activeVoiceUserMsgIdRef.current = null;
          setIsProcessingVoice(false);
          if (!activeVoiceAssistantMsgIdRef.current) {
            const id = makeId('voice-ai');
            activeVoiceAssistantMsgIdRef.current = id;
            const queuedCitations = pendingVoiceCitationsRef.current;
            const queuedWeb = pendingVoiceWebSourcesRef.current;
            pendingVoiceCitationsRef.current = null;
            pendingVoiceWebSourcesRef.current = null;

            setMessages((prev) => [
              ...prev,
              {
                id,
                role: 'assistant',
                modality: 'voice',
                content: textChunk,
                timestamp: formatTime(),
                isStreaming: true,
                classification: 'Combined Answer',
                ...(queuedCitations ? { citations: queuedCitations } : {}),
                ...(queuedWeb
                  ? {
                      webSources: queuedWeb.webSources,
                      webSearchQueries: queuedWeb.webSearchQueries,
                    }
                  : {}),
              },
            ]);
          } else {
            const targetId = activeVoiceAssistantMsgIdRef.current;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId ? { ...m, content: m.content + textChunk } : m
              )
            );
          }
        },
        onTurnComplete: () => {
          setIsProcessingVoice(false);
          const targetId = activeVoiceAssistantMsgIdRef.current;
          if (targetId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, isStreaming: false } : m))
            );
          }
          activeVoiceUserMsgIdRef.current = null;
          activeVoiceAssistantMsgIdRef.current = null;
          pendingVoiceCitationsRef.current = null;
          pendingVoiceWebSourcesRef.current = null;
        },
        onInterrupted: () => {
          setIsProcessingVoice(false);
          const targetId = activeVoiceAssistantMsgIdRef.current;
          if (targetId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId
                  ? { ...m, isStreaming: false, isInterrupted: true }
                  : m
              )
            );
          }
          activeVoiceAssistantMsgIdRef.current = null;
        },
        onCitations: (citations) => {
          setActiveCitations(citations);
          if (citations.length > 0) {
            setSelectedCitation(citations[0]);
            setActiveClassification('Combined Answer');
          }
          const targetId = activeVoiceAssistantMsgIdRef.current;
          if (targetId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, citations } : m))
            );
          } else {
            pendingVoiceCitationsRef.current = citations;
          }
        },
        onWebSources: (webSources, webSearchQueries) => {
          setActiveWebSources(webSources);
          setActiveWebQueries(webSearchQueries);
          if (webSources.length > 0) {
            setActiveClassification('Combined Answer');
          }
          const targetId = activeVoiceAssistantMsgIdRef.current;
          if (targetId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId ? { ...m, webSources, webSearchQueries } : m
              )
            );
          } else {
            pendingVoiceWebSourcesRef.current = { webSources, webSearchQueries };
          }
        },
        onMicLevel: (level) => {
          setMicLevel(level);
        },
        onError: (msg) => {
          setVoiceError(msg);
          setIsListening(false);
          setIsProcessingVoice(false);
          setMicLevel(0);
        },
        onClosed: () => {
          setIsListening(false);
          setIsProcessingVoice(false);
          setMicLevel(0);
        },
      },
    });
  }, [activeIdentity.id, activePropertyId, isListening]);

  const handlePauseAudio = useCallback(() => {
    void playbackRef.current?.pause();
    setIsPaused(true);
  }, []);

  const handleResumeAudio = useCallback(() => {
    void playbackRef.current?.resume();
    setIsPaused(false);
  }, []);

  const handleStopAudio = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    setIsSynthesizingSpeech(false);
    setVoiceError(null);
    playbackRef.current?.stop();
    setIsPaused(false);
    setIsSpeaking(false);
    setIsStoppedExplicit(true);
    if (isListening) {
      voiceRef.current?.stopListening();
      setIsListening(false);
      setIsProcessingVoice(false);
      setMicLevel(0);
    }
    // Note: transcript messages are deliberately preserved!
  }, [isListening]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    localPersistence.savePrefs({ isMuted: nextMuted });
    playbackRef.current?.setMuted(nextMuted);
  }, [isMuted]);

  const handleVolumeChange = useCallback(
    (nextVolume: number) => {
      setVolume(nextVolume);
      localPersistence.savePrefs({ volume: nextVolume });
      playbackRef.current?.setVolume(nextVolume);
      if (nextVolume > 0 && isMuted) {
        setIsMuted(false);
        localPersistence.savePrefs({ isMuted: false });
        playbackRef.current?.setMuted(false);
      }
    },
    [isMuted]
  );

  const handleToggleVoiceResponse = useCallback(() => {
    const next = !voiceResponseEnabled;
    setVoiceResponseEnabled(next);
    voiceResponseEnabledRef.current = next;
    voiceRef.current?.setVoiceResponseEnabled(next);
    if (!next) {
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;
      setIsSynthesizingSpeech(false);
      playbackRef.current?.stop();
      setIsSpeaking(false);
      setIsPaused(false);
    } else {
      void playbackRef.current?.warmup();
    }
  }, [voiceResponseEnabled]);

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-studio-canvas text-studio-ink">
      <AppUpdateBanner />
      <OfflineIndicator />
      <HbaHeader
        activeView={activeView}
        selectedAgentId={selectedAgentId}
        canGoBack={historyIndex > 0}
        canGoForward={historyIndex < viewHistory.length - 1}
        onGoBack={handleHistoryBack}
        onGoForward={handleHistoryForward}
        voiceResponseEnabled={voiceResponseEnabled}
        navCollapsed={navCollapsed}
        onToggleNavCollapsed={handleToggleNavCollapsed}
        onOpenNavDrawer={() => setMobileNavOpen(true)}
        onOpenSourcesDrawer={() => setMobileSourcesOpen(true)}
        sourcesCount={activeCitations.length + activeWebSources.length}
      />

      <div className="flex flex-1 w-full min-w-0 min-h-0 overflow-hidden">
        <NavRail
          activeView={activeView}
          onSelectView={(nextView) => navigateToView(nextView)}
          selectedAgentId={selectedAgentId}
          onSelectAgent={setSelectedAgentId}
          reasoningMode={reasoningMode}
          onSelectReasoningMode={setReasoningMode}
          webSearchEnabled={webSearchEnabled}
          onToggleWebSearch={handleToggleWebSearch}
          onSelectStarterPrompt={(prompt) => {
            navigateToView('assistant');
            void sendTextTurn(prompt);
          }}
          onNewConversation={handleNewConversation}
          collapsed={navCollapsed}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden bg-studio-canvas">
          {!authReady ? (
            <div className="flex-1 flex items-center justify-center p-6 bg-studio-canvas">
              <StudioLoadingState
                title="Restoring your signed-in session…"
                detail="Connecting to HBA Hub & cloud workspace"
              />
            </div>
          ) : !firebaseUser && activeView !== 'status' ? (
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 flex items-center justify-center bg-studio-canvas">
              <StudioCard className="w-full max-w-lg" padding="lg">
                <div className="space-y-5">
                  <div className="flex items-start gap-3.5">
                    <div className="w-11 h-11 rounded-lg bg-studio-accent text-white flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div>
                      <h1 className="text-lg font-bold text-studio-ink">
                        Sign in to HBA Hub
                      </h1>
                      <p className="text-xs text-studio-ink-secondary mt-1 leading-relaxed">
                        HBA Hub operates exclusively on live daily reports (07:00, 12:00 &amp;
                        16:00 Gmail deliveries with automatic +15m Briefing updates &amp; Google
                        Drive), your Google Drive Knowledge Library, and authorized staff accounts.
                      </p>
                    </div>
                  </div>

                  {authError && <StudioErrorBanner message={authError} />}

                  <div className="flex flex-col gap-2.5 pt-1">
                    <GoogleSignInButton
                      onClick={() => void signInWithGoogle()}
                      disabled={authBusy}
                      label={
                        authBusy
                          ? 'Signing in…'
                          : 'Sign in with Google (Gmail & Drive)'
                      }
                    />
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void signInBasicGoogle()}
                      className="w-full h-9 px-3.5 rounded-md border border-studio-border bg-studio-muted/60 hover:bg-studio-muted text-studio-ink text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      Basic Google Sign-In (Profile Only)
                    </button>
                  </div>

                  <div className="pt-3 border-t border-studio-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-muted">
                    <span>
                      Need access? Ask an HBA Administrator to add your email in Settings → User
                      Setup.
                    </span>
                    <button
                      type="button"
                      onClick={() => navigateToView('status')}
                      className="font-semibold text-studio-accent-ink hover:underline"
                    >
                      View System Status
                    </button>
                  </div>
                </div>
              </StudioCard>
            </div>
          ) : (
            <>
              {activeView === 'dashboard' && (
                <HubDashboardView
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'history' && (
                <HubHistoryView
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {(activeView === 'today' ||
                activeView === 'enquiries' ||
                activeView === 'guests' ||
                activeView === 'tasks' ||
                activeView === 'automations') && (
                <HubViewHost
                  view={activeView}
                  selection={hubSelection}
                  onUpdateSelection={handleUpdateHubSelection}
                  onNavigateView={navigateToView}
                />
              )}

              {activeView === 'assistant' && (
                <ConversationView
                  messages={messages}
                  promptInput={promptInput}
                  isStreaming={isStreaming}
                  selectedAgentId={selectedAgentId}
                  onSelectAgent={setSelectedAgentId}
                  webSearchEnabled={webSearchEnabled}
                  onToggleWebSearch={() => handleToggleWebSearch()}
                  audioState={audioState}
                  isListening={isListening}
                  isSpeaking={isSpeaking}
                  isPaused={isPaused}
                  isMuted={isMuted}
                  volume={volume}
                  micLevel={micLevel}
                  voiceResponseEnabled={voiceResponseEnabled}
                  voiceConnectionStatus={connectionState.voiceService}
                  voiceError={voiceError}
                  onPromptChange={setPromptInput}
                  onSend={handleSend}
                  onStopGeneration={handleStopGeneration}
                  onRetryMessage={handleRetryMessage}
                  onSelectCitation={handleSelectCitation}
                  onToggleListening={() => void handleToggleListening()}
                  onPauseAudio={handlePauseAudio}
                  onResumeAudio={handleResumeAudio}
                  onStopAudio={handleStopAudio}
                  onToggleMute={handleToggleMute}
                  onVolumeChange={handleVolumeChange}
                  onToggleVoiceResponse={handleToggleVoiceResponse}
                  pendingAttachments={pendingAttachments}
                  isUploadingFiles={isUploadingFiles}
                  attachmentError={attachmentError}
                  onAttachFiles={(files) => void handleAttachFiles(files)}
                  onRemoveAttachment={handleRemoveAttachment}
                  onClearAttachmentError={() => setAttachmentError(null)}
                  reportOutputMode={reportOutputMode}
                  onSelectReportOutputMode={setReportOutputMode}
                  onDownloadReport={handleDownloadReport}
                  onExportMessageReport={handleExportMessageReport}
                  onDownloadAttachment={handleDownloadAttachment}
                  onOpenKnowledgeLibrary={() => navigateToView('knowledge')}
                />
              )}

              {activeView === 'workspace' && (
                <WorkspaceInboxDriveView
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'knowledge' && <KnowledgeLibrary />}

              {activeView === 'reports' && (
                <HubReportsCombinedView
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'surveys' && (
                <SurveyResultsView
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'communications' && (
                <StaffCommunicationsMirrorView
                  scope="office"
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'maintenance' && (
                <StaffCommunicationsMirrorView
                  scope="maintenance"
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'park-map' && <ParkPlanningMapView />}

              {activeView === 'notes' && <NotesWorkspaceView />}

              {activeView === 'bscp-navigator' && (
                <StaffCommunicationsMirrorView
                  scope="full-app"
                  onNavigateView={(nextView) => navigateToView(nextView)}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {(activeView === 'marketing' || activeView === 'mapping') && (
                <HubModulePlaceholder
                  moduleType={activeView}
                  onAskAssistant={(prompt) => {
                    navigateToView('assistant');
                    void sendTextTurn(prompt);
                  }}
                />
              )}

              {activeView === 'capture' && <HbaCaptureView />}

              {activeView === 'budget-recommendations' && <BudgetRecommendationsView />}
              {activeView === 'status' && <AccessAndStatusView />}
            </>
          )}
        </main>

        {activeView === 'assistant' && (
          <SourcesPanel
            selectedAgentId={selectedAgentId}
            activeClassification={activeClassification}
            activeOperationalModules={activeOperationalModules}
            activeCitations={activeCitations}
            selectedCitation={selectedCitation}
            onSelectCitation={handleSelectCitation}
            activeWebSources={activeWebSources}
            activeWebQueries={activeWebQueries}
            webSearchEnabled={webSearchEnabled}
            mobileOpen={mobileSourcesOpen}
            onCloseMobile={() => setMobileSourcesOpen(false)}
            onOpenKnowledgeLibrary={() => navigateToView('knowledge')}
          />
        )}
        <AiWorkingGauge
          isWorking={isUpdatingOperational || autoBriefingSyncing || isStreaming}
          taskLabel={
            autoBriefingSyncing
              ? 'Pulling emailed Daily Reports & Staying List.pdf…'
              : isUpdatingOperational
              ? 'Updating operational metrics & rebuilding AI briefing…'
              : isStreaming
              ? 'HBA AI Assistant generating response…'
              : 'Processing AI request…'
          }
        />
      </div>
    </div>
  );
};
