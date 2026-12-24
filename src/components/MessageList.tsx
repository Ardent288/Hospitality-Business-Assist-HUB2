import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookCheck,
  Bot,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Mic,
  Paperclip,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { HBA_BRAND, HBA_STARTER_PROMPTS } from '../theme/hbaTheme';
import type {
  ChatAttachmentRef,
  ChatMessage,
  CitationReference,
  GeneratedChatReport,
  ReportExportFormat,
} from '../types/hba';
import { HbaBrandMark } from './HbaBrandMark';

interface MessageListProps {
  messages: ChatMessage[];
  isStreaming: boolean;
  onSelectCitation: (citation: CitationReference) => void;
  onRetryMessage: (messageId: string) => void;
  onSendStarterPrompt: (prompt: string) => void;
  onDownloadReport: (report: GeneratedChatReport, format: ReportExportFormat) => Promise<void>;
  onExportMessageReport: (
    message: ChatMessage,
    format: ReportExportFormat,
    mode: 'instant' | 'ai_full'
  ) => Promise<void>;
  onDownloadAttachment?: (attachment: ChatAttachmentRef) => Promise<void>;
  onOpenKnowledgeLibrary?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Lightweight, XSS-safe structured text & Markdown table renderer for HBA operational responses.
 * Renders headings, bullet lists, bold inline segments, and Markdown pipe tables using React nodes only.
 */
function renderStructuredLines(text: string): React.ReactNode {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const renderInline = (line: string, keyPrefix: string) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-studio-ink">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
    });
  };

  const flushList = (keyIdx: number) => {
    if (listItems.length === 0) return;
    elements.push(
      <ul key={`ul-${keyIdx}`} className="list-disc pl-5 space-y-1 my-1.5 text-sm text-studio-ink">
        {listItems.map((item, i) => (
          <li key={`li-${keyIdx}-${i}`}>{renderInline(item, `li-${keyIdx}-${i}`)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  let idx = 0;
  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    // Render Markdown Pipe Tables cleanly with tabular numerals
    if (
      trimmed.startsWith('|') &&
      trimmed.endsWith('|') &&
      idx + 1 < lines.length &&
      /^\|[\s:|-]+\|$/.test(lines[idx + 1].trim())
    ) {
      flushList(idx);
      const parseCells = (rowStr: string) =>
        rowStr
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(trimmed);
      const bodyRows: string[][] = [];
      const tableStart = idx;
      idx += 2;
      while (idx < lines.length) {
        const rTrim = lines[idx].trim();
        if (!rTrim.startsWith('|')) break;
        if (!/^\|[\s:|-]+\|$/.test(rTrim)) {
          bodyRows.push(parseCells(rTrim));
        }
        idx++;
      }

      elements.push(
        <div
          key={`tbl-${tableStart}`}
          className="my-2.5 overflow-x-auto rounded border border-studio-border"
        >
          <table className="w-full text-xs text-left border-collapse tabular-nums">
            <thead className="bg-studio-canvas text-studio-ink border-b border-studio-border">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={`th-${tableStart}-${hIdx}`}
                    className="px-2.5 py-2 font-semibold whitespace-nowrap"
                  >
                    {renderInline(h, `th-${tableStart}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-studio-border bg-studio-surface">
              {bodyRows.map((row, rIdx) => (
                <tr key={`tr-${tableStart}-${rIdx}`} className="hover:bg-studio-surface-hover">
                  {headers.map((_, cIdx) => (
                    <td
                      key={`td-${tableStart}-${rIdx}-${cIdx}`}
                      className="px-2.5 py-1.5 text-studio-ink align-top"
                    >
                      {renderInline(row[cIdx] ?? '', `td-${tableStart}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      listItems.push(trimmed.replace(/^[-*]\s+/, ''));
      idx++;
      continue;
    }

    flushList(idx);

    if (!trimmed) {
      elements.push(<div key={`sp-${idx}`} className="h-2" />);
      idx++;
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      const heading = trimmed.replace(/^#{1,3}\s+/, '');
      elements.push(
        <h4 key={`h-${idx}`} className="text-sm font-bold text-studio-ink mt-2.5 mb-1">
          {heading}
        </h4>
      );
      idx++;
      continue;
    }

    if (/^(Situation|What matters|Recommended next step|Sources):?$/i.test(trimmed)) {
      elements.push(
        <h4 key={`sec-${idx}`} className="text-xs font-bold text-studio-accent-ink mt-3 mb-1">
          {trimmed.replace(/:$/, '')}
        </h4>
      );
      idx++;
      continue;
    }

    elements.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-studio-ink">
        {renderInline(rawLine, `p-${idx}`)}
      </p>
    );
    idx++;
  }

  flushList(lines.length + 1);
  return elements;
}

const REPORT_STARTER_PROMPTS = [
  'Produce a full Word (.docx) executive report on today’s arrivals, occupancy, tasks, and guest survey issues (Ex-GST).',
  'Create an Excel spreadsheet (.xlsx) of all guest survey scores, issues requiring action, and staff praises.',
];

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  isStreaming,
  onSelectCitation,
  onRetryMessage,
  onSendStarterPrompt,
  onDownloadReport,
  onExportMessageReport,
  onDownloadAttachment,
  onOpenKnowledgeLibrary,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [actionErrorByMsg, setActionErrorByMsg] = useState<Record<string, string>>({});

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isStreaming]);

  const runReportAction = async (msgId: string, actionKey: string, fn: () => Promise<void>) => {
    setBusyActionKey(actionKey);
    setActionErrorByMsg((prev) => {
      const next = { ...prev };
      delete next[msgId];
      return next;
    });
    try {
      await fn();
    } catch (err) {
      setActionErrorByMsg((prev) => ({
        ...prev,
        [msgId]: err instanceof Error ? err.message : 'Unable to export report.',
      }));
    } finally {
      setBusyActionKey(null);
    }
  };

  if (messages.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-8">
        <div className="max-w-2xl mx-auto">
          <div className="bg-studio-surface border border-studio-border rounded-md p-5 sm:p-6">
            <div className="flex items-center gap-3.5">
              <HbaBrandMark emblemOnly size="lg" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-studio-ink-muted">
                  {HBA_BRAND.fullName} · {HBA_BRAND.tagline}
                </div>
                <h2 className="text-base sm:text-lg font-bold text-studio-ink mt-0.5">
                  HBA Operational Assistant &amp; Report Studio
                </h2>
              </div>
            </div>
            <p className="mt-3 text-sm text-studio-ink-secondary leading-relaxed">
              Ask questions across your authorised HBA property operations, attach reference files
              (PDF, Word, Excel, CSV, images — automatically saved into the Knowledge Library), and
              produce full downloadable reports in Microsoft Word (<code>.docx</code>), Excel
              Spreadsheet (<code>.xlsx</code>), or CSV formats with all financials Ex-GST.
            </p>
            <div className="mt-4 pt-4 border-t border-studio-border space-y-3">
              <div>
                <div className="text-xs font-semibold text-studio-ink-muted mb-2">
                  Operational &amp; Hybrid Web Prompts
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {HBA_STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => onSendStarterPrompt(prompt)}
                      className="text-left px-3 py-2 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:border-studio-border-strong hover:text-studio-accent-ink text-xs font-medium text-studio-ink transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-studio-ink-muted mb-2">
                  Generate Full Word (.docx) &amp; Spreadsheet (.xlsx) Reports
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {REPORT_STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => onSendStarterPrompt(prompt)}
                      className="text-left px-3 py-2 rounded border border-studio-border-strong bg-studio-canvas hover:bg-studio-muted hover:border-studio-accent text-xs font-medium text-studio-ink transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-4"
      aria-label="Conversation transcript"
    >
      <div className="max-w-3xl mx-auto space-y-4">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const hasInternalCitations = Boolean(msg.citations && msg.citations.length > 0);
          const hasWebSources = Boolean(msg.webSources && msg.webSources.length > 0);
          const hasAttachments = Boolean(msg.attachments && msg.attachments.length > 0);
          const msgReportError = actionErrorByMsg[msg.id];

          return (
            <article
              key={msg.id}
              className={`rounded-md border p-3.5 sm:p-4 ${
                isUser
                  ? 'bg-studio-accent-tint border-studio-border-strong ml-4 sm:ml-12'
                  : 'bg-studio-surface border-studio-border mr-0 sm:mr-6'
              }`}
            >
              {/* Clean unboxed metadata header */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-muted mb-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-studio-ink">
                    {isUser ? 'Operator' : 'HBA AI'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    {msg.modality === 'voice' && (
                      <Mic className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                    )}
                    {msg.modality === 'voice' ? 'Voice transcript' : 'Text'}
                  </span>
                  {isUser && msg.requestedReportFormat && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-studio-accent-ink">
                        Requested .{msg.requestedReportFormat} report
                      </span>
                    </>
                  )}
                  {!isUser && msg.classification && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          msg.classification === 'Access Denied'
                            ? 'text-red-700 dark:text-red-400'
                            : msg.classification === 'Unsupported / Policy Gap'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-studio-accent-ink'
                        }`}
                      >
                        {msg.classification}
                      </span>
                    </>
                  )}
                  {!isUser && msg.agentName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className="inline-flex items-center gap-1 font-medium text-studio-accent-ink"
                        title={msg.agentModelId ? `Model: ${msg.agentModelId}` : undefined}
                      >
                        <Bot className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{msg.agentName}</span>
                        {msg.agentCostTier && (
                          <span className="font-mono font-bold text-[10px]">
                            ({msg.agentCostTier})
                          </span>
                        )}
                      </span>
                    </>
                  )}
                  {!isUser &&
                    msg.reasoningMode &&
                    msg.agentId !== 'deep-research' &&
                    msg.agentId !== 'deep-research-max' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{msg.reasoningMode} mode</span>
                      </>
                    )}
                  {msg.isInterrupted && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700 dark:text-amber-400 font-medium">Interrupted by speaker</span>
                    </>
                  )}
                </div>
                <time className="font-mono tabular-nums text-studio-ink-muted">{msg.timestamp}</time>
              </div>

              {/* Attached Reference Files on Operator Message */}
              {isUser && hasAttachments && msg.attachments && (
                <div className="mb-2.5 rounded border border-studio-border-strong bg-studio-surface px-3 py-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-secondary">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-studio-ink">
                      <Paperclip className="w-3 h-3 text-studio-accent-ink shrink-0" aria-hidden="true" />
                      <span className="tabular-nums">
                        Attached Reference Files ({msg.attachments.length}) · Saved to Knowledge Library
                      </span>
                    </span>
                    {onOpenKnowledgeLibrary && (
                      <button
                        type="button"
                        onClick={onOpenKnowledgeLibrary}
                        className="font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                      >
                        Open Knowledge Library
                      </button>
                    )}
                  </div>
                  <ul className="divide-y divide-studio-border">
                    {msg.attachments.map((att) => (
                      <li
                        key={`${msg.id}-${att.sourceId}`}
                        className="py-1 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-studio-ink">
                          <span className="font-medium truncate max-w-[260px]">{att.fileName}</span>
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
                            [{att.citationId}]
                          </span>
                        </div>
                        {onDownloadAttachment && (
                          <button
                            type="button"
                            onClick={() =>
                              void runReportAction(
                                msg.id,
                                `att-${att.sourceId}`,
                                () => onDownloadAttachment(att)
                              )
                            }
                            disabled={busyActionKey === `att-${att.sourceId}`}
                            className="text-[11px] font-semibold text-studio-accent-ink hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            <span>Download</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Live Autonomous Research Steps */}
              {!isUser && msg.agentSteps && msg.agentSteps.length > 0 && (
                <div className="mb-3 rounded border border-studio-border bg-studio-muted/60 px-3 py-2 text-[11px] text-studio-ink-secondary space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-studio-ink">
                    {msg.isStreaming ? (
                      <Loader2 className="w-3 h-3 animate-spin text-studio-accent-ink" aria-hidden="true" />
                    ) : (
                      <Bot className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                    )}
                    <span>
                      {msg.isStreaming ? 'Agent research & report progress' : 'Agent execution steps'}
                    </span>
                  </div>
                  <ul className="space-y-0.5 pl-4 list-disc text-studio-ink-secondary">
                    {msg.agentSteps.map((step, idx) => (
                      <li key={`${msg.id}-step-${idx}`} className="leading-snug">
                        {step}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Message Body */}
              {msg.error ? (
                <div className="rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-400 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{msg.error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRetryMessage(msg.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 dark:border-red-800/70 bg-studio-surface text-red-700 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  {msg.content ? (
                    renderStructuredLines(msg.content)
                  ) : msg.isStreaming ? (
                    <div className="text-sm text-studio-ink-muted">
                      {msg.agentId === 'deep-research' || msg.agentId === 'deep-research-max'
                        ? 'Running autonomous multi-step research...'
                        : 'Preparing operational response...'}
                    </div>
                  ) : null}
                  {msg.isStreaming && msg.content && (
                    <span className="inline-block text-xs font-medium text-studio-accent-ink pt-1">
                      Streaming response...
                    </span>
                  )}
                </div>
              )}

              {/* Generated Downloadable Report Artifact Card (.docx, .xlsx, .csv, .html) */}
              {!isUser && msg.generatedReport && (
                <div className="mt-3.5 rounded border border-studio-border-strong bg-studio-muted/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-studio-accent-ink">
                        Downloadable Operational Report Ready · All Financials Ex-GST
                      </div>
                      <h4 className="text-sm font-bold text-studio-ink mt-0.5">
                        {msg.generatedReport.title}
                      </h4>
                      {msg.generatedReport.subtitle && (
                        <div className="text-xs text-studio-ink-secondary mt-0.5">
                          {msg.generatedReport.subtitle}
                        </div>
                      )}
                    </div>
                    <div className="text-[11px] text-studio-ink-muted font-mono tabular-nums shrink-0">
                      {msg.generatedReport.sectionCount} sections · {msg.generatedReport.tableCount}{' '}
                      tables · {msg.generatedReport.rowCount} rows
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyActionKey !== null}
                      onClick={() =>
                        void runReportAction(msg.id, `dl-${msg.id}-docx`, () =>
                          onDownloadReport(msg.generatedReport!, 'docx')
                        )
                      }
                      className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {busyActionKey === `dl-${msg.id}-docx` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>Download Word (.docx)</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyActionKey !== null}
                      onClick={() =>
                        void runReportAction(msg.id, `dl-${msg.id}-xlsx`, () =>
                          onDownloadReport(msg.generatedReport!, 'xlsx')
                        )
                      }
                      className="h-8 px-3 rounded border border-emerald-600 dark:border-emerald-500 bg-studio-surface hover:bg-emerald-50 dark:hover:bg-emerald-950/50 disabled:opacity-60 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {busyActionKey === `dl-${msg.id}-xlsx` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      ) : (
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>Download Excel (.xlsx)</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyActionKey !== null}
                      onClick={() =>
                        void runReportAction(msg.id, `dl-${msg.id}-csv`, () =>
                          onDownloadReport(msg.generatedReport!, 'csv')
                        )
                      }
                      className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-60 text-studio-ink text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                      <span>Download CSV (.csv)</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyActionKey !== null}
                      onClick={() =>
                        void runReportAction(msg.id, `dl-${msg.id}-html`, () =>
                          onDownloadReport(msg.generatedReport!, 'html')
                        )
                      }
                      className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-60 text-studio-ink-secondary text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
                      <span>Printable HTML</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Read-Only Action Boundary Notice */}
              {!isUser && msg.proposedAction && (
                <div className="mt-3 p-2.5 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-300">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{msg.proposedAction.executionStatus}</span>
                  </div>
                  <p className="mt-1 text-amber-900 dark:text-amber-200">
                    HBA AI cannot modify operational records, complete tasks, or send external
                    messages. Future execution requires: {msg.proposedAction.requiredBackendFlow}
                  </p>
                </div>
              )}

              {/* Grounded Sources Section (Internal HBA Knowledge + External Web) */}
              {!isUser && (hasInternalCitations || hasWebSources) && (
                <div className="mt-3 pt-2.5 border-t border-studio-border space-y-2.5">
                  {hasInternalCitations && msg.citations && (
                    <div>
                      <div className="text-[11px] font-semibold text-studio-ink-muted flex items-center gap-1.5 mb-1.5">
                        <BookCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                        <span className="tabular-nums">
                          Knowledge &amp; Reference Sources ({msg.citations.length})
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {msg.citations.map((cit) => (
                          <li key={cit.citationId}>
                            <button
                              type="button"
                              onClick={() => onSelectCitation(cit)}
                              className="text-left text-xs text-studio-accent-ink hover:underline font-medium inline-flex items-baseline gap-1.5"
                            >
                              <span className="font-mono text-[11px] text-studio-ink-muted">
                                [{cit.citationId}]
                              </span>
                              <span>
                                {cit.title}, {cit.version}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {hasWebSources && msg.webSources && (
                    <div>
                      <div className="text-[11px] font-semibold text-studio-ink-muted flex items-center gap-1.5 mb-1.5">
                        <Globe className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                        <span className="tabular-nums">
                          External Web Sources ({msg.webSources.length})
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {msg.webSources.map((src) => (
                          <li key={src.id}>
                            <a
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-studio-accent-ink hover:underline font-medium inline-flex items-center gap-1.5 max-w-full"
                            >
                              <span className="font-mono text-[11px] text-studio-ink-muted shrink-0">
                                [{src.id}]
                              </span>
                              <span className="truncate">{src.title}</span>
                              <span className="text-[11px] text-studio-ink-muted shrink-0">
                                · {src.domain}
                              </span>
                              <ExternalLink
                                className="w-3 h-3 text-studio-ink-muted shrink-0"
                                aria-hidden="true"
                              />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* One-Click Export Bar on Every Completed Assistant Response */}
              {!isUser &&
                !msg.isStreaming &&
                !msg.error &&
                msg.content.trim().length > 0 &&
                msg.classification !== 'Access Denied' && (
                  <div className="mt-3 pt-2.5 border-t border-studio-border flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-studio-ink-muted">
                      <span className="font-medium">Export as report:</span>
                      <button
                        type="button"
                        disabled={busyActionKey !== null}
                        onClick={() =>
                          void runReportAction(msg.id, `exp-${msg.id}-docx`, () =>
                            onExportMessageReport(msg, 'docx', 'instant')
                          )
                        }
                        className="px-2 py-1 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:text-studio-ink disabled:opacity-50 font-semibold text-studio-accent-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                      >
                        {busyActionKey === `exp-${msg.id}-docx` ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <FileText className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>Word (.docx)</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyActionKey !== null}
                        onClick={() =>
                          void runReportAction(msg.id, `exp-${msg.id}-xlsx`, () =>
                            onExportMessageReport(msg, 'xlsx', 'instant')
                          )
                        }
                        className="px-2 py-1 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:text-studio-ink disabled:opacity-50 font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                      >
                        {busyActionKey === `exp-${msg.id}-xlsx` ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>Excel (.xlsx)</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyActionKey !== null}
                        onClick={() =>
                          void runReportAction(msg.id, `exp-${msg.id}-csv`, () =>
                            onExportMessageReport(msg, 'csv', 'instant')
                          )
                        }
                        className="px-2 py-1 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:text-studio-ink disabled:opacity-50 font-medium text-studio-ink-secondary inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                      >
                        {busyActionKey === `exp-${msg.id}-csv` ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>CSV (.csv)</span>
                      </button>

                      {!msg.generatedReport && (
                        <button
                          type="button"
                          disabled={busyActionKey !== null}
                          onClick={() =>
                            void runReportAction(msg.id, `exp-${msg.id}-aifull`, () =>
                              onExportMessageReport(msg, 'docx', 'ai_full')
                            )
                          }
                          title="Compile an expanded AI multi-table executive report (.docx + .xlsx + .csv) grounded in live operational data"
                          className="px-2 py-1 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 font-semibold text-studio-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                        >
                          {busyActionKey === `exp-${msg.id}-aifull` ? (
                            <Loader2 className="w-3 h-3 animate-spin text-studio-accent-ink" aria-hidden="true" />
                          ) : (
                            <Bot className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                          )}
                          <span>Compile Full AI Report</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

              {msgReportError && (
                <div className="mt-2 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-400">
                  {msgReportError}
                </div>
              )}
            </article>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
};
