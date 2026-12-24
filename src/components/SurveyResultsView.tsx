import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  Loader2,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  Search,
  SearchCheck,
  Sparkles,
  Star,
  ThumbsUp,
  TriangleAlert,
  Upload,
  Wrench,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { reportDirectoryService } from '../services/reportDirectoryService';
import { surveyService } from '../services/surveyService';
import type {
  ActiveWorkspaceView,
  OperationalResolutionStatus,
  SurveyAnalysisSummary,
  SurveyIssueItem,
  SurveyScores,
} from '../types/hba';

interface SurveyResultsViewProps {
  onAskAssistant: (prompt: string) => void;
  onNavigateView?: (view: ActiveWorkspaceView) => void;
}

function getResolutionBadgeStyle(status: OperationalResolutionStatus): string {
  if (status === 'Done') {
    return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70';
  }
  if (status === 'Investigated') {
    return 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800/70';
  }
  return 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800/70';
}

function getSeverityBadgeStyle(severity: 'High' | 'Medium' | 'Low'): string {
  if (severity === 'High') {
    return 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800/70';
  }
  if (severity === 'Medium') {
    return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/70';
  }
  return 'bg-studio-muted text-studio-ink-secondary border border-studio-border';
}

function formatScoreCell(val: number | null | undefined): { text: string; toneClass: string } {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return { text: '—', toneClass: 'text-studio-ink-muted' };
  }
  if (val <= 4) {
    return { text: String(val), toneClass: 'text-red-700 dark:text-red-400 font-bold bg-red-50 dark:bg-red-950/40' };
  }
  if (val <= 6) {
    return { text: String(val), toneClass: 'text-amber-700 dark:text-amber-400 font-bold bg-amber-50 dark:bg-amber-950/40' };
  }
  if (val >= 9) {
    return { text: String(val), toneClass: 'text-emerald-700 dark:text-emerald-400 font-semibold' };
  }
  return { text: String(val), toneClass: 'text-studio-ink' };
}

const SCORE_COLUMNS: Array<{ key: keyof SurveyScores; shortLabel: string; fullLabel: string }> = [
  { key: 'overall', shortLabel: 'Overall', fullLabel: 'Overall Satisfaction' },
  { key: 'staffService', shortLabel: 'Staff', fullLabel: 'Staff Service' },
  { key: 'cleanliness', shortLabel: 'Clean', fullLabel: 'Cleanliness' },
  { key: 'amenities', shortLabel: 'Amenit.', fullLabel: 'Park Amenities' },
  { key: 'layout', shortLabel: 'Layout', fullLabel: 'Layout & Navigation' },
  { key: 'access', shortLabel: 'Access', fullLabel: 'Ease of Access' },
  { key: 'pricing', shortLabel: 'Pricing', fullLabel: 'Pricing & Value' },
];

export const SurveyResultsView: React.FC<SurveyResultsViewProps> = ({
  onAskAssistant,
  onNavigateView,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    contextRevision,
    cloudSyncRevision,
    refreshOperationalContext,
    hasCapability,
  } = useSecurityContext();

  const [summary, setSummary] = useState<SurveyAnalysisSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [analyzingAi, setAnalyzingAi] = useState<boolean>(false);
  const [uploadingFile, setUploadingFile] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<'issues' | 'praises' | 'all'>('issues');
  const [searchQuery, setSearchQuery] = useState('');
  const [issueStatusFilter, setIssueStatusFilter] = useState<'active' | 'all' | 'done'>('active');
  const [severityFilter, setSeverityFilter] = useState<'All' | 'High' | 'Medium' | 'Low'>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [staffOnlyFilter, setStaffOnlyFilter] = useState<boolean>(false);
  const [commentsOnlyFilter, setCommentsOnlyFilter] = useState<boolean>(false);

  // Inline resolution note/status editor state
  const [editingIssueId, setEditingIssueId] = useState<string | null>(null);
  const [statusDraft, setStatusDraft] = useState<OperationalResolutionStatus>('Open');
  const [notesDraft, setNotesDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const canView =
    authorized &&
    (hasCapability('reports.view') ||
      hasCapability('today.view') ||
      hasCapability('dashboard.view') ||
      hasCapability('guests.view'));

  const loadSummary = useCallback(async () => {
    if (!canView || !activePropertyId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await surveyService.fetchSurveySummary({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Survey Results List.');
    } finally {
      setLoading(false);
    }
  }, [activeIdentity.id, activePropertyId, canView]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, contextRevision, cloudSyncRevision]);

  const handleUploadSurveyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePropertyId) return;

    setUploadingFile(true);
    setNotice(null);
    setError(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const fileBase64 = btoa(binary);

      await reportDirectoryService.uploadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        fileName: file.name,
        category: 'Guest Surveys',
        mimeType: file.type || undefined,
        fileBase64,
        aiEnabled: true,
        sourceSystem: 'Manual Upload',
        notes: 'Uploaded in Survey Results List tab',
      });

      await refreshOperationalContext();
      await loadSummary();
      setNotice({
        tone: 'success',
        text: `Saved "${file.name}" to Guest Surveys and refreshed Issues & Guest Praises.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload survey report file.',
      });
    } finally {
      setUploadingFile(false);
    }
  };

  // Reset category filter when switching tabs so categories from one tab don't hide items in another
  useEffect(() => {
    setCategoryFilter('All');
  }, [activeTab]);

  const handleRunAiAnalysis = async () => {
    setAnalyzingAi(true);
    setNotice(null);
    try {
      const updated = await surveyService.runAiDeepAnalysis({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setSummary(updated);
      setNotice({
        tone: 'success',
        text: `AI Deep Check completed across ${updated.totalResponses} survey responses (${updated.openIssuesCount} open issue(s) to look at, ${updated.praisesCount} guest praise(s)).`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to run AI survey analysis.',
      });
    } finally {
      setAnalyzingAi(false);
    }
  };

  const handleQuickStatus = async (
    item: SurveyIssueItem,
    nextStatus: OperationalResolutionStatus
  ) => {
    setSavingId(item.id);
    setNotice(null);
    try {
      const res = await surveyService.updateIssueStatus({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        issueId: item.id,
        resolutionStatus: nextStatus,
      });
      setSummary(res.summary);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update survey issue status.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveNotes = async (issueId: string) => {
    setSavingId(issueId);
    setNotice(null);
    try {
      const res = await surveyService.updateIssueStatus({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        issueId,
        resolutionStatus: statusDraft,
        resolutionNotes: notesDraft,
      });
      setSummary(res.summary);
      setEditingIssueId(null);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save survey issue notes.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const issues = useMemo(() => summary?.issues ?? [], [summary]);
  const praises = useMemo(() => summary?.praises ?? [], [summary]);
  const responses = useMemo(() => summary?.responses ?? [], [summary]);

  const issueCategories = useMemo(
    () => Array.from(new Set(issues.map((i) => i.category))).filter(Boolean),
    [issues]
  );
  const praiseCategories = useMemo(
    () => Array.from(new Set(praises.map((p) => p.category))).filter(Boolean),
    [praises]
  );

  const filteredIssues = useMemo(() => {
    return issues.filter((item) => {
      if (issueStatusFilter === 'active' && item.resolutionStatus === 'Done') return false;
      if (issueStatusFilter === 'done' && item.resolutionStatus !== 'Done') return false;
      if (severityFilter !== 'All' && item.severity !== severityFilter) return false;
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${item.title ?? ''} ${item.issueDescription} ${item.guestName ?? ''} ${item.bookingRef ?? ''} ${item.site ?? ''} ${item.category} ${item.recommendedAction ?? ''} ${item.resolutionNotes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [issues, issueStatusFilter, severityFilter, categoryFilter, searchQuery]);

  const filteredPraises = useMemo(() => {
    return praises.filter((item) => {
      if (staffOnlyFilter && !item.staffMentioned) return false;
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${item.praiseComment} ${item.guestName ?? ''} ${item.bookingRef ?? ''} ${item.site ?? ''} ${item.staffMentioned ?? ''} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [praises, staffOnlyFilter, categoryFilter, searchQuery]);

  const filteredResponses = useMemo(() => {
    return responses.filter((row) => {
      if (commentsOnlyFilter && !row.comment.trim()) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${row.guestName} ${row.bookingRef ?? ''} ${row.site ?? ''} ${row.comment} ${row.answeredAt}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [responses, commentsOnlyFilter, searchQuery]);

  if (!canView || !activeProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Survey Results List Restricted</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ??
              `Account "${activeIdentity.name}" lacks permission to inspect property survey reports.`}
          </p>
        </div>
      </div>
    );
  }

  const hasSurveyReports = (summary?.sourceReportNames.length ?? 0) > 0;
  const scaleMax = summary?.averages.scaleMax ?? 10;

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Header & Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-studio-ink">
                Survey Results List — Issues &amp; Guest Praises
              </h1>
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink">
                {activeProperty.name}
              </span>
              {hasSurveyReports && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70">
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  <span>Latest report verified</span>
                </span>
              )}
            </div>
            <p className="text-xs text-studio-ink-secondary">
              {hasSurveyReports ? (
                <>
                  Derived live from{' '}
                  <span className="font-mono font-semibold text-studio-accent-ink">
                    {summary?.sourceReportNames.join(', ')}
                  </span>
                  {summary?.reportPeriodLabel ? ` · ${summary.reportPeriodLabel}` : ''}
                  {summary?.printedAtLabel ? ` · Printed ${summary.printedAtLabel}` : ''}
                </>
              ) : (
                'Checks saved NewBook Survey Results List reports for operational issues that need looking at and praises of guests.'
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.csv,.tsv,.xlsx,.xls,.docx,.doc,.txt"
              onChange={(e) => void handleUploadSurveyFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingFile || analyzingAi}
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {uploadingFile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-studio-accent-ink" aria-hidden="true" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              )}
              <span>{uploadingFile ? 'Uploading…' : 'Upload Survey Report'}</span>
            </button>

            <button
              type="button"
              disabled={loading || analyzingAi || uploadingFile || !hasSurveyReports}
              onClick={() => void handleRunAiAnalysis()}
              className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {analyzingAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{analyzingAi ? 'Running AI Deep Check…' : 'AI Deep Check Surveys'}</span>
            </button>

            <button
              type="button"
              disabled={loading || analyzingAi || uploadingFile}
              onClick={() => void loadSummary()}
              className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-studio-accent-ink ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            {hasCapability('assistant.view') && (
              <button
                type="button"
                onClick={() =>
                  onAskAssistant(
                    `Review the latest Guest Survey Results List for ${activeProperty.name}: list the top urgent maintenance/cleanliness issues that need looking at (with booking numbers and dates), recurring themes across guests, and standout guest praises & staff mentions.`
                  )
                }
                className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ask HBA AI</span>
              </button>
            )}
          </div>
        </div>

        {/* Notice / Error Banners */}
        {notice && (
          <div
            className={`rounded-md border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
              notice.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
            }`}
          >
            <div className="flex items-center gap-2">
              {notice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-md border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Loading State */}
        {loading && !summary ? (
          <div className="bg-studio-surface border border-studio-border rounded-md p-10 flex flex-col items-center justify-center gap-2 text-xs text-studio-ink-secondary">
            <Loader2 className="w-6 h-6 animate-spin text-studio-accent-ink" aria-hidden="true" />
            <span>Checking saved Survey Results List for issues and guest praises…</span>
          </div>
        ) : !hasSurveyReports ? (
          /* Truthful Empty State when no survey report is uploaded for this property */
          <div className="bg-studio-surface border border-studio-border rounded-md p-8 text-center space-y-3">
            <FileSpreadsheet className="w-9 h-9 text-studio-accent-ink mx-auto" aria-hidden="true" />
            <h2 className="text-sm font-bold text-studio-ink">
              No Guest Survey Report Saved for {activeProperty.name}
            </h2>
            <p className="text-xs text-studio-ink-secondary max-w-lg mx-auto leading-relaxed">
              Upload a NewBook <strong>Surveys Results List</strong> PDF/CSV in{' '}
              <strong>Reports &amp; NewBook</strong>, or pull your 07:00, 12:00 &amp; 16:00 emailed
              reports / Google Drive folder. Once saved, HBA automatically checks every response
              for issues needing attention and guest praises.
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{uploadingFile ? 'Uploading…' : 'Upload Survey Report (.pdf / .csv / .xlsx)'}</span>
              </button>
              {onNavigateView && (
                <button
                  type="button"
                  onClick={() => onNavigateView('reports')}
                  className="h-9 px-4 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                  <span>Open Reports Directory</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Truthful KPI Cards (100% derived from live survey report) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('issues')}
                className={`text-left bg-studio-surface border rounded-md p-4 transition-colors ${
                  activeTab === 'issues'
                    ? 'border-red-600 dark:border-red-500 ring-1 ring-red-200 dark:ring-red-800'
                    : 'border-studio-border hover:border-studio-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-studio-ink-muted">
                  <span>Issues to Look At (Open)</span>
                  <TriangleAlert className="w-4 h-4 text-red-700 dark:text-red-400" aria-hidden="true" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-red-700 dark:text-red-400 tabular-nums">
                  {summary?.openIssuesCount ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-studio-ink-muted">
                  {summary?.highSeverityOpenCount ?? 0} high-priority · {summary?.issuesCount ?? 0}{' '}
                  total flagged
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('praises')}
                className={`text-left bg-studio-surface border rounded-md p-4 transition-colors ${
                  activeTab === 'praises'
                    ? 'border-emerald-600 dark:border-emerald-500 ring-1 ring-emerald-200 dark:ring-emerald-800'
                    : 'border-studio-border hover:border-studio-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-studio-ink-muted">
                  <span>Praises of Guests</span>
                  <ThumbsUp className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {summary?.praisesCount ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-studio-ink-muted">
                  {summary?.staffMentionsCount ?? 0} explicit staff / team shout-outs
                </div>
              </button>

              <div className="bg-studio-surface border border-studio-border rounded-md p-4">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-studio-ink-muted">
                  <span>Overall Satisfaction Avg</span>
                  <Star className="w-4 h-4 fill-amber-400 text-amber-500" aria-hidden="true" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-studio-accent-ink tabular-nums">
                  {summary?.averages.overall != null
                    ? `${summary.averages.overall} / ${scaleMax}`
                    : '—'}
                </div>
                <div className="mt-1 text-[11px] text-studio-ink-muted">
                  Staff {summary?.averages.staffService ?? '—'}/{scaleMax} · Clean{' '}
                  {summary?.averages.cleanliness ?? '—'}/{scaleMax}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('all')}
                className={`text-left bg-studio-surface border rounded-md p-4 transition-colors ${
                  activeTab === 'all'
                    ? 'border-studio-accent ring-1 ring-studio-border-strong'
                    : 'border-studio-border hover:border-studio-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-studio-ink-muted">
                  <span>Total Survey Responses</span>
                  <ClipboardList className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-studio-ink tabular-nums">
                  {summary?.totalResponses ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-studio-ink-muted">
                  {summary?.commentsCount ?? 0} with written guest comments
                </div>
              </button>
            </div>

            {/* 7-Dimension Satisfaction Breakdown Bar */}
            <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-studio-ink-muted">
                  Category Satisfaction Averages (Out of {scaleMax})
                </span>
                <span className="text-[11px] text-studio-ink-muted">
                  Computed across all {summary?.totalResponses ?? 0} verified survey responses
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {SCORE_COLUMNS.map((col) => {
                  const val = summary?.averages[col.key] ?? null;
                  const lowTone =
                    val !== null && val < 8.5
                      ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40'
                      : 'border-studio-border bg-studio-muted/60';
                  return (
                    <div
                      key={col.key}
                      className={`rounded border px-2.5 py-2 flex flex-col justify-between ${lowTone}`}
                    >
                      <span className="text-[11px] text-studio-ink-secondary truncate" title={col.fullLabel}>
                        {col.fullLabel}
                      </span>
                      <span className="text-sm font-bold text-studio-ink tabular-nums mt-0.5">
                        {val !== null ? `${val} / ${scaleMax}` : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* AI Survey Insights Banner (shown once AI Deep Check has been run) */}
            {summary?.aiExecutiveSummary && (
              <section className="bg-studio-surface border border-studio-border-strong rounded-md p-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-studio-accent-ink">
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>HBA AI Survey Insights Briefing</span>
                  </div>
                  {summary.aiAnalyzedAt && (
                    <span className="text-[11px] text-studio-ink-muted">
                      Analysed {new Date(summary.aiAnalyzedAt).toLocaleString()}
                    </span>
                  )}
                </div>
                <p className="text-xs text-studio-ink leading-relaxed bg-studio-muted/60 border border-studio-border rounded p-3">
                  {summary.aiExecutiveSummary}
                </p>
              </section>
            )}

            {/* Main Workspace Card: Sub-Tabs + Filters + Results */}
            <div className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* 3 Sub-Tabs */}
                <div className="inline-flex items-center gap-1 p-1 bg-studio-muted rounded flex-wrap">
                  <button
                    type="button"
                    onClick={() => setActiveTab('issues')}
                    aria-pressed={activeTab === 'issues'}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeTab === 'issues'
                        ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <TriangleAlert className="w-3.5 h-3.5 text-red-700 dark:text-red-400" aria-hidden="true" />
                    <span>
                      Issues to Look At ({summary?.openIssuesCount ?? 0} open)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('praises')}
                    aria-pressed={activeTab === 'praises'}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeTab === 'praises'
                        ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    <span>Guest Praises ({summary?.praisesCount ?? 0})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('all')}
                    aria-pressed={activeTab === 'all'}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeTab === 'all'
                        ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    <span>All Survey Results ({responses.length})</span>
                  </button>
                </div>

                {/* Contextual Filter Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[210px]">
                    <Search
                      className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search guest, booking #, comment..."
                      className="w-full h-8 pl-8 pr-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                    />
                  </div>

                  {activeTab === 'issues' && (
                    <>
                      <select
                        value={issueStatusFilter}
                        onChange={(e) =>
                          setIssueStatusFilter(e.target.value as 'active' | 'all' | 'done')
                        }
                        aria-label="Filter survey issues by resolution status"
                        className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                      >
                        <option value="active">Open &amp; Investigated</option>
                        <option value="all">All statuses</option>
                        <option value="done">Done / Resolved</option>
                      </select>

                      <select
                        value={severityFilter}
                        onChange={(e) =>
                          setSeverityFilter(e.target.value as 'All' | 'High' | 'Medium' | 'Low')
                        }
                        aria-label="Filter survey issues by severity"
                        className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                      >
                        <option value="All">All severities</option>
                        <option value="High">High priority</option>
                        <option value="Medium">Medium priority</option>
                        <option value="Low">Low / Suggestion</option>
                      </select>

                      {issueCategories.length > 0 && (
                        <select
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          aria-label="Filter survey issues by category"
                          className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                        >
                          <option value="All">All categories</option>
                          {issueCategories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  )}

                  {activeTab === 'praises' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setStaffOnlyFilter((prev) => !prev)}
                        aria-pressed={staffOnlyFilter}
                        className={`h-8 px-2.5 rounded border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          staffOnlyFilter
                            ? 'bg-studio-accent text-white border-studio-accent'
                            : 'bg-studio-surface text-studio-ink-secondary border-studio-border-strong hover:bg-studio-surface-hover'
                        }`}
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Staff Mentioned ({summary?.staffMentionsCount ?? 0})</span>
                      </button>

                      {praiseCategories.length > 0 && (
                        <select
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          aria-label="Filter guest praises by category"
                          className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                        >
                          <option value="All">All praise categories</option>
                          {praiseCategories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  )}

                  {activeTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => setCommentsOnlyFilter((prev) => !prev)}
                      aria-pressed={commentsOnlyFilter}
                      className={`h-8 px-2.5 rounded border text-xs font-semibold transition-colors ${
                        commentsOnlyFilter
                          ? 'bg-studio-accent text-white border-studio-accent'
                          : 'bg-studio-surface text-studio-ink-secondary border-studio-border-strong hover:bg-studio-surface-hover'
                      }`}
                    >
                      Written Comments Only ({summary?.commentsCount ?? 0})
                    </button>
                  )}
                </div>
              </div>

              {/* TAB 1: ISSUES THAT NEED LOOKING AT */}
              {activeTab === 'issues' && (
                <div className="space-y-3">
                  {filteredIssues.length > 0 ? (
                    <div className="divide-y divide-studio-border border border-studio-border rounded-md overflow-hidden bg-studio-surface">
                      {filteredIssues.map((item) => {
                        const isEditing = editingIssueId === item.id;
                        const isSaving = savingId === item.id;
                        const status = item.resolutionStatus ?? 'Open';

                        return (
                          <div
                            key={item.id}
                            className={`p-4 transition-colors space-y-2.5 ${
                              status === 'Done' ? 'bg-studio-muted/60 opacity-85' : 'bg-studio-surface'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 mt-0.5 ${getSeverityBadgeStyle(
                                    item.severity
                                  )}`}
                                >
                                  {item.severity}
                                </span>

                                <div className="space-y-1.5 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold text-studio-ink">
                                      {item.title || item.category}
                                    </span>
                                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-studio-muted text-studio-accent-ink">
                                      {item.category}
                                    </span>
                                    {item.lowestCategoryLabel && (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800/70">
                                        {item.lowestCategoryLabel}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-studio-ink-secondary">
                                    <span className="font-semibold text-studio-ink">
                                      {item.guestName || 'Survey Respondent'}
                                    </span>
                                    {item.bookingRef && (
                                      <span className="font-mono text-studio-accent-ink">
                                        Booking {item.bookingRef}
                                      </span>
                                    )}
                                    {item.site && (
                                      <span className="font-medium text-studio-accent-ink">
                                        {item.site}
                                      </span>
                                    )}
                                    {item.overallScore !== null &&
                                      item.overallScore !== undefined && (
                                        <span className="font-mono">
                                          Overall: {item.overallScore}/{scaleMax}
                                        </span>
                                      )}
                                  </div>

                                  <p
                                    className={`text-xs leading-relaxed bg-studio-muted/60 border border-studio-border rounded p-3 ${
                                      status === 'Done'
                                        ? 'line-through text-studio-ink-muted'
                                        : 'text-studio-ink'
                                    }`}
                                  >
                                    &ldquo;{item.issueDescription}&rdquo;
                                  </p>

                                  {item.recommendedAction && status !== 'Done' && (
                                    <div className="flex items-start gap-1.5 text-[11px] text-studio-accent-ink bg-studio-muted/70 border border-studio-border rounded px-2.5 py-1.5">
                                      <Wrench
                                        className="w-3.5 h-3.5 shrink-0 mt-0.5 text-studio-accent-ink"
                                        aria-hidden="true"
                                      />
                                      <span>
                                        <strong className="font-semibold">
                                          Suggested check:{' '}
                                        </strong>
                                        {item.recommendedAction}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              <span
                                className={`px-2.5 py-1 rounded text-xs font-semibold shrink-0 ${getResolutionBadgeStyle(
                                  status
                                )}`}
                              >
                                {status}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-studio-border text-[11px] text-studio-ink-muted">
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="inline-flex items-center gap-1 font-medium text-studio-accent-ink">
                                  <Calendar className="w-3 h-3" aria-hidden="true" />
                                  <span>Answered: {item.receivedDate}</span>
                                </span>
                                {item.sourceReport && (
                                  <span className="font-mono">{item.sourceReport}</span>
                                )}
                              </div>

                              {!isEditing && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {status !== 'Investigated' && (
                                    <button
                                      type="button"
                                      disabled={isSaving}
                                      onClick={() => void handleQuickStatus(item, 'Investigated')}
                                      className="h-7 px-2.5 rounded border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/60 text-blue-700 dark:text-blue-400 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      <SearchCheck className="w-3 h-3" aria-hidden="true" />
                                      <span>Mark Investigated</span>
                                    </button>
                                  )}
                                  {status !== 'Done' ? (
                                    <button
                                      type="button"
                                      disabled={isSaving}
                                      onClick={() => void handleQuickStatus(item, 'Done')}
                                      className="h-7 px-2.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      <Check className="w-3 h-3" aria-hidden="true" />
                                      <span>Mark Done</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isSaving}
                                      onClick={() => void handleQuickStatus(item, 'Open')}
                                      className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary text-xs font-semibold disabled:opacity-50"
                                    >
                                      Reopen
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => {
                                      setEditingIssueId(item.id);
                                      setStatusDraft(item.resolutionStatus);
                                      setNotesDraft(item.resolutionNotes ?? '');
                                    }}
                                    className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <MessageSquarePlus className="w-3 h-3" aria-hidden="true" />
                                    <span>{item.resolutionNotes ? 'Edit Notes' : 'Add Notes'}</span>
                                  </button>
                                </div>
                              )}
                            </div>

                            {item.resolutionNotes && !isEditing && (
                              <div className="text-xs text-studio-ink bg-studio-muted/60 border border-studio-border rounded p-2.5">
                                <span className="font-semibold text-studio-accent-ink">
                                  Investigation / Resolution Notes:{' '}
                                </span>
                                {item.resolutionNotes}
                                {item.updatedBy && (
                                  <span className="text-studio-ink-muted ml-2">
                                    — {item.updatedBy}
                                    {item.updatedAt
                                      ? ` (${new Date(item.updatedAt).toLocaleString([], {
                                          day: '2-digit',
                                          month: 'short',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })})`
                                      : ''}
                                  </span>
                                )}
                              </div>
                            )}

                            {isEditing && (
                              <div className="p-3 rounded border border-studio-border-strong bg-studio-muted/60 space-y-2.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-semibold text-studio-ink">Status:</span>
                                  {(
                                    ['Open', 'Investigated', 'Done'] as OperationalResolutionStatus[]
                                  ).map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => setStatusDraft(opt)}
                                      className={`px-2.5 py-1 rounded font-semibold border ${
                                        statusDraft === opt
                                          ? 'bg-studio-accent text-white border-studio-accent'
                                          : 'bg-studio-surface text-studio-ink-secondary border-studio-border'
                                      }`}
                                    >
                                      {opt}
                                    </button>
                                  ))}
                                </div>
                                <textarea
                                  rows={2}
                                  value={notesDraft}
                                  onChange={(e) => setNotesDraft(e.target.value)}
                                  placeholder="Add investigation findings, maintenance work order #, or guest follow-up notes..."
                                  className="w-full p-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingIssueId(null)}
                                    className="h-7 px-3 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink-secondary"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleSaveNotes(item.id)}
                                    className="h-7 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold disabled:opacity-50"
                                  >
                                    {isSaving ? 'Saving…' : 'Save Update'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-studio-muted/60 border border-studio-border rounded-md p-8 text-center text-xs text-studio-ink-muted space-y-2">
                      <CheckCircle2
                        className="w-8 h-8 text-emerald-700 dark:text-emerald-400 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="font-semibold text-studio-ink">
                        No matching survey issues needing attention
                      </p>
                      <p className="max-w-md mx-auto leading-relaxed">
                        {issueStatusFilter === 'active' && (summary?.issuesCount ?? 0) > 0
                          ? 'All flagged survey issues have been marked Done! Switch the status filter to "All statuses" to review resolved items.'
                          : 'Try clearing your search or category filters.'}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: PRAISES OF GUESTS */}
              {activeTab === 'praises' && (
                <div className="space-y-3">
                  {filteredPraises.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredPraises.map((item) => (
                        <div
                          key={item.id}
                          className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2.5 flex flex-col justify-between"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-studio-ink">
                                    {item.guestName || 'Guest'}
                                  </span>
                                  {item.bookingRef && (
                                    <span className="font-mono text-[11px] text-studio-accent-ink">
                                      {item.bookingRef}
                                    </span>
                                  )}
                                  {item.site && (
                                    <span className="text-[11px] text-studio-ink-secondary">
                                      ({item.site})
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-2 py-0.5 rounded inline-block mt-1">
                                  {item.category}
                                </span>
                              </div>

                              <div className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-800 text-xs font-bold shrink-0 tabular-nums">
                                <Star
                                  className="w-3.5 h-3.5 fill-amber-400 text-amber-500"
                                  aria-hidden="true"
                                />
                                <span>{item.rating}</span>
                              </div>
                            </div>

                            <p className="text-xs text-studio-ink leading-relaxed bg-studio-muted/60 border border-studio-border rounded p-3">
                              &ldquo;{item.praiseComment}&rdquo;
                            </p>

                            {item.staffMentioned && (
                              <div className="inline-flex items-center gap-1.5 text-[11px] text-studio-accent-ink font-medium bg-studio-muted border border-studio-border px-2.5 py-1 rounded">
                                <Award className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                                <span>
                                  Staff praised:{' '}
                                  <strong className="font-bold text-studio-ink">
                                    {item.staffMentioned}
                                  </strong>
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="pt-2 border-t border-studio-border flex items-center justify-between text-[11px] text-studio-ink-muted">
                            <span>Answered: {item.receivedDate}</span>
                            {item.sourceReport && (
                              <span className="font-mono truncate max-w-[180px]">
                                {item.sourceReport}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-studio-muted/60 border border-studio-border rounded-md p-8 text-center text-xs text-studio-ink-muted space-y-2">
                      <ThumbsUp className="w-8 h-8 text-studio-accent-ink mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-studio-ink">
                        No matching guest praises found
                      </p>
                      <p className="max-w-md mx-auto leading-relaxed">
                        Try clearing your search or disabling the &ldquo;Staff Mentioned&rdquo;
                        filter to inspect all positive survey commendations.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: ALL SURVEY RESULTS LIST (CHRONOLOGICAL NEWEST-FIRST) */}
              {activeTab === 'all' && (
                <div className="border border-studio-border rounded-md overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
                          <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Answered</th>
                          <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Booking</th>
                          <th className="py-2.5 px-3 font-semibold">Guest</th>
                          {SCORE_COLUMNS.map((col) => (
                            <th
                              key={col.key}
                              title={col.fullLabel}
                              className="py-2.5 px-2 font-semibold text-center whitespace-nowrap"
                            >
                              {col.shortLabel}
                            </th>
                          ))}
                          <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Flags</th>
                          <th className="py-2.5 px-3 font-semibold min-w-[260px]">
                            Comments / Recommendations
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-studio-border">
                        {filteredResponses.map((row) => (
                          <tr key={row.id} className="hover:bg-studio-surface-hover align-top">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-studio-ink-secondary whitespace-nowrap">
                              {row.answeredDate}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-studio-accent-ink whitespace-nowrap">
                              {row.bookingRef ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-studio-ink whitespace-nowrap">
                              <div>{row.guestName}</div>
                              {row.site && (
                                <div className="text-[10px] text-studio-ink-muted">{row.site}</div>
                              )}
                            </td>
                            {SCORE_COLUMNS.map((col) => {
                              const cell = formatScoreCell(row.scores[col.key]);
                              return (
                                <td
                                  key={col.key}
                                  className={`py-2.5 px-2 text-center font-mono text-[11px] tabular-nums ${cell.toneClass}`}
                                >
                                  {cell.text}
                                </td>
                              );
                            })}
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                {row.hasIssue && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800/70">
                                    Issue
                                  </span>
                                )}
                                {row.hasPraise && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70">
                                    Praise
                                  </span>
                                )}
                                {!row.hasIssue && !row.hasPraise && (
                                  <span className="text-[11px] text-studio-ink-muted">—</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-studio-ink leading-relaxed">
                              {row.comment ? (
                                row.comment
                              ) : (
                                <span className="text-studio-ink-muted italic">No written comment</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
