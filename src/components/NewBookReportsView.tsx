import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookPlus,
  CheckCircle2,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderSync,
  Globe,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { knowledgeService } from '../services/knowledgeService';
import { localPersistence } from '../services/localPersistence';
import { reportDirectoryService } from '../services/reportDirectoryService';
import type {
  ReportCategory,
  ReportDirectorySummary,
  SavedReportFile,
} from '../types/hba';
import { PdfDocumentViewer } from './PdfDocumentViewer';

const DEFAULT_NEWBOOK_URL = 'https://app.newbook.cloud';
const NEWBOOK_PRESETS: Array<{ label: string; url: string }> = [
  { label: 'NewBook AU / Global', url: 'https://app.newbook.cloud' },
  { label: 'NewBook EU / UK', url: 'https://appeu.newbook.cloud' },
];

const REPORT_CATEGORIES: ReportCategory[] = [
  'Arrivals & Departures',
  'Occupancy & Revenue',
  'In-House Guests',
  'Guest Surveys',
  'Staff Communication',
  'Maintenance & Tasks',
  'Financial / EOD',
  'General Report',
];

const SUPPORTED_EXTENSIONS = new Set([
  '.csv',
  '.tsv',
  '.xlsx',
  '.xls',
  '.docx',
  '.doc',
  '.txt',
  '.md',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.pdf',
]);

type WorkspaceLayout = 'split' | 'portal' | 'reports';

interface FileSystemFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface FileSystemDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
}

type WindowWithDirectoryPicker = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandleLike>;
};

function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes || 0)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot === -1) return '';
  return fileName.slice(dot).toLowerCase();
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const NewBookReportsView: React.FC = () => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    hasCapability,
    refreshOperationalContext,
  } = useSecurityContext();

  const canViewReports = authorized && hasCapability('reports.view');
  const canManageReports =
    canViewReports &&
    (hasCapability('knowledge.manage') || hasCapability('settings.view'));

  // Workspace layout — opens in Reports view as standard
  const [layout, setLayout] = useState<WorkspaceLayout>('reports');

  // NewBook portal URL (persisted per property)
  const [portalUrl, setPortalUrl] = useState<string>(() => {
    const prefs = localPersistence.loadPrefs();
    const saved = prefs.newbookPortalUrls?.[activePropertyId];
    return sanitizeHttpUrl(saved ?? '') ?? DEFAULT_NEWBOOK_URL;
  });
  const [urlDraft, setUrlDraft] = useState<string>(portalUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [showEmbeddedFrame, setShowEmbeddedFrame] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);

  // Reports directory state
  const [reports, setReports] = useState<SavedReportFile[]>([]);
  const [summary, setSummary] = useState<ReportDirectorySummary>({
    directoryLabel: `data/pms-reports/${activePropertyId}`,
    totalFiles: 0,
    aiEnabledCount: 0,
    totalSizeBytes: 0,
  });
  const [loadingList, setLoadingList] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Selected report & viewer state
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<SavedReportFile | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewerTab, setViewerTab] = useState<'table' | 'pdf' | 'raw'>('table');
  const [readerFullScreen, setReaderFullScreen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [copyingToKb, setCopyingToKb] = useState(false);

  // Local folder link (File System Access API + auto-watch + webkitdirectory fallback)
  const [linkedFolderHandle, setLinkedFolderHandle] =
    useState<FileSystemDirectoryHandleLike | null>(null);
  const [linkedFolderName, setLinkedFolderName] = useState<string | null>(null);
  const [autoWatchFolder, setAutoWatchFolder] = useState<boolean>(true);
  const [lastFolderSyncTime, setLastFolderSyncTime] = useState<string | null>(null);
  const [syncingFolder, setSyncingFolder] = useState(false);

  const syncedFingerprintsRef = useRef<Set<string>>(new Set());
  const folderSyncBusyRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Load saved portal URL when property changes
  useEffect(() => {
    const prefs = localPersistence.loadPrefs();
    const saved = prefs.newbookPortalUrls?.[activePropertyId];
    const resolved = sanitizeHttpUrl(saved ?? '') ?? DEFAULT_NEWBOOK_URL;
    setPortalUrl(resolved);
    setUrlDraft(resolved);
    setUrlError(null);
    setShowEmbeddedFrame(false);
    setSelectedReportId(null);
    setSelectedReport(null);
    setConfirmDeleteId(null);
    syncedFingerprintsRef.current.clear();
  }, [activePropertyId]);

  // Close full-screen reader on Escape
  useEffect(() => {
    if (!readerFullScreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReaderFullScreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readerFullScreen]);

  const loadReports = useCallback(async () => {
    if (!canViewReports) {
      setReports([]);
      setSelectedReport(null);
      return;
    }
    setLoadingList(true);
    setErrorMessage(null);
    try {
      const result = await reportDirectoryService.listReports({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        q: searchQuery,
        category: categoryFilter,
      });
      if (!result.authorized) {
        setErrorMessage(result.error ?? 'Access to Reports Directory denied.');
        setReports([]);
      } else {
        setReports(result.reports);
        setSummary(result.summary);
        setSelectedReportId((prev) => {
          if (prev && result.reports.some((r) => r.id === prev)) return prev;
          return result.reports[0]?.id ?? null;
        });
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load saved reports directory.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [activeIdentity.id, activePropertyId, canViewReports, categoryFilter, searchQuery]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  // Load selected report full content & preview
  useEffect(() => {
    if (!canViewReports || !selectedReportId) {
      setSelectedReport(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    void reportDirectoryService
      .getReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: selectedReportId,
      })
      .then((detail) => {
        if (cancelled) return;
        setSelectedReport(detail);
        const detailIsPdf =
          detail.mimeType === 'application/pdf' ||
          detail.fileName.toLowerCase().endsWith('.pdf');
        if (detailIsPdf) {
          setViewerTab('pdf');
        } else if (detail.previewHeaders && detail.previewHeaders.length > 0) {
          setViewerTab('table');
        } else {
          setViewerTab('raw');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(err instanceof Error ? err.message : 'Unable to open report.');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeIdentity.id, activePropertyId, canViewReports, selectedReportId]);

  const applyPortalUrl = (rawUrl: string) => {
    const clean = sanitizeHttpUrl(rawUrl);
    if (!clean) {
      setUrlError('Enter a valid https:// NewBook website URL.');
      return;
    }
    setUrlError(null);
    setPortalUrl(clean);
    setUrlDraft(clean);
    setIframeKey((k) => k + 1);
    const prefs = localPersistence.loadPrefs();
    localPersistence.savePrefs({
      newbookPortalUrls: {
        ...(prefs.newbookPortalUrls ?? {}),
        [activePropertyId]: clean,
      },
    });
  };

  const ingestFiles = useCallback(
    async (files: File[], sourceLabel: string) => {
      if (!canManageReports || files.length === 0) return;

      const supported = files.filter((f) => SUPPORTED_EXTENSIONS.has(getExtension(f.name)));
      const skipped = files.length - supported.length;

      if (supported.length === 0) {
        setErrorMessage(
          'No supported report files found. Export reports from NewBook as CSV, TSV, TXT, HTML, JSON, MD, XML, or PDF.'
        );
        return;
      }

      setUploading(true);
      setErrorMessage(null);
      setStatusMessage(null);

      let uploadedCount = 0;
      let lastUploadedId: string | null = null;
      const errors: string[] = [];

      // Upload oldest-to-newest so newer revisions always succeed and carry accurate timestamps
      const orderedSupported = [...supported].sort(
        (a, b) => (a.lastModified || 0) - (b.lastModified || 0)
      );

      for (const file of orderedSupported) {
        try {
          const base64 = await fileToBase64(file);
          const modifiedMs =
            file.lastModified && Number.isFinite(file.lastModified)
              ? file.lastModified
              : Date.now();
          const reportDate = new Date(modifiedMs).toISOString().slice(0, 10);
          const sourceTimestamp = new Date(modifiedMs).toISOString();

          const saved = await reportDirectoryService.uploadReport({
            userId: activeIdentity.id,
            propertyId: activePropertyId,
            fileName: file.name,
            reportDate,
            sourceTimestamp,
            mimeType: file.type || undefined,
            fileBase64: base64,
            aiEnabled: true,
            sourceSystem: 'NewBook',
            notes: `Imported via ${sourceLabel}`,
          });
          uploadedCount++;
          lastUploadedId = saved.id;
        } catch (err) {
          errors.push(
            `${file.name}: ${err instanceof Error ? err.message : 'Upload failed'}`
          );
        }
      }

      setUploading(false);

      if (uploadedCount > 0) {
        const skippedNote = skipped > 0 ? ` (${skipped} unsupported file(s) skipped)` : '';
        setStatusMessage(
          `Saved ${uploadedCount} report${uploadedCount === 1 ? '' : 's'} into ${summary.directoryLabel}${skippedNote}. HBA AI can now read and cite them.`
        );
        await loadReports();
        if (lastUploadedId) {
          setSelectedReportId(lastUploadedId);
        }
        await refreshOperationalContext();
      }

      if (errors.length > 0) {
        setErrorMessage(errors.slice(0, 3).join(' · '));
      }
    },
    [
      activeIdentity.id,
      activePropertyId,
      canManageReports,
      loadReports,
      refreshOperationalContext,
      summary.directoryLabel,
    ]
  );

  const syncFromHandle = useCallback(
    async (
      handle: FileSystemDirectoryHandleLike,
      options: { onlyChanged: boolean; quietWhenEmpty?: boolean }
    ) => {
      if (!canManageReports || folderSyncBusyRef.current) return;
      folderSyncBusyRef.current = true;
      setSyncingFolder(true);
      try {
        const filesToSync: File[] = [];
        const newFingerprints: string[] = [];

        for await (const entry of handle.values()) {
          if (entry.kind === 'file' && SUPPORTED_EXTENSIONS.has(getExtension(entry.name))) {
            const file = await entry.getFile();
            const fp = `${file.name}::${file.size}::${file.lastModified}`;
            if (!options.onlyChanged || !syncedFingerprintsRef.current.has(fp)) {
              filesToSync.push(file);
              newFingerprints.push(fp);
            }
          }
        }

        const nowLabel = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastFolderSyncTime(nowLabel);

        if (filesToSync.length === 0) {
          if (!options.quietWhenEmpty) {
            setStatusMessage(
              `Folder "${handle.name}" checked at ${nowLabel} — no new or updated report files found.`
            );
          }
        } else {
          await ingestFiles(filesToSync, `Linked folder (${handle.name})`);
          for (const fp of newFingerprints) {
            syncedFingerprintsRef.current.add(fp);
          }
        }
      } catch (err) {
        if (!options.quietWhenEmpty) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to read linked local folder.'
          );
        }
      } finally {
        folderSyncBusyRef.current = false;
        setSyncingFolder(false);
      }
    },
    [canManageReports, ingestFiles]
  );

  // Auto-watch linked local folder every 10s so exported NewBook reports appear automatically
  useEffect(() => {
    if (!linkedFolderHandle || !autoWatchFolder || !canManageReports) return;
    const timer = window.setInterval(() => {
      void syncFromHandle(linkedFolderHandle, { onlyChanged: true, quietWhenEmpty: true });
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [autoWatchFolder, canManageReports, linkedFolderHandle, syncFromHandle]);

  const handleUnlinkFolder = () => {
    setLinkedFolderHandle(null);
    setLinkedFolderName(null);
    setLastFolderSyncTime(null);
    syncedFingerprintsRef.current.clear();
  };

  const handleLinkOrSyncLocalFolder = async () => {
    if (!canManageReports) return;
    setErrorMessage(null);

    const win = window as WindowWithDirectoryPicker;

    // If a folder handle is already linked in this session, sync directly from it
    if (linkedFolderHandle) {
      await syncFromHandle(linkedFolderHandle, { onlyChanged: false, quietWhenEmpty: false });
      return;
    }

    // Try modern File System Access API first (works on desktop Chrome/Edge)
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const handle = await win.showDirectoryPicker({ mode: 'read' });
        syncedFingerprintsRef.current.clear();
        setLinkedFolderHandle(handle);
        setLinkedFolderName(handle.name);
        await syncFromHandle(handle, { onlyChanged: true, quietWhenEmpty: false });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // In cross-origin iframe environments, showDirectoryPicker throws SecurityError — fall back cleanly
      }
    }

    // Universal fallback: directory picker via <input webkitdirectory>
    folderInputRef.current?.click();
  };

  const handleRescanDirectory = async () => {
    setScanning(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await reportDirectoryService.scanDirectory({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setReports(res.reports);
      setSummary(res.summary);
      setStatusMessage(
        res.discovered > 0
          ? `Discovered ${res.discovered} new report file${res.discovered === 1 ? '' : 's'} in ${res.summary.directoryLabel}.`
          : `Directory ${res.summary.directoryLabel} is up to date (${res.summary.totalFiles} file${res.summary.totalFiles === 1 ? '' : 's'}).`
      );
      await refreshOperationalContext();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to scan Reports Directory.'
      );
    } finally {
      setScanning(false);
    }
  };

  const handleToggleAi = async (report: SavedReportFile) => {
    if (!canManageReports) return;
    setBusyActionId(report.id);
    setErrorMessage(null);
    try {
      const updated = await reportDirectoryService.updateReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.id,
        aiEnabled: !report.aiEnabled,
      });
      setStatusMessage(
        updated.aiEnabled
          ? `"${updated.title}" is now included in HBA AI & Voice answers (if it is the latest version in its series).`
          : `"${updated.title}" paused from HBA AI grounding (file remains saved).`
      );
      await loadReports();
      if (selectedReport?.id === updated.id) {
        try {
          const refreshed = await reportDirectoryService.getReport({
            userId: activeIdentity.id,
            propertyId: activePropertyId,
            reportId: updated.id,
          });
          setSelectedReport(refreshed);
        } catch {
          setSelectedReport((prev) => (prev ? { ...prev, ...updated } : updated));
        }
      }
      await refreshOperationalContext();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update AI toggle.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCategoryChange = async (report: SavedReportFile, category: ReportCategory) => {
    if (!canManageReports) return;
    setBusyActionId(report.id);
    setErrorMessage(null);
    try {
      const updated = await reportDirectoryService.updateReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.id,
        category,
      });
      setReports((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
      if (selectedReport?.id === updated.id) {
        setSelectedReport((prev) => (prev ? { ...prev, ...updated } : updated));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update category.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteReport = async (report: SavedReportFile) => {
    if (!canManageReports) return;
    setBusyActionId(report.id);
    setErrorMessage(null);
    try {
      await reportDirectoryService.deleteReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.id,
      });
      setConfirmDeleteId(null);
      if (selectedReportId === report.id) {
        setSelectedReportId(null);
        setSelectedReport(null);
        setReaderFullScreen(false);
      }
      setStatusMessage(`Removed "${report.fileName}" from ${summary.directoryLabel}.`);
      await loadReports();
      await refreshOperationalContext();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete report.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDownloadReport = async (report: SavedReportFile) => {
    setErrorMessage(null);
    try {
      await reportDirectoryService.downloadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        reportId: report.id,
        fileName: report.fileName,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to download report.');
    }
  };

  const handleCopyToKnowledgeLibrary = async (report: SavedReportFile) => {
    if (!canManageReports) return;
    setCopyingToKb(true);
    setErrorMessage(null);
    try {
      const content =
        report.contentText && report.contentText.trim().length > 0
          ? report.contentText
          : `Saved NewBook report "${report.fileName}" (${report.reportDate}).`;

      const reportIsPdf =
        report.mimeType === 'application/pdf' || report.fileName.toLowerCase().endsWith('.pdf');

      let fileBase64: string | undefined;
      if (reportIsPdf) {
        try {
          fileBase64 = await reportDirectoryService.fetchReportAsBase64({
            userId: activeIdentity.id,
            propertyId: activePropertyId,
            reportId: report.id,
          });
        } catch {
          // Proceed with extracted text if binary fetch fails
        }
      }

      const { source } = await knowledgeService.uploadSource({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        title: `${report.title} (${report.reportDate})`,
        category: 'NewBook Reports',
        authority: `${activeProperty?.name ?? activePropertyId} Operations`,
        sourceType: reportIsPdf ? 'NewBook PDF Report' : 'NewBook Exported Report',
        propertyScope: activePropertyId,
        accessScope: ['knowledge.view', 'reports.view'],
        version: 'v1.0',
        owner: activeIdentity.name,
        summary: `Exported from NewBook (${report.category}) on ${report.reportDate}. File: ${report.fileName}.`,
        contentText: reportIsPdf ? undefined : content,
        fileBase64,
        fileName: report.fileName,
        mimeType: report.mimeType,
      });
      setStatusMessage(
        `Copied "${report.title}" to Knowledge Library as Draft (${source.id}). Open Knowledge Library to review or approve.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to copy report to Knowledge Library.'
      );
    } finally {
      setCopyingToKb(false);
    }
  };

  const hasTablePreview = useMemo(
    () => Boolean(selectedReport?.previewHeaders && selectedReport.previewHeaders.length > 0),
    [selectedReport]
  );

  const isSelectedPdf = useMemo(
    () =>
      Boolean(
        selectedReport &&
          (selectedReport.mimeType === 'application/pdf' ||
            selectedReport.fileName.toLowerCase().endsWith('.pdf'))
      ),
    [selectedReport]
  );

  const selectedPdfUrl = useMemo(() => {
    if (!selectedReport || !isSelectedPdf) return null;
    return reportDirectoryService.getReportFileUrl({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      reportId: selectedReport.id,
      inline: true,
    });
  }, [activeIdentity.id, activePropertyId, isSelectedPdf, selectedReport]);

  // Fail-closed access state
  if (!canViewReports) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-studio-canvas">
        <div className="max-w-md w-full bg-studio-surface border border-studio-border rounded-md p-6 space-y-3">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
            <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h1 className="text-sm font-bold">NewBook &amp; Reports Access Restricted</h1>
          </div>
          <p className="text-xs text-studio-ink-secondary leading-relaxed">
            {denialReason ??
              'Your current HBA profile does not hold the reports.view capability for this property.'}
          </p>
          <p className="text-xs text-studio-ink-muted">
            Switch to an authorised property or profile with Reports access in the header bar.
          </p>
        </div>
      </div>
    );
  }

  const renderReportContent = (expanded = false) => {
    if (!selectedReport) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-studio-ink-muted">
          <FileSpreadsheet className="w-8 h-8 text-studio-ink-muted mb-2" aria-hidden="true" />
          <p className="font-semibold text-studio-ink">No report selected</p>
          <p className="mt-1 max-w-sm leading-relaxed">
            Export a report from NewBook on the left (CSV, TSV, TXT, HTML, JSON, or PDF), then drop it here or link your local NewBook reports folder.
          </p>
        </div>
      );
    }

    if (loadingDetail) {
      return (
        <div className="flex-1 flex items-center justify-center p-6 text-xs text-studio-ink-muted">
          Loading report contents...
        </div>
      );
    }

    return (
      <div className="flex-1 flex flex-col min-h-0">
        {/* Detail Header */}
        <div className="px-4 py-3 border-b border-studio-border bg-studio-muted/60 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-studio-ink truncate">
                  {selectedReport.title}
                </h3>
                <span className="font-mono text-[11px] text-studio-ink-muted">
                  {selectedReport.id}
                </span>
                {selectedReport.isLatestVersion === false ? (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/70">
                    Superseded
                  </span>
                ) : selectedReport.aiEnabled ? (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70">
                    Latest
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-studio-ink-muted mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                <span className="font-mono text-studio-ink-secondary">{selectedReport.fileName}</span>
                <span>Date: {selectedReport.reportDate}</span>
                <span>{formatFileSize(selectedReport.sizeBytes)}</span>
                {typeof selectedReport.rowCount === 'number' && (
                  <span>{selectedReport.rowCount.toLocaleString()} rows</span>
                )}
                {typeof selectedReport.pageCount === 'number' && selectedReport.pageCount > 0 && (
                  <span>
                    {selectedReport.pageCount}{' '}
                    {selectedReport.pageCount === 1 ? 'page' : 'pages'}
                  </span>
                )}
              </div>
              {selectedReport.isLatestVersion === false && (
                <div className="mt-1.5 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded px-2.5 py-1.5">
                  Superseded by{' '}
                  <span className="font-mono font-semibold">
                    {selectedReport.supersededByFileName ?? 'a newer version'}
                  </span>
                  . Automatically excluded from Daily Report Briefings and default HBA AI queries so
                  only the newest report version is used.
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isSelectedPdf && (
                <div className="inline-flex rounded border border-studio-border-strong bg-studio-surface p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewerTab('pdf')}
                    className={`h-7 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      viewerTab === 'pdf'
                        ? 'bg-studio-accent text-white'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>PDF View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewerTab('raw')}
                    className={`h-7 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      viewerTab === 'raw'
                        ? 'bg-studio-accent text-white'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Extracted Text</span>
                  </button>
                </div>
              )}

              {hasTablePreview && !isSelectedPdf && (
                <div className="inline-flex rounded border border-studio-border-strong bg-studio-surface p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewerTab('table')}
                    className={`h-7 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      viewerTab === 'table'
                        ? 'bg-studio-accent text-white'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewerTab('raw')}
                    className={`h-7 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      viewerTab === 'raw'
                        ? 'bg-studio-accent text-white'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Raw</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setReaderFullScreen((prev) => !prev)}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {expanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Exit reader</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Full screen</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleDownloadReport(selectedReport)}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download</span>
              </button>
            </div>
          </div>

          {/* Governance & AI Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-studio-border">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="report-category-select" className="sr-only">
                Report category
              </label>
              <select
                id="report-category-select"
                disabled={!canManageReports || busyActionId === selectedReport.id}
                value={selectedReport.category}
                onChange={(e) =>
                  void handleCategoryChange(selectedReport, e.target.value as ReportCategory)
                }
                className="h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
              >
                {REPORT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={!canManageReports || busyActionId === selectedReport.id}
                onClick={() => void handleToggleAi(selectedReport)}
                className={`h-8 px-2.5 rounded border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  selectedReport.aiEnabled
                    ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
                    : 'border-studio-border-strong bg-studio-surface text-studio-ink-muted hover:bg-studio-muted'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {selectedReport.aiEnabled ? 'Included in HBA AI' : 'Excluded from HBA AI'}
                </span>
              </button>
            </div>

            {canManageReports && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={copyingToKb}
                  onClick={() => void handleCopyToKnowledgeLibrary(selectedReport)}
                  className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <BookPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{copyingToKb ? 'Copying...' : 'Copy to Knowledge'}</span>
                </button>

                {confirmDeleteId === selectedReport.id ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busyActionId === selectedReport.id}
                      onClick={() => void handleDeleteReport(selectedReport)}
                      className="h-8 px-2.5 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink-secondary whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedReport.id)}
                    className="h-8 px-2.5 rounded border border-red-200 dark:border-red-800/70 bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-400 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Report Body (PDF Viewer, CSV Table, or Extracted/Raw Text) */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-studio-surface">
          {isSelectedPdf && selectedPdfUrl && viewerTab === 'pdf' ? (
            <PdfDocumentViewer
              fetchUrl={selectedPdfUrl}
              fileName={selectedReport.fileName}
              onDownload={() => void handleDownloadReport(selectedReport)}
              className="flex-1 min-h-0"
            />
          ) : (
            <div className="flex-1 min-h-0 overflow-auto">
              {hasTablePreview && viewerTab === 'table' && selectedReport.previewHeaders ? (
            <div className="min-w-full">
              <table className="w-full border-collapse text-xs text-left">
                <thead className="sticky top-0 bg-studio-muted text-studio-ink border-b border-studio-border">
                  <tr>
                    {selectedReport.previewHeaders.map((header, idx) => (
                      <th
                        key={`${header}-${idx}`}
                        className="px-3 py-2 font-semibold whitespace-nowrap border-r border-studio-border last:border-r-0"
                      >
                        {header || `Column ${idx + 1}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-studio-border tabular-nums">
                  {(selectedReport.previewRows ?? []).map((row, rowIdx) => (
                    <tr
                      key={rowIdx}
                      className={rowIdx % 2 === 1 ? 'bg-studio-muted/60' : 'bg-studio-surface'}
                    >
                      {selectedReport.previewHeaders!.map((_, colIdx) => (
                        <td
                          key={colIdx}
                          className="px-3 py-1.5 text-studio-ink border-r border-studio-border last:border-r-0 max-w-[280px] truncate"
                          title={row[colIdx] ?? ''}
                        >
                          {row[colIdx] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {typeof selectedReport.rowCount === 'number' &&
                selectedReport.previewRows &&
                selectedReport.rowCount > selectedReport.previewRows.length && (
                  <div className="px-4 py-2 text-[11px] text-studio-ink-muted bg-studio-muted/60 border-t border-studio-border">
                    Showing first {selectedReport.previewRows.length} of{' '}
                    {selectedReport.rowCount.toLocaleString()} rows in table preview. Switch to Raw
                    view or Download for the complete file.
                  </div>
                )}
            </div>
          ) : (
            <pre className="p-4 text-xs font-mono text-studio-ink whitespace-pre-wrap break-words leading-relaxed">
              {selectedReport.contentText || 'No readable text extracted from this report.'}
            </pre>
          )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas">
      {/* Hidden File & Directory Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".csv,.tsv,.xlsx,.xls,.docx,.doc,.txt,.md,.json,.html,.htm,.xml,.pdf"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          void ingestFiles(picked, 'File upload');
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) {
            const firstPath = (picked[0] as File & { webkitRelativePath?: string })
              .webkitRelativePath;
            const folderLabel = firstPath ? firstPath.split('/')[0] : 'Selected Folder';
            setLinkedFolderName(folderLabel);
            void ingestFiles(picked, `Folder import (${folderLabel})`);
          }
        }}
      />

      {/* Top Workspace Header */}
      <div className="px-4 sm:px-5 py-3 bg-studio-surface border-b border-studio-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base font-bold text-studio-ink">
              NewBook Portal &amp; Reports Directory
            </h1>
            <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink">
              {activeProperty?.shortCode ?? activePropertyId}
            </span>
          </div>
          <p className="text-xs text-studio-ink-muted mt-0.5 tabular-nums">
            Folder: <span className="font-mono text-studio-ink">{summary.directoryLabel}</span> ·{' '}
            {summary.totalFiles} report{summary.totalFiles === 1 ? '' : 's'} saved ·{' '}
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              {summary.latestActiveCount ?? summary.aiEnabledCount} latest active for Daily Briefing
            </span>
            {(summary.supersededCount ?? 0) > 0 && (
              <>
                {' '}
                ·{' '}
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  {summary.supersededCount} superseded (excluded)
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layout Switcher */}
          <div className="inline-flex rounded border border-studio-border-strong bg-studio-muted p-0.5">
            <button
              type="button"
              onClick={() => setLayout('split')}
              aria-pressed={layout === 'split'}
              className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                layout === 'split'
                  ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-xs'
                  : 'text-studio-ink-secondary hover:text-studio-ink'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Split View</span>
            </button>
            <button
              type="button"
              onClick={() => setLayout('portal')}
              aria-pressed={layout === 'portal'}
              className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                layout === 'portal'
                  ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-xs'
                  : 'text-studio-ink-secondary hover:text-studio-ink'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Launchpad</span>
            </button>
            <button
              type="button"
              onClick={() => setLayout('reports')}
              aria-pressed={layout === 'reports'}
              className={`h-7 px-2.5 rounded text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                layout === 'reports'
                  ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-xs'
                  : 'text-studio-ink-secondary hover:text-studio-ink'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reports</span>
            </button>
          </div>

          {/* Open NewBook externally via real anchor link */}
          <a
            href={portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open NewBook in New Tab</span>
          </a>
        </div>
      </div>

      {/* Status / Error Notifications */}
      {(statusMessage || errorMessage) && (
        <div className="px-4 sm:px-5 pt-2.5 shrink-0 space-y-1.5">
          {statusMessage && (
            <div className="px-3 py-2 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-400 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{statusMessage}</span>
              </span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                aria-label="Dismiss notification"
                className="text-emerald-700 dark:text-emerald-400 hover:opacity-75"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          {errorMessage && (
            <div className="px-3 py-2 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-400 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="text-red-700 dark:text-red-400 hover:opacity-75"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <div
        className={`flex-1 min-h-0 p-3 sm:p-4 grid gap-4 ${
          layout === 'split' ? 'grid-cols-1 xl:grid-cols-12' : 'grid-cols-1'
        }`}
      >
        {/* LEFT PANE: NewBook Launchpad & Auto-Sync Workflow */}
        {layout !== 'reports' && (
          <section
            aria-label="NewBook Launchpad and Export Workflow"
            className={`flex flex-col min-h-[420px] bg-studio-surface border border-studio-border rounded-md overflow-hidden ${
              layout === 'split' ? 'xl:col-span-4' : 'col-span-1'
            }`}
          >
            {/* Portal Address Bar */}
            <div className="px-3.5 py-2.5 bg-studio-muted/60 border-b border-studio-border space-y-2 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-studio-ink">
                  <Globe className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                  <span>NewBook Launchpad</span>
                </div>
                <div className="flex items-center gap-1">
                  {NEWBOOK_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => applyPortalUrl(preset.url)}
                      className={`h-6 px-2 rounded text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        portalUrl.startsWith(preset.url)
                          ? 'bg-studio-accent text-white'
                          : 'bg-studio-surface border border-studio-border-strong text-studio-ink-secondary hover:bg-studio-muted'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyPortalUrl(urlDraft);
                  setStatusMessage(`Saved NewBook URL for ${activeProperty?.shortCode ?? activePropertyId}.`);
                }}
                className="flex items-center gap-1.5"
              >
                <label htmlFor="newbook-url-input" className="sr-only">
                  NewBook portal URL
                </label>
                <input
                  id="newbook-url-input"
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://app.newbook.cloud"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs font-mono text-studio-ink focus:outline-none focus:border-studio-accent"
                />
                <button
                  type="submit"
                  className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Save URL
                </button>
                {showEmbeddedFrame && (
                  <button
                    type="button"
                    onClick={() => setIframeKey((k) => k + 1)}
                    title="Reload embedded view"
                    aria-label="Reload embedded view"
                    className="h-8 w-8 inline-flex items-center justify-center rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </form>

              {urlError && <div className="text-[11px] text-red-700 dark:text-red-400">{urlError}</div>}
            </div>

            {showEmbeddedFrame ? (
              <div className="flex-1 min-h-0 relative bg-studio-muted/60">
                <iframe
                  key={iframeKey}
                  src={portalUrl}
                  title="Custom Report Portal Frame"
                  className="w-full h-full border-0 bg-studio-surface"
                  referrerPolicy="no-referrer"
                  sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-downloads"
                />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Primary NewBook Launch Card */}
                <div className="p-4 rounded-md border border-studio-border bg-studio-muted/60 space-y-3">
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold text-studio-ink">
                      Sign in &amp; Export Reports in NewBook
                    </h2>
                    <p className="text-xs text-studio-ink-secondary leading-relaxed">
                      NewBook&apos;s security policy (<span className="font-mono text-[11px]">login.newbook.cloud</span>) blocks embedding inside frames to protect your login credentials. Open NewBook in a secure browser tab alongside HBA instead.
                    </p>
                  </div>

                  <a
                    href={portalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full h-10 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Open NewBook Portal</span>
                  </a>

                  <p className="text-[11px] text-studio-ink-muted leading-relaxed">
                    <strong>Windows tip:</strong> Snap NewBook to the left (<span className="font-mono">Win + ←</span>) and HBA to the right (<span className="font-mono">Win + →</span>) to run reports and drop them straight into your directory.
                  </p>
                </div>

                {/* 3-Step Daily Report Workflow */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold text-studio-ink">
                    3-Step NewBook → HBA AI Workflow
                  </h3>
                  <ol className="space-y-2 text-xs text-studio-ink-secondary">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded bg-studio-accent-tint text-studio-accent-ink font-bold text-[11px] inline-flex items-center justify-center shrink-0 mt-0.5">
                        1
                      </span>
                      <span>
                        <strong className="text-studio-ink">Produce your report in NewBook</strong> — Arrivals/Departures, In-House Guests, Occupancy, Maintenance, or Financial / EOD.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded bg-studio-accent-tint text-studio-accent-ink font-bold text-[11px] inline-flex items-center justify-center shrink-0 mt-0.5">
                        2
                      </span>
                      <span>
                        <strong className="text-studio-ink">Export as CSV</strong> (recommended for instant table preview &amp; full AI analysis), or TXT, HTML, JSON, or PDF into your reports folder.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded bg-studio-accent-tint text-studio-accent-ink font-bold text-[11px] inline-flex items-center justify-center shrink-0 mt-0.5">
                        3
                      </span>
                      <span>
                        <strong className="text-studio-ink">Auto-sync or drop here</strong> — HBA saves files into{' '}
                        <span className="font-mono text-[11px] text-studio-ink">
                          {summary.directoryLabel}
                        </span>{' '}
                        and HBA AI reads &amp; cites them immediately.
                      </span>
                    </li>
                  </ol>
                </div>

                {/* Local Folder Auto-Sync Card */}
                {canManageReports && (
                  <div className="p-3.5 rounded-md border border-studio-border bg-studio-surface space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-studio-ink">
                        <FolderSync className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                        <span>Local Export Folder Sync</span>
                      </div>
                      {linkedFolderName && (
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Linked
                        </span>
                      )}
                    </div>

                    {linkedFolderHandle && linkedFolderName ? (
                      <div className="space-y-2.5 text-xs">
                        <div className="p-2 rounded bg-studio-muted/60 border border-studio-border space-y-0.5">
                          <div className="font-semibold text-studio-ink truncate">
                            Folder: <span className="font-mono">{linkedFolderName}</span>
                          </div>
                          {lastFolderSyncTime && (
                            <div className="text-[11px] text-studio-ink-muted tabular-nums">
                              Last checked: {lastFolderSyncTime}
                            </div>
                          )}
                        </div>

                        <label className="flex items-center gap-2 text-xs text-studio-ink-secondary cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={autoWatchFolder}
                            onChange={(e) => setAutoWatchFolder(e.target.checked)}
                            className="rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent"
                          />
                          <span>Auto-import new exports every 10 seconds</span>
                        </label>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={syncingFolder || uploading}
                            onClick={() => void handleLinkOrSyncLocalFolder()}
                            className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${syncingFolder ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span>{syncingFolder ? 'Syncing...' : 'Sync Now'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleUnlinkFolder}
                            className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-xs text-studio-ink-secondary whitespace-nowrap shrink-0"
                          >
                            Unlink
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <p className="text-xs text-studio-ink-muted leading-relaxed">
                          Link your Windows Downloads or NewBook exports folder once so newly saved reports sync straight into HBA automatically.
                        </p>
                        <button
                          type="button"
                          disabled={syncingFolder || uploading}
                          onClick={() => void handleLinkOrSyncLocalFolder()}
                          className="w-full h-9 px-3 rounded border border-studio-accent bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Link Local Reports Folder</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Footer: Optional Embedded Frame Toggle for internal/frameable URLs */}
            <div className="px-3.5 py-2 bg-studio-muted/60 border-t border-studio-border text-[11px] text-studio-ink-muted flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span>
                {showEmbeddedFrame
                  ? 'Note: login.newbook.cloud blocks framing; use Launchpad for NewBook.'
                  : 'Using an internal report URL that allows framing?'}
              </span>
              <button
                type="button"
                onClick={() => setShowEmbeddedFrame((prev) => !prev)}
                className="font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
              >
                {showEmbeddedFrame ? 'Back to Launchpad' : 'Try embedded frame'}
              </button>
            </div>
          </section>
        )}

        {/* RIGHT PANE: Saved Reports Directory */}
        {layout !== 'portal' && (
          <section
            aria-label="Saved Reports Directory"
            onDragOver={(e) => {
              if (!canManageReports) return;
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
              if (!canManageReports) return;
              const dropped = Array.from(e.dataTransfer.files ?? []);
              void ingestFiles(dropped, 'Drag & drop');
            }}
            className={`relative flex flex-col min-h-[420px] bg-studio-surface border rounded-md overflow-hidden transition-colors ${
              dragActive ? 'border-studio-accent ring-2 ring-studio-accent/20' : 'border-studio-border'
            } ${layout === 'split' ? 'xl:col-span-8' : 'col-span-1'}`}
          >
            {/* Drag Overlay */}
            {dragActive && (
              <div className="absolute inset-0 z-20 bg-studio-accent-tint backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
                <div className="px-5 py-4 rounded-md bg-studio-surface border-2 border-dashed border-studio-accent text-center shadow-sm">
                  <Upload className="w-6 h-6 text-studio-accent-ink mx-auto mb-1" aria-hidden="true" />
                  <div className="text-xs font-bold text-studio-ink">
                    Drop NewBook reports to save into {activeProperty?.shortCode ?? activePropertyId}
                  </div>
                  <div className="text-[11px] text-studio-ink-muted mt-0.5">
                    XLSX, XLS, CSV, TSV, DOCX, TXT, HTML, JSON, MD, XML, PDF
                  </div>
                </div>
              </div>
            )}

            {/* Directory Actions & Filters Bar */}
            <div className="px-3 py-2.5 bg-studio-muted/60 border-b border-studio-border space-y-2 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-studio-ink">
                  <FolderOpen className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                  <span>Saved Reports Directory</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canManageReports && (
                    <>
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{uploading ? 'Saving...' : 'Add Reports'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={syncingFolder || uploading}
                        onClick={() => void handleLinkOrSyncLocalFolder()}
                        className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                        title={
                          linkedFolderName
                            ? `Sync new exports from "${linkedFolderName}"`
                            : 'Choose your local NewBook reports folder to import and sync'
                        }
                      >
                        <FolderSync
                          className={`w-3.5 h-3.5 ${syncingFolder ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {syncingFolder
                            ? 'Syncing...'
                            : linkedFolderName
                            ? `Sync: ${linkedFolderName}`
                            : 'Link Local Folder'}
                        </span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => void handleRescanDirectory()}
                    className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    title={`Scan ${summary.directoryLabel} on disk for newly dropped reports`}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Rescan</span>
                  </button>
                </div>
              </div>

              {/* Search + Category Filter */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search
                    className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search saved reports by name, date, or category..."
                    className="w-full h-8 pl-8 pr-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
                  />
                </div>
                <label htmlFor="reports-category-filter" className="sr-only">
                  Filter reports by category
                </label>
                <select
                  id="reports-category-filter"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="All">All categories</option>
                  {REPORT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Master-Detail Split inside Reports Pane */}
            <div className="flex-1 min-h-0 flex flex-col md:flex-row">
              {/* File List */}
              <div
                className={`${
                  layout === 'reports' ? 'md:w-80' : 'md:w-64'
                } shrink-0 border-b md:border-b-0 md:border-r border-studio-border overflow-y-auto max-h-56 md:max-h-none bg-studio-muted/40`}
              >
                {loadingList ? (
                  <div className="p-4 text-xs text-studio-ink-muted">Loading directory...</div>
                ) : reports.length === 0 ? (
                  <div className="p-4 text-xs text-studio-ink-muted space-y-2">
                    <p className="font-semibold text-studio-ink">Directory is empty</p>
                    <p className="leading-relaxed">
                      Export reports from NewBook, then click <strong>Add Reports</strong>, drag
                      files here, or click <strong>Link Local Folder</strong>.
                    </p>
                    <p className="text-[11px] font-mono text-studio-ink-muted break-all">
                      {summary.directoryLabel}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-studio-border">
                    {reports.map((rep) => {
                      const isSelected = rep.id === selectedReportId;
                      return (
                        <button
                          key={rep.id}
                          type="button"
                          onClick={() => {
                            setSelectedReportId(rep.id);
                            setConfirmDeleteId(null);
                          }}
                          className={`w-full text-left px-3 py-2.5 transition-colors ${
                            isSelected
                              ? 'bg-studio-accent-tint border-l-2 border-l-[#2F3B69]'
                              : 'hover:bg-studio-muted'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <span
                              className={`text-xs font-semibold line-clamp-1 ${
                                rep.isLatestVersion === false
                                  ? 'text-studio-ink-muted'
                                  : 'text-studio-ink'
                              }`}
                            >
                              {rep.title}
                            </span>
                            {rep.isLatestVersion === false ? (
                              <span
                                title={`Superseded by ${rep.supersededByFileName ?? 'newer version'} — excluded from daily briefing`}
                                className="text-[10px] font-semibold shrink-0 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/70"
                              >
                                Superseded
                              </span>
                            ) : rep.aiEnabled ? (
                              <span
                                title="Latest version in series — active for Daily Report Briefing & HBA AI"
                                className="text-[10px] font-semibold shrink-0 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70"
                              >
                                Latest
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold shrink-0 text-studio-ink-muted">
                                Paused
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-studio-ink-muted mt-0.5 truncate">
                            {rep.category} · {rep.reportDate}
                          </div>
                          <div className="text-[10px] font-mono text-studio-ink-muted mt-0.5 flex items-center justify-between gap-2 tabular-nums">
                            <span className="truncate">{rep.fileName}</span>
                            <span className="shrink-0">{formatFileSize(rep.sizeBytes)}</span>
                          </div>
                          {rep.isLatestVersion === false && rep.supersededByFileName && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                              Superseded by {rep.supersededByFileName}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Detail Viewer */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col">
                {renderReportContent(false)}
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Full-Screen Report Reader Modal */}
      {readerFullScreen && selectedReport && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Full-screen report viewer: ${selectedReport.title}`}
        >
          <div className="w-full h-full max-w-6xl bg-studio-surface rounded-md border border-studio-border shadow-xl flex flex-col overflow-hidden">
            {renderReportContent(true)}
          </div>
        </div>
      )}
    </div>
  );
};
