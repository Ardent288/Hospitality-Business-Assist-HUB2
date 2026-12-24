import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookCheck,
  Bot,
  Check,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react';
import { ASSISTANT_AGENTS, resolveAssistantAgent } from '../config/assistantAgents';
import { useSecurityContext } from '../context/SecurityContextProvider';
import type {
  AssistantAgentId,
  AssistantReportOutputMode,
  ChatAttachmentRef,
} from '../types/hba';

const ACCEPTED_CHAT_FILE_TYPES =
  '.pdf,.doc,.docx,.rtf,.xlsx,.xls,.csv,.tsv,.txt,.md,.markdown,.json,.html,.htm,.xml,.yaml,.yml,.png,.jpg,.jpeg,.webp,.gif,.bmp';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const REPORT_OUTPUT_OPTIONS: Array<{
  id: AssistantReportOutputMode;
  shortLabel: string;
  title: string;
  description: string;
}> = [
  {
    id: 'auto',
    shortLabel: 'Output: Auto',
    title: 'Standard Chat + Auto-Detect Reports',
    description:
      'Answers in chat and automatically compiles downloadable files when you ask for a Word doc or spreadsheet.',
  },
  {
    id: 'docx',
    shortLabel: 'Report: Word (.docx)',
    title: 'Full Word Document Report (.docx)',
    description:
      'Produces a multi-section executive Microsoft Word (.docx) report with formatted tables and Ex-GST metrics.',
  },
  {
    id: 'xlsx',
    shortLabel: 'Report: Excel (.xlsx)',
    title: 'Full Excel Workbook (.xlsx)',
    description:
      'Produces a multi-worksheet Microsoft Excel (.xlsx) spreadsheet with summary KPIs and filterable data tabs.',
  },
  {
    id: 'csv',
    shortLabel: 'Report: CSV (.csv)',
    title: 'Structured CSV Data Export (.csv)',
    description:
      'Produces a clean UTF-8 CSV data export ready for external accounting or BI import.',
  },
];

interface PromptComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  onStopGeneration: () => void;
  isStreaming: boolean;
  selectedAgentId: AssistantAgentId;
  onSelectAgent: (agentId: AssistantAgentId) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  pendingAttachments: ChatAttachmentRef[];
  isUploadingFiles: boolean;
  attachmentError: string | null;
  onAttachFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (sourceId: string) => void;
  onClearAttachmentError: () => void;
  onOpenKnowledgeLibrary?: () => void;
  reportOutputMode: AssistantReportOutputMode;
  onSelectReportOutputMode: (mode: AssistantReportOutputMode) => void;
}

export const PromptComposer: React.FC<PromptComposerProps> = ({
  value,
  onChange,
  onSend,
  onStopGeneration,
  isStreaming,
  selectedAgentId,
  onSelectAgent,
  webSearchEnabled,
  onToggleWebSearch,
  pendingAttachments,
  isUploadingFiles,
  attachmentError,
  onAttachFiles,
  onRemoveAttachment,
  onClearAttachmentError,
  onOpenKnowledgeLibrary,
  reportOutputMode,
  onSelectReportOutputMode,
}) => {
  const { authorized, activeIdentity, activeProperty } = useSecurityContext();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reportPickerOpen, setReportPickerOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const reportPickerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeAgent = resolveAssistantAgent(selectedAgentId);
  const activeReportOption =
    REPORT_OUTPUT_OPTIONS.find((opt) => opt.id === reportOutputMode) ?? REPORT_OUTPUT_OPTIONS[0];
  const canSend =
    !isStreaming &&
    !isUploadingFiles &&
    (value.trim().length > 0 || pendingAttachments.length > 0);

  useEffect(() => {
    if (!pickerOpen && !reportPickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
      if (reportPickerRef.current && !reportPickerRef.current.contains(e.target as Node)) {
        setReportPickerOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickerOpen(false);
        setReportPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [pickerOpen, reportPickerOpen]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onAttachFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isStreaming && authorized) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (isStreaming || !authorized) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAttachFiles(e.dataTransfer.files);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isStreaming || !authorized) return;
    const files: File[] = [];
    for (let i = 0; i < e.clipboardData.items.length; i++) {
      const item = e.clipboardData.items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      onAttachFiles(files);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`bg-studio-surface border-t px-3 sm:px-6 py-3 shrink-0 transition-colors ${
        isDragOver ? 'border-studio-accent bg-studio-canvas' : 'border-studio-border'
      }`}
    >
      <div className="max-w-3xl mx-auto space-y-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_CHAT_FILE_TYPES}
          onChange={handleFileChange}
          className="hidden"
          aria-label="Attach reference files to chat and save to Knowledge Library"
        />

        {isDragOver && (
          <div className="rounded border border-dashed border-studio-accent bg-studio-accent-tint px-3 py-2 text-xs font-semibold text-studio-ink flex items-center justify-between">
            <span>Drop files here to attach to chat &amp; auto-save into Knowledge Library</span>
            <span className="text-[11px] font-normal text-studio-ink-secondary">
              PDF, Word, Excel, CSV, Text, Images
            </span>
          </div>
        )}

        {attachmentError && (
          <div
            role="alert"
            className="rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-400 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{attachmentError}</span>
            </div>
            <button
              type="button"
              onClick={onClearAttachmentError}
              aria-label="Dismiss attachment error"
              className="text-red-700 dark:text-red-400 hover:text-red-900 dark:hover:text-red-200 p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {(pendingAttachments.length > 0 || isUploadingFiles) && (
          <div className="rounded border border-studio-border bg-studio-muted/60 px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-secondary">
              <div className="flex items-center gap-1.5 font-semibold text-studio-ink">
                <BookCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  Reference files attached ({pendingAttachments.length}) · Auto-saved to Knowledge Library
                </span>
              </div>
              {onOpenKnowledgeLibrary && pendingAttachments.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenKnowledgeLibrary}
                  className="text-[11px] font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                >
                  View in Knowledge Library
                </button>
              )}
            </div>

            {isUploadingFiles && (
              <div className="flex items-center gap-2 text-xs text-studio-accent-ink py-0.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                <span>Extracting reference data &amp; saving to Knowledge Library…</span>
              </div>
            )}

            {pendingAttachments.length > 0 && (
              <ul className="divide-y divide-studio-border">
                {pendingAttachments.map((att) => (
                  <li
                    key={att.sourceId}
                    className="py-1 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-studio-ink">
                      <span className="font-semibold truncate max-w-[240px] sm:max-w-[340px]">
                        {att.fileName}
                      </span>
                      <span className="text-studio-ink-muted" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-studio-ink-muted tabular-nums">
                        {formatBytes(att.sizeBytes)}
                      </span>
                      <span className="text-studio-ink-muted" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        [{att.citationId}] Saved ({att.approvalStatus})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.sourceId)}
                      title="Remove from this message (remains saved in Knowledge Library)"
                      aria-label={`Remove ${att.fileName} from message`}
                      className="p-1 rounded text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 hover:bg-studio-surface-hover shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div>
            <label htmlFor="hba-prompt-input" className="sr-only">
              Ask HBA AI an operational question, attach files, or request a Word or Excel report
            </label>
            <textarea
              id="hba-prompt-input"
              rows={2}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                authorized && activeProperty
                  ? reportOutputMode !== 'auto'
                    ? `Describe the ${reportOutputMode.toUpperCase()} report to generate for ${activeProperty.name} (all financials Ex-GST)...`
                    : pendingAttachments.length > 0
                    ? `Ask ${activeAgent.shortName} about the attached file(s) or press Send to summarise...`
                    : webSearchEnabled
                    ? `Ask ${activeAgent.shortName} across ${activeProperty.name}, attach files, or ask for a Word / Excel report...`
                    : `Ask ${activeAgent.shortName} about ${activeProperty.name} (${activeIdentity.name})...`
                  : 'Ask HBA AI (current identity/property access is restricted)...'
              }
              className="w-full resize-none rounded border border-studio-border-strong bg-studio-muted/60 focus:bg-white px-3 py-2 text-sm text-studio-ink placeholder:text-studio-ink-muted leading-snug"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left controls: Attach File + Report Format Selector */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={isStreaming || isUploadingFiles || !authorized}
                onClick={() => fileInputRef.current?.click()}
                title="Attach PDF, Word (.docx), Excel (.xlsx), CSV, text, or image files — automatically saved into Knowledge Library"
                className="h-9 px-3 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-50 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                {isUploadingFiles ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-studio-accent-ink shrink-0" aria-hidden="true" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                )}
                <span>Attach File</span>
              </button>

              {/* Report Format Output Picker */}
              <div ref={reportPickerRef} className="relative">
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => setReportPickerOpen((prev) => !prev)}
                  aria-expanded={reportPickerOpen}
                  aria-haspopup="listbox"
                  title="Choose whether HBA AI should also compile a downloadable Word (.docx), Excel (.xlsx), or CSV report"
                  className={`h-9 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    reportOutputMode !== 'auto'
                      ? 'bg-studio-accent-tint border-studio-accent text-studio-ink'
                      : 'bg-studio-muted/60 border-studio-border-strong text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink'
                  }`}
                >
                  {reportOutputMode === 'xlsx' || reportOutputMode === 'csv' ? (
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                  )}
                  <span>{activeReportOption.shortLabel}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
                </button>

                {reportPickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Choose report output format"
                    className="absolute left-0 bottom-11 z-40 w-[320px] max-w-[92vw] rounded-md border border-studio-border-strong bg-studio-surface shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-2 bg-studio-muted/60 border-b border-studio-border flex items-center justify-between">
                      <span className="text-[11px] font-bold text-studio-ink">
                        Report &amp; Document Output
                      </span>
                      <span className="text-[10px] font-medium text-studio-ink-muted">
                        Ex-GST Standard
                      </span>
                    </div>
                    <div className="divide-y divide-studio-border">
                      {REPORT_OUTPUT_OPTIONS.map((opt) => {
                        const isSelected = opt.id === reportOutputMode;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              onSelectReportOutputMode(opt.id);
                              setReportPickerOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2.5 transition-colors flex items-start justify-between gap-2 ${
                              isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-studio-ink">{opt.title}</div>
                              <p className="mt-0.5 text-[11px] text-studio-ink-secondary leading-snug">
                                {opt.description}
                              </p>
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-studio-accent-ink shrink-0 mt-0.5" aria-hidden="true" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right controls: Agent Picker + Web Toggle + Send/Stop */}
            <div className="flex items-center justify-end gap-2 shrink-0 flex-wrap">
              <div ref={pickerRef} className="relative">
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => setPickerOpen((prev) => !prev)}
                  aria-expanded={pickerOpen}
                  aria-haspopup="listbox"
                  title={`Active agent: ${activeAgent.name} (${activeAgent.costTier} · ${activeAgent.costLabel})`}
                  className="h-9 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-60 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                  <span>{activeAgent.shortName}</span>
                  <span className="font-mono text-[11px] font-bold text-studio-accent-ink tabular-nums">
                    {activeAgent.costTier}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
                </button>

                {pickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Choose AI agent ordered from cheapest to most expensive"
                    className="absolute right-0 bottom-11 z-40 w-[330px] sm:w-[370px] max-w-[92vw] rounded-md border border-studio-border-strong bg-studio-surface shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-2 bg-studio-muted/60 border-b border-studio-border flex items-center justify-between">
                      <span className="text-[11px] font-bold text-studio-ink">
                        Select AI Agent
                      </span>
                      <span className="text-[10px] font-medium text-studio-ink-muted">
                        Cheapest ($) → Most expensive ($$$$$$)
                      </span>
                    </div>
                    <div className="max-h-[340px] overflow-y-auto divide-y divide-studio-border">
                      {ASSISTANT_AGENTS.map((agent) => {
                        const isSelected = agent.id === activeAgent.id;
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              onSelectAgent(agent.id);
                              setPickerOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2.5 transition-colors flex items-start justify-between gap-2.5 ${
                              isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-studio-ink">
                                  {agent.rank}. {agent.name}
                                </span>
                                {agent.recommended && (
                                  <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    Default
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-studio-ink-secondary leading-snug">
                                {agent.description}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-studio-ink-muted">
                                <span className="font-mono">{agent.modelId}</span>
                                <span aria-hidden="true">·</span>
                                <span>{agent.speedLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span>{agent.costLabel}</span>
                              </div>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0 pt-0.5">
                              <span
                                className={`font-mono text-xs font-bold tabular-nums ${
                                  agent.rank <= 2
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : agent.rank <= 4
                                    ? 'text-studio-accent-ink'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {agent.costTier}
                              </span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onToggleWebSearch}
                aria-pressed={webSearchEnabled}
                title={
                  webSearchEnabled
                    ? 'External Web search enabled alongside internal HBA data'
                    : 'Restricted to internal HBA data only'
                }
                className={`h-9 px-3 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  webSearchEnabled
                    ? 'bg-studio-accent-tint border-studio-border-strong text-studio-accent-ink font-semibold'
                    : 'bg-studio-muted/60 border-studio-border text-studio-ink-muted hover:text-studio-ink'
                }`}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{webSearchEnabled ? 'Web: On' : 'Web: Off'}</span>
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopGeneration}
                  aria-label="Stop generation"
                  className="h-9 px-4 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!canSend}
                  aria-label="Send message"
                  className={`h-9 px-4 rounded text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    canSend
                      ? 'bg-studio-accent hover:bg-studio-accent-hover text-white'
                      : 'bg-studio-muted text-studio-ink-muted border border-studio-border cursor-not-allowed'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {reportOutputMode !== 'auto'
                      ? `Generate .${reportOutputMode}`
                      : 'Send'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-muted">
          <span>
            Agent: <strong className="text-studio-ink">{activeAgent.name}</strong> ({activeAgent.costTier}) · Attached files auto-save to Knowledge Library
          </span>
          <span>
            Reports: Word (.docx) · Excel (.xlsx) · CSV (.csv) · All Financials Ex-GST
          </span>
        </div>
      </div>
    </div>
  );
};
