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
      className={`bg-white border-t px-3 sm:px-6 py-3 shrink-0 transition-colors ${
        isDragOver ? 'border-[#2F3B69] bg-[#F4F5FA]' : 'border-[#D9DDEC]'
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
          <div className="rounded border border-dashed border-[#2F3B69] bg-[#ECEDF7] px-3 py-2 text-xs font-semibold text-[#1B2340] flex items-center justify-between">
            <span>Drop files here to attach to chat &amp; auto-save into Knowledge Library</span>
            <span className="text-[11px] font-normal text-[#434E72]">
              PDF, Word, Excel, CSV, Text, Images
            </span>
          </div>
        )}

        {attachmentError && (
          <div
            role="alert"
            className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{attachmentError}</span>
            </div>
            <button
              type="button"
              onClick={onClearAttachmentError}
              aria-label="Dismiss attachment error"
              className="text-[#B91C1C] hover:text-[#7F1D1D] p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {(pendingAttachments.length > 0 || isUploadingFiles) && (
          <div className="rounded border border-[#D9DDEC] bg-[#F8F9FC] px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#434E72]">
              <div className="flex items-center gap-1.5 font-semibold text-[#1B2340]">
                <BookCheck className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  Reference files attached ({pendingAttachments.length}) · Auto-saved to Knowledge Library
                </span>
              </div>
              {onOpenKnowledgeLibrary && pendingAttachments.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenKnowledgeLibrary}
                  className="text-[11px] font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
                >
                  View in Knowledge Library
                </button>
              )}
            </div>

            {isUploadingFiles && (
              <div className="flex items-center gap-2 text-xs text-[#2F3B69] py-0.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                <span>Extracting reference data &amp; saving to Knowledge Library…</span>
              </div>
            )}

            {pendingAttachments.length > 0 && (
              <ul className="divide-y divide-[#E5E8F3]">
                {pendingAttachments.map((att) => (
                  <li
                    key={att.sourceId}
                    className="py-1 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-[#1B2340]">
                      <span className="font-semibold truncate max-w-[240px] sm:max-w-[340px]">
                        {att.fileName}
                      </span>
                      <span className="text-[#5E698E]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-[#5E698E] tabular-nums">
                        {formatBytes(att.sizeBytes)}
                      </span>
                      <span className="text-[#5E698E]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-[#15803D]">
                        [{att.citationId}] Saved ({att.approvalStatus})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.sourceId)}
                      title="Remove from this message (remains saved in Knowledge Library)"
                      aria-label={`Remove ${att.fileName} from message`}
                      className="p-1 rounded text-[#5E698E] hover:text-[#B91C1C] hover:bg-[#EEF0F7] shrink-0 transition-colors"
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
              className="w-full resize-none rounded border border-[#C2C8DF] bg-[#F8F9FC] focus:bg-white px-3 py-2 text-sm text-[#1B2340] placeholder-[#5E698E] leading-snug"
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
                className="h-9 px-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                {isUploadingFiles ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69] shrink-0" aria-hidden="true" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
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
                      ? 'bg-[#ECEDF7] border-[#2F3B69] text-[#1B2340]'
                      : 'bg-[#F8F9FC] border-[#C2C8DF] text-[#434E72] hover:bg-[#ECEDF7] hover:text-[#1B2340]'
                  }`}
                >
                  {reportOutputMode === 'xlsx' || reportOutputMode === 'csv' ? (
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
                  )}
                  <span>{activeReportOption.shortLabel}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#5E698E] shrink-0" aria-hidden="true" />
                </button>

                {reportPickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Choose report output format"
                    className="absolute left-0 bottom-11 z-40 w-[320px] max-w-[92vw] rounded-md border border-[#C2C8DF] bg-white shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-2 bg-[#F8F9FC] border-b border-[#E5E8F3] flex items-center justify-between">
                      <span className="text-[11px] font-bold text-[#1B2340]">
                        Report &amp; Document Output
                      </span>
                      <span className="text-[10px] font-medium text-[#5E698E]">
                        Ex-GST Standard
                      </span>
                    </div>
                    <div className="divide-y divide-[#EEF0F7]">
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
                              isSelected ? 'bg-[#ECEDF7]' : 'hover:bg-[#F8F9FC]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-[#1B2340]">{opt.title}</div>
                              <p className="mt-0.5 text-[11px] text-[#434E72] leading-snug">
                                {opt.description}
                              </p>
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[#2F3B69] shrink-0 mt-0.5" aria-hidden="true" />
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
                  className="h-9 px-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] disabled:opacity-60 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
                  <span>{activeAgent.shortName}</span>
                  <span className="font-mono text-[11px] font-bold text-[#2F3B69] tabular-nums">
                    {activeAgent.costTier}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#5E698E] shrink-0" aria-hidden="true" />
                </button>

                {pickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Choose AI agent ordered from cheapest to most expensive"
                    className="absolute right-0 bottom-11 z-40 w-[330px] sm:w-[370px] max-w-[92vw] rounded-md border border-[#C2C8DF] bg-white shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-2 bg-[#F8F9FC] border-b border-[#E5E8F3] flex items-center justify-between">
                      <span className="text-[11px] font-bold text-[#1B2340]">
                        Select AI Agent
                      </span>
                      <span className="text-[10px] font-medium text-[#5E698E]">
                        Cheapest ($) → Most expensive ($$$$$$)
                      </span>
                    </div>
                    <div className="max-h-[340px] overflow-y-auto divide-y divide-[#EEF0F7]">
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
                              isSelected ? 'bg-[#ECEDF7]' : 'hover:bg-[#F8F9FC]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-[#1B2340]">
                                  {agent.rank}. {agent.name}
                                </span>
                                {agent.recommended && (
                                  <span className="text-[10px] font-semibold text-[#15803D]">
                                    Default
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-[#434E72] leading-snug">
                                {agent.description}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[#5E698E]">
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
                                    ? 'text-[#15803D]'
                                    : agent.rank <= 4
                                    ? 'text-[#2F3B69]'
                                    : 'text-[#B45309]'
                                }`}
                              >
                                {agent.costTier}
                              </span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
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
                    ? 'bg-[#ECEDF7] border-[#BFC6E3] text-[#2F3B69] font-semibold'
                    : 'bg-[#F8F9FC] border-[#D9DDEC] text-[#5E698E] hover:text-[#1B2340]'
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
                      ? 'bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF]'
                      : 'bg-[#EEF0F7] text-[#7A84A8] border border-[#D9DDEC] cursor-not-allowed'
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

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5E698E]">
          <span>
            Agent: <strong className="text-[#1B2340]">{activeAgent.name}</strong> ({activeAgent.costTier}) · Attached files auto-save to Knowledge Library
          </span>
          <span>
            Reports: Word (.docx) · Excel (.xlsx) · CSV (.csv) · All Financials Ex-GST
          </span>
        </div>
      </div>
    </div>
  );
};
