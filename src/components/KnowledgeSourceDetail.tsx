import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  Lock,
  Maximize2,
  RotateCcw,
  Save,
  ShieldCheck,
  Wand2,
  X,
} from 'lucide-react';
import { getKnowledgeFormatInfo, knowledgeService } from '../services/knowledgeService';
import { getApprovalTone } from '../theme/hbaTheme';
import type {
  KnowledgeApprovalStatus,
  KnowledgeReviewStatus,
  KnowledgeRevision,
  KnowledgeSource,
} from '../types/hba';
import { KnowledgeAttachmentViewer } from './KnowledgeAttachmentViewer';

interface KnowledgeSourceDetailProps {
  source: KnowledgeSource | null;
  userId: string;
  propertyId: string;
  categories: string[];
  canManage: boolean;
  onUpdateGovernance: (
    sourceId: string,
    updates: {
      approvalStatus?: KnowledgeApprovalStatus;
      groundingEligible?: boolean;
      reviewStatus?: KnowledgeReviewStatus;
    }
  ) => Promise<void>;
  onUpdateContent: (
    sourceId: string,
    updates: {
      title?: string;
      category?: string;
      authority?: string;
      version?: string;
      owner?: string;
      summary?: string;
      contentText?: string;
      changeSummary?: string;
    }
  ) => Promise<void>;
  onRollbackRevision: (sourceId: string, revisionId: string) => Promise<void>;
  onAiAssist: (
    sourceId: string,
    instruction: string,
    currentDraftText?: string
  ) => Promise<{ proposedContent: string; aiNote: string }>;
}

const APPROVAL_OPTIONS: KnowledgeApprovalStatus[] = [
  'Approved',
  'Draft',
  'Reference only',
  'Review due',
  'Superseded',
];

const REVIEW_OPTIONS: KnowledgeReviewStatus[] = [
  'Current',
  'Draft',
  'Review due',
  'Superseded',
];

const AI_PRESETS = [
  {
    label: 'Professionalise & Polish Tone',
    instruction:
      'Professionalise and polish this document content to high Australian resort operations standards with clear headings.',
  },
  {
    label: 'Expand WHS Compliance Checklist',
    instruction:
      'Expand this document to include a detailed WHS compliance checklist, emergency steps, and staff sign-off notes.',
  },
  {
    label: 'Summarise Core Procedures',
    instruction:
      'Summarise the core operating procedures into clear, bulleted action items for front desk and maintenance staff.',
  },
  {
    label: 'Structure into Standard Headings',
    instruction:
      'Format this document into structured operational headings: Purpose, Scope, Procedure, and Compliance Audit.',
  },
  {
    label: 'Convert File / OCR Data to Clean SOP',
    instruction:
      'Convert the extracted spreadsheet tables, document notes, or image OCR details into a clean, actionable standard operating procedure while keeping all numbers Ex-GST.',
  },
];

function formatRevisionTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const KnowledgeSourceDetail: React.FC<KnowledgeSourceDetailProps> = ({
  source,
  userId,
  propertyId,
  categories,
  canManage,
  onUpdateGovernance,
  onUpdateContent,
  onRollbackRevision,
  onAiAssist,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [contentViewMode, setContentViewMode] = useState<'preview' | 'text'>('preview');
  const [showFullReader, setShowFullReader] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDraftNote, setAiDraftNote] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  // Edit form state
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editAuthority, setEditAuthority] = useState('');
  const [editVersion, setEditVersion] = useState('');
  const [editOwner, setEditOwner] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editChangeSummary, setEditChangeSummary] = useState('');

  // Revision history state
  const [revisions, setRevisions] = useState<KnowledgeRevision[]>([]);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [expandedRevId, setExpandedRevId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [restoringRevId, setRestoringRevId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const lastSourceIdRef = useRef<string | null>(null);

  const loadRevisions = useCallback(async (sourceId: string) => {
    setLoadingRevisions(true);
    try {
      const list = await knowledgeService.listRevisions({
        userId,
        propertyId,
        sourceId,
      });
      setRevisions(list);
    } catch {
      setRevisions([]);
    } finally {
      setLoadingRevisions(false);
    }
  }, [userId, propertyId]);

  useEffect(() => {
    if (!source) {
      lastSourceIdRef.current = null;
      setIsEditing(false);
      setAiDraftNote(null);
      setSavedBanner(null);
      setErr(null);
      setRevisions([]);
      setExpandedRevId(null);
      setConfirmRestoreId(null);
      return;
    }

    const switchedDoc = lastSourceIdRef.current !== source.id;
    if (switchedDoc) {
      lastSourceIdRef.current = source.id;
      setEditTitle(source.title);
      setEditCategory(source.category);
      setEditAuthority(source.authority);
      setEditVersion(source.version);
      setEditOwner(source.owner);
      setEditSummary(source.summary);
      setEditContent(source.contentText ?? '');
      setEditChangeSummary('');
      setIsEditing(false);
      const fmt = getKnowledgeFormatInfo(source);
      setContentViewMode(
        source.hasOriginalFile || fmt.kind === 'spreadsheet' || fmt.kind === 'word'
          ? 'preview'
          : 'text'
      );
      setAiDraftNote(null);
      setSavedBanner(null);
      setErr(null);
      setExpandedRevId(null);
      setConfirmRestoreId(null);
    } else if (!isEditing) {
      setEditTitle(source.title);
      setEditCategory(source.category);
      setEditAuthority(source.authority);
      setEditVersion(source.version);
      setEditOwner(source.owner);
      setEditSummary(source.summary);
      setEditContent(source.contentText ?? '');
    }

    void loadRevisions(source.id);
  }, [source, isEditing, loadRevisions]);

  if (!source) {
    return (
      <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-sm text-studio-ink-muted">
        Select a Knowledge source to view, edit, inspect version history, or draft improvements with AI assistance.
      </div>
    );
  }

  const tone = getApprovalTone(source.approvalStatus, source.groundingEligible);
  const formatInfo = getKnowledgeFormatInfo(source);
  const hasOriginalAttachment = Boolean(source.hasOriginalFile);
  const hasRichPreview =
    hasOriginalAttachment ||
    formatInfo.kind === 'spreadsheet' ||
    formatInfo.kind === 'word';

  const handleDownloadOriginalFile = async () => {
    if (!hasOriginalAttachment) return;
    setErr(null);
    try {
      const fallbackExt = formatInfo.badge.toLowerCase();
      await knowledgeService.downloadAttachedFile({
        userId,
        propertyId,
        sourceId: source.id,
        fileName: source.originalFileName || `${source.id.toLowerCase()}.${fallbackExt}`,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to download attached file.');
    }
  };

  const handleApplyGovernance = async (updates: {
    approvalStatus?: KnowledgeApprovalStatus;
    groundingEligible?: boolean;
    reviewStatus?: KnowledgeReviewStatus;
  }) => {
    setErr(null);
    setSavedBanner(null);
    setSaving(true);
    try {
      await onUpdateGovernance(source.id, updates);
      await loadRevisions(source.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to update governance state.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await onUpdateContent(source.id, {
        title: editTitle,
        category: editCategory,
        authority: editAuthority,
        version: editVersion,
        owner: editOwner,
        summary: editSummary,
        contentText: editContent,
        changeSummary: editChangeSummary.trim() || undefined,
      });
      setIsEditing(false);
      setAiDraftNote(null);
      setEditChangeSummary('');
      setSavedBanner('Changes saved and new immutable revision recorded.');
      await loadRevisions(source.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to save document changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setEditTitle(source.title);
    setEditCategory(source.category);
    setEditAuthority(source.authority);
    setEditVersion(source.version);
    setEditOwner(source.owner);
    setEditSummary(source.summary);
    setEditContent(source.contentText ?? '');
    setEditChangeSummary('');
    setIsEditing(false);
    setAiDraftNote(null);
    setErr(null);
  };

  const handleConfirmRestore = async (revisionId: string) => {
    setErr(null);
    setSavedBanner(null);
    setRestoringRevId(revisionId);
    try {
      await onRollbackRevision(source.id, revisionId);
      setConfirmRestoreId(null);
      setSavedBanner(`Restored document to snapshot ${revisionId} (full history preserved).`);
      await loadRevisions(source.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to restore revision.');
    } finally {
      setRestoringRevId(null);
    }
  };

  const handleRunAiAssist = async (customInstruction?: string) => {
    const instruction = customInstruction ?? aiInstruction;
    if (!instruction.trim()) return;
    setErr(null);
    setSavedBanner(null);
    setAiLoading(true);
    try {
      const { proposedContent, aiNote } = await onAiAssist(
        source.id,
        instruction,
        isEditing ? editContent : source.contentText ?? source.summary
      );
      setEditContent(proposedContent);
      setEditChangeSummary(`AI-assisted draft: ${instruction.slice(0, 120)}`);
      setIsEditing(true);
      setAiDraftNote(aiNote);
      setShowAiModal(false);
      setAiInstruction('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'AI document assistance failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleDownloadMarkdown = () => {
    const body = [
      `# ${source.title}`,
      '',
      `- **ID:** ${source.id}`,
      `- **Category:** ${source.category}`,
      `- **Authority:** ${source.authority}`,
      `- **Property Scope:** ${source.propertyScope}`,
      `- **Version:** ${source.version}`,
      `- **Owner:** ${source.owner}`,
      `- **Approval Status:** ${source.approvalStatus}`,
      `- **Review Status:** ${source.reviewStatus}`,
      '',
      '## Summary',
      source.summary,
      '',
      '## Document Content',
      source.contentText || source.summary,
      '',
    ].join('\n');

    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${source.id.toLowerCase()}-${source.version.replace(/[^a-z0-9.-]/gi, '_')}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-studio-surface border border-studio-border rounded-md p-5 space-y-4">
      {/* Header & Mode Actions */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-studio-border pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-studio-ink-muted">
            <span className="font-mono">{source.id}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold text-studio-accent-ink">{formatInfo.badge}</span>
            <span aria-hidden="true">·</span>
            <span>{source.sourceType}</span>
          </div>
          <h3 className="mt-1 text-base font-bold text-studio-ink leading-snug">
            {source.title}
          </h3>
          <div className={`mt-1.5 text-xs font-semibold ${tone.textClass}`}>
            {tone.summary}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {hasOriginalAttachment && (
            <button
              type="button"
              onClick={() => void handleDownloadOriginalFile()}
              title={`Download original ${formatInfo.badge} file (${source.originalFileName ?? formatInfo.badge})`}
              className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{formatInfo.badge}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            title="Download document text as Markdown (.md)"
            className="h-8 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Export</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => {
                setErr(null);
                setShowAiModal(true);
              }}
              className="h-8 px-3 rounded border border-studio-border-strong bg-studio-accent-tint hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span>AI Assist</span>
            </button>
          )}

          {canManage && !isEditing && (
            <button
              type="button"
              onClick={() => {
                setSavedBanner(null);
                setErr(null);
                setIsEditing(true);
              }}
              className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Edit</span>
            </button>
          )}
        </div>
      </div>

      {savedBanner && !isEditing && (
        <div className="p-3 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>{savedBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSavedBanner(null)}
            aria-label="Dismiss saved notice"
            className="text-emerald-800 dark:text-emerald-300 hover:text-emerald-700 dark:hover:text-emerald-400"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {aiDraftNote && isEditing && (
        <div className="p-3 rounded border border-studio-border-strong bg-studio-accent-tint text-xs text-studio-ink flex items-start gap-2">
          <Wand2 className="w-4 h-4 shrink-0 mt-0.5 text-studio-accent-ink" aria-hidden="true" />
          <div>
            <div className="font-semibold">AI Draft Ready for Review (Unsaved)</div>
            <p className="text-studio-ink-secondary mt-0.5">{aiDraftNote}</p>
          </div>
        </div>
      )}

      {err && (
        <div
          className="p-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-400"
          role="alert"
        >
          {err}
        </div>
      )}

      {isEditing ? (
        <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs pt-1">
          <div className="flex items-center justify-between border-b border-studio-border pb-1.5">
            <span className="font-semibold text-studio-ink">
              Editing Document Content & Metadata
            </span>
            {source.approvalStatus === 'Approved' && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Approved policy — verify carefully before saving
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-title" className="block font-medium text-studio-ink-secondary mb-1">
                Title *
              </label>
              <input
                id="edit-title"
                required
                maxLength={200}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
              />
            </div>
            <div>
              <label htmlFor="edit-cat" className="block font-medium text-studio-ink-secondary mb-1">
                Category
              </label>
              <input
                id="edit-cat"
                list="hba-knowledge-categories-list"
                maxLength={80}
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
              />
              <datalist id="hba-knowledge-categories-list">
                {categories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="edit-auth" className="block font-medium text-studio-ink-secondary mb-1">
                Authority
              </label>
              <input
                id="edit-auth"
                maxLength={140}
                value={editAuthority}
                onChange={(e) => setEditAuthority(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
              />
            </div>
            <div>
              <label htmlFor="edit-ver" className="block font-medium text-studio-ink-secondary mb-1">
                Version
              </label>
              <input
                id="edit-ver"
                maxLength={40}
                value={editVersion}
                onChange={(e) => setEditVersion(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-studio-ink"
              />
            </div>
            <div>
              <label htmlFor="edit-owner" className="block font-medium text-studio-ink-secondary mb-1">
                Owner
              </label>
              <input
                id="edit-owner"
                maxLength={120}
                value={editOwner}
                onChange={(e) => setEditOwner(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-summary" className="block font-medium text-studio-ink-secondary mb-1">
              Summary / Scope Note
            </label>
            <input
              id="edit-summary"
              maxLength={1000}
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
            />
          </div>

          <div>
            <label htmlFor="edit-content" className="block font-medium text-studio-ink-secondary mb-1">
              Document Text Content (Markdown / Full Text)
            </label>
            <textarea
              id="edit-content"
              rows={11}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder="Enter full document text content..."
              className="w-full p-3 rounded border border-studio-border-strong bg-studio-surface font-mono text-xs text-studio-ink leading-relaxed"
            />
          </div>

          <div>
            <label htmlFor="edit-change-note" className="block font-medium text-studio-ink-secondary mb-1">
              Revision Note (recorded in Version History & Audit Log)
            </label>
            <input
              id="edit-change-note"
              maxLength={300}
              value={editChangeSummary}
              onChange={(e) => setEditChangeSummary(e.target.value)}
              placeholder="e.g. Updated after-hours gate contact and WHS sign-off step"
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
            <button
              type="button"
              disabled={saving}
              onClick={handleCancelEdit}
              className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium whitespace-nowrap"
            >
              Discard
            </button>
            <button
              type="submit"
              disabled={saving || !editTitle.trim()}
              className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* Metadata Grid */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
            <div>
              <dt className="text-studio-ink-muted">Category</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.category}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Authority</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.authority}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Property Scope</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.propertyScope}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Required Capabilities</dt>
              <dd className="font-mono text-[11px] text-studio-ink mt-0.5">
                {source.accessScope.join(', ')}
              </dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Version</dt>
              <dd className="font-mono font-medium text-studio-ink mt-0.5">{source.version}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Owner</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.owner}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Review Status</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.reviewStatus}</dd>
            </div>
            <div>
              <dt className="text-studio-ink-muted">Retrieval / Index State</dt>
              <dd className="font-medium text-studio-ink mt-0.5">{source.retrievalStatus}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-studio-ink-muted">Stable Citation Reference</dt>
              <dd className="font-mono text-[11px] text-studio-accent-ink font-medium mt-0.5">
                {source.citationId} — {source.citationLabel}
              </dd>
            </div>
          </dl>

          {/* Summary & Full Document Content Viewer */}
          <div className="pt-3 border-t border-studio-border space-y-2.5 text-xs">
            <div className="font-semibold text-studio-ink">Governance Summary</div>
            <p className="text-studio-ink-secondary leading-relaxed">{source.summary}</p>

            <div className="pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-studio-ink inline-flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    <span>
                      {hasRichPreview ? `${formatInfo.viewLabel} & Extracted Text` : 'Document Content Text'}
                    </span>
                  </span>
                  {hasRichPreview && (
                    <div className="inline-flex rounded border border-studio-border-strong bg-studio-surface p-0.5">
                      <button
                        type="button"
                        onClick={() => setContentViewMode('preview')}
                        className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                          contentViewMode === 'preview'
                            ? 'bg-studio-accent text-white'
                            : 'text-studio-ink-secondary hover:text-studio-ink'
                        }`}
                      >
                        <Eye className="w-3 h-3" aria-hidden="true" />
                        <span>{formatInfo.viewLabel}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setContentViewMode('text')}
                        className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                          contentViewMode === 'text'
                            ? 'bg-studio-accent text-white'
                            : 'text-studio-ink-secondary hover:text-studio-ink'
                        }`}
                      >
                        <FileText className="w-3 h-3" aria-hidden="true" />
                        <span>Extracted Text</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-studio-ink-muted tabular-nums">
                    {source.pageCount
                      ? `${source.pageCount} ${source.pageCount === 1 ? 'page' : 'pages'} · `
                      : ''}
                    {source.sheetCount
                      ? `${source.sheetCount} ${source.sheetCount === 1 ? 'sheet' : 'sheets'} · `
                      : ''}
                    {source.rowCount
                      ? `${source.rowCount.toLocaleString()} rows · `
                      : ''}
                    {source.contentText
                      ? `${source.contentText.length.toLocaleString()} chars`
                      : 'Summary only'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFullReader(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                  >
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    <span>Open Full View</span>
                  </button>
                </div>
              </div>

              {hasRichPreview && contentViewMode === 'preview' ? (
                <div
                  className={`rounded border border-studio-border overflow-hidden ${
                    formatInfo.kind === 'pdf' || formatInfo.kind === 'spreadsheet'
                      ? 'h-[440px]'
                      : formatInfo.kind === 'image'
                      ? 'h-[360px]'
                      : 'max-h-[380px]'
                  } flex flex-col`}
                >
                  <KnowledgeAttachmentViewer
                    source={source}
                    userId={userId}
                    propertyId={propertyId}
                    onDownloadOriginal={() => void handleDownloadOriginalFile()}
                    className="flex-1 min-h-0"
                  />
                </div>
              ) : (
                <div className="p-3.5 rounded border border-studio-border bg-studio-muted/60 text-studio-ink leading-relaxed max-h-60 overflow-y-auto whitespace-pre-wrap font-sans text-xs">
                  {source.contentText || source.summary}
                </div>
              )}
            </div>
          </div>

          {/* Governance Controls (strictly gated by knowledge.manage) */}
          <div className="pt-3 border-t border-studio-border space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-ink">
                {canManage ? (
                  <ShieldCheck className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4 text-studio-ink-muted" aria-hidden="true" />
                )}
                <span>AI Grounding & Approval Governance</span>
              </div>
            </div>

            <p className="text-[11px] text-studio-ink-secondary">
              Available Knowledge is not automatically Approved AI Knowledge. Grounding requires
              Approval Status = Approved, Review Status = Current, and Approved for AI Grounding =
              Yes.
            </p>

            {canManage ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="gov-approval-select"
                      className="block text-[11px] font-medium text-studio-ink-secondary mb-1"
                    >
                      Approval Status
                    </label>
                    <select
                      id="gov-approval-select"
                      disabled={saving}
                      value={source.approvalStatus}
                      onChange={(e) =>
                        void handleApplyGovernance({
                          approvalStatus: e.target.value as KnowledgeApprovalStatus,
                        })
                      }
                      className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                    >
                      {APPROVAL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="gov-review-select"
                      className="block text-[11px] font-medium text-studio-ink-secondary mb-1"
                    >
                      Review Status
                    </label>
                    <select
                      id="gov-review-select"
                      disabled={saving}
                      value={source.reviewStatus}
                      onChange={(e) =>
                        void handleApplyGovernance({
                          reviewStatus: e.target.value as KnowledgeReviewStatus,
                        })
                      }
                      className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                    >
                      {REVIEW_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 p-2.5 rounded border border-studio-border bg-studio-muted/60">
                  <div>
                    <div className="text-xs font-semibold text-studio-ink">
                      Approved for AI grounding
                    </div>
                    <div className="text-[11px] text-studio-ink-muted">
                      {source.approvalStatus !== 'Approved' || source.reviewStatus !== 'Current'
                        ? 'Set Approval to Approved and Review to Current before enabling grounding.'
                        : source.groundingEligible
                        ? 'Active: permitted users may receive citations from this source.'
                        : 'Disabled: source remains readable in library only.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={
                      saving ||
                      source.approvalStatus !== 'Approved' ||
                      source.reviewStatus !== 'Current'
                    }
                    onClick={() =>
                      void handleApplyGovernance({ groundingEligible: !source.groundingEligible })
                    }
                    aria-pressed={source.groundingEligible}
                    className={`h-8 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      source.groundingEligible
                        ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                        : source.approvalStatus === 'Approved' && source.reviewStatus === 'Current'
                        ? 'bg-studio-accent text-white hover:bg-studio-accent-hover'
                        : 'bg-studio-muted text-studio-ink-muted cursor-not-allowed'
                    }`}
                  >
                    {source.groundingEligible && (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{source.groundingEligible ? 'Yes (Enabled)' : 'No (Disabled)'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-xs text-studio-ink-muted">
                Read-only access: your current identity does not hold{' '}
                <span className="font-mono">knowledge.manage</span>.
              </div>
            )}
          </div>

          {/* Document Version History & Rollback */}
          <div className="pt-3 border-t border-studio-border space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-ink">
                <History className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                <span>Version History & Rollback</span>
              </div>
              <span className="text-[11px] font-mono text-studio-ink-muted tabular-nums">
                {loadingRevisions ? 'Loading...' : `${revisions.length} snapshots`}
              </span>
            </div>

            {revisions.length === 0 && !loadingRevisions ? (
              <p className="text-[11px] text-studio-ink-muted">
                No historical snapshots recorded yet. Every edit or governance update automatically saves an immutable revision.
              </p>
            ) : (
              <div className="divide-y divide-studio-border border border-studio-border rounded max-h-64 overflow-y-auto">
                {revisions.map((rev, index) => {
                  const isLatest = index === 0;
                  const isExpanded = expandedRevId === rev.revisionId;
                  const isConfirming = confirmRestoreId === rev.revisionId;
                  const isRestoring = restoringRevId === rev.revisionId;

                  return (
                    <div key={rev.revisionId} className="p-2.5 bg-studio-surface text-xs space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-studio-ink">
                              {rev.version}
                            </span>
                            {isLatest && (
                              <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                (Current)
                              </span>
                            )}
                            <span className="text-[11px] text-studio-ink-muted">
                              · {formatRevisionTime(rev.createdAt)}
                            </span>
                          </div>
                          <div className="text-[11px] text-studio-ink-secondary mt-0.5">
                            {rev.changeSummary}
                          </div>
                          <div className="text-[10px] text-studio-ink-muted mt-0.5">
                            By {rev.editedByName} · {rev.approvalStatus} / {rev.reviewStatus}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRevId(isExpanded ? null : rev.revisionId)
                            }
                            aria-label={isExpanded ? 'Hide revision text' : 'Preview revision text'}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted text-[11px] font-medium text-studio-ink-secondary inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <span>Preview</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-3 h-3" aria-hidden="true" />
                            )}
                          </button>

                          {canManage && !isLatest && !isConfirming && (
                            <button
                              type="button"
                              disabled={Boolean(restoringRevId)}
                              onClick={() => setConfirmRestoreId(rev.revisionId)}
                              className="h-7 px-2 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-accent-ink inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              <span>Restore</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="p-2 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-amber-800 dark:text-amber-300 font-medium">
                            Restore content & governance from {rev.version}? Current state stays saved in history.
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => setConfirmRestoreId(null)}
                              className="h-6 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary font-medium"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => void handleConfirmRestore(rev.revisionId)}
                              className="h-6 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold"
                            >
                              {isRestoring ? 'Restoring...' : 'Confirm Restore'}
                            </button>
                          </div>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="p-2.5 rounded border border-studio-border bg-studio-muted/60 text-[11px] text-studio-ink whitespace-pre-wrap max-h-40 overflow-y-auto">
                          {rev.contentText || rev.summary}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Full Document Reader Modal */}
      {showFullReader && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/65"
          role="dialog"
          aria-modal="true"
          aria-labelledby="full-reader-title"
        >
          <div
            className={`bg-studio-surface border border-studio-border rounded-md w-full ${
              hasRichPreview ? 'max-w-5xl h-[90vh]' : 'max-w-3xl max-h-[88vh]'
            } flex flex-col overflow-hidden`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 border-b border-studio-border shrink-0">
              <div className="min-w-0">
                <div className="text-xs font-mono text-studio-ink-muted tabular-nums">
                  {source.id} · {formatInfo.badge} · {source.version} · {source.propertyScope}
                  {source.pageCount ? ` · ${source.pageCount} pages` : ''}
                  {source.sheetCount ? ` · ${source.sheetCount} sheets` : ''}
                </div>
                <h2 id="full-reader-title" className="text-base font-bold text-studio-ink mt-0.5 truncate">
                  {source.title}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hasRichPreview && (
                  <div className="inline-flex rounded border border-studio-border-strong bg-studio-muted/60 p-0.5">
                    <button
                      type="button"
                      onClick={() => setContentViewMode('preview')}
                      className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        contentViewMode === 'preview'
                          ? 'bg-studio-accent text-white'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{formatInfo.viewLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setContentViewMode('text')}
                      className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        contentViewMode === 'text'
                          ? 'bg-studio-accent text-white'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Extracted Text</span>
                    </button>
                  </div>
                )}
                {hasOriginalAttachment && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadOriginalFile()}
                    className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download {formatInfo.badge}</span>
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowFullReader(false);
                      setIsEditing(true);
                    }}
                    className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Edit Text</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowFullReader(false)}
                  aria-label="Close document reader"
                  className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {hasRichPreview && contentViewMode === 'preview' ? (
              <KnowledgeAttachmentViewer
                source={source}
                userId={userId}
                propertyId={propertyId}
                onDownloadOriginal={() => void handleDownloadOriginalFile()}
                isFullModal
                className="flex-1 min-h-0"
              />
            ) : (
              <div className="p-5 overflow-y-auto space-y-4 text-sm text-studio-ink leading-relaxed">
                <div className="p-3 rounded border border-studio-border bg-studio-muted/60 text-xs text-studio-ink-secondary">
                  <strong className="text-studio-ink">Summary:</strong> {source.summary}
                </div>
                <div className="whitespace-pre-wrap font-sans text-sm leading-relaxed">
                  {source.contentText || source.summary}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* AI Assistance Modal */}
      {showAiModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-assist-modal-title"
        >
          <div className="bg-studio-surface border border-studio-border rounded-md w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-studio-border pb-3">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                <h2 id="ai-assist-modal-title" className="text-base font-bold text-studio-ink">
                  AI Document Assistant
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                aria-label="Close AI assistant modal"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs text-studio-ink-secondary leading-relaxed">
              Draft proposed amendments to{' '}
              <span className="font-semibold text-studio-ink">{source.title}</span>. Generated text
              opens in the editor for your review before anything is saved.
            </p>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-studio-ink">Quick Amendment Presets</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {AI_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void handleRunAiAssist(preset.instruction)}
                    className="text-left p-2.5 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:border-studio-border-strong text-xs font-medium text-studio-ink transition-colors disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 pt-2">
              <label htmlFor="custom-ai-input" className="block text-xs font-semibold text-studio-ink">
                Or enter custom amendment instruction
              </label>
              <textarea
                id="custom-ai-input"
                rows={3}
                maxLength={1500}
                value={aiInstruction}
                onChange={(e) => setAiInstruction(e.target.value)}
                placeholder="e.g. Add specific guidelines for after-hours emergency guest check-in..."
                className="w-full p-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => setShowAiModal(false)}
                className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={aiLoading || !aiInstruction.trim()}
                onClick={() => void handleRunAiAssist()}
                className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{aiLoading ? 'Drafting...' : 'Generate Draft'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
