import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Globe,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessagesSquare,
  Paperclip,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { bscpMirrorService } from '../services/bscpMirrorService';
import type {
  ActiveWorkspaceView,
  BscpMirrorScope,
  BscpStaffCommunicationsMirror,
  CommunicationAttachmentRef,
  MaintenanceLogEntry,
  StaffCommunicationEntry,
} from '../types/hba';

interface StaffCommunicationsMirrorViewProps {
  scope: BscpMirrorScope;
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

const BSCP_MASTER_ORIGIN = 'https://bscp-navigator.ai.studio';

const DEFAULT_URLS: Record<BscpMirrorScope, string> = {
  office: `${BSCP_MASTER_ORIGIN}/?tab=office-communication`,
  maintenance: `${BSCP_MASTER_ORIGIN}/?tab=maintenance-communication`,
  'full-app': `${BSCP_MASTER_ORIGIN}/`,
};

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

function formatCountdown(targetIso: string | null | undefined, nowMs: number): string {
  if (!targetIso) return 'Paused';
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return 'Scheduled';
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diffSec === 0) return 'Due now';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function getSafeMasterHref(rawUrl: string | null | undefined, scope: BscpMirrorScope): string {
  const fallback = DEFAULT_URLS[scope];
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return fallback;
    const host = parsed.hostname.toLowerCase();
    if (host === 'bscp-navigator.ai.studio' || host.endsWith('.bscp-navigator.ai.studio')) {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function getSafeAttachmentHref(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore non-URL strings
  }
  return null;
}

function isEntryCompleted(entry: {
  completed?: boolean;
  resolutionStatus: string;
}): boolean {
  if (typeof entry.completed === 'boolean') return entry.completed;
  return entry.resolutionStatus === 'Done';
}

function getOfficeInformationText(entry: StaffCommunicationEntry): string {
  if (entry.information && entry.information.trim()) return entry.information.trim();
  const subject = (entry.subject ?? '').trim();
  const message = (entry.message ?? '').trim();
  if (subject && message && message !== subject && !message.startsWith(subject)) {
    return `${subject}\n${message}`;
  }
  return message || subject;
}

function getMaintenanceInformationText(entry: MaintenanceLogEntry): string {
  if (entry.information && entry.information.trim()) return entry.information.trim();
  const title = (entry.issueTitle ?? '').trim();
  const desc = (entry.description ?? '').trim();
  if (title && desc && desc !== title && !desc.startsWith(title)) {
    return `${title}\n${desc}`;
  }
  return desc || title;
}

function renderAttachmentList(files: CommunicationAttachmentRef[] | undefined): React.ReactNode {
  if (!files || files.length === 0) return null;
  return (
    <ul className="mt-1.5 space-y-1">
      {files.map((file, idx) => {
        const href = getSafeAttachmentHref(file.url);
        return (
          <li
            key={`${file.name}-${idx}`}
            className="flex items-center gap-1.5 text-[11px] text-studio-accent-ink"
          >
            <Paperclip className="w-3 h-3 shrink-0 text-studio-ink-muted" aria-hidden="true" />
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium hover:underline truncate max-w-[260px]"
              >
                {file.name}
              </a>
            ) : (
              <span className="truncate max-w-[260px] text-studio-ink-secondary">{file.name}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const StaffCommunicationsMirrorView: React.FC<StaffCommunicationsMirrorViewProps> = ({
  scope,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    firebaseUser,
    hasCapability,
    signInWithGoogle,
    workspaceConnected,
    workspaceAccessToken,
  } = useSecurityContext();

  const isOffice = scope === 'office';
  const isMaintenance = scope === 'maintenance';
  const isFullApp = scope === 'full-app';

  const canView =
    authorized &&
    (isMaintenance
      ? hasCapability('tasks.view') || hasCapability('reports.view') || hasCapability('dashboard.view')
      : hasCapability('today.view') ||
        hasCapability('reports.view') ||
        hasCapability('dashboard.view'));

  const [mirror, setMirror] = useState<BscpStaffCommunicationsMirror | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'sync' | 'url' | 'import' | 'schedule' | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  // Office & Maintenance default directly to read-only Data View; Full App stays Live Mirror
  const [mirrorMode, setMirrorMode] = useState<'live' | 'data'>(isFullApp ? 'live' : 'data');
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  // Live countdown ticker for 30-minute auto-download
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Configurable BSCP Navigator frame URL (for Live Frame / Full App)
  const [urlDraft, setUrlDraft] = useState(DEFAULT_URLS[scope]);
  const [editingUrl, setEditingUrl] = useState(false);

  // Email & JSON Auto-Sync Source Settings
  const [showJsonConfig, setShowJsonConfig] = useState(false);
  const [gmailInboxDraft, setGmailInboxDraft] = useState('admin.hbahub@gmail.com');
  const [jsonUrlDraft, setJsonUrlDraft] = useState('');
  const [driveMatchDraft, setDriveMatchDraft] = useState(
    isMaintenance ? 'maintenance' : 'communications'
  );

  // Client-side filtering (default to Not Completed on Office & Maintenance tabs)
  const [searchQuery, setSearchQuery] = useState('');
  const [completedFilter, setCompletedFilter] = useState<'All' | 'Open' | 'Completed'>('Open');

  // Drag & drop / manual JSON bundle import
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pickScopedUrl = useCallback(
    (data: BscpStaffCommunicationsMirror | null): string => {
      if (!data) return DEFAULT_URLS[scope];
      if (scope === 'office') return getSafeMasterHref(data.officeUrl, scope);
      if (scope === 'maintenance') return getSafeMasterHref(data.maintenanceUrl, scope);
      return getSafeMasterHref(data.fullAppUrl, scope);
    },
    [scope]
  );

  const loadMirror = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const data = await bscpMirrorService.fetchMirror({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setMirror(data);
      setUrlDraft(pickScopedUrl(data));
      setGmailInboxDraft(data.gmailInboxAddress || 'admin.hbahub@gmail.com');
      setJsonUrlDraft(isOffice ? data.officeJsonUrl : isMaintenance ? data.maintenanceJsonUrl : '');
      setDriveMatchDraft(
        isOffice
          ? data.driveOfficeFileMatch || 'communications'
          : data.driveMaintenanceFileMatch || 'maintenance'
      );
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to load BSCP Navigator mirror.',
      });
    } finally {
      setLoading(false);
    }
  }, [activeIdentity.id, activePropertyId, canView, isMaintenance, isOffice, pickScopedUrl]);

  useEffect(() => {
    setNotice(null);
    setEditingUrl(false);
    setShowJsonConfig(false);
    setMirrorMode(isFullApp ? 'live' : 'data');
    setIframeLoaded(false);
    setIframeKey((k) => k + 1);
    setSearchQuery('');
    setCompletedFilter('Open');
    setUrlDraft(DEFAULT_URLS[scope]);
    void loadMirror();
  }, [isFullApp, loadMirror, scope]);

  // Refresh automatically whenever the background 30-min hook updates the mirror
  useEffect(() => {
    if (isFullApp) return;
    const onMirrorUpdated = () => {
      void loadMirror();
    };
    window.addEventListener('hba:bscp-mirror-updated', onMirrorUpdated);
    return () => {
      window.removeEventListener('hba:bscp-mirror-updated', onMirrorUpdated);
    };
  }, [isFullApp, loadMirror]);

  // Update countdown display every second while Auto-Sync is active
  useEffect(() => {
    if (isFullApp || !mirror?.autoSyncEnabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isFullApp, mirror?.autoSyncEnabled]);

  const safeMasterUrl = mirror ? pickScopedUrl(mirror) : getSafeMasterHref(urlDraft, scope);

  const handleSaveMasterUrl = async (targetUrl?: string) => {
    const candidate = (targetUrl ?? urlDraft).trim();
    if (!candidate) return;
    setBusyAction('url');
    setNotice(null);
    try {
      const updated = await bscpMirrorService.updateMasterUrl({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        masterUrl: candidate,
        scope,
      });
      setMirror(updated);
      const nextUrl = pickScopedUrl(updated);
      setUrlDraft(nextUrl);
      setEditingUrl(false);
      setIframeLoaded(false);
      setIframeKey((k) => k + 1);
      setNotice({
        tone: 'success',
        text: `Direct mirror link updated to ${nextUrl}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update BSCP Navigator link.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoSync = async (nextEnabled: boolean) => {
    setBusyAction('schedule');
    setNotice(null);
    try {
      const updated = await bscpMirrorService.updateAutoSyncSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        autoSyncEnabled: nextEnabled,
      });
      setMirror(updated);
      setNotice({
        tone: 'info',
        text: nextEnabled
          ? `Automatic email JSON check enabled every ${updated.autoSyncIntervalMinutes} minutes (${updated.gmailInboxAddress}).`
          : 'Automatic email JSON check paused.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update auto-check toggle.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleChangeInterval = async (minutes: number) => {
    setBusyAction('schedule');
    setNotice(null);
    try {
      const updated = await bscpMirrorService.updateAutoSyncSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        autoSyncIntervalMinutes: minutes,
        autoSyncEnabled: true,
      });
      setMirror(updated);
      setNotice({
        tone: 'success',
        text: `Automatic email JSON check set to every ${updated.autoSyncIntervalMinutes} minutes.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update sync interval.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectGmail = async () => {
    setBusyAction('sync');
    setNotice(null);
    try {
      await signInWithGoogle();
      setNotice({
        tone: 'success',
        text: `Gmail connected. Checking ${mirror?.gmailInboxAddress || gmailInboxDraft} for BSCP JSON emails automatically…`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to connect Google Gmail. Please sign in with admin.hbahub@gmail.com.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckEmailNow = async (overrideUrl?: string, overrideInbox?: string) => {
    if (isFullApp) return;
    setBusyAction('sync');
    setNotice(null);
    const syncScope: 'office' | 'maintenance' = isOffice ? 'office' : 'maintenance';
    const targetInbox = (
      overrideInbox ??
      mirror?.gmailInboxAddress ??
      gmailInboxDraft ??
      'admin.hbahub@gmail.com'
    ).trim();
    const configuredUrl =
      overrideUrl !== undefined
        ? overrideUrl.trim()
        : isOffice
        ? mirror?.officeJsonUrl ?? ''
        : mirror?.maintenanceJsonUrl ?? '';

    try {
      let updatedMirror: BscpStaffCommunicationsMirror | null = null;
      const messages: string[] = [];
      let anySuccess = false;

      // 1. Primary path: scan connected Gmail inbox for BSCP JSON attachments or inline JSON
      if (workspaceConnected && workspaceAccessToken) {
        const gmailRes = await bscpMirrorService.syncFromGmailJson({
          accessToken: workspaceAccessToken,
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          scope: 'all',
          inboxAddress: targetInbox,
          lastOfficeEmailId: mirror?.lastOfficeEmailId,
          lastMaintenanceEmailId: mirror?.lastMaintenanceEmailId,
          force: true,
        });
        if (gmailRes.mirror) updatedMirror = gmailRes.mirror;
        if (gmailRes.downloaded) {
          anySuccess = true;
          messages.push(gmailRes.message);
          window.dispatchEvent(
            new CustomEvent('hba:bscp-mirror-updated', {
              detail: { propertyId: activePropertyId },
            })
          );
        } else {
          messages.push(gmailRes.message);
        }
      }

      // 2. Optional fallback: direct JSON URL download if configured and Gmail didn't update
      if (!anySuccess && configuredUrl) {
        const res = await bscpMirrorService.syncJsonNow({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          scope: syncScope,
          jsonUrl: configuredUrl,
        });
        updatedMirror = res.mirror;
        if (res.downloaded) {
          anySuccess = true;
          messages.push(res.message);
        } else {
          messages.push(res.message);
        }
      }

      // 3. If Gmail isn't connected and no fallback URL exists, guide user to sign in with Gmail
      if (!anySuccess && (!workspaceConnected || !workspaceAccessToken) && !configuredUrl) {
        messages.push(
          `Connect Gmail (${targetInbox}) so HBA AI Hub can read emailed BSCP JSON files automatically.`
        );
      }

      if (updatedMirror) setMirror(updatedMirror);
      setNotice({
        tone: anySuccess ? 'success' : 'info',
        text: messages.join(' '),
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to check Gmail for JSON files.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveJsonSourceAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFullApp) return;
    setBusyAction('schedule');
    setNotice(null);
    const cleanedInbox = gmailInboxDraft.trim() || 'admin.hbahub@gmail.com';
    try {
      const updated = await bscpMirrorService.updateAutoSyncSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        autoSyncEnabled: true,
        gmailInboxAddress: cleanedInbox,
        ...(isOffice
          ? {
              officeJsonUrl: jsonUrlDraft.trim(),
              driveOfficeFileMatch: driveMatchDraft.trim() || 'communications',
            }
          : {
              maintenanceJsonUrl: jsonUrlDraft.trim(),
              driveMaintenanceFileMatch: driveMatchDraft.trim() || 'maintenance',
            }),
      });
      setMirror(updated);
      setGmailInboxDraft(updated.gmailInboxAddress);
      setShowJsonConfig(false);
      await handleCheckEmailNow(jsonUrlDraft.trim(), updated.gmailInboxAddress);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save email & JSON settings.',
      });
      setBusyAction(null);
    }
  };

  const handleImportJsonFile = async (files: FileList | File[]) => {
    const file = files[0];
    if (!file || isFullApp) return;
    setBusyAction('import');
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Selected file is not a valid JSON sync bundle.');
      }

      if (isOffice) {
        const officeEntries = Array.isArray(parsed.officeEntries)
          ? parsed.officeEntries
          : Array.isArray(parsed.officeCommunications)
          ? parsed.officeCommunications
          : Array.isArray(parsed.officeCommunication)
          ? parsed.officeCommunication
          : Array.isArray(parsed.office_communication)
          ? parsed.office_communication
          : Array.isArray(parsed.office)
          ? parsed.office
          : Array.isArray(parsed.entries)
          ? parsed.entries
          : Array.isArray(parsed.items)
          ? parsed.items
          : Array.isArray(parsed)
          ? (parsed as unknown[])
          : undefined;

        if (!officeEntries) {
          throw new Error(
            'JSON file must contain Office Communication entries from BSCP Navigator.'
          );
        }

        const updated = await bscpMirrorService.ingestSnapshot({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          scope: 'office',
          source: 'BSCP JSON Bundle',
          note: `Imported Office Communication JSON "${file.name}".`,
          logType: 'communications',
          officeEntries,
        });
        setMirror(updated);
        setMirrorMode('data');
        setNotice({
          tone: 'success',
          text: `Imported "${file.name}" into Office Communication (${updated.officeEntries.length} entries).`,
        });
      } else {
        const maintenanceEntries = Array.isArray(parsed.maintenanceEntries)
          ? parsed.maintenanceEntries
          : Array.isArray(parsed.maintenanceCommunications)
          ? parsed.maintenanceCommunications
          : Array.isArray(parsed.maintenanceCommunication)
          ? parsed.maintenanceCommunication
          : Array.isArray(parsed.maintenance_communication)
          ? parsed.maintenance_communication
          : Array.isArray(parsed.maintenance)
          ? parsed.maintenance
          : Array.isArray(parsed.entries)
          ? parsed.entries
          : Array.isArray(parsed.items)
          ? parsed.items
          : Array.isArray(parsed)
          ? (parsed as unknown[])
          : undefined;

        if (!maintenanceEntries) {
          throw new Error(
            'JSON file must contain Maintenance Communication entries from BSCP Navigator.'
          );
        }

        const updated = await bscpMirrorService.ingestSnapshot({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          scope: 'maintenance',
          source: 'BSCP JSON Bundle',
          note: `Imported Maintenance Communication JSON "${file.name}".`,
          logType: 'maintenance',
          maintenanceEntries,
        });
        setMirror(updated);
        setMirrorMode('data');
        setNotice({
          tone: 'success',
          text: `Imported "${file.name}" into Maintenance Communication (${updated.maintenanceEntries.length} entries).`,
        });
      }
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to import BSCP Navigator JSON file.',
      });
    } finally {
      setBusyAction(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const filteredOfficeEntries = useMemo<StaffCommunicationEntry[]>(() => {
    const list = mirror?.officeEntries ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((e) => {
      const done = isEntryCompleted(e);
      if (completedFilter === 'Open' && done) return false;
      if (completedFilter === 'Completed' && !done) return false;
      if (!q) return true;
      const info = getOfficeInformationText(e).toLowerCase();
      const enteredBy = (e.enteredBy ?? e.staffMember ?? '').toLowerCase();
      const reply = (e.replyOrAdditionalInfo ?? e.resolutionNotes ?? '').toLowerCase();
      const fileNames = (e.files ?? []).map((f) => f.name.toLowerCase()).join(' ');
      const completedBy = (e.completedBy ?? '').toLowerCase();
      return (
        e.date.toLowerCase().includes(q) ||
        enteredBy.includes(q) ||
        info.includes(q) ||
        fileNames.includes(q) ||
        reply.includes(q) ||
        (e.completedDate ?? '').toLowerCase().includes(q) ||
        completedBy.includes(q)
      );
    });
  }, [completedFilter, mirror?.officeEntries, searchQuery]);

  const filteredMaintenanceEntries = useMemo<MaintenanceLogEntry[]>(() => {
    const list = mirror?.maintenanceEntries ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((e) => {
      const done = isEntryCompleted(e);
      if (completedFilter === 'Open' && done) return false;
      if (completedFilter === 'Completed' && !done) return false;
      if (!q) return true;
      const info = getMaintenanceInformationText(e).toLowerCase();
      const reply = (e.replyOrAdditionalInfo ?? e.resolutionNotes ?? '').toLowerCase();
      const fileNames = (e.files ?? []).map((f) => f.name.toLowerCase()).join(' ');
      return (
        e.dateReported.toLowerCase().includes(q) ||
        (e.time ?? '').toLowerCase().includes(q) ||
        (e.loggedBy ?? '').toLowerCase().includes(q) ||
        (e.reportedBy ?? '').toLowerCase().includes(q) ||
        info.includes(q) ||
        fileNames.includes(q) ||
        reply.includes(q) ||
        (e.completedDate ?? '').toLowerCase().includes(q) ||
        (e.completedBy ?? '').toLowerCase().includes(q)
      );
    });
  }, [completedFilter, mirror?.maintenanceEntries, searchQuery]);

  const pageTitle = isOffice
    ? 'Office Communication'
    : isMaintenance
    ? 'Maintenance Communication'
    : 'BSCP Navigator (Full App)';

  const pageSubtitleTarget = isOffice
    ? 'Office Communication'
    : isMaintenance
    ? 'Maintenance Communication'
    : 'Whole App';

  const scopedTotalCount = isOffice
    ? mirror?.officeEntries.length ?? 0
    : isMaintenance
    ? mirror?.maintenanceEntries.length ?? 0
    : mirror?.totalEntries ?? 0;

  const scopedOpenCount = isOffice
    ? (mirror?.officeEntries ?? []).filter((e) => !isEntryCompleted(e)).length
    : isMaintenance
    ? (mirror?.maintenanceEntries ?? []).filter((e) => !isEntryCompleted(e)).length
    : mirror?.openCount ?? 0;

  const scopedDoneCount = isOffice
    ? (mirror?.officeEntries ?? []).filter((e) => isEntryCompleted(e)).length
    : isMaintenance
    ? (mirror?.maintenanceEntries ?? []).filter((e) => isEntryCompleted(e)).length
    : mirror?.doneCount ?? 0;

  const scopedWithRepliesOrFilesCount = useMemo(() => {
    if (isOffice) {
      return (mirror?.officeEntries ?? []).filter(
        (e) => Boolean(e.replyOrAdditionalInfo || e.resolutionNotes || (e.files && e.files.length > 0))
      ).length;
    }
    if (isMaintenance) {
      return (mirror?.maintenanceEntries ?? []).filter(
        (e) => Boolean(e.replyOrAdditionalInfo || e.resolutionNotes || (e.files && e.files.length > 0))
      ).length;
    }
    return 0;
  }, [isMaintenance, isOffice, mirror?.maintenanceEntries, mirror?.officeEntries]);

  const targetInboxAddress = mirror?.gmailInboxAddress || gmailInboxDraft || 'admin.hbahub@gmail.com';
  const connectedEmail = firebaseUser?.email?.trim() || '';
  const connectedEmailMatchesInbox =
    Boolean(connectedEmail) &&
    connectedEmail.toLowerCase() === targetInboxAddress.toLowerCase();

  if (!canView) {
    return (
      <div className="flex-1 overflow-y-auto p-6 bg-studio-canvas">
        <div className="max-w-xl mx-auto bg-studio-surface border border-studio-border rounded-md p-6 space-y-2">
          <div className="flex items-center gap-2 text-studio-ink font-semibold text-sm">
            <Lock className="w-4 h-4 text-red-700 dark:text-red-400" aria-hidden="true" />
            <span>{pageTitle} Restricted</span>
          </div>
          <p className="text-xs text-studio-ink-secondary">
            {denialReason ?? `You do not have permission to view ${pageTitle} for this property.`}
          </p>
        </div>
      </div>
    );
  }

  const effectiveMode = isFullApp ? 'live' : mirrorMode;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas overflow-hidden">
      {/* Top Workspace Header */}
      <div className="bg-studio-surface border-b border-studio-border px-5 py-3.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isOffice ? (
                <MessagesSquare className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
              ) : isMaintenance ? (
                <Wrench className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
              ) : (
                <Globe className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              )}
              <h1 className="text-base font-bold text-studio-ink tracking-tight truncate">
                {pageTitle}
              </h1>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-studio-ink-muted">
              <span>
                Master source:{' '}
                <a
                  href={safeMasterUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-studio-accent-ink hover:underline"
                >
                  bscp-navigator.ai.studio
                </a>{' '}
                ({pageSubtitleTarget})
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isFullApp
                  ? 'Live whole-app mirror'
                  : `Auto-updated from ${targetInboxAddress} JSON emails`}
              </span>
              {!isFullApp && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {mirror?.lastSyncedAt
                      ? `Updated ${formatDateTimeShort(mirror.lastSyncedAt)}`
                      : 'Awaiting first JSON email'}
                    {mirror?.lastSyncSource ? ` (${mirror.lastSyncSource})` : ''}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isFullApp && (
              <div
                role="tablist"
                aria-label={`${pageTitle} view mode`}
                className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'data'}
                  onClick={() => setMirrorMode('data')}
                  className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    effectiveMode === 'data'
                      ? 'bg-studio-surface text-studio-ink shadow-xs'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isOffice ? 'Office Data View' : 'Maintenance Data View'}</span>
                  <span className="font-mono tabular-nums text-[11px] text-studio-ink-muted">
                    ({scopedTotalCount})
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'live'}
                  onClick={() => setMirrorMode('live')}
                  className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    effectiveMode === 'live'
                      ? 'bg-studio-surface text-studio-ink shadow-xs'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Live Frame</span>
                </button>
              </div>
            )}

            {!isFullApp &&
              (workspaceConnected && workspaceAccessToken ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleCheckEmailNow()}
                  className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                >
                  {busyAction === 'sync' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Check Email Now</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConnectGmail()}
                  className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                >
                  {busyAction === 'sync' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Connect Gmail</span>
                </button>
              ))}

            <a
              href={safeMasterUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`h-8 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isFullApp
                  ? 'bg-studio-accent hover:bg-studio-accent-hover text-white'
                  : 'border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink'
              }`}
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Open in BSCP Navigator</span>
            </a>
          </div>
        </div>

        {/* Email JSON Auto-Update Schedule Strip (Office & Maintenance) */}
        {!isFullApp && (
          <div className="mt-3 pt-3 border-t border-studio-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-studio-ink-secondary">
                <span className="inline-flex items-center gap-1.5 font-semibold text-studio-ink">
                  <Mail className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  <span>
                    Email JSON Sync ({targetInboxAddress}):{' '}
                    {mirror?.autoSyncEnabled
                      ? `Every ${mirror.autoSyncIntervalMinutes} min`
                      : 'Paused'}
                  </span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-studio-accent-ink">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>
                    Next check:{' '}
                    {mirror?.autoSyncEnabled
                      ? formatCountdown(mirror?.nextAutoSyncAt, nowMs)
                      : 'Paused'}
                  </span>
                </span>
                <span aria-hidden="true">·</span>
                {workspaceConnected && workspaceAccessToken ? (
                  <span
                    className={
                      connectedEmailMatchesInbox
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-amber-700 dark:text-amber-400 font-medium'
                    }
                  >
                    {connectedEmail
                      ? connectedEmailMatchesInbox
                        ? `Gmail connected (${connectedEmail})`
                        : `Connected as ${connectedEmail} — sign in as ${targetInboxAddress} to read its inbox`
                      : 'Gmail connected'}
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    Gmail not connected — click Connect Gmail
                  </span>
                )}
                {mirror?.lastEmailSubject && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-studio-ink-muted truncate max-w-[300px]">
                      Last email: {mirror.lastEmailSubject}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label htmlFor="bscp-interval-select" className="sr-only">
                  Auto-check email interval
                </label>
                <select
                  id="bscp-interval-select"
                  disabled={busyAction !== null}
                  value={mirror?.autoSyncIntervalMinutes ?? 30}
                  onChange={(e) => void handleChangeInterval(Number(e.target.value))}
                  className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 text-xs font-medium text-studio-ink tabular-nums"
                >
                  <option value={5}>Every 5 min</option>
                  <option value={15}>Every 15 min</option>
                  <option value={30}>Every 30 min</option>
                  <option value={60}>Every 60 min</option>
                </select>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleToggleAutoSync(!(mirror?.autoSyncEnabled ?? true))}
                  className={`h-7 px-2.5 rounded border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    mirror?.autoSyncEnabled
                      ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
                      : 'border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover'
                  }`}
                >
                  {mirror?.autoSyncEnabled ? 'Auto-Check: On' : 'Auto-Check: Off'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowJsonConfig((prev) => !prev)}
                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-xs font-medium text-studio-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Settings2 className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                  <span>Email &amp; Source</span>
                </button>
              </div>
            </div>

            {showJsonConfig && (
              <form
                onSubmit={(e) => void handleSaveJsonSourceAndSync(e)}
                className="bg-studio-muted/60 border border-studio-border rounded p-3.5 space-y-3 text-xs"
              >
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="bscp-gmail-inbox-input"
                      className="block font-semibold text-studio-ink"
                    >
                      Gmail Inbox Receiving BSCP JSON Exports
                    </label>
                    <input
                      id="bscp-gmail-inbox-input"
                      type="email"
                      value={gmailInboxDraft}
                      onChange={(e) => setGmailInboxDraft(e.target.value)}
                      placeholder="admin.hbahub@gmail.com"
                      className="w-full h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <p className="text-[11px] text-studio-ink-muted">
                        Send Office &amp; Maintenance `.json` files (attachment or inline JSON) to{' '}
                        <span className="font-mono text-studio-ink">{gmailInboxDraft || 'admin.hbahub@gmail.com'}</span>.
                      </p>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleConnectGmail()}
                        className="text-[11px] font-semibold text-studio-accent-ink hover:underline whitespace-nowrap"
                      >
                        {workspaceConnected ? 'Switch Gmail Account' : 'Connect Gmail'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="bscp-json-url-input"
                      className="block font-semibold text-studio-ink"
                    >
                      Optional Fallback JSON Link ({isOffice ? 'Office' : 'Maintenance'})
                    </label>
                    <input
                      id="bscp-json-url-input"
                      type="url"
                      value={jsonUrlDraft}
                      onChange={(e) => setJsonUrlDraft(e.target.value)}
                      placeholder="Optional direct JSON URL (leave blank to use Gmail emails)"
                      className="w-full h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
                    />
                    <p className="text-[11px] text-studio-ink-muted">
                      Leave blank when using emailed JSON files. Both Office and Maintenance tabs auto-classify emailed `.json` attachments.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-studio-ink-muted">
                    Tip: HBA AI Hub checks {gmailInboxDraft || 'admin.hbahub@gmail.com'} automatically every {mirror?.autoSyncIntervalMinutes ?? 30} min and skips emails already imported.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowJsonConfig(false)}
                      className="h-8 px-3 rounded border border-studio-border bg-studio-surface text-xs font-medium text-studio-ink-secondary"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Save &amp; Check Email
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`px-5 py-2.5 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
            notice.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
              : notice.tone === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
              : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-semibold hover:underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* MODE 1: LIVE EMBEDDED FRAME */}
      {effectiveMode === 'live' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="bg-studio-muted/60 border-b border-studio-border px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0 text-xs text-studio-ink-secondary">
              <Link2 className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
              <span className="font-medium text-studio-ink whitespace-nowrap">
                {isOffice
                  ? 'Office Mirror Link:'
                  : isMaintenance
                  ? 'Maintenance Mirror Link:'
                  : 'Whole App Mirror Link:'}
              </span>
              <span className="font-mono text-[11px] text-studio-accent-ink truncate max-w-[440px]">
                {safeMasterUrl}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {editingUrl ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveMasterUrl();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <label htmlFor="bscp-mirror-url-input" className="sr-only">
                    BSCP Navigator Mirror URL
                  </label>
                  <input
                    id="bscp-mirror-url-input"
                    type="url"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    placeholder={DEFAULT_URLS[scope]}
                    className="h-7 w-72 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs font-mono text-studio-ink focus:outline-none focus:border-studio-accent"
                  />
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="h-7 px-2.5 rounded bg-studio-accent text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlDraft(safeMasterUrl);
                      setEditingUrl(false);
                    }}
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink-secondary whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setEditingUrl(true)}
                    className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-xs font-medium text-studio-ink-secondary whitespace-nowrap shrink-0"
                  >
                    Edit Link
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIframeLoaded(false);
                      setIframeKey((k) => k + 1);
                    }}
                    className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-xs font-medium text-studio-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>Reload</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex-1 relative min-h-0 bg-studio-surface">
            {!iframeLoaded && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-studio-muted/60 text-xs text-studio-ink-muted z-10 pointer-events-none">
                <Loader2 className="w-5 h-5 animate-spin text-studio-accent-ink" aria-hidden="true" />
                <span>Connecting live frame to {safeMasterUrl}…</span>
              </div>
            )}
            <iframe
              key={`${scope}-${iframeKey}`}
              src={safeMasterUrl}
              title={`BSCP Navigator — ${pageTitle}`}
              onLoad={() => setIframeLoaded(true)}
              className="w-full h-full border-0 bg-studio-surface"
              allow="clipboard-read; clipboard-write"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>

          <div className="bg-studio-surface border-t border-studio-border px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-studio-ink-muted shrink-0">
            <span>
              <strong className="text-studio-ink">BSCP Navigator</strong> is the master system.
              {!isFullApp && ' Switch back to Data View to inspect auto-synced JSON records.'}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              {!isFullApp && (
                <button
                  type="button"
                  onClick={() => setMirrorMode('data')}
                  className="font-semibold text-studio-accent-ink hover:underline whitespace-nowrap"
                >
                  Back to {isOffice ? 'Office Data View' : 'Maintenance Data View'}
                </button>
              )}
              <a
                href={safeMasterUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
              >
                Open Full Window
              </a>
            </div>
          </div>
        </div>
      ) : (
        /* MODE 2: READ-ONLY 1-TO-1 JSON DATA VIEW (OFFICE OR MAINTENANCE ONLY) */
        <div
          className={`flex-1 overflow-y-auto p-5 space-y-5 ${
            dragActive ? 'ring-2 ring-inset ring-studio-accent bg-blue-50/50 dark:bg-blue-950/30' : ''
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              void handleImportJsonFile(e.dataTransfer.files);
            }
          }}
        >
          <div className="max-w-7xl mx-auto space-y-5">
            {/* 4-Column Tabular KPI Strip */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-studio-surface border border-studio-border rounded-md p-4">
                <div className="text-xs text-studio-ink-muted">
                  {isOffice ? 'Office Entries' : 'Maintenance Entries'}
                </div>
                <div className="mt-1 text-2xl font-bold text-studio-ink font-mono tabular-nums">
                  {scopedTotalCount}
                </div>
                <div className="mt-1 text-xs text-studio-ink-muted">Synced from BSCP JSON</div>
              </div>

              <div className="bg-studio-surface border border-studio-border rounded-md p-4">
                <div className="text-xs text-studio-ink-muted">Not Completed</div>
                <div
                  className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                    scopedOpenCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-studio-ink'
                  }`}
                >
                  {scopedOpenCount}
                </div>
                <div className="mt-1 text-xs text-studio-ink-muted">Awaiting completion</div>
              </div>

              <div className="bg-studio-surface border border-studio-border rounded-md p-4">
                <div className="text-xs text-studio-ink-muted">Completed</div>
                <div className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                  {scopedDoneCount}
                </div>
                <div className="mt-1 text-xs text-studio-ink-muted">Marked completed in BSCP</div>
              </div>

              <div className="bg-studio-surface border border-studio-border rounded-md p-4">
                <div className="text-xs text-studio-ink-muted">With Replies / Files</div>
                <div className="mt-1 text-2xl font-bold text-studio-ink font-mono tabular-nums">
                  {scopedWithRepliesOrFilesCount}
                </div>
                <div className="mt-1 text-xs text-studio-ink-muted">Entries with notes or attachments</div>
              </div>
            </section>

            {/* Scoped Data Table Card */}
            <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-studio-border flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-bold text-studio-ink">{pageTitle}</span>
                  <span className="text-studio-ink-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-studio-ink-muted">
                    Auto-updates every {mirror?.autoSyncIntervalMinutes ?? 30} min ·{' '}
                    <a
                      href={safeMasterUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-studio-accent-ink hover:underline"
                    >
                      Edit in BSCP Navigator
                    </a>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleImportJsonFile(e.target.files);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {busyAction === 'import' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    )}
                    <span>Import JSON File</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onAskAssistant(
                        isOffice
                          ? `Review the mirrored BSCP Navigator Office Communication log for ${
                              activeProperty?.name ?? 'BSCP'
                            } (${scopedOpenCount} not completed of ${scopedTotalCount} total) and summarise shift handover priorities.`
                          : `Review the mirrored BSCP Navigator Maintenance Communication log for ${
                              activeProperty?.name ?? 'BSCP'
                            } (${scopedOpenCount} not completed of ${scopedTotalCount} total) and prioritise today's maintenance actions.`
                      )
                    }
                    className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-accent-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ask AI</span>
                  </button>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search
                    className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="bscp-mirror-search" className="sr-only">
                    Filter {pageTitle}
                  </label>
                  <input
                    id="bscp-mirror-search"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isOffice
                        ? 'Search date, entered by, information, files, replies, or completed by…'
                        : 'Search date, logged by, reported by, information, files, replies, or completed by…'
                    }
                    className="w-full h-8 pl-8 pr-3 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
                  />
                </div>

                <div
                  role="group"
                  aria-label="Filter by completion status"
                  className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border"
                >
                  {(['Open', 'Completed', 'All'] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setCompletedFilter(option)}
                      className={`h-7 px-3 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        completedFilter === option
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      {option === 'Open' ? 'Not Completed' : option}
                    </button>
                  ))}
                </div>
              </div>

              {/* Loading / Empty / Scoped Table */}
              {loading ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3, 4].map((row) => (
                    <div
                      key={row}
                      className="h-10 rounded bg-studio-canvas animate-pulse"
                      aria-hidden="true"
                    />
                  ))}
                </div>
              ) : isOffice ? (
                filteredOfficeEntries.length === 0 ? (
                  (mirror?.officeEntries.length ?? 0) > 0 ? (
                    <div className="p-10 text-center space-y-3">
                      <p className="text-sm font-semibold text-studio-ink">
                        {searchQuery.trim()
                          ? 'No Office Communication items match your search'
                          : completedFilter === 'Open'
                          ? 'All Office Communication items are completed'
                          : 'No completed Office Communication items yet'}
                      </p>
                      <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
                        {scopedTotalCount} total synced record{scopedTotalCount === 1 ? '' : 's'} available ({scopedOpenCount} not completed · {scopedDoneCount} completed).
                      </p>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setCompletedFilter('All');
                          }}
                          className="h-8 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink"
                        >
                          Show All Entries
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-10 text-center space-y-3">
                      <p className="text-sm font-semibold text-studio-ink">
                        No Office Communication JSON email synced yet
                      </p>
                      <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
                        Send your BSCP Navigator Office Communication `.json` file to{' '}
                        <span className="font-mono text-studio-ink">{targetInboxAddress}</span> and connect Gmail here — HBA AI Hub will automatically read emailed JSON files and keep this page updated.
                      </p>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        {workspaceConnected && workspaceAccessToken ? (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleCheckEmailNow()}
                            className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Check {targetInboxAddress} Now</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleConnectGmail()}
                            className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Connect Gmail ({targetInboxAddress})</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="h-8 px-3.5 rounded border border-studio-border-strong bg-studio-surface text-xs font-semibold text-studio-ink"
                        >
                          Import JSON File
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-studio-border bg-studio-muted/60 text-[11px] font-semibold text-studio-ink-muted">
                          <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Entered By</th>
                          <th className="py-2.5 px-4">Information and Files</th>
                          <th className="py-2.5 px-4">Reply or additional information</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Completed</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Completed Date</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Completed By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-studio-border text-xs">
                        {filteredOfficeEntries.map((entry) => {
                          const completed = isEntryCompleted(entry);
                          const infoText = getOfficeInformationText(entry);
                          const replyText = (
                            entry.replyOrAdditionalInfo ??
                            entry.resolutionNotes ??
                            ''
                          ).trim();
                          const completedBy =
                            entry.completedBy || (completed ? entry.updatedBy : '') || '';

                          return (
                            <tr
                              key={entry.id}
                              className="hover:bg-studio-surface-hover transition-colors align-top"
                            >
                              <td className="py-3 px-4 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                                {entry.date || '—'}
                              </td>
                              <td className="py-3 px-4 font-semibold text-studio-ink whitespace-nowrap">
                                {entry.enteredBy || entry.staffMember || '—'}
                              </td>
                              <td className="py-3 px-4 min-w-[260px] max-w-[420px]">
                                {infoText ? (
                                  <p className="text-studio-ink leading-relaxed whitespace-pre-line">
                                    {infoText}
                                  </p>
                                ) : (
                                  <span className="text-studio-ink-muted">—</span>
                                )}
                                {renderAttachmentList(entry.files)}
                              </td>
                              <td className="py-3 px-4 min-w-[220px] max-w-[360px]">
                                {replyText ? (
                                  <p className="text-studio-ink-secondary leading-relaxed whitespace-pre-line">
                                    {replyText}
                                  </p>
                                ) : (
                                  <span className="text-studio-ink-muted">—</span>
                                )}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <span
                                  className={
                                    completed
                                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                      : 'text-amber-700 dark:text-amber-400 font-semibold'
                                  }
                                >
                                  {completed ? 'Yes' : 'No'}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                                {entry.completedDate || '—'}
                              </td>
                              <td className="py-3 px-4 text-studio-ink-secondary whitespace-nowrap">
                                {completedBy || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : filteredMaintenanceEntries.length === 0 ? (
                (mirror?.maintenanceEntries.length ?? 0) > 0 ? (
                  <div className="p-10 text-center space-y-3">
                    <p className="text-sm font-semibold text-studio-ink">
                      {searchQuery.trim()
                        ? 'No Maintenance Communication items match your search'
                        : completedFilter === 'Open'
                        ? 'All Maintenance Communication items are completed'
                        : 'No completed Maintenance Communication items yet'}
                    </p>
                    <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
                      {scopedTotalCount} total synced record{scopedTotalCount === 1 ? '' : 's'} available ({scopedOpenCount} not completed · {scopedDoneCount} completed).
                    </p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setCompletedFilter('All');
                        }}
                        className="h-8 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink"
                      >
                        Show All Entries
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-10 text-center space-y-3">
                    <p className="text-sm font-semibold text-studio-ink">
                      No Maintenance Communication JSON email synced yet
                    </p>
                    <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
                      Send your BSCP Navigator Maintenance Communication `.json` file to{' '}
                      <span className="font-mono text-studio-ink">{targetInboxAddress}</span> and connect Gmail here — HBA AI Hub will automatically read emailed JSON files and keep this page updated.
                    </p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      {workspaceConnected && workspaceAccessToken ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleCheckEmailNow()}
                          className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Check {targetInboxAddress} Now</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleConnectGmail()}
                          className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Connect Gmail ({targetInboxAddress})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-3.5 rounded border border-studio-border-strong bg-studio-surface text-xs font-semibold text-studio-ink"
                      >
                        Import JSON File
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-studio-border bg-studio-muted/60 text-[11px] font-semibold text-studio-ink-muted">
                        <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Time</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Logged By</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Reported By</th>
                        <th className="py-2.5 px-4">Information and Files</th>
                        <th className="py-2.5 px-4">Reply or additional information</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Completed</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Completed Date</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Completed By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-studio-border text-xs">
                      {filteredMaintenanceEntries.map((entry) => {
                        const completed = isEntryCompleted(entry);
                        const infoText = getMaintenanceInformationText(entry);
                        const replyText = (
                          entry.replyOrAdditionalInfo ??
                          entry.resolutionNotes ??
                          ''
                        ).trim();
                        const completedBy =
                          entry.completedBy || (completed ? entry.updatedBy : '') || '';

                        return (
                          <tr
                            key={entry.id}
                            className="hover:bg-studio-surface-hover transition-colors align-top"
                          >
                            <td className="py-3 px-4 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                              {entry.dateReported || '—'}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                              {entry.time || '—'}
                            </td>
                            <td className="py-3 px-4 font-semibold text-studio-ink whitespace-nowrap">
                              {entry.loggedBy || '—'}
                            </td>
                            <td className="py-3 px-4 text-studio-ink-secondary whitespace-nowrap">
                              {entry.reportedBy || '—'}
                            </td>
                            <td className="py-3 px-4 min-w-[240px] max-w-[380px]">
                              {infoText ? (
                                <p className="text-studio-ink leading-relaxed whitespace-pre-line">
                                  {infoText}
                                </p>
                              ) : (
                                <span className="text-studio-ink-muted">—</span>
                              )}
                              {renderAttachmentList(entry.files)}
                            </td>
                            <td className="py-3 px-4 min-w-[200px] max-w-[320px]">
                              {replyText ? (
                                <p className="text-studio-ink-secondary leading-relaxed whitespace-pre-line">
                                  {replyText}
                                </p>
                              ) : (
                                <span className="text-studio-ink-muted">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={
                                  completed
                                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                    : 'text-amber-700 dark:text-amber-400 font-semibold'
                                }
                              >
                                {completed ? 'Yes' : 'No'}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                              {entry.completedDate || '—'}
                            </td>
                            <td className="py-3 px-4 text-studio-ink-secondary whitespace-nowrap">
                              {completedBy || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {(mirror?.lastSyncNote || mirror?.lastAutoSyncStatus) && (
                <div className="px-4 py-2.5 border-t border-studio-border bg-studio-muted/60 text-[11px] text-studio-ink-muted flex flex-wrap items-center justify-between gap-2">
                  <span>{mirror.lastSyncNote ?? mirror.lastAutoSyncStatus}</span>
                  <span>Drag &amp; drop a BSCP JSON file anywhere here for instant update</span>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
