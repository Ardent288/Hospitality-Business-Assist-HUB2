import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  Lock,
  MessageSquarePlus,
  MessagesSquare,
  Plus,
  RefreshCw,
  Search,
  SearchCheck,
  Sparkles,
  Table2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { operationalLogsService } from '../services/operationalLogsService';
import type {
  ActiveWorkspaceView,
  MaintenanceLogEntry,
  MaintenanceLogSummary,
  OperationalLogType,
  OperationalResolutionStatus,
  StaffCommunicationEntry,
  StaffCommunicationLogSummary,
} from '../types/hba';

interface OperationalSpreadsheetLogViewProps {
  logType: OperationalLogType;
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

function sanitizeHttpsSharePointHref(rawUrl: string | undefined | null): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const allowed =
      host.endsWith('.sharepoint.com') ||
      host === '1drv.ms' ||
      host.endsWith('.1drv.ms') ||
      host === 'onedrive.live.com' ||
      host.endsWith('.onedrive.live.com');
    return allowed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return 'Not synced yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isStaffCommEntry(
  entry: StaffCommunicationEntry | MaintenanceLogEntry
): entry is StaffCommunicationEntry {
  return 'subject' in entry && 'staffMember' in entry;
}

export const OperationalSpreadsheetLogView: React.FC<OperationalSpreadsheetLogViewProps> = ({
  logType,
  onNavigateView,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    hasCapability,
    refreshOperationalContext,
  } = useSecurityContext();

  const isComms = logType === 'communications';
  const canView =
    authorized &&
    (isComms
      ? hasCapability('today.view') || hasCapability('reports.view') || hasCapability('dashboard.view')
      : hasCapability('tasks.view') || hasCapability('reports.view') || hasCapability('dashboard.view'));

  const [summary, setSummary] = useState<
    StaffCommunicationLogSummary | MaintenanceLogSummary | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    'sync' | 'upload' | 'ai' | 'create' | null
  >(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  // View & Filter Controls
  const [viewMode, setViewMode] = useState<'structured' | 'sheets'>('structured');
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | OperationalResolutionStatus>('All');
  const [priorityFilter, setPriorityFilter] = useState<'All' | 'High' | 'Medium' | 'Low'>('All');

  // SharePoint URL editor
  const [editingLink, setEditingLink] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');

  // BSCP Navigator Link Integration state
  const [bscpNavigatorLink, setBscpNavigatorLink] = useState('');
  const [bscpActive, setBscpActive] = useState(false);

  useEffect(() => {
    if (!isComms) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const linkParam = params.get('bscp_comms_link') || params.get('comms_url');
      if (linkParam) {
        setBscpNavigatorLink(linkParam);
        setBscpActive(true);
      }
    } catch {
      // Ignore
    }

    const handleMessage = (event: MessageEvent) => {
      try {
        if (!event.origin.includes('bscp-navigator.ai.studio')) return;
        const data = event.data;
        if (data && (data.type === 'BSCP_COMMS_LOG' || data.commsUrl || data.url)) {
          const url = data.commsUrl || data.url || data.link;
          if (typeof url === 'string') {
            setBscpNavigatorLink(url);
            setBscpActive(true);
            setNotice({
              tone: 'success',
              text: `Accepted Staff Communication Log link from BSCP Navigator (${url}) in place of Excel files.`,
            });
          }
        }
      } catch {
        // Ignore
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [isComms]);

  // Drag & Drop + File Picker
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual Log Entry Drawer/Form
  const [showAddForm, setShowAddForm] = useState(false);
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formPriority, setFormPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  // Comms fields
  const [formStaffMember, setFormStaffMember] = useState('');
  const [formChannel, setFormChannel] = useState('Office Handover');
  const [formGuestOrSite, setFormGuestOrSite] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formMessage, setFormMessage] = useState('');
  // Maintenance fields
  const [formLocation, setFormLocation] = useState('');
  const [formMaintCategory, setFormMaintCategory] = useState('General Maintenance');
  const [formAssignedTo, setFormAssignedTo] = useState('');
  const [formCostExGst, setFormCostExGst] = useState('');

  // Inline entry triage editor
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [entryNotesDraft, setEntryNotesDraft] = useState('');
  const [entryStatusDraft, setEntryStatusDraft] =
    useState<OperationalResolutionStatus>('Open');
  const [savingEntryId, setSavingEntryId] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const loaded = await operationalLogsService.fetchLogSummary({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setSummary(loaded);
      setLinkDraft(loaded.sharePointUrl ?? '');
      setActiveSheetIdx(0);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to load spreadsheet log.',
      });
    } finally {
      setLoading(false);
    }
  }, [activeIdentity.id, activePropertyId, canView, logType]);

  useEffect(() => {
    setNotice(null);
    setShowAddForm(false);
    setEditingLink(false);
    setEditingEntryId(null);
    setViewMode('structured');
    setSearchQuery('');
    setStatusFilter('All');
    setPriorityFilter('All');
    void loadSummary();
  }, [loadSummary]);

  const handleSyncSharePoint = async (customUrl?: string) => {
    setBusyAction('sync');
    setNotice(null);
    try {
      const res = await operationalLogsService.syncFromSharePoint({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        sharePointUrl: customUrl,
      });
      setSummary(res.summary);
      setLinkDraft(res.summary.sharePointUrl);
      setEditingLink(false);
      await refreshOperationalContext();
      setNotice({
        tone: res.synced ? 'success' : 'info',
        text: res.message,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync SharePoint workbook.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleHubSync = async () => {
    setBusyAction('sync');
    setNotice(null);
    try {
      const res = await operationalLogsService.exchangeHubData({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        entries: (summary?.entries ?? []).map((e) => ({ ...e })) as Record<string, unknown>[],
      });
      setSummary(res.summary);
      await refreshOperationalContext();
      setNotice({
        tone: 'success',
        text: `HBA AI Hub Sync successful! Actively pushed and exchanged ${summary?.totalEntries ?? 0} log entries with BSCP Navigator (https://bscp-navigator.ai.studio) and HBA AI Hub.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'HBA AI Hub data exchange failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadJsonBundle = () => {
    try {
      const bundle = {
        app: 'HBA AI Hub',
        target: 'https://bscp-navigator.ai.studio',
        exportedAt: new Date().toISOString(),
        propertyId: activePropertyId,
        propertyName: activeProperty?.name ?? 'Property',
        logType,
        totalEntries: summary?.totalEntries ?? 0,
        openCount: summary?.openCount ?? 0,
        entries: summary?.entries ?? [],
      };
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hba_ai_hub_${logType}_sync_bundle.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice({
        tone: 'success',
        text: 'Downloaded JSON integration bundle for shared linking with BSCP Navigator.',
      });
    } catch {
      setNotice({ tone: 'error', text: 'Unable to download JSON integration bundle.' });
    }
  };

  const handleUploadFiles = async (files: File[]) => {
    const first = files[0];
    if (!first) return;
    setBusyAction('upload');
    setNotice(null);
    try {
      const res = await operationalLogsService.uploadSpreadsheet({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        file: first,
      });
      setSummary(res.summary);
      await refreshOperationalContext();
      setNotice({
        tone: 'success',
        text: `Saved "${res.savedReport.fileName}" into Reports Directory (${res.summary.totalEntries} log entries parsed) and updated Daily Briefing.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload spreadsheet file.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunAiSummary = async () => {
    setBusyAction('ai');
    setNotice(null);
    try {
      const updated = await operationalLogsService.runAiAnalysis({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setSummary(updated);
      setNotice({
        tone: 'success',
        text: `Generated AI handover summary for ${
          isComms ? 'Staff Communication Log' : 'Maintenance Log'
        }.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to run AI log analysis.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create');
    setNotice(null);
    try {
      const payload = isComms
        ? {
            date: formDate,
            staffMember: formStaffMember.trim() || activeIdentity.name,
            channelOrType: formChannel,
            guestOrSite: formGuestOrSite.trim() || undefined,
            subject: formSubject.trim(),
            message: formMessage.trim(),
            priority: formPriority,
            followUpRequired: true,
          }
        : {
            dateReported: formDate,
            locationOrSite: formLocation.trim() || 'General Park',
            category: formMaintCategory,
            issueTitle: formSubject.trim(),
            description: formMessage.trim(),
            reportedBy: formStaffMember.trim() || activeIdentity.name,
            assignedTo: formAssignedTo.trim() || undefined,
            priority: formPriority,
            costExGst: formCostExGst.trim() ? Number(formCostExGst.trim()) : undefined,
          };

      const res = await operationalLogsService.createEntry({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        entry: payload,
      });
      setSummary(res.summary);
      setShowAddForm(false);
      setFormSubject('');
      setFormMessage('');
      setFormGuestOrSite('');
      setFormLocation('');
      setFormAssignedTo('');
      setFormCostExGst('');
      await refreshOperationalContext();
      setNotice({
        tone: 'success',
        text: `Added ${
          isComms ? 'Staff Communication' : 'Maintenance'
        } entry and updated the Daily Briefing.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save entry.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickStatusUpdate = async (
    entryId: string,
    nextStatus: OperationalResolutionStatus
  ) => {
    setSavingEntryId(entryId);
    setNotice(null);
    try {
      const res = await operationalLogsService.updateEntryState({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        entryId,
        resolutionStatus: nextStatus,
      });
      setSummary(res.summary);
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update entry status.',
      });
    } finally {
      setSavingEntryId(null);
    }
  };

  const handleSaveEntryNotes = async (entryId: string) => {
    setSavingEntryId(entryId);
    setNotice(null);
    try {
      const res = await operationalLogsService.updateEntryState({
        logType,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        entryId,
        resolutionStatus: entryStatusDraft,
        resolutionNotes: entryNotesDraft,
      });
      setSummary(res.summary);
      setEditingEntryId(null);
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save entry notes.',
      });
    } finally {
      setSavingEntryId(null);
    }
  };

  const filteredEntries = useMemo(() => {
    const entries = summary?.entries ?? [];
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== 'All' && entry.resolutionStatus !== statusFilter) {
        return false;
      }
      if (priorityFilter !== 'All' && entry.priority !== priorityFilter) {
        return false;
      }
      if (!q) return true;
      if (isStaffCommEntry(entry)) {
        const hay = `${entry.date} ${entry.staffMember} ${entry.channelOrType} ${
          entry.guestOrSite ?? ''
        } ${entry.subject} ${entry.message} ${entry.resolutionNotes ?? ''}`.toLowerCase();
        return hay.includes(q);
      }
      const hay = `${entry.dateReported} ${entry.locationOrSite} ${entry.category} ${
        entry.issueTitle
      } ${entry.description} ${entry.reportedBy ?? ''} ${entry.assignedTo ?? ''} ${
        entry.resolutionNotes ?? ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [priorityFilter, searchQuery, statusFilter, summary?.entries]);

  if (!canView || !activeProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
        <div className="max-w-2xl mx-auto bg-white border border-[#FECACA] rounded-md p-6">
          <div className="flex items-center gap-2 text-[#B91C1C] font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              {isComms ? 'Office Communication Restricted' : 'Maintenance Communication Restricted'}
            </span>
          </div>
          <p className="mt-2 text-sm text-[#434E72]">
            {denialReason ??
              `Account "${activeIdentity.name}" does not have permission to view this log for the selected property.`}
          </p>
        </div>
      </div>
    );
  }

  const safeSharePointHref = sanitizeHttpsSharePointHref(summary?.sharePointUrl);
  const maintSummary =
    !isComms && summary && 'totalEstimatedCostExGst' in summary ? summary : null;
  const sheets = summary?.sheets ?? [];
  const activeSheet = sheets[activeSheetIdx] ?? sheets[0] ?? null;

  return (
    <div
      className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const dropped = Array.from(e.dataTransfer.files ?? []);
        if (dropped.length > 0) {
          void handleUploadFiles(dropped);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.tsv"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) {
            void handleUploadFiles(picked);
          }
        }}
      />

      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header & Primary Workbook Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {isComms ? (
                <MessagesSquare className="w-5 h-5 text-[#2F3B69] shrink-0" aria-hidden="true" />
              ) : (
                <Wrench className="w-5 h-5 text-[#2F3B69] shrink-0" aria-hidden="true" />
              )}
              <h1 className="text-xl font-bold text-[#1B2340]">
                {isComms ? 'Staff Communication Log' : 'Maintenance Log'}
              </h1>
            </div>
            <p className="text-xs text-[#434E72]">
              <span>{activeProperty.name}</span>
              <span aria-hidden="true"> · </span>
              <span>Noted automatically in Daily Briefing (07:15 · 12:15 · 16:15)</span>
              <span aria-hidden="true"> · </span>
              <span className="font-semibold text-[#2F3B69]">All costs Ex-GST</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {safeSharePointHref && (
              <a
                href={safeSharePointHref}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open in SharePoint</span>
              </a>
            )}

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {busyAction === 'upload' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              )}
              <span>Upload .xlsx / .csv</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSyncSharePoint()}
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {busyAction === 'sync' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              )}
              <span>Sync SharePoint</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFormStaffMember(activeIdentity.name);
                setShowAddForm((prev) => !prev);
              }}
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showAddForm ? 'Close Form' : isComms ? 'Log Note' : 'Log Fault'}</span>
            </button>

            {hasCapability('assistant.view') && (
              <button
                type="button"
                onClick={() =>
                  onAskAssistant(
                    isComms
                      ? `Review the Staff Communication Log for ${activeProperty.name} (${summary?.openCount ?? 0} open items of ${summary?.totalEntries ?? 0} total) and summarise shift handover priorities and follow-ups for today's Daily Briefing.`
                      : `Review the Maintenance Log for ${activeProperty.name} (${summary?.openCount ?? 0} open items of ${summary?.totalEntries ?? 0} total, all costs Ex-GST) and prioritise urgent site/cabin repairs for today's Daily Briefing.`
                  )
                }
                className="h-9 px-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ask HBA AI</span>
              </button>
            )}
          </div>
        </div>

        {/* Drag & Drop Active Banner */}
        {dragActive && (
          <div className="rounded-md border-2 border-dashed border-[#2F3B69] bg-[#ECEDF7]/60 px-4 py-4 text-center text-xs font-semibold text-[#1B2340]">
            Drop your latest{' '}
            <span className="font-mono">
              {summary?.sharePointFileName ?? (isComms ? 'Communication Log.xlsx' : 'Maintenance Log.xlsx')}
            </span>{' '}
            spreadsheet to save into {activeProperty.shortCode} &amp; update the Daily Briefing
          </div>
        )}

        {/* Notice Banner */}
        {notice && (
          <div
            className={`rounded-md border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
              notice.tone === 'success'
                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
                : notice.tone === 'info'
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            <div className="flex items-start gap-2">
              {notice.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline shrink-0 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* HBA AI Hub & BSCP Navigator Sync & Shared Linking Panel */}
        <section className="bg-white border border-[#A7F3D0] rounded-md p-4 space-y-3 bg-gradient-to-r from-[#ECFDF5]/50 via-white to-[#EFF6FF]/40">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#15803D] font-bold">
                <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>HBA AI Hub &amp; BSCP Navigator Shared Linking Panel</span>
                <span className="px-2 py-0.5 rounded bg-[#15803D] text-white text-[10px] font-semibold">
                  Active Sync
                </span>
              </div>
              <p className="text-[11px] text-[#434E72]">
                Instantly sync or export <strong className="text-[#1B2340]">{isComms ? 'Office Communication' : 'Maintenance &amp; Fault Work Order'}</strong> data for sharing between <strong className="text-[#1B2340]">https://hba-ai-hub.ai.studio</strong> and <strong className="text-[#1B2340]">https://bscp-navigator.ai.studio</strong>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleHubSync}
                className="h-8 px-3 rounded bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>HBA AI Hub Sync</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadJsonBundle}
                className="h-8 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download JSON Bundle</span>
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5E698E]">
            <div className="flex items-center gap-2">
              <span>Linked Target:</span>
              <a
                href="https://bscp-navigator.ai.studio/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#2F3B69] hover:underline"
              >
                https://bscp-navigator.ai.studio
              </a>
              <span>·</span>
              <span>Hub:</span>
              <span className="font-mono text-[#15803D]">https://hba-ai-hub.ai.studio</span>
            </div>
            <div className="font-medium text-[#15803D]">
              Shared logs active · Push sync &amp; JSON exports ready
            </div>
          </div>
        </section>

        {/* Connected SharePoint Workbook Bar */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[#1B2340]">
                <FileSpreadsheet className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
                <span className="font-bold">
                  {summary?.sharePointFileName ||
                    (isComms ? 'BSCP Office Communication Log 1.xlsx' : 'BSCP Maintenance Log.xlsx')}
                </span>
                <span className="text-[#5E698E]" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#5E698E] tabular-nums">
                  {summary?.lastSyncedAt
                    ? `Last updated ${formatDateTimeShort(summary.lastSyncedAt)}`
                    : summary?.lastSyncStatus || 'Linked to Dorset Council SharePoint'}
                </span>
              </div>
              <div className="text-[11px] text-[#5E698E] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>
                  Active workbook files in Reports Directory:{' '}
                  <strong className="font-mono text-[#1B2340]">
                    {summary?.sourceReportNames && summary.sourceReportNames.length > 0
                      ? summary.sourceReportNames.join(', ')
                      : 'None uploaded yet (click Open in SharePoint → Download .xlsx → Upload .xlsx)'}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setLinkDraft(summary?.sharePointUrl ?? '');
                  setEditingLink((prev) => !prev);
                }}
                className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{editingLink ? 'Cancel' : 'Edit SharePoint Link'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction) || (summary?.totalEntries ?? 0) === 0}
                onClick={() => void handleRunAiSummary()}
                className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {busyAction === 'ai' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                )}
                <span>AI Briefing Summary</span>
              </button>
            </div>
          </div>

          {editingLink && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSyncSharePoint(linkDraft);
              }}
              className="pt-2.5 border-t border-[#E5E8F3] flex flex-wrap items-center gap-2"
            >
              <label htmlFor={`sp-url-${logType}`} className="sr-only">
                SharePoint workbook URL
              </label>
              <input
                id={`sp-url-${logType}`}
                type="url"
                required
                value={linkDraft}
                onChange={(e) => setLinkDraft(e.target.value)}
                placeholder="https://dorsettasgovau-my.sharepoint.com/..."
                className="flex-1 min-w-[240px] h-8 px-2.5 rounded border border-[#C2C8DF] bg-white font-mono text-xs text-[#1B2340]"
              />
              <button
                type="submit"
                disabled={busyAction === 'sync'}
                className="h-8 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {busyAction === 'sync' ? 'Saving & Syncing…' : 'Save & Sync Link'}
              </button>
            </form>
          )}

          {summary?.aiSummary && (
            <div className="pt-2.5 border-t border-[#E5E8F3] text-xs text-[#1B2340] leading-relaxed">
              <span className="font-semibold text-[#2F3B69]">AI Shift Handover Summary: </span>
              <span>{summary.aiSummary}</span>
              {summary.aiAnalyzedAt && (
                <span className="text-[11px] text-[#5E698E] ml-2 tabular-nums">
                  · Updated {formatDateTimeShort(summary.aiAnalyzedAt)}
                </span>
              )}
            </div>
          )}
        </section>

        {/* Manual Log Entry Form */}
        {showAddForm && (
          <form
            onSubmit={handleCreateEntry}
            className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1B2340]">
                {isComms
                  ? 'Add Staff Communication / Handover Entry'
                  : 'Add Maintenance Fault / Work Order'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                aria-label="Close entry form"
                className="text-[#5E698E] hover:text-[#1B2340]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340] font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                  {isComms ? 'Staff Member' : 'Reported By'}
                </label>
                <input
                  type="text"
                  value={formStaffMember}
                  onChange={(e) => setFormStaffMember(e.target.value)}
                  placeholder={activeIdentity.name}
                  className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                />
              </div>

              {isComms ? (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                      Channel / Type
                    </label>
                    <select
                      value={formChannel}
                      onChange={(e) => setFormChannel(e.target.value)}
                      className="w-full h-8 px-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                    >
                      <option value="Office Handover">Office Handover</option>
                      <option value="Phone Message">Phone Message</option>
                      <option value="Counter Enquiry">Counter Enquiry</option>
                      <option value="Guest Request">Guest Request</option>
                      <option value="Contractor / Council">Contractor / Council</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                      Guest / Site / Booking (optional)
                    </label>
                    <input
                      type="text"
                      value={formGuestOrSite}
                      onChange={(e) => setFormGuestOrSite(e.target.value)}
                      placeholder="e.g. Cabin 4 or J. Smith"
                      className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                      Site / Cabin / Area
                    </label>
                    <input
                      type="text"
                      required
                      value={formLocation}
                      onChange={(e) => setFormLocation(e.target.value)}
                      placeholder="e.g. Site 42 / Amenities Block A"
                      className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                      Category
                    </label>
                    <select
                      value={formMaintCategory}
                      onChange={(e) => setFormMaintCategory(e.target.value)}
                      className="w-full h-8 px-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                    >
                      <option value="General Maintenance">General Maintenance</option>
                      <option value="Plumbing & Water">Plumbing &amp; Water</option>
                      <option value="Electrical & Lighting">Electrical &amp; Lighting</option>
                      <option value="Cabin / Appliances">Cabin / Appliances</option>
                      <option value="Grounds & Roads">Grounds &amp; Roads</option>
                      <option value="Safety / Compliance">Safety / Compliance</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                  {isComms ? 'Subject / Summary' : 'Fault / Work Order Title'}
                </label>
                <input
                  type="text"
                  required
                  value={formSubject}
                  onChange={(e) => setFormSubject(e.target.value)}
                  placeholder={
                    isComms
                      ? 'Brief handover headline for Daily Briefing'
                      : 'Brief maintenance issue description'
                  }
                  className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                  Priority
                </label>
                <select
                  value={formPriority}
                  onChange={(e) => setFormPriority(e.target.value as 'High' | 'Medium' | 'Low')}
                  className="w-full h-8 px-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>
            </div>

            {!isComms && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                    Assigned To / Contractor (optional)
                  </label>
                  <input
                    type="text"
                    value={formAssignedTo}
                    onChange={(e) => setFormAssignedTo(e.target.value)}
                    placeholder="e.g. Grounds Team / Local Plumber"
                    className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                    Estimated Cost Ex-GST ($, optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formCostExGst}
                    onChange={(e) => setFormCostExGst(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340] font-mono tabular-nums"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[#1B2340] mb-1">
                Details &amp; Action Required
              </label>
              <textarea
                rows={2}
                value={formMessage}
                onChange={(e) => setFormMessage(e.target.value)}
                placeholder={
                  isComms
                    ? 'Full communication notes, callback number, or handover instructions...'
                    : 'Detailed fault notes, parts needed, or guest impact...'
                }
                className="w-full p-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="h-8 px-3 rounded border border-[#D9DDEC] bg-white text-xs font-medium text-[#434E72] whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'create'}
                className="h-8 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {busyAction === 'create' ? 'Saving…' : 'Save to Log & Daily Briefing'}
              </button>
            </div>
          </form>
        )}

        {/* 4-Column Single-Elevation KPI Strip */}
        <section
          aria-label={isComms ? 'Staff communication metrics' : 'Maintenance log metrics'}
          className="grid grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <article className="bg-white border border-[#D9DDEC] rounded-md px-4 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Total Log Entries</div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {summary?.totalEntries ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] tabular-nums">
              {sheets.length} worksheet{sheets.length === 1 ? '' : 's'} loaded
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-4 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              Open / Action Needed
            </div>
            <div
              className={`mt-1.5 text-2xl font-bold tabular-nums ${
                (summary?.openCount ?? 0) > 0 ? 'text-[#B45309]' : 'text-[#1B2340]'
              }`}
            >
              {summary?.openCount ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] tabular-nums">
              {summary?.investigatedCount ?? 0} under investigation
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-4 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">High Priority Open</div>
            <div
              className={`mt-1.5 text-2xl font-bold tabular-nums ${
                (summary?.highPriorityOpenCount ?? 0) > 0 ? 'text-[#B91C1C]' : 'text-[#1B2340]'
              }`}
            >
              {summary?.highPriorityOpenCount ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E]">
              Highlighted in Daily Briefing
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-4 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              {!isComms && maintSummary?.totalEstimatedCostExGst != null
                ? 'Est. Cost (Ex-GST)'
                : 'Completed / Done'}
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#15803D] tabular-nums">
              {!isComms && maintSummary?.totalEstimatedCostExGst != null
                ? `$${maintSummary.totalEstimatedCostExGst.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : summary?.doneCount ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] tabular-nums">
              {!isComms && maintSummary?.totalEstimatedCostExGst != null
                ? `${summary?.doneCount ?? 0} completed · All figures Ex-GST`
                : 'Resolved & archived'}
            </div>
          </article>
        </section>

        {/* Main Workspace Card: Mode Switcher + Search/Filters + Entries or Raw Worksheets */}
        <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-3">
            {/* Segmented Mode Control */}
            <div className="inline-flex items-center gap-1 p-1 bg-[#EEF0F7] rounded">
              <button
                type="button"
                onClick={() => setViewMode('structured')}
                className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'structured'
                    ? 'bg-white text-[#2F3B69] shadow-xs'
                    : 'text-[#434E72] hover:text-[#1B2340]'
                }`}
              >
                Structured Log &amp; Triage ({summary?.totalEntries ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('sheets')}
                className={`px-3 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'sheets'
                    ? 'bg-white text-[#2F3B69] shadow-xs'
                    : 'text-[#434E72] hover:text-[#1B2340]'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Spreadsheet Worksheets ({sheets.length})</span>
              </button>
            </div>

            {viewMode === 'structured' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search
                    className="w-3.5 h-3.5 text-[#5E698E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isComms
                        ? 'Search staff, guest, site, message…'
                        : 'Search site, cabin, fault, trade…'
                    }
                    className="w-full h-8 pl-8 pr-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                  />
                </div>

                <div className="inline-flex items-center gap-1 p-0.5 bg-[#EEF0F7] rounded">
                  {(['All', 'Open', 'Investigated', 'Done'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        statusFilter === st
                          ? 'bg-white text-[#2F3B69] shadow-xs'
                          : 'text-[#434E72] hover:text-[#1B2340]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) =>
                    setPriorityFilter(e.target.value as 'All' | 'High' | 'Medium' | 'Low')
                  }
                  className="h-8 px-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                >
                  <option value="All">All Priorities</option>
                  <option value="High">High Priority</option>
                  <option value="Medium">Medium Priority</option>
                  <option value="Low">Low Priority</option>
                </select>
              </div>
            )}
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              <div className="h-10 rounded bg-[#F4F5FA] animate-pulse" />
              <div className="h-10 rounded bg-[#F4F5FA] animate-pulse" />
              <div className="h-10 rounded bg-[#F4F5FA] animate-pulse" />
            </div>
          ) : viewMode === 'sheets' ? (
            sheets.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="text-sm font-semibold text-[#1B2340]">
                  No Excel worksheet uploaded yet
                </div>
                <p className="text-xs text-[#5E698E] max-w-xl mx-auto leading-relaxed">
                  Open{' '}
                  <strong className="text-[#1B2340]">
                    {summary?.sharePointFileName ||
                      (isComms
                        ? 'BSCP Office Communication Log 1.xlsx'
                        : 'BSCP Maintenance Log.xlsx')}
                  </strong>{' '}
                  in Dorset Council SharePoint, download a copy (.xlsx), and upload or drag it onto
                  this tab to inspect every worksheet column and row.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {safeSharePointHref && (
                    <a
                      href={safeSharePointHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Open in SharePoint</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>Upload .xlsx File</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-0">
                {sheets.length > 1 && (
                  <div className="px-4 py-2 bg-[#F8F9FC] border-b border-[#E5E8F3] flex items-center gap-1.5 overflow-x-auto">
                    {sheets.map((sh, idx) => (
                      <button
                        key={`${sh.name}-${idx}`}
                        type="button"
                        onClick={() => setActiveSheetIdx(idx)}
                        className={`px-3 py-1 rounded text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          idx === activeSheetIdx
                            ? 'bg-[#2F3B69] text-white'
                            : 'bg-white border border-[#D9DDEC] text-[#434E72] hover:text-[#1B2340]'
                        }`}
                      >
                        {sh.name} ({sh.totalRows})
                      </button>
                    ))}
                  </div>
                )}

                {activeSheet && (
                  <div className="overflow-x-auto max-h-[560px]">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead className="sticky top-0 bg-[#F8F9FC] border-b border-[#D9DDEC]">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold text-[#5E698E] w-12">#</th>
                          {activeSheet.headers.map((header, hIdx) => (
                            <th
                              key={`${header}-${hIdx}`}
                              className="py-2.5 px-3 font-semibold text-[#1B2340] whitespace-nowrap"
                            >
                              {header || `Column ${hIdx + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E8F3]">
                        {activeSheet.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-[#F8F9FC] transition-colors">
                            <td className="py-2 px-3 font-mono text-[11px] text-[#5E698E]">
                              {rIdx + 1}
                            </td>
                            {activeSheet.headers.map((_, cIdx) => (
                              <td
                                key={cIdx}
                                className="py-2 px-3 text-[#1B2340] align-top max-w-xs break-words"
                              >
                                {row[cIdx] ?? ''}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          ) : filteredEntries.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="text-sm font-semibold text-[#1B2340]">
                {(summary?.totalEntries ?? 0) === 0
                  ? isComms
                    ? 'Ready for BSCP Office Communication Log 1.xlsx'
                    : 'Ready for BSCP Maintenance Log.xlsx'
                  : 'No entries match your current filter'}
              </div>
              <p className="text-xs text-[#5E698E] max-w-xl mx-auto leading-relaxed">
                {(summary?.totalEntries ?? 0) === 0 ? (
                  <>
                    Click <strong>Open in SharePoint</strong> above to open the official Dorset
                    Council workbook (or download its latest <span className="font-mono">.xlsx</span>{' '}
                    copy and drop it here), or click{' '}
                    <strong>{isComms ? 'Log Note' : 'Log Fault'}</strong> to record a live handover
                    item directly into today&apos;s Daily Briefing.
                  </>
                ) : (
                  'Clear your search query or switch status/priority filters to view all logged items.'
                )}
              </p>
              {(summary?.totalEntries ?? 0) === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {safeSharePointHref && (
                    <a
                      href={safeSharePointHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Open in SharePoint</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-3.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>Upload .xlsx / .csv</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormStaffMember(activeIdentity.name);
                      setShowAddForm(true);
                    }}
                    className="h-9 px-3.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isComms ? 'Log First Note' : 'Log First Fault'}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E5E8F3]">
              {filteredEntries.map((entry) => {
                const isEditing = editingEntryId === entry.id;
                const isSaving = savingEntryId === entry.id;
                const isDone = entry.resolutionStatus === 'Done';
                const commEntry = isStaffCommEntry(entry) ? entry : null;
                const maintEntry = !isStaffCommEntry(entry) ? entry : null;

                const titleText = commEntry ? commEntry.subject : maintEntry?.issueTitle ?? '';
                const bodyText = commEntry ? commEntry.message : maintEntry?.description ?? '';

                return (
                  <div
                    key={entry.id}
                    className={`px-4 py-3.5 transition-colors space-y-1.5 ${
                      isDone ? 'bg-[#FAFBFD]' : 'bg-white hover:bg-[#FAFBFD]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div
                        className={`text-sm font-semibold ${
                          isDone ? 'line-through text-[#5E698E]' : 'text-[#1B2340]'
                        }`}
                      >
                        {titleText}
                      </div>

                      {/* Clean unboxed semantic state text */}
                      <div className="flex items-center gap-2 text-xs shrink-0 tabular-nums">
                        <span
                          className={`font-semibold ${
                            entry.priority === 'High'
                              ? 'text-[#B91C1C]'
                              : entry.priority === 'Medium'
                              ? 'text-[#B45309]'
                              : 'text-[#5E698E]'
                          }`}
                        >
                          {entry.priority} Priority
                        </span>
                        <span className="text-[#5E698E]" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`font-semibold ${
                            entry.resolutionStatus === 'Done'
                              ? 'text-[#15803D]'
                              : entry.resolutionStatus === 'Investigated'
                              ? 'text-[#1D4ED8]'
                              : 'text-[#434E72]'
                          }`}
                        >
                          {entry.resolutionStatus}
                        </span>
                      </div>
                    </div>

                    {bodyText && bodyText !== titleText && (
                      <p className="text-xs text-[#434E72] leading-relaxed">{bodyText}</p>
                    )}

                    {/* Clean unboxed metadata row with typographic separators */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5E698E] tabular-nums">
                      {commEntry ? (
                        <>
                          <span className="font-mono text-[#1B2340]">
                            {commEntry.date}
                            {commEntry.time ? ` ${commEntry.time}` : ''}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Staff: {commEntry.staffMember}</span>
                          <span aria-hidden="true">·</span>
                          <span>{commEntry.channelOrType}</span>
                          {commEntry.guestOrSite && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#2F3B69]">
                                Regarding: {commEntry.guestOrSite}
                              </span>
                            </>
                          )}
                        </>
                      ) : maintEntry ? (
                        <>
                          <span className="font-mono text-[#1B2340]">
                            {maintEntry.dateReported}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#2F3B69]">
                            {maintEntry.locationOrSite}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{maintEntry.category}</span>
                          {maintEntry.reportedBy && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Reported by: {maintEntry.reportedBy}</span>
                            </>
                          )}
                          {maintEntry.assignedTo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Assigned: {maintEntry.assignedTo}</span>
                            </>
                          )}
                          {maintEntry.costExGst != null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono font-semibold text-[#1B2340]">
                                ${maintEntry.costExGst.toFixed(2)} Ex-GST
                              </span>
                            </>
                          )}
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span>Source: {entry.sourceFile}</span>
                      {entry.sheetName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Sheet: {entry.sheetName}</span>
                        </>
                      )}
                    </div>

                    {entry.resolutionNotes && !isEditing && (
                      <div className="text-xs text-[#1B2340] pt-1">
                        <span className="font-semibold text-[#2F3B69]">Follow-up notes: </span>
                        <span>{entry.resolutionNotes}</span>
                        {entry.updatedBy && (
                          <span className="text-[11px] text-[#5E698E] ml-1.5 tabular-nums">
                            · {entry.updatedBy}
                            {entry.updatedAt ? ` (${formatDateTimeShort(entry.updatedAt)})` : ''}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Action Controls */}
                    {!isEditing ? (
                      <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                        {entry.resolutionStatus !== 'Investigated' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleQuickStatusUpdate(entry.id, 'Investigated')}
                            className="h-7 px-2.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <SearchCheck className="w-3 h-3" aria-hidden="true" />
                            <span>Mark Investigated</span>
                          </button>
                        )}
                        {entry.resolutionStatus !== 'Done' ? (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleQuickStatusUpdate(entry.id, 'Done')}
                            className="h-7 px-2.5 rounded border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#15803D] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" aria-hidden="true" />
                            <span>Mark Done</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleQuickStatusUpdate(entry.id, 'Open')}
                            className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#434E72] text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            Reopen
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => {
                            setEditingEntryId(entry.id);
                            setEntryStatusDraft(entry.resolutionStatus);
                            setEntryNotesDraft(entry.resolutionNotes ?? '');
                          }}
                          className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#2F3B69] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <MessageSquarePlus className="w-3 h-3" aria-hidden="true" />
                          <span>{entry.resolutionNotes ? 'Edit Notes' : 'Add Notes'}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="pt-2 space-y-2 border-t border-[#E5E8F3]">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-[#1B2340]">Status:</span>
                          {(['Open', 'Investigated', 'Done'] as OperationalResolutionStatus[]).map(
                            (opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setEntryStatusDraft(opt)}
                                className={`px-2.5 py-1 rounded font-semibold border whitespace-nowrap shrink-0 ${
                                  entryStatusDraft === opt
                                    ? 'bg-[#2F3B69] text-white border-[#2F3B69]'
                                    : 'bg-white text-[#434E72] border-[#D9DDEC]'
                                }`}
                              >
                                {opt}
                              </button>
                            )
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={entryNotesDraft}
                          onChange={(e) => setEntryNotesDraft(e.target.value)}
                          placeholder="Add handover update, contractor response, or completion note..."
                          className="w-full p-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingEntryId(null)}
                            className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white text-[11px] font-medium text-[#434E72] whitespace-nowrap shrink-0"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleSaveEntryNotes(entry.id)}
                            className="h-7 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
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
          )}
        </section>

        {/* Footer Link back to Daily Briefing */}
        <footer className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#5E698E]">
          <span>
            Open items in this log are automatically included in{' '}
            <strong className="text-[#1B2340]">{activeProperty.shortCode}</strong>&apos;s Daily
            Briefing and HBA AI operational context.
          </span>
          <button
            type="button"
            onClick={() => onNavigateView('dashboard')}
            className="font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
          >
            View in Daily Briefing →
          </button>
        </footer>
      </div>
    </div>
  );
};
