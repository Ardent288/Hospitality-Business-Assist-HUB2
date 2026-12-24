import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Folder,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { firebaseCloudService } from '../services/firebaseCloudService';
import {
  googleWorkspaceService,
  WorkspaceAuthError,
  type DriveFileItem,
  type GmailAttachmentMeta,
  type GmailMessageDetail,
  type GmailMessageSummary,
} from '../services/googleWorkspaceService';
import { dailyReportSyncService } from '../services/dailyReportSyncService';
import { knowledgeService } from '../services/knowledgeService';
import { reportDirectoryService } from '../services/reportDirectoryService';
import type {
  ActiveWorkspaceView,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
  ReportCategory,
} from '../types/hba';
import { GoogleSignInButton } from './GoogleSignInButton';

interface WorkspaceInboxDriveViewProps {
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

type WorkspaceTab = 'gmail' | 'drive';
type GmailQuickFilter = 'inbox' | 'attachments' | 'reports' | 'enquiries';
type DriveFilterType = 'all' | 'pdf' | 'spreadsheets' | 'docs' | 'images';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateShort(raw: string): string {
  if (!raw) return '—';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw.slice(0, 16);
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDriveTypeLabel(mimeType: string): string {
  if (mimeType === 'application/vnd.google-apps.folder') return 'Folder';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (mimeType === 'application/vnd.google-apps.document') return 'Google Doc';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'Google Slides';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType === 'text/csv') return 'CSV';
  if (mimeType.includes('spreadsheetml') || mimeType.includes('excel')) return 'Excel';
  if (mimeType.includes('wordprocessingml') || mimeType === 'application/msword') return 'Word';
  if (mimeType === 'application/rtf' || mimeType === 'text/rtf') return 'RTF';
  if (mimeType.startsWith('image/')) return 'Image';
  if (mimeType.startsWith('text/')) return 'Text';
  return 'File';
}

const REPORT_CATEGORY_OPTIONS: ReportCategory[] = [
  'Arrivals & Departures',
  'Occupancy & Revenue',
  'In-House Guests',
  'Staff Communication',
  'Maintenance & Tasks',
  'Financial / EOD',
  'Guest Surveys',
  'General Report',
];

type BulkDriveDestination = 'knowledge' | 'reports';
type BulkDriveScope = 'selected' | 'visible';
type BulkKnowledgeGovernancePreset = 'draft' | 'approved_grounding' | 'reference_only';

function inferReportCategoryFromFileName(fileName: string): ReportCategory {
  const lower = fileName.toLowerCase();
  if (/survey|feedback|nps|review/.test(lower)) return 'Guest Surveys';
  if (/communication|comm[-_ ]?log|handover|office[-_ ]?comm|staff[-_ ]?log/.test(lower)) {
    return 'Staff Communication';
  }
  if (/stay(?:ing)?[-_ ]?list|in[-_ ]?house|guest[-_ ]?list|guests[-_ ]?in/.test(lower)) {
    return 'In-House Guests';
  }
  if (/arrival|departure|check[-_ ]?in|check[-_ ]?out/.test(lower)) return 'Arrivals & Departures';
  if (/occupancy|revenue|tariff|booking|yield/.test(lower)) return 'Occupancy & Revenue';
  if (/maint|maintenance|housekeeping|task|work[-_ ]?order|clean|repair/.test(lower)) {
    return 'Maintenance & Tasks';
  }
  if (/financial|eod|end[-_ ]?of[-_ ]?day|gst|ledger|transaction|recon/.test(lower)) {
    return 'Financial / EOD';
  }
  return 'General Report';
}

function buildGmailQuery(filter: GmailQuickFilter, search: string): string {
  const parts: string[] = [];
  if (filter === 'inbox') parts.push('in:inbox');
  if (filter === 'attachments') parts.push('has:attachment');
  if (filter === 'reports') {
    parts.push(
      '("Stay list" OR "Staying List" OR NewBook OR report OR occupancy OR arrivals OR departures OR CSV OR PDF)'
    );
  }
  if (filter === 'enquiries') parts.push('(booking OR reservation OR cabin OR site OR caravan OR enquiry)');
  if (search.trim()) parts.push(search.trim());
  return parts.join(' ');
}

export const WorkspaceInboxDriveView: React.FC<WorkspaceInboxDriveViewProps> = ({
  onNavigateView,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    properties,
    categories: contextCategories,
    authorized,
    firebaseUser,
    workspaceAccessToken,
    workspaceConnected,
    authBusy,
    authError,
    signInWithGoogle,
    clearWorkspaceToken,
    operationalContext,
    refreshOperationalContext,
    triggerLiveUpdate,
    hasCapability,
  } = useSecurityContext();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('gmail');

  // Gmail state
  const [gmailFilter, setGmailFilter] = useState<GmailQuickFilter>('inbox');
  const [gmailSearch, setGmailSearch] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedMessageDetail, setSelectedMessageDetail] = useState<GmailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Drive state
  const [driveFilter, setDriveFilter] = useState<DriveFilterType>('all');
  const [driveSearch, setDriveSearch] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [selectedDriveFileIds, setSelectedDriveFileIds] = useState<Set<string>>(new Set());

  // Drive Bulk Edit & Save modal state
  const [showBulkDriveModal, setShowBulkDriveModal] = useState(false);
  const [bulkDriveDestination, setBulkDriveDestination] = useState<BulkDriveDestination>('knowledge');
  const [bulkDriveScope, setBulkDriveScope] = useState<BulkDriveScope>('selected');
  const [bulkKbCategory, setBulkKbCategory] = useState('Operations');
  const [bulkKbCustomCategory, setBulkKbCustomCategory] = useState('');
  const [bulkKbPropertyScope, setBulkKbPropertyScope] = useState<'Organisation-wide' | PropertyId>(
    activePropertyId === 'BSCP' || activePropertyId === 'DEMO-RMS' ? activePropertyId : 'Organisation-wide'
  );
  const [bulkKbGovernancePreset, setBulkKbGovernancePreset] =
    useState<BulkKnowledgeGovernancePreset>('draft');
  const [bulkKbAuthority, setBulkKbAuthority] = useState('Google Drive Import');
  const [bulkKbVersion, setBulkKbVersion] = useState('v1.0');
  const [bulkKbSummaryNote, setBulkKbSummaryNote] = useState('');

  const [bulkRepCategory, setBulkRepCategory] = useState<'auto' | ReportCategory>('auto');
  const [bulkRepSourceSystem, setBulkRepSourceSystem] = useState<'NewBook' | 'Manual Upload'>(
    'Manual Upload'
  );
  const [bulkRepDate, setBulkRepDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bulkRepAiEnabled, setBulkRepAiEnabled] = useState(true);
  const [bulkRepNotes, setBulkRepNotes] = useState('');

  const [bulkDriveBusy, setBulkDriveBusy] = useState(false);
  const [bulkDriveProgress, setBulkDriveProgress] = useState<string | null>(null);
  const [bulkDriveError, setBulkDriveError] = useState<string | null>(null);

  // Shared feedback state
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<{
    message: string;
    targetView?: ActiveWorkspaceView;
    targetLabel?: string;
  } | null>(null);

  const canImportReports = authorized && hasCapability('reports.view');
  const canImportKnowledge = authorized && hasCapability('knowledge.manage');

  const availableKnowledgeCategories = useMemo(() => {
    const base = [
      'Operations',
      'Guest Services',
      'Compliance & Safety',
      'Maintenance',
      'Finance & Tariffs',
      'Marketing',
      ...(contextCategories ?? []),
    ];
    return Array.from(new Set(base.map((c) => c.trim()).filter(Boolean)));
  }, [contextCategories]);

  const importableDriveFiles = useMemo(
    () => driveFiles.filter((f) => !f.isFolder),
    [driveFiles]
  );

  const selectedDriveFiles = useMemo(
    () => importableDriveFiles.filter((f) => selectedDriveFileIds.has(f.id)),
    [importableDriveFiles, selectedDriveFileIds]
  );

  const allImportableSelected =
    importableDriveFiles.length > 0 && selectedDriveFiles.length === importableDriveFiles.length;

  const mirrorKnowledgeToCloud = useCallback(
    async (
      source: KnowledgeSource,
      revision?: KnowledgeRevision,
      audit?: {
        action: 'knowledge.upload' | 'knowledge.governance';
        detail: string;
      }
    ) => {
      if (!firebaseUser) return;
      try {
        await firebaseCloudService.upsertKnowledgeDocument(source, firebaseUser);
        if (revision) {
          await firebaseCloudService.writeKnowledgeRevision(revision, firebaseUser);
        }
        if (audit) {
          await firebaseCloudService.writeAuditLog(
            {
              action: audit.action,
              propertyId:
                source.propertyScope === 'Organisation-wide'
                  ? activePropertyId
                  : source.propertyScope,
              targetId: source.id,
              targetTitle: source.title,
              detail: audit.detail,
            },
            firebaseUser
          );
        }
      } catch {
        // Server persistence already succeeded; non-admin cloud rules may restrict writes
      }
    },
    [activePropertyId, firebaseUser]
  );

  const handleWorkspaceError = useCallback(
    (err: unknown) => {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceToken();
        setWorkspaceError(err.message);
      } else {
        setWorkspaceError(err instanceof Error ? err.message : 'Unable to reach Google Workspace.');
      }
    },
    [clearWorkspaceToken]
  );

  const loadGmail = useCallback(
    async (filterOverride?: GmailQuickFilter, searchOverride?: string) => {
      if (!workspaceAccessToken) return;
      setGmailLoading(true);
      setWorkspaceError(null);
      try {
        const query = buildGmailQuery(filterOverride ?? gmailFilter, searchOverride ?? gmailSearch);
        const list = await googleWorkspaceService.listGmailMessages(workspaceAccessToken, {
          query,
          maxResults: 20,
        });
        setMessages(list);
        if (list.length > 0 && !list.some((m) => m.id === selectedMessageId)) {
          setSelectedMessageId(list[0].id);
        } else if (list.length === 0) {
          setSelectedMessageId(null);
          setSelectedMessageDetail(null);
        }
      } catch (err) {
        handleWorkspaceError(err);
      } finally {
        setGmailLoading(false);
      }
    },
    [gmailFilter, gmailSearch, handleWorkspaceError, selectedMessageId, workspaceAccessToken]
  );

  const loadDrive = useCallback(
    async (filterOverride?: DriveFilterType, searchOverride?: string) => {
      if (!workspaceAccessToken) return;
      setDriveLoading(true);
      setWorkspaceError(null);
      try {
        const files = await googleWorkspaceService.listDriveFiles(workspaceAccessToken, {
          filterType: filterOverride ?? driveFilter,
          query: searchOverride ?? driveSearch,
          pageSize: 30,
        });
        setDriveFiles(files);
        setSelectedDriveFileIds((prev) => {
          const validIds = new Set(files.filter((f) => !f.isFolder).map((f) => f.id));
          const next = new Set<string>();
          for (const id of prev) {
            if (validIds.has(id)) next.add(id);
          }
          return next;
        });
      } catch (err) {
        handleWorkspaceError(err);
      } finally {
        setDriveLoading(false);
      }
    },
    [driveFilter, driveSearch, handleWorkspaceError, workspaceAccessToken]
  );

  // Load initial data when connected or tab switches
  useEffect(() => {
    if (!workspaceAccessToken) return;
    if (activeTab === 'gmail') {
      void loadGmail();
    } else {
      void loadDrive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceAccessToken, activeTab]);

  // Load selected email detail
  useEffect(() => {
    if (!workspaceAccessToken || !selectedMessageId || activeTab !== 'gmail') return;
    let active = true;
    setDetailLoading(true);
    void googleWorkspaceService
      .getGmailMessageDetail(workspaceAccessToken, selectedMessageId)
      .then((detail) => {
        if (active) setSelectedMessageDetail(detail);
      })
      .catch((err) => {
        if (active) handleWorkspaceError(err);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceAccessToken, selectedMessageId, activeTab, handleWorkspaceError]);

  const handleImportAttachmentToReports = async (
    message: GmailMessageDetail,
    attachment: GmailAttachmentMeta
  ) => {
    if (!workspaceAccessToken || !canImportReports) return;
    const actionKey = `rep-att-${attachment.attachmentId}`;
    setBusyActionId(actionKey);
    setWorkspaceError(null);
    setSuccessNotice(null);
    const beforeSnapshot = operationalContext;
    try {
      const downloaded = await googleWorkspaceService.downloadGmailAttachment(
        workspaceAccessToken,
        message.id,
        attachment
      );
      const parsedEmailTs = message.date ? Date.parse(message.date) : Number.NaN;
      const sourceTimestamp = Number.isFinite(parsedEmailTs)
        ? new Date(parsedEmailTs).toISOString()
        : new Date().toISOString();

      const saved = await reportDirectoryService.uploadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        fileName: downloaded.fileName,
        title: downloaded.fileName.replace(/\.[^.]+$/, ''),
        category: inferReportCategoryFromFileName(downloaded.fileName),
        sourceSystem: 'NewBook',
        sourceTimestamp,
        notes: `Imported from Gmail ("${message.subject}" from ${message.from}).`,
        mimeType: downloaded.mimeType,
        fileBase64: downloaded.fileBase64,
        contentText: downloaded.contentText,
        aiEnabled: true,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        importedFiles: [saved.fileName || downloaded.fileName],
        beforeSnapshot,
      });
      setSuccessNotice({
        message: `Saved "${saved.fileName || downloaded.fileName}" (${saved.reportDate}) to ${activeProperty?.shortCode ?? activePropertyId} Reports Directory and refreshed Guests & Operational lists.`,
        targetView: 'guests',
        targetLabel: 'Open Guests Tab',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleImportAttachmentToKnowledge = async (
    message: GmailMessageDetail,
    attachment: GmailAttachmentMeta
  ) => {
    if (!workspaceAccessToken || !canImportKnowledge) return;
    const actionKey = `kb-att-${attachment.attachmentId}`;
    setBusyActionId(actionKey);
    setWorkspaceError(null);
    setSuccessNotice(null);
    try {
      const downloaded = await googleWorkspaceService.downloadGmailAttachment(
        workspaceAccessToken,
        message.id,
        attachment
      );
      const created = await knowledgeService.uploadSource({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        title: downloaded.fileName.replace(/\.[^.]+$/, ''),
        category: 'Operations',
        authority: `Gmail Import (${message.from.slice(0, 80)})`,
        sourceType: 'Gmail Attachment Import',
        propertyScope: activePropertyId === 'BSCP' || activePropertyId === 'DEMO-RMS' ? activePropertyId : 'Organisation-wide',
        accessScope: ['knowledge.view'],
        version: 'v1.0',
        owner: activeIdentity.name,
        summary: `Imported from Gmail message "${message.subject}". Pending governance review.`,
        contentText: downloaded.contentText,
        fileBase64: downloaded.fileBase64,
        fileName: downloaded.fileName,
        mimeType: downloaded.mimeType,
      });
      void mirrorKnowledgeToCloud(created.source, created.revision, {
        action: 'knowledge.upload',
        detail: `Imported ${downloaded.fileName} from Gmail into Knowledge Library.`,
      });
      setSuccessNotice({
        message: `Imported "${downloaded.fileName}" into Knowledge Library as a Draft for review.`,
        targetView: 'knowledge',
        targetLabel: 'Open Knowledge Library',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleImportDriveFileToReports = async (file: DriveFileItem) => {
    if (!workspaceAccessToken || !canImportReports) return;
    const actionKey = `rep-drv-${file.id}`;
    setBusyActionId(actionKey);
    setWorkspaceError(null);
    setSuccessNotice(null);
    try {
      const downloaded = await googleWorkspaceService.downloadDriveFile(workspaceAccessToken, file);
      const detectedCategory = inferReportCategoryFromFileName(downloaded.fileName || file.name);
      await reportDirectoryService.uploadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        fileName: downloaded.fileName,
        title: file.name.replace(/\.[^.]+$/, ''),
        category: detectedCategory,
        sourceSystem: 'Manual Upload',
        reportDate: new Date().toISOString().slice(0, 10),
        notes: `Imported from Google Drive (${getDriveTypeLabel(file.mimeType)}).`,
        mimeType: downloaded.mimeType,
        fileBase64: downloaded.fileBase64,
        contentText: downloaded.contentText,
        aiEnabled: true,
        sourceTimestamp: file.modifiedTime,
      });
      await refreshOperationalContext();
      setSuccessNotice({
        message: `Saved "${downloaded.fileName}" from Google Drive to ${activeProperty?.shortCode ?? activePropertyId} Reports Directory (${detectedCategory}, AI grounding enabled).`,
        targetView: 'reports',
        targetLabel: 'Open Reports & NewBook',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleImportDriveFileToKnowledge = async (file: DriveFileItem) => {
    if (!workspaceAccessToken || !canImportKnowledge) return;
    const actionKey = `kb-drv-${file.id}`;
    setBusyActionId(actionKey);
    setWorkspaceError(null);
    setSuccessNotice(null);
    try {
      const downloaded = await googleWorkspaceService.downloadDriveFile(
        workspaceAccessToken,
        file,
        { preferRichOfficeExport: true }
      );
      const created = await knowledgeService.uploadSource({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        title: file.name.replace(/\.[^.]+$/, ''),
        category: 'Operations',
        authority: `Google Drive (${file.ownerName || 'Workspace'})`,
        sourceType: 'Google Drive Import',
        propertyScope: activePropertyId === 'BSCP' || activePropertyId === 'DEMO-RMS' ? activePropertyId : 'Organisation-wide',
        accessScope: ['knowledge.view'],
        version: 'v1.0',
        owner: activeIdentity.name,
        summary: `Imported from Google Drive (${getDriveTypeLabel(file.mimeType)}). Pending governance approval.`,
        contentText: downloaded.contentText,
        fileBase64: downloaded.fileBase64,
        fileName: downloaded.fileName,
        mimeType: downloaded.mimeType,
      });
      void mirrorKnowledgeToCloud(created.source, created.revision, {
        action: 'knowledge.upload',
        detail: `Imported ${downloaded.fileName} from Google Drive into Knowledge Library.`,
      });
      setSuccessNotice({
        message: `Imported "${file.name}" from Google Drive into Knowledge Library as a Draft.`,
        targetView: 'knowledge',
        targetLabel: 'Open Knowledge Library',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleToggleDriveFileSelected = (fileId: string) => {
    setSelectedDriveFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) {
        next.delete(fileId);
      } else {
        next.add(fileId);
      }
      return next;
    });
  };

  const handleSelectAllDriveFiles = () => {
    setSelectedDriveFileIds(new Set(importableDriveFiles.map((f) => f.id)));
  };

  const handleClearDriveSelection = () => {
    setSelectedDriveFileIds(new Set());
  };

  const openBulkDriveModal = (preferredDestination?: BulkDriveDestination) => {
    setBulkDriveError(null);
    setBulkDriveProgress(null);
    setBulkDriveScope(selectedDriveFiles.length > 0 ? 'selected' : 'visible');
    const resolvedDest: BulkDriveDestination =
      preferredDestination === 'reports' && canImportReports
        ? 'reports'
        : preferredDestination === 'knowledge' && canImportKnowledge
        ? 'knowledge'
        : canImportKnowledge
        ? 'knowledge'
        : 'reports';
    setBulkDriveDestination(resolvedDest);
    setBulkKbPropertyScope(
      activePropertyId === 'BSCP' || activePropertyId === 'DEMO-RMS'
        ? activePropertyId
        : 'Organisation-wide'
    );
    setShowBulkDriveModal(true);
  };

  const bulkTargetDriveFiles =
    bulkDriveScope === 'selected' && selectedDriveFiles.length > 0
      ? selectedDriveFiles
      : importableDriveFiles;

  const handleBulkDriveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceAccessToken) return;

    const targetFiles =
      bulkDriveScope === 'selected' && selectedDriveFiles.length > 0
        ? selectedDriveFiles
        : importableDriveFiles;

    if (targetFiles.length === 0) {
      setBulkDriveError('Select at least one importable Google Drive file.');
      return;
    }

    if (bulkDriveDestination === 'knowledge' && !canImportKnowledge) {
      setBulkDriveError('Your account does not have permission to manage the Knowledge Library.');
      return;
    }

    if (bulkDriveDestination === 'reports' && !canImportReports) {
      setBulkDriveError('Your account does not have permission to save to the Reports Directory.');
      return;
    }

    setBulkDriveBusy(true);
    setBulkDriveError(null);
    setWorkspaceError(null);
    setSuccessNotice(null);

    const succeededIds = new Set<string>();
    const failures: Array<{ name: string; reason: string }> = [];

    const finalKbCategory =
      bulkKbCategory === '__custom__'
        ? bulkKbCustomCategory.trim() || 'Operations'
        : bulkKbCategory || 'Operations';

    try {
      for (let i = 0; i < targetFiles.length; i += 1) {
        const file = targetFiles[i];
        setBulkDriveProgress(`Saving ${i + 1} of ${targetFiles.length}: ${file.name}…`);

        try {
          if (bulkDriveDestination === 'knowledge') {
            const downloaded = await googleWorkspaceService.downloadDriveFile(
              workspaceAccessToken,
              file,
              { preferRichOfficeExport: true }
            );
            const baseSummary = `Imported from Google Drive (${getDriveTypeLabel(file.mimeType)}).`;
            const summaryText = bulkKbSummaryNote.trim()
              ? `${bulkKbSummaryNote.trim()} (${baseSummary})`
              : `${baseSummary} ${
                  bulkKbGovernancePreset === 'approved_grounding'
                    ? 'Approved for AI grounding.'
                    : 'Pending governance review.'
                }`;

            const created = await knowledgeService.uploadSource({
              userId: activeIdentity.id,
              propertyId: activePropertyId,
              title: file.name.replace(/\.[^.]+$/, '') || file.name,
              category: finalKbCategory,
              authority:
                bulkKbAuthority.trim() || `Google Drive (${file.ownerName || 'Workspace'})`,
              sourceType: 'Google Drive Import',
              propertyScope: bulkKbPropertyScope,
              accessScope: ['knowledge.view'],
              version: bulkKbVersion.trim() || 'v1.0',
              owner: activeIdentity.name,
              summary: summaryText,
              contentText: downloaded.contentText,
              fileBase64: downloaded.fileBase64,
              fileName: downloaded.fileName,
              mimeType: downloaded.mimeType,
            });

            let finalSource = created.source;
            let finalRevision = created.revision;

            if (bulkKbGovernancePreset === 'approved_grounding') {
              const gov = await knowledgeService.updateGovernance({
                userId: activeIdentity.id,
                propertyId: activePropertyId,
                sourceId: created.source.id,
                approvalStatus: 'Approved',
                reviewStatus: 'Current',
                groundingEligible: true,
              });
              finalSource = gov.source;
              finalRevision = gov.revision ?? finalRevision;
            } else if (bulkKbGovernancePreset === 'reference_only') {
              const gov = await knowledgeService.updateGovernance({
                userId: activeIdentity.id,
                propertyId: activePropertyId,
                sourceId: created.source.id,
                approvalStatus: 'Reference only',
                reviewStatus: 'Current',
                groundingEligible: false,
              });
              finalSource = gov.source;
              finalRevision = gov.revision ?? finalRevision;
            }

            void mirrorKnowledgeToCloud(finalSource, finalRevision, {
              action: 'knowledge.upload',
              detail: `Bulk imported ${downloaded.fileName} from Google Drive (${finalSource.approvalStatus}).`,
            });
          } else {
            const downloaded = await googleWorkspaceService.downloadDriveFile(
              workspaceAccessToken,
              file
            );
            const resolvedCategory: ReportCategory =
              bulkRepCategory === 'auto'
                ? inferReportCategoryFromFileName(downloaded.fileName || file.name)
                : bulkRepCategory;
            const notePrefix = `Bulk imported from Google Drive (${getDriveTypeLabel(
              file.mimeType
            )}).`;
            const combinedNotes = bulkRepNotes.trim()
              ? `${bulkRepNotes.trim()} — ${notePrefix}`
              : notePrefix;

            const savedReport = await reportDirectoryService.uploadReport({
              userId: activeIdentity.id,
              propertyId: activePropertyId,
              fileName: downloaded.fileName,
              title: file.name.replace(/\.[^.]+$/, '') || file.name,
              category: resolvedCategory,
              sourceSystem: bulkRepSourceSystem,
              reportDate: bulkRepDate || new Date().toISOString().slice(0, 10),
              notes: combinedNotes,
              mimeType: downloaded.mimeType,
              fileBase64: downloaded.fileBase64,
              contentText: downloaded.contentText,
              aiEnabled: bulkRepAiEnabled,
              sourceTimestamp: file.modifiedTime,
            });

            if (firebaseUser) {
              void firebaseCloudService
                .writeAuditLog(
                  {
                    action: 'report.upload',
                    propertyId: activePropertyId,
                    targetId: savedReport.id,
                    targetTitle: savedReport.title,
                    detail: `Bulk saved ${downloaded.fileName} from Google Drive to Reports (${resolvedCategory}).`,
                  },
                  firebaseUser
                )
                .catch(() => undefined);
            }
          }

          succeededIds.add(file.id);
        } catch (fileErr) {
          if (fileErr instanceof WorkspaceAuthError) {
            throw fileErr;
          }
          failures.push({
            name: file.name,
            reason: fileErr instanceof Error ? fileErr.message : 'Import failed',
          });
        }
      }

      if (succeededIds.size > 0) {
        setSelectedDriveFileIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededIds) {
            next.delete(id);
          }
          return next;
        });
      }

      if (bulkDriveDestination === 'reports' && succeededIds.size > 0) {
        await refreshOperationalContext();
      }

      if (succeededIds.size === 0 && failures.length > 0) {
        setBulkDriveError(
          `Could not import selected files: ${failures
            .slice(0, 3)
            .map((f) => `${f.name} (${f.reason})`)
            .join('; ')}`
        );
        return;
      }

      setShowBulkDriveModal(false);

      if (bulkDriveDestination === 'knowledge') {
        const govLabel =
          bulkKbGovernancePreset === 'approved_grounding'
            ? 'Approved with AI Grounding enabled'
            : bulkKbGovernancePreset === 'reference_only'
            ? 'Reference only'
            : 'Drafts';
        setSuccessNotice({
          message: `Bulk saved ${succeededIds.size} Google Drive file${
            succeededIds.size === 1 ? '' : 's'
          } into Knowledge Library (${finalKbCategory} · ${govLabel}).`,
          targetView: 'knowledge',
          targetLabel: 'Open Knowledge Library',
        });
      } else {
        setSuccessNotice({
          message: `Bulk saved ${succeededIds.size} Google Drive file${
            succeededIds.size === 1 ? '' : 's'
          } into ${activeProperty?.shortCode ?? activePropertyId} Reports Directory (${
            bulkRepAiEnabled ? 'AI grounding enabled' : 'AI grounding off'
          }).`,
          targetView: 'reports',
          targetLabel: 'Open Reports & NewBook',
        });
      }

      if (failures.length > 0) {
        setWorkspaceError(
          `${failures.length} file${failures.length === 1 ? '' : 's'} could not be imported: ${failures
            .slice(0, 3)
            .map((f) => `${f.name} (${f.reason})`)
            .join('; ')}`
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setShowBulkDriveModal(false);
        handleWorkspaceError(err);
      } else {
        setBulkDriveError(err instanceof Error ? err.message : 'Bulk Drive import failed.');
      }
    } finally {
      setBulkDriveBusy(false);
      setBulkDriveProgress(null);
    }
  };

  const handleSummarizeDriveWithAi = async (file: DriveFileItem) => {
    if (!workspaceAccessToken) return;
    const actionKey = `ai-drv-${file.id}`;
    setBusyActionId(actionKey);
    setWorkspaceError(null);
    try {
      const downloaded = await googleWorkspaceService.downloadDriveFile(workspaceAccessToken, file);
      const excerpt = (downloaded.contentText || '').trim().slice(0, 6000);
      if (!excerpt) {
        setWorkspaceError(
          `Direct text preview is available for Docs, Sheets, CSV, and text files. For binary files (PDF, Word, Excel, or Images) like "${file.name}", click "To Knowledge" so the server extracts full text, worksheets, and image OCR for HBA AI.`
        );
        return;
      }
      onAskAssistant(
        `Please summarize this Google Drive file ("${file.name}") for ${
          activeProperty?.name ?? activePropertyId
        } and highlight any operational actions or follow-ups:\n\n${excerpt}`
      );
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSummarizeEmailWithAi = (message: GmailMessageDetail, mode: 'summarize' | 'reply') => {
    const bodyExcerpt = message.bodyText.slice(0, 5000);
    if (mode === 'summarize') {
      onAskAssistant(
        `Summarize this incoming email for ${activeProperty?.name ?? activePropertyId} and list any required follow-up tasks or relevant HBA policies:\n\nFrom: ${message.from}\nDate: ${message.date}\nSubject: ${message.subject}\n\n${bodyExcerpt}`
      );
    } else {
      onAskAssistant(
        `Draft a polite, practical reply for this incoming email at ${activeProperty?.name ?? activePropertyId} following our approved HBA policies (do not send — draft only for staff review):\n\nFrom: ${message.from}\nSubject: ${message.subject}\n\n${bodyExcerpt}`
      );
    }
  };

  const handlePullMorningReportsAndBrief = async () => {
    if (!workspaceAccessToken || !canImportReports) return;
    setBusyActionId('pull-morning-gmail');
    setWorkspaceError(null);
    setSuccessNotice(null);
    const beforeSnapshot = operationalContext;
    try {
      const res = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
        accessToken: workspaceAccessToken,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        timezone: activeProperty?.timezone,
        daysBack: 7,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        importedFiles: res.importedFiles,
        beforeSnapshot,
      });
      setSuccessNotice({
        message: res.summaryMessage,
        targetView: 'guests',
        targetLabel: 'Open Guests Tab',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSyncDriveToKnowledge = async () => {
    if (!workspaceAccessToken || !canImportKnowledge) return;
    setBusyActionId('sync-drive-kb');
    setWorkspaceError(null);
    setSuccessNotice(null);
    try {
      const res = await dailyReportSyncService.syncDriveToKnowledgeLibrary({
        accessToken: workspaceAccessToken,
        userId: activeIdentity.id,
        ownerName: activeIdentity.name,
        propertyId: activePropertyId,
        searchQuery: driveSearch,
      });
      setSuccessNotice({
        message:
          res.importedCount > 0
            ? `Synced ${res.importedCount} new Google Drive file${res.importedCount === 1 ? '' : 's'} into Knowledge Library as drafts${res.alreadySyncedCount > 0 ? ` (${res.alreadySyncedCount} already synced)` : ''}.`
            : res.alreadySyncedCount > 0
            ? `All ${res.alreadySyncedCount} matching Google Drive file${res.alreadySyncedCount === 1 ? ' is' : 's are'} already synced in Knowledge Library.`
            : 'No supported Drive files matched to sync into Knowledge Library.',
        targetView: 'knowledge',
        targetLabel: 'Open Knowledge Library',
      });
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas overflow-hidden">
      {/* Top Workspace Header Bar */}
      <div className="bg-studio-surface border-b border-studio-border px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-base font-bold text-studio-ink">Gmail &amp; Google Drive</h1>
          <p className="text-xs text-studio-ink-muted">
            Read incoming emails and attachments from Gmail or import files from Google Drive into{' '}
            <span className="font-semibold text-studio-ink">
              {activeProperty?.name ?? activePropertyId}
            </span>
            .
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {workspaceConnected ? (
            <>
              <div className="inline-flex rounded border border-studio-border bg-studio-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('gmail')}
                  className={`h-8 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'gmail'
                      ? 'bg-studio-accent text-white'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Gmail Inbox</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('drive')}
                  className={`h-8 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'drive'
                      ? 'bg-studio-accent text-white'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Google Drive</span>
                </button>
              </div>

              {activeTab === 'gmail' && canImportReports && (
                <button
                  type="button"
                  onClick={() => void handlePullMorningReportsAndBrief()}
                  disabled={Boolean(busyActionId)}
                  className="h-9 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {busyActionId === 'pull-morning-gmail' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {busyActionId === 'pull-morning-gmail'
                      ? 'Syncing & Briefing…'
                      : 'Pull Gmail Reports & Brief'}
                  </span>
                </button>
              )}

              {activeTab === 'drive' && canImportKnowledge && (
                <button
                  type="button"
                  onClick={() => void handleSyncDriveToKnowledge()}
                  disabled={Boolean(busyActionId)}
                  className="h-9 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {busyActionId === 'sync-drive-kb' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {busyActionId === 'sync-drive-kb'
                      ? 'Syncing Drive…'
                      : 'Sync Drive → Knowledge'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => (activeTab === 'gmail' ? void loadGmail() : void loadDrive())}
                disabled={gmailLoading || driveLoading}
                className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${gmailLoading || driveLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </>
          ) : (
            <GoogleSignInButton
              onClick={() => void signInWithGoogle()}
              disabled={authBusy}
              label={
                firebaseUser
                  ? 'Reconnect Gmail & Drive'
                  : authBusy
                  ? 'Signing in…'
                  : 'Sign in with Google'
              }
            />
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {(workspaceError || authError || successNotice) && (
        <div className="px-4 sm:px-6 pt-3 space-y-2 shrink-0">
          {(workspaceError || authError) && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400 rounded-md px-3.5 py-2.5 text-xs flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{workspaceError || authError}</span>
              </div>
              <button
                type="button"
                onClick={() => setWorkspaceError(null)}
                className="text-red-700 dark:text-red-400 font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {successNotice && (
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 rounded-md px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{successNotice.message}</span>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {successNotice.targetView && (
                  <button
                    type="button"
                    onClick={() => onNavigateView(successNotice.targetView!)}
                    className="font-semibold underline hover:text-emerald-800 dark:hover:text-emerald-300"
                  >
                    {successNotice.targetLabel ?? 'Open'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSuccessNotice(null)}
                  className="text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      {!workspaceConnected ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-2xl mx-auto bg-studio-surface border border-studio-border rounded-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-md bg-studio-accent-tint text-studio-accent-ink flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-studio-ink">
                  Connect your Google account for Gmail &amp; Google Drive
                </h2>
                <p className="text-xs text-studio-ink-secondary mt-1 leading-relaxed">
                  {firebaseUser
                    ? `Signed in as ${firebaseUser.email}. Click below to grant an active in-memory session token for reading Gmail and Google Drive in this browser tab.`
                    : 'Sign in with Google to read incoming emails, download emailed NewBook reports, and import documents or spreadsheets from Google Drive directly into HBA Admin Hub.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="bg-studio-muted/60 border border-studio-border rounded p-3.5 space-y-1">
                <div className="font-semibold text-studio-ink flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                  <span>Gmail Inbox (Read-only)</span>
                </div>
                <p className="text-studio-ink-muted leading-relaxed">
                  Search incoming guest enquiries and report emails, ask HBA AI to summarize or draft replies, and save CSV/PDF attachments straight into your property&apos;s Reports Directory.
                </p>
              </div>
              <div className="bg-studio-muted/60 border border-studio-border rounded p-3.5 space-y-1">
                <div className="font-semibold text-studio-ink flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                  <span>Google Drive (Read-only)</span>
                </div>
                <p className="text-studio-ink-muted leading-relaxed">
                  Browse PDFs, Google Sheets, Google Docs, and CSVs. Import operational reports for AI grounding or bring SOPs into the Knowledge Library as reviewable drafts.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-studio-border">
              <div className="inline-flex items-center gap-1.5 text-[11px] text-studio-ink-muted">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                <span>Read-only access · Token kept in memory only · Never modifies or deletes data</span>
              </div>
              <GoogleSignInButton
                onClick={() => void signInWithGoogle()}
                disabled={authBusy}
                label={authBusy ? 'Connecting…' : 'Sign in with Google'}
              />
            </div>

            <div className="rounded border border-studio-border bg-studio-muted/60 p-3 text-[11px] text-studio-ink-secondary space-y-1">
              <div className="font-semibold text-studio-ink">
                Seeing &ldquo;Error 403: access_denied&rdquo; when signing in?
              </div>
              <p className="leading-relaxed">
                Because Gmail &amp; Drive read access is currently in Google OAuth Testing mode on project{' '}
                <span className="font-mono font-semibold text-studio-ink">ffjrthyf</span>, Google only
                permits accounts explicitly listed under <span className="font-semibold">Test users</span>{' '}
                (such as <span className="font-mono">admin.hbahub@gmail.com</span>).
              </p>
              <a
                href="https://console.cloud.google.com/auth/audience?project=ffjrthyf"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-studio-accent-ink hover:underline pt-0.5"
              >
                <span>Add Test Users in Google Cloud Console</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      ) : activeTab === 'gmail' ? (
        /* GMAIL INBOX WORKSPACE */
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden p-4 sm:p-6 gap-3">
          {/* Search & Quick Filters */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadGmail(gmailFilter, gmailSearch);
            }}
            className="bg-studio-surface border border-studio-border rounded-md p-3 flex flex-wrap items-center gap-2 shrink-0"
          >
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-studio-ink-muted absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={gmailSearch}
                onChange={(e) => setGmailSearch(e.target.value)}
                placeholder="Search Gmail (e.g., NewBook, Bridport, cabin, invoice)..."
                className="w-full h-9 pl-8 pr-3 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink placeholder:text-studio-ink-muted"
              />
            </div>
            <button
              type="submit"
              disabled={gmailLoading}
              className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Search
            </button>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ['inbox', 'Inbox'],
                  ['attachments', 'With Attachments'],
                  ['reports', 'NewBook & Reports'],
                  ['enquiries', 'Bookings & Enquiries'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setGmailFilter(key);
                    void loadGmail(key, gmailSearch);
                  }}
                  className={`h-8 px-2.5 rounded text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                    gmailFilter === key
                      ? 'bg-studio-accent-tint border-studio-accent text-studio-accent-ink'
                      : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </form>

          {/* Master-Detail Split */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden">
            {/* Message List */}
            <section className="lg:col-span-5 bg-studio-surface border border-studio-border rounded-md flex flex-col min-h-0 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-studio-border flex items-center justify-between text-xs">
                <span className="font-bold text-studio-ink">
                  Messages ({messages.length})
                </span>
                <span className="text-[11px] text-studio-ink-muted truncate">
                  {firebaseUser?.email}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-studio-border">
                {gmailLoading ? (
                  <div className="p-8 text-center text-xs text-studio-ink-muted flex flex-col items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-studio-accent-ink" aria-hidden="true" />
                    <span>Loading Gmail messages…</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="p-8 text-center text-xs text-studio-ink-muted">
                    No Gmail messages matched this filter.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isSelected = msg.id === selectedMessageId;
                    return (
                      <button
                        key={msg.id}
                        type="button"
                        onClick={() => setSelectedMessageId(msg.id)}
                        className={`w-full text-left px-3.5 py-3 transition-colors block ${
                          isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs truncate ${
                              msg.isUnread
                                ? 'font-bold text-studio-ink'
                                : 'font-semibold text-studio-ink-secondary'
                            }`}
                          >
                            {msg.from.replace(/<[^>]+>/g, '').trim() || msg.from}
                          </span>
                          <span className="text-[10px] text-studio-ink-muted font-mono tabular-nums shrink-0">
                            {formatDateShort(msg.date)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-studio-ink truncate flex-1">
                            {msg.subject}
                          </span>
                          {msg.hasAttachments && (
                            <Paperclip
                              className="w-3.5 h-3.5 text-studio-accent-ink shrink-0"
                              aria-label="Has attachments"
                            />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-studio-ink-muted line-clamp-2 leading-snug">
                          {msg.snippet}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Message Reader */}
            <section className="lg:col-span-7 bg-studio-surface border border-studio-border rounded-md flex flex-col min-h-0 overflow-hidden">
              {detailLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-studio-ink-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-studio-accent-ink" aria-hidden="true" />
                  <span>Reading message…</span>
                </div>
              ) : !selectedMessageDetail ? (
                <div className="flex-1 flex items-center justify-center p-6 text-xs text-studio-ink-muted">
                  Select an email on the left to read its contents, summarize with HBA AI, or import attachments.
                </div>
              ) : (
                <>
                  <div className="p-4 border-b border-studio-border space-y-2 shrink-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="text-sm font-bold text-studio-ink">
                        {selectedMessageDetail.subject}
                      </h2>
                      <span className="text-[11px] font-mono text-studio-ink-muted tabular-nums">
                        {formatDateShort(selectedMessageDetail.date)}
                      </span>
                    </div>
                    <div className="text-xs text-studio-ink-secondary space-y-0.5">
                      <div>
                        <span className="font-semibold text-studio-ink">From:</span>{' '}
                        {selectedMessageDetail.from}
                      </div>
                      {selectedMessageDetail.to && (
                        <div>
                          <span className="font-semibold text-studio-ink">To:</span>{' '}
                          {selectedMessageDetail.to}
                        </div>
                      )}
                    </div>

                    {hasCapability('assistant.view') && (
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSummarizeEmailWithAi(selectedMessageDetail, 'summarize')}
                          className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Summarize with HBA AI</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSummarizeEmailWithAi(selectedMessageDetail, 'reply')}
                          className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Mail className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                          <span>Draft Reply in HBA AI</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Attachments Panel */}
                  {selectedMessageDetail.attachments.length > 0 && (
                    <div className="px-4 py-3 bg-studio-muted/60 border-b border-studio-border space-y-2 shrink-0">
                      <div className="text-[11px] font-bold text-studio-ink flex items-center gap-1.5">
                        <Paperclip className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                        <span>
                          Attachments ({selectedMessageDetail.attachments.length})
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {selectedMessageDetail.attachments.map((att) => {
                          const repBusy = busyActionId === `rep-att-${att.attachmentId}`;
                          const kbBusy = busyActionId === `kb-att-${att.attachmentId}`;
                          return (
                            <div
                              key={att.attachmentId}
                              className="bg-studio-surface border border-studio-border rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-studio-ink truncate">
                                  {att.filename}
                                </div>
                                <div className="text-[11px] text-studio-ink-muted">
                                  {att.mimeType} · {formatBytes(att.size)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {canImportReports && (
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionId)}
                                    onClick={() =>
                                      void handleImportAttachmentToReports(selectedMessageDetail, att)
                                    }
                                    className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    {repBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                                    )}
                                    <span>Save to Reports</span>
                                  </button>
                                )}
                                {canImportKnowledge && (
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionId)}
                                    onClick={() =>
                                      void handleImportAttachmentToKnowledge(selectedMessageDetail, att)
                                    }
                                    className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-studio-ink text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    {kbBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <BookOpen className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                                    )}
                                    <span>Import to Knowledge</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Plain-text Email Body */}
                  <div className="flex-1 overflow-y-auto p-4">
                    <pre className="whitespace-pre-wrap break-words font-sans text-xs text-studio-ink leading-relaxed">
                      {selectedMessageDetail.bodyText}
                    </pre>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* GOOGLE DRIVE WORKSPACE */
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden p-4 sm:p-6 gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadDrive(driveFilter, driveSearch);
            }}
            className="bg-studio-surface border border-studio-border rounded-md p-3 flex flex-wrap items-center gap-2 shrink-0"
          >
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-studio-ink-muted absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={driveSearch}
                onChange={(e) => setDriveSearch(e.target.value)}
                placeholder="Search Google Drive file names (e.g., NewBook, SOP, Bridport)..."
                className="w-full h-9 pl-8 pr-3 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink placeholder:text-studio-ink-muted"
              />
            </div>
            <button
              type="submit"
              disabled={driveLoading}
              className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Search
            </button>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ['all', 'All Files'],
                  ['pdf', 'PDFs'],
                  ['spreadsheets', 'Excel & Sheets'],
                  ['docs', 'Word, Docs & Text'],
                  ['images', 'Images'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDriveFilter(key);
                    void loadDrive(key, driveSearch);
                  }}
                  className={`h-8 px-2.5 rounded text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                    driveFilter === key
                      ? 'bg-studio-accent-tint border-studio-accent text-studio-accent-ink'
                      : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </form>

          <section className="flex-1 min-h-0 bg-studio-surface border border-studio-border rounded-md flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-studio-border flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-studio-ink tabular-nums">
                  Google Drive Files ({driveFiles.length})
                </span>
                {importableDriveFiles.length > 0 && (canImportKnowledge || canImportReports) && (
                  <>
                    <span className="text-studio-ink-muted" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[11px] text-studio-ink-secondary tabular-nums">
                      {selectedDriveFiles.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={handleSelectAllDriveFiles}
                      className="text-[11px] font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                    >
                      Select All ({importableDriveFiles.length})
                    </button>
                    {selectedDriveFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearDriveSelection}
                        className="text-[11px] text-studio-ink-muted hover:text-studio-ink hover:underline whitespace-nowrap shrink-0"
                      >
                        Clear
                      </button>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {importableDriveFiles.length > 0 && (canImportKnowledge || canImportReports) ? (
                  <>
                    {selectedDriveFiles.length > 0 && canImportReports && (
                      <button
                        type="button"
                        disabled={Boolean(busyActionId) || bulkDriveBusy}
                        onClick={() => openBulkDriveModal('reports')}
                        className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Save Selected to Reports ({selectedDriveFiles.length})</span>
                      </button>
                    )}
                    {selectedDriveFiles.length > 0 && canImportKnowledge && (
                      <button
                        type="button"
                        disabled={Boolean(busyActionId) || bulkDriveBusy}
                        onClick={() => openBulkDriveModal('knowledge')}
                        className="h-8 px-3 rounded border border-studio-accent bg-studio-accent-tint hover:bg-studio-muted disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                        <span>Save Selected to Knowledge ({selectedDriveFiles.length})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(busyActionId) || bulkDriveBusy}
                      onClick={() => openBulkDriveModal()}
                      className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <CheckSquare className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                      <span>
                        {selectedDriveFiles.length > 0
                          ? `Bulk Edit & Save (${selectedDriveFiles.length})`
                          : 'Bulk Edit & Save'}
                      </span>
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-studio-ink-muted">
                    Supports Word, Excel, PDF, Text &amp; Images · Sheets &amp; Docs export with full formatting
                  </span>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              {driveLoading ? (
                <div className="p-10 text-center text-xs text-studio-ink-muted flex flex-col items-center gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-studio-accent-ink" aria-hidden="true" />
                  <span>Loading Google Drive files…</span>
                </div>
              ) : driveFiles.length === 0 ? (
                <div className="p-10 text-center text-xs text-studio-ink-muted">
                  No Google Drive files matched this search.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
                      {(canImportReports || canImportKnowledge) && (
                        <th className="py-2.5 pl-4 pr-2 w-9">
                          <input
                            type="checkbox"
                            checked={allImportableSelected}
                            disabled={importableDriveFiles.length === 0}
                            onChange={() =>
                              allImportableSelected
                                ? handleClearDriveSelection()
                                : handleSelectAllDriveFiles()
                            }
                            aria-label="Select all importable Google Drive files"
                            className="w-3.5 h-3.5 rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent cursor-pointer disabled:opacity-40"
                          />
                        </th>
                      )}
                      <th className="py-2.5 px-4 font-semibold">File Name</th>
                      <th className="py-2.5 px-3 font-semibold">Type</th>
                      <th className="py-2.5 px-3 font-semibold">Modified</th>
                      <th className="py-2.5 px-3 font-semibold">Size</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Import / Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-studio-border">
                    {driveFiles.map((file) => {
                      const repBusy = busyActionId === `rep-drv-${file.id}`;
                      const kbBusy = busyActionId === `kb-drv-${file.id}`;
                      const aiBusy = busyActionId === `ai-drv-${file.id}`;
                      const isChecked = !file.isFolder && selectedDriveFileIds.has(file.id);
                      return (
                        <tr
                          key={file.id}
                          className={`transition-colors ${
                            isChecked ? 'bg-studio-accent-tint/60' : 'hover:bg-studio-surface-hover'
                          }`}
                        >
                          {(canImportReports || canImportKnowledge) && (
                            <td className="py-2.5 pl-4 pr-2 w-9">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={file.isFolder || bulkDriveBusy}
                                onChange={() => handleToggleDriveFileSelected(file.id)}
                                aria-label={`Select ${file.name}`}
                                className="w-3.5 h-3.5 rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                              />
                            </td>
                          )}
                          <td className="py-2.5 px-4 font-medium text-studio-ink">
                            <div className="flex items-center gap-2 min-w-0">
                              {file.isFolder ? (
                                <Folder className="w-4 h-4 text-studio-ink-muted shrink-0" aria-hidden="true" />
                              ) : file.mimeType.includes('spreadsheet') ||
                                file.mimeType.includes('excel') ||
                                file.mimeType === 'text/csv' ||
                                file.mimeType === 'text/tab-separated-values' ? (
                                <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                              ) : file.mimeType.startsWith('image/') ? (
                                <ImageIcon className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
                              ) : (
                                <FileText className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
                              )}
                              <span className="truncate max-w-[280px] sm:max-w-[360px]" title={file.name}>
                                {file.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-studio-ink-secondary whitespace-nowrap">
                            {getDriveTypeLabel(file.mimeType)}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-studio-ink-muted whitespace-nowrap">
                            {formatDateShort(file.modifiedTime)}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-studio-ink-muted whitespace-nowrap">
                            {formatBytes(file.size)}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!file.isFolder && canImportReports && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionId) || bulkDriveBusy}
                                  onClick={() => void handleImportDriveFileToReports(file)}
                                  className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  {repBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>Save to Reports</span>
                                </button>
                              )}
                              {!file.isFolder && canImportKnowledge && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionId) || bulkDriveBusy}
                                  onClick={() => void handleImportDriveFileToKnowledge(file)}
                                  className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-studio-ink text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  {kbBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <BookOpen className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                                  )}
                                  <span>To Knowledge</span>
                                </button>
                              )}
                              {!file.isFolder && hasCapability('assistant.view') && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionId) || bulkDriveBusy}
                                  onClick={() => void handleSummarizeDriveWithAi(file)}
                                  className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-studio-accent-ink text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  {aiBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>Ask AI</span>
                                </button>
                              )}
                              {file.webViewLink && (
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Open ${file.name} in Google Drive`}
                                  className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary inline-flex items-center justify-center shrink-0"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Bulk Edit & Save Modal for Google Drive */}
      {showBulkDriveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-drive-modal-title"
        >
          <div className="bg-studio-surface border border-studio-border rounded-md w-full max-w-xl p-5 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3 border-b border-studio-border pb-3">
              <div>
                <h2 id="bulk-drive-modal-title" className="text-base font-bold text-studio-ink">
                  Bulk Edit &amp; Save Google Drive Files
                </h2>
                <p className="text-xs text-studio-ink-muted mt-0.5">
                  Configure batch metadata and save selected Google Drive files to the Knowledge Library or Reports Directory.
                </p>
              </div>
              <button
                type="button"
                disabled={bulkDriveBusy}
                onClick={() => setShowBulkDriveModal(false)}
                aria-label="Close bulk Drive save dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleBulkDriveSubmit(e)} className="space-y-4 text-xs">
              {/* Destination Selector */}
              <div className="space-y-1.5">
                <span className="block font-semibold text-studio-ink">Destination</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!canImportKnowledge || bulkDriveBusy}
                    onClick={() => setBulkDriveDestination('knowledge')}
                    className={`h-10 px-3 rounded border font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                      bulkDriveDestination === 'knowledge'
                        ? 'border-studio-accent bg-studio-accent text-white'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink'
                    }`}
                  >
                    <BookOpen className="w-4 h-4" aria-hidden="true" />
                    <span>Save to Knowledge Library</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canImportReports || bulkDriveBusy}
                    onClick={() => setBulkDriveDestination('reports')}
                    className={`h-10 px-3 rounded border font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                      bulkDriveDestination === 'reports'
                        ? 'border-studio-accent bg-studio-accent text-white'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink'
                    }`}
                  >
                    <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                    <span>Save to Reports Directory</span>
                  </button>
                </div>
              </div>

              {/* Target Files Scope */}
              <div className="space-y-1.5">
                <span className="block font-semibold text-studio-ink">Files to include</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded border cursor-pointer ${
                      bulkDriveScope === 'selected' && selectedDriveFiles.length > 0
                        ? 'border-studio-accent bg-studio-accent-tint text-studio-ink'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary'
                    } ${selectedDriveFiles.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <input
                      type="radio"
                      name="bulk-drive-scope"
                      disabled={selectedDriveFiles.length === 0 || bulkDriveBusy}
                      checked={bulkDriveScope === 'selected' && selectedDriveFiles.length > 0}
                      onChange={() => setBulkDriveScope('selected')}
                    />
                    <span className="font-medium tabular-nums">
                      Selected files ({selectedDriveFiles.length})
                    </span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded border cursor-pointer ${
                      bulkDriveScope === 'visible' || selectedDriveFiles.length === 0
                        ? 'border-studio-accent bg-studio-accent-tint text-studio-ink'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary'
                    }`}
                  >
                    <input
                      type="radio"
                      name="bulk-drive-scope"
                      disabled={bulkDriveBusy}
                      checked={bulkDriveScope === 'visible' || selectedDriveFiles.length === 0}
                      onChange={() => setBulkDriveScope('visible')}
                    />
                    <span className="font-medium tabular-nums">
                      All visible files ({importableDriveFiles.length})
                    </span>
                  </label>
                </div>

                {bulkTargetDriveFiles.length > 0 && (
                  <div className="max-h-24 overflow-y-auto rounded border border-studio-border bg-studio-muted/60 px-3 py-2 divide-y divide-studio-border">
                    {bulkTargetDriveFiles.map((f) => (
                      <div
                        key={f.id}
                        className="py-1 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="font-medium text-studio-ink truncate">{f.name}</span>
                        <span className="text-studio-ink-muted font-mono tabular-nums shrink-0">
                          {getDriveTypeLabel(f.mimeType)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bulk Edit Fields: Knowledge Library vs Reports Directory */}
              {bulkDriveDestination === 'knowledge' ? (
                <div className="space-y-3 pt-1 border-t border-studio-border">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bulk-kb-cat" className="block font-semibold text-studio-ink mb-1">
                        Category
                      </label>
                      <select
                        id="bulk-kb-cat"
                        disabled={bulkDriveBusy}
                        value={bulkKbCategory}
                        onChange={(e) => setBulkKbCategory(e.target.value)}
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        {availableKnowledgeCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        <option value="__custom__">+ Custom Category…</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="bulk-kb-scope" className="block font-semibold text-studio-ink mb-1">
                        Property Scope
                      </label>
                      <select
                        id="bulk-kb-scope"
                        disabled={bulkDriveBusy}
                        value={bulkKbPropertyScope}
                        onChange={(e) =>
                          setBulkKbPropertyScope(e.target.value as 'Organisation-wide' | PropertyId)
                        }
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        <option value="Organisation-wide">Organisation-wide</option>
                        {properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.shortCode})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {bulkKbCategory === '__custom__' && (
                    <div>
                      <label
                        htmlFor="bulk-kb-custom-cat"
                        className="block font-semibold text-studio-ink mb-1"
                      >
                        New Category Name
                      </label>
                      <input
                        id="bulk-kb-custom-cat"
                        required
                        disabled={bulkDriveBusy}
                        value={bulkKbCustomCategory}
                        onChange={(e) => setBulkKbCustomCategory(e.target.value)}
                        placeholder="e.g., Park Maps & Emergency Plans"
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="bulk-kb-gov" className="block font-semibold text-studio-ink mb-1">
                        Governance &amp; AI Grounding
                      </label>
                      <select
                        id="bulk-kb-gov"
                        disabled={bulkDriveBusy}
                        value={bulkKbGovernancePreset}
                        onChange={(e) =>
                          setBulkKbGovernancePreset(
                            e.target.value as BulkKnowledgeGovernancePreset
                          )
                        }
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        <option value="draft">Draft · Pending Review · Grounding Off</option>
                        <option value="approved_grounding">
                          Approved · Current · Enable AI Grounding
                        </option>
                        <option value="reference_only">
                          Reference only · Current · Grounding Off
                        </option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="bulk-kb-ver" className="block font-semibold text-studio-ink mb-1">
                        Version
                      </label>
                      <input
                        id="bulk-kb-ver"
                        disabled={bulkDriveBusy}
                        value={bulkKbVersion}
                        onChange={(e) => setBulkKbVersion(e.target.value)}
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-studio-ink"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bulk-kb-auth" className="block font-semibold text-studio-ink mb-1">
                        Authority
                      </label>
                      <input
                        id="bulk-kb-auth"
                        disabled={bulkDriveBusy}
                        value={bulkKbAuthority}
                        onChange={(e) => setBulkKbAuthority(e.target.value)}
                        placeholder="Google Drive Import"
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="bulk-kb-note" className="block font-semibold text-studio-ink mb-1">
                        Batch Summary Note (optional)
                      </label>
                      <input
                        id="bulk-kb-note"
                        disabled={bulkDriveBusy}
                        value={bulkKbSummaryNote}
                        onChange={(e) => setBulkKbSummaryNote(e.target.value)}
                        placeholder="Applied to all imported documents"
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 pt-1 border-t border-studio-border">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bulk-rep-cat" className="block font-semibold text-studio-ink mb-1">
                        Report Category
                      </label>
                      <select
                        id="bulk-rep-cat"
                        disabled={bulkDriveBusy}
                        value={bulkRepCategory}
                        onChange={(e) =>
                          setBulkRepCategory(e.target.value as 'auto' | ReportCategory)
                        }
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        <option value="auto">Auto-detect from file name</option>
                        {REPORT_CATEGORY_OPTIONS.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="bulk-rep-sys" className="block font-semibold text-studio-ink mb-1">
                        Source System
                      </label>
                      <select
                        id="bulk-rep-sys"
                        disabled={bulkDriveBusy}
                        value={bulkRepSourceSystem}
                        onChange={(e) =>
                          setBulkRepSourceSystem(e.target.value as 'NewBook' | 'Manual Upload')
                        }
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        <option value="Manual Upload">Manual Upload</option>
                        <option value="NewBook">NewBook</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="bulk-rep-date" className="block font-semibold text-studio-ink mb-1">
                        Report Date
                      </label>
                      <input
                        id="bulk-rep-date"
                        type="date"
                        disabled={bulkDriveBusy}
                        value={bulkRepDate}
                        onChange={(e) => setBulkRepDate(e.target.value)}
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono tabular-nums text-studio-ink"
                      />
                    </div>

                    <div>
                      <label htmlFor="bulk-rep-ai" className="block font-semibold text-studio-ink mb-1">
                        AI Briefing &amp; Grounding
                      </label>
                      <select
                        id="bulk-rep-ai"
                        disabled={bulkDriveBusy}
                        value={bulkRepAiEnabled ? 'yes' : 'no'}
                        onChange={(e) => setBulkRepAiEnabled(e.target.value === 'yes')}
                        className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                      >
                        <option value="yes">Enabled (Use in Daily Briefing &amp; AI)</option>
                        <option value="no">Disabled (Store file only)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="bulk-rep-notes" className="block font-semibold text-studio-ink mb-1">
                      Batch Notes (optional)
                    </label>
                    <input
                      id="bulk-rep-notes"
                      disabled={bulkDriveBusy}
                      value={bulkRepNotes}
                      onChange={(e) => setBulkRepNotes(e.target.value)}
                      placeholder={`Saved to ${activeProperty?.name ?? activePropertyId} Reports Directory`}
                      className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                    />
                  </div>
                </div>
              )}

              {bulkDriveProgress && (
                <div className="p-2.5 rounded border border-studio-border-strong bg-studio-accent-tint text-studio-ink flex items-center gap-2 tabular-nums">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-studio-accent-ink shrink-0" aria-hidden="true" />
                  <span className="truncate">{bulkDriveProgress}</span>
                </div>
              )}

              {bulkDriveError && (
                <div
                  className="p-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400"
                  role="alert"
                >
                  {bulkDriveError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
                <button
                  type="button"
                  disabled={bulkDriveBusy}
                  onClick={() => setShowBulkDriveModal(false)}
                  className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bulkDriveBusy || bulkTargetDriveFiles.length === 0}
                  className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {bulkDriveBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : bulkDriveDestination === 'knowledge' ? (
                    <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {bulkDriveBusy
                      ? 'Saving Batch…'
                      : bulkDriveDestination === 'knowledge'
                      ? `Save ${bulkTargetDriveFiles.length} File${
                          bulkTargetDriveFiles.length === 1 ? '' : 's'
                        } to Knowledge`
                      : `Save ${bulkTargetDriveFiles.length} File${
                          bulkTargetDriveFiles.length === 1 ? '' : 's'
                        } to Reports`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
