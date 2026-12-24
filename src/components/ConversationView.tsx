import React from 'react';
import type {
  AssistantAgentId,
  AssistantReportOutputMode,
  AudioState,
  ChatAttachmentRef,
  ChatMessage,
  CitationReference,
  ConnectionStatus,
  GeneratedChatReport,
  ReportExportFormat,
} from '../types/hba';
import { MessageList } from './MessageList';
import { PromptComposer } from './PromptComposer';
import { VoiceControlBar } from './VoiceControlBar';

interface ConversationViewProps {
  messages: ChatMessage[];
  promptInput: string;
  isStreaming: boolean;
  selectedAgentId: AssistantAgentId;
  onSelectAgent: (agentId: AssistantAgentId) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  audioState: AudioState;
  isListening: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  isMuted: boolean;
  volume: number;
  micLevel: number;
  voiceResponseEnabled: boolean;
  voiceConnectionStatus: ConnectionStatus;
  voiceError: string | null;
  onPromptChange: (val: string) => void;
  onSend: (overrideText?: string) => void;
  onStopGeneration: () => void;
  onRetryMessage: (messageId: string) => void;
  onSelectCitation: (citation: CitationReference) => void;
  onToggleListening: () => void;
  onPauseAudio: () => void;
  onResumeAudio: () => void;
  onStopAudio: () => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
  onToggleVoiceResponse: () => void;
  pendingAttachments: ChatAttachmentRef[];
  isUploadingFiles: boolean;
  attachmentError: string | null;
  onAttachFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (sourceId: string) => void;
  onClearAttachmentError: () => void;
  reportOutputMode: AssistantReportOutputMode;
  onSelectReportOutputMode: (mode: AssistantReportOutputMode) => void;
  onDownloadReport: (report: GeneratedChatReport, format: ReportExportFormat) => Promise<void>;
  onExportMessageReport: (
    message: ChatMessage,
    format: ReportExportFormat,
    mode: 'instant' | 'ai_full'
  ) => Promise<void>;
  onDownloadAttachment: (attachment: ChatAttachmentRef) => Promise<void>;
  onOpenKnowledgeLibrary: () => void;
}

export const ConversationView: React.FC<ConversationViewProps> = ({
  messages,
  promptInput,
  isStreaming,
  selectedAgentId,
  onSelectAgent,
  webSearchEnabled,
  onToggleWebSearch,
  audioState,
  isListening,
  isSpeaking,
  isPaused,
  isMuted,
  volume,
  micLevel,
  voiceResponseEnabled,
  voiceConnectionStatus,
  voiceError,
  onPromptChange,
  onSend,
  onStopGeneration,
  onRetryMessage,
  onSelectCitation,
  onToggleListening,
  onPauseAudio,
  onResumeAudio,
  onStopAudio,
  onToggleMute,
  onVolumeChange,
  onToggleVoiceResponse,
  pendingAttachments,
  isUploadingFiles,
  attachmentError,
  onAttachFiles,
  onRemoveAttachment,
  onClearAttachmentError,
  reportOutputMode,
  onSelectReportOutputMode,
  onDownloadReport,
  onExportMessageReport,
  onDownloadAttachment,
  onOpenKnowledgeLibrary,
}) => {
  return (
    <div className="flex flex-col flex-1 min-w-0 h-full bg-studio-canvas">
      <VoiceControlBar
        audioState={audioState}
        isListening={isListening}
        isSpeaking={isSpeaking}
        isPaused={isPaused}
        isMuted={isMuted}
        volume={volume}
        micLevel={micLevel}
        voiceResponseEnabled={voiceResponseEnabled}
        voiceConnectionStatus={voiceConnectionStatus}
        voiceError={voiceError}
        onToggleListening={onToggleListening}
        onPauseAudio={onPauseAudio}
        onResumeAudio={onResumeAudio}
        onStopAudio={onStopAudio}
        onToggleMute={onToggleMute}
        onVolumeChange={onVolumeChange}
        onToggleVoiceResponse={onToggleVoiceResponse}
      />

      <MessageList
        messages={messages}
        isStreaming={isStreaming}
        onSelectCitation={onSelectCitation}
        onRetryMessage={onRetryMessage}
        onSendStarterPrompt={(p) => onSend(p)}
        onDownloadReport={onDownloadReport}
        onExportMessageReport={onExportMessageReport}
        onDownloadAttachment={onDownloadAttachment}
        onOpenKnowledgeLibrary={onOpenKnowledgeLibrary}
      />

      <PromptComposer
        value={promptInput}
        onChange={onPromptChange}
        onSend={() => onSend()}
        onStopGeneration={onStopGeneration}
        isStreaming={isStreaming}
        selectedAgentId={selectedAgentId}
        onSelectAgent={onSelectAgent}
        webSearchEnabled={webSearchEnabled}
        onToggleWebSearch={onToggleWebSearch}
        pendingAttachments={pendingAttachments}
        isUploadingFiles={isUploadingFiles}
        attachmentError={attachmentError}
        onAttachFiles={onAttachFiles}
        onRemoveAttachment={onRemoveAttachment}
        onClearAttachmentError={onClearAttachmentError}
        onOpenKnowledgeLibrary={onOpenKnowledgeLibrary}
        reportOutputMode={reportOutputMode}
        onSelectReportOutputMode={onSelectReportOutputMode}
      />
    </div>
  );
};
