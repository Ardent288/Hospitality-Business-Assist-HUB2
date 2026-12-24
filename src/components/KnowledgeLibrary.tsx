import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Cloud,
  Download,
  HardDrive,
  Loader2,
  Lock,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { dailyReportSyncService } from '../services/dailyReportSyncService';
import { firebaseCloudService } from '../services/firebaseCloudService';
import { inferClientFileMimeType, knowledgeService } from '../services/knowledgeService';
import type {
  KnowledgeApprovalStatus,
  KnowledgeBackupBundle,
  KnowledgeReviewStatus,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
} from '../types/hba';
import { KnowledgeSourceDetail } from './KnowledgeSourceDetail';
import { KnowledgeSourceList } from './KnowledgeSourceList';

const ACCEPTED_KNOWLEDGE_FILES =
  '.pdf,.doc,.docx,.rtf,.txt,.md,.markdown,.csv,.tsv,.xlsx,.xls,.json,.html,.htm,.xml,.yaml,.yml,.log,.png,.jpg,.jpeg,.webp,.gif,.bmp,application/pdf,application/msword,application/rtf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/*,image/*';

interface QueuedKnowledgeFile {
  name: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

function formatUploadBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readBrowserFileAsBase64(file: File): Promise<QueuedKnowledgeFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read file "${file.name}".`));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : '';
      resolve({
        name: file.name,
        mimeType: inferClientFileMimeType(file.name, file.type),
        base64,
        sizeBytes: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

export const KnowledgeLibrary: React.FC = () => {
  const {
    activeIdentity,
    activePropertyId,
    properties,
    authorized,
    firebaseUser,
    workspaceAccessToken,
    workspaceConnected,
    signInWithGoogle,
    cloudSyncState,
    cloudSyncRevision,
    hasCapability,
  } = useSecurityContext();

  const canView = hasCapability('knowledge.view');
  const canManage = hasCapability('knowledge.manage');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [metrics, setMetrics] = useState({
    totalVisible: 0,
    approvedGrounding: 0,
    reviewRequired: 0,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [approvalFilter, setApprovalFilter] = useState('All');
  const [propertyScopeFilter, setPropertyScopeFilter] = useState('All');
  const [formatFilter, setFormatFilter] = useState('All');
  const [selectedSource, setSelectedSource] = useState<KnowledgeSource | null>(null);

  const [backupBusy, setBackupBusy] = useState(false);
  const [driveSyncBusy, setDriveSyncBusy] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadFileInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk Governance state
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkScope, setBulkScope] = useState<'selected' | 'visible'>('selected');
  const [bulkApproval, setBulkApproval] = useState<'unchanged' | KnowledgeApprovalStatus>('Approved');
  const [bulkReview, setBulkReview] = useState<'unchanged' | KnowledgeReviewStatus>('Current');
  const [bulkGrounding, setBulkGrounding] = useState<'unchanged' | 'yes' | 'no'>('yes');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Add Knowledge modal state
  const [showUpload, setShowUpload] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState('Operations');
  const [uploadCustomCategory, setUploadCustomCategory] = useState('');
  const [uploadAuthority, setUploadAuthority] = useState('');
  const [uploadPropertyScope, setUploadPropertyScope] = useState<'Organisation-wide' | PropertyId>(
    'Organisation-wide'
  );
  const [uploadVersion, setUploadVersion] = useState('v1.0');
  const [uploadOwner, setUploadOwner] = useState(activeIdentity.name);
  const [uploadSummary, setUploadSummary] = useState('');
  const [uploadText, setUploadText] = useState('');
  const [uploadFiles, setUploadFiles] = useState<QueuedKnowledgeFile[]>([]);
  const [isUploadDragOver, setIsUploadDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const mirrorToCloud = useCallback(
    async (
      source: KnowledgeSource,
      revision?: KnowledgeRevision,
      audit?: {
        action:
          | 'knowledge.upload'
          | 'knowledge.edit'
          | 'knowledge.governance'
          | 'knowledge.rollback';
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
        // Server persistence already succeeded; cloud rules may restrict non-admin writes
      }
    },
    [firebaseUser, activePropertyId]
  );

  const loadSources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await knowledgeService.listSources({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        q: searchQuery,
        category: categoryFilter,
        approvalStatus: approvalFilter,
        propertyScope: propertyScopeFilter,
        format: formatFilter,
      });

      if (!res.authorized) {
        setSources([]);
        setMetrics({ totalVisible: 0, approvedGrounding: 0, reviewRequired: 0 });
        setError(res.error ?? 'Knowledge access denied.');
        setSelectedSource(null);
        return;
      }

      const uniqueSources = Array.from(
        new Map(res.sources.map((s) => [s.id, s])).values()
      );
      setSources(uniqueSources);
      setCategories(res.categories);
      setMetrics(res.metrics);
      setSelectedSource((prev) => {
        if (!prev) return uniqueSources[0] ?? null;
        return uniqueSources.find((s) => s.id === prev.id) ?? uniqueSources[0] ?? null;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Knowledge Library.');
    } finally {
      setLoading(false);
    }
  }, [
    activeIdentity.id,
    activePropertyId,
    searchQuery,
    categoryFilter,
    approvalFilter,
    propertyScopeFilter,
    formatFilter,
  ]);

  useEffect(() => {
    void loadSources();
  }, [loadSources, cloudSyncRevision]);

  const queueIncomingFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setUploadError(null);

    try {
      const oversized = incoming.find((f) => f.size > 10 * 1024 * 1024);
      if (oversized) {
        setUploadError(`"${oversized.name}" exceeds the 10 MB maximum file size limit.`);
        return;
      }
      const encoded = await Promise.all(incoming.map((f) => readBrowserFileAsBase64(f)));
      setUploadFiles((prev) => {
        const merged = [...prev];
        for (const item of encoded) {
          if (!merged.some((p) => p.name === item.name && p.sizeBytes === item.sizeBytes)) {
            merged.push(item);
          }
        }
        if (merged.length === 1 && !uploadTitle.trim()) {
          setUploadTitle(merged[0].name.replace(/\.[^.]+$/, ''));
        }
        return merged;
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not read selected file(s).');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void queueIncomingFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleRemoveQueuedFile = (name: string) => {
    setUploadFiles((prev) => prev.filter((f) => f.name !== name));
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    setUploading(true);
    try {
      const finalCategory =
        uploadCategory === '__custom__'
          ? uploadCustomCategory.trim() || 'Operations'
          : uploadCategory;

      if (uploadFiles.length > 1) {
        let lastCreated: KnowledgeSource | null = null;
        for (const qFile of uploadFiles) {
          const autoTitle =
            qFile.name
              .replace(/\.[^.]+$/, '')
              .replace(/[_-]+/g, ' ')
              .trim() || qFile.name;
          const created = await knowledgeService.uploadSource({
            userId: activeIdentity.id,
            propertyId: activePropertyId,
            title: uploadTitle.trim() ? `${uploadTitle.trim()} — ${autoTitle}` : autoTitle,
            category: finalCategory,
            authority: uploadAuthority || 'HBA Administration',
            sourceType: 'Uploaded Document',
            propertyScope: uploadPropertyScope,
            accessScope: ['knowledge.view'],
            version: uploadVersion,
            owner: uploadOwner || activeIdentity.name,
            summary: uploadSummary,
            contentText: uploadText,
            fileBase64: qFile.base64,
            fileName: qFile.name,
            mimeType: qFile.mimeType,
          });
          lastCreated = created.source;
          void mirrorToCloud(created.source, created.revision, {
            action: 'knowledge.upload',
            detail: `Registered ${created.source.id} (${qFile.name}) as Draft.`,
          });
        }

        const count = uploadFiles.length;
        setShowUpload(false);
        setUploadTitle('');
        setUploadAuthority('');
        setUploadSummary('');
        setUploadText('');
        setUploadFiles([]);
        await loadSources();
        if (lastCreated) {
          setSelectedSource(lastCreated);
        }
        setBanner({
          tone: 'success',
          text: `Registered and indexed ${count} files into the Knowledge Library as Drafts.`,
        });
        return;
      }

      const singleFile = uploadFiles[0] ?? null;
      const effectiveTitle =
        uploadTitle.trim() ||
        (singleFile ? singleFile.name.replace(/\.[^.]+$/, '') : '');

      if (!effectiveTitle) {
        setUploadError('Provide a document title or attach a file.');
        return;
      }

      const created = await knowledgeService.uploadSource({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        title: effectiveTitle,
        category: finalCategory,
        authority: uploadAuthority || 'HBA Administration',
        sourceType: singleFile ? 'Uploaded Document' : 'Registered Text Reference',
        propertyScope: uploadPropertyScope,
        accessScope: ['knowledge.view'],
        version: uploadVersion,
        owner: uploadOwner || activeIdentity.name,
        summary: uploadSummary,
        contentText: uploadText,
        fileBase64: singleFile?.base64,
        fileName: singleFile?.name,
        mimeType: singleFile?.mimeType,
      });

      void mirrorToCloud(created.source, created.revision, {
        action: 'knowledge.upload',
        detail: `Registered ${created.source.id} (${created.source.version}) as Draft.`,
      });

      setShowUpload(false);
      setUploadTitle('');
      setUploadAuthority('');
      setUploadSummary('');
      setUploadText('');
      setUploadFiles([]);
      await loadSources();
      setSelectedSource(created.source);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateGovernance = async (
    sourceId: string,
    updates: {
      approvalStatus?: KnowledgeApprovalStatus;
      groundingEligible?: boolean;
      reviewStatus?: KnowledgeReviewStatus;
    }
  ) => {
    const { source: updated, revision } = await knowledgeService.updateGovernance({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      sourceId,
      ...updates,
    });
    void mirrorToCloud(updated, revision, {
      action: 'knowledge.governance',
      detail: `Governance set to ${updated.approvalStatus} / ${updated.reviewStatus} / Grounding=${updated.groundingEligible ? 'Yes' : 'No'}.`,
    });
    await loadSources();
    setSelectedSource(updated);
  };

  const handleToggleChecked = (sourceId: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sourceId)) {
        next.delete(sourceId);
      } else {
        next.add(sourceId);
      }
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setCheckedIds(new Set(sources.map((s) => s.id)));
  };

  const handleClearChecked = () => {
    setCheckedIds(new Set());
  };

  const visibleCheckedIds = sources.filter((s) => checkedIds.has(s.id)).map((s) => s.id);

  const openBulkGovernanceModal = () => {
    setBulkError(null);
    setBulkScope(visibleCheckedIds.length > 0 ? 'selected' : 'visible');
    setBulkApproval('Approved');
    setBulkReview('Current');
    setBulkGrounding('yes');
    setShowBulkModal(true);
  };

  const handleBulkGovernanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkError(null);
    const targetIds =
      bulkScope === 'selected' && visibleCheckedIds.length > 0
        ? visibleCheckedIds
        : sources.map((s) => s.id);

    if (targetIds.length === 0) {
      setBulkError('No Knowledge documents available to update.');
      return;
    }

    const approvalStatus = bulkApproval === 'unchanged' ? undefined : bulkApproval;
    const reviewStatus = bulkReview === 'unchanged' ? undefined : bulkReview;
    const groundingEligible =
      bulkGrounding === 'unchanged' ? undefined : bulkGrounding === 'yes';

    if (
      approvalStatus === undefined &&
      reviewStatus === undefined &&
      groundingEligible === undefined
    ) {
      setBulkError('Choose at least one status to change (Approval, Review, or AI Grounding).');
      return;
    }

    setBulkBusy(true);
    try {
      const result = await knowledgeService.bulkUpdateGovernance({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        sourceIds: targetIds,
        approvalStatus,
        reviewStatus,
        groundingEligible,
      });

      if (firebaseUser && result.updatedSources.length > 0) {
        for (let i = 0; i < result.updatedSources.length; i++) {
          const src = result.updatedSources[i];
          const rev = result.revisions[i];
          void firebaseCloudService.upsertKnowledgeDocument(src, firebaseUser).catch(() => {});
          if (rev) {
            void firebaseCloudService.writeKnowledgeRevision(rev, firebaseUser).catch(() => {});
          }
        }
        void firebaseCloudService
          .writeAuditLog(
            {
              action: 'knowledge.bulk_governance',
              propertyId: activePropertyId,
              targetId: `BULK-${result.updatedSources.length}`,
              targetTitle: `Bulk Governance (${result.updatedSources.length} docs)`,
              detail: `Bulk updated ${result.updatedSources.length} document(s): Approval=${approvalStatus ?? 'Unchanged'}, Review=${reviewStatus ?? 'Unchanged'}, AI Grounding=${groundingEligible === undefined ? 'Unchanged' : groundingEligible ? 'Yes' : 'No'}.`,
            },
            firebaseUser
          )
          .catch(() => {});
      }

      setShowBulkModal(false);
      setCheckedIds(new Set());
      await loadSources();
      setBanner({
        tone: 'success',
        text: `Bulk governance updated ${result.updatedSources.length} Knowledge document${
          result.updatedSources.length === 1 ? '' : 's'
        }${result.skippedCount > 0 ? ` (${result.skippedCount} skipped)` : ''}.`,
      });
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Bulk governance update failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleUpdateContent = async (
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
  ) => {
    const { source: updated, revision } = await knowledgeService.updateContent({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      sourceId,
      ...updates,
    });
    void mirrorToCloud(updated, revision, {
      action: 'knowledge.edit',
      detail:
        updates.changeSummary?.trim() ||
        `Edited document content & metadata (${updated.version}).`,
    });
    await loadSources();
    setSelectedSource(updated);
  };

  const handleRollbackRevision = async (sourceId: string, revisionId: string) => {
    const { source: restored, revision } = await knowledgeService.rollbackRevision({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      sourceId,
      revisionId,
    });
    void mirrorToCloud(restored, revision, {
      action: 'knowledge.rollback',
      detail: `Restored document to snapshot ${revisionId} (${restored.version}).`,
    });
    await loadSources();
    setSelectedSource(restored);
  };

  const handleAiAssist = async (
    sourceId: string,
    instruction: string,
    currentDraftText?: string
  ): Promise<{ proposedContent: string; aiNote: string }> => {
    const res = await knowledgeService.aiAssist({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
      sourceId,
      instruction,
      currentDraftText,
    });
    return {
      proposedContent: res.proposedContent,
      aiNote: res.aiNote,
    };
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    setBanner(null);
    try {
      const bundle = await knowledgeService.exportBackup({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const dateTag = new Date().toISOString().slice(0, 10);
      link.download = `hba-knowledge-backup-${activePropertyId.toLowerCase()}-${dateTag}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      if (firebaseUser) {
        void firebaseCloudService
          .writeAuditLog(
            {
              action: 'backup.export',
              propertyId: activePropertyId,
              targetId: 'BACKUP',
              targetTitle: `Knowledge Backup (${bundle.sources.length} docs)`,
              detail: `Exported checksummed backup (${bundle.checksumSha256.slice(0, 12)}...).`,
            },
            firebaseUser
          )
          .catch(() => {});
      }

      setBanner({
        tone: 'success',
        text: `Exported ${bundle.sources.length} Knowledge documents & revision history (SHA-256 verified).`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Backup export failed.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBackupBusy(true);
    setBanner(null);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as KnowledgeBackupBundle;
      const result = await knowledgeService.importBackup({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        bundle: parsed,
      });

      if (firebaseUser && result.sources.length > 0) {
        for (const src of result.sources) {
          void firebaseCloudService.upsertKnowledgeDocument(src, firebaseUser).catch(() => {});
        }
        void firebaseCloudService
          .writeAuditLog(
            {
              action: 'backup.import',
              propertyId: activePropertyId,
              targetId: 'BACKUP',
              targetTitle: file.name,
              detail: `Imported ${result.importedCount} new, updated ${result.updatedCount} (${result.skippedCount} skipped).`,
            },
            firebaseUser
          )
          .catch(() => {});
      }

      await loadSources();
      const totalRestored = result.importedCount + result.updatedCount;
      setBanner({
        tone: 'success',
        text: `Restored ${totalRestored} Knowledge document(s) from ${file.name} (${result.importedCount} new, ${result.updatedCount} updated${
          result.skippedCount > 0 ? `, ${result.skippedCount} out-of-scope skipped` : ''
        }).`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Invalid backup JSON file. Verify file integrity and retry.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSyncFromGoogleDrive = async () => {
    setBanner(null);
    if (!workspaceConnected || !workspaceAccessToken) {
      await signInWithGoogle();
      return;
    }
    setDriveSyncBusy(true);
    try {
      const res = await dailyReportSyncService.syncDriveToKnowledgeLibrary({
        accessToken: workspaceAccessToken,
        userId: activeIdentity.id,
        ownerName: activeIdentity.name,
        propertyId: activePropertyId,
      });
      await loadSources();
      setBanner({
        tone: res.importedCount > 0 || res.alreadySyncedCount > 0 ? 'success' : 'error',
        text:
          res.importedCount > 0
            ? `Synced ${res.importedCount} new document${res.importedCount === 1 ? '' : 's'} from Google Drive into the Knowledge Library${res.alreadySyncedCount > 0 ? ` (${res.alreadySyncedCount} already up to date)` : ''}.`
            : res.alreadySyncedCount > 0
            ? `All ${res.alreadySyncedCount} matching Google Drive document${res.alreadySyncedCount === 1 ? ' is' : 's are'} already synced in the Knowledge Library.`
            : 'No supported Word, Excel, PDF, Google Doc/Sheet, text, or image files were found in Google Drive.',
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Google Drive sync failed.',
      });
    } finally {
      setDriveSyncBusy(false);
    }
  };

  if (!authorized || !canView) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Knowledge Library Access Denied</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {error ??
              'Your current identity and property context do not grant the knowledge.view capability. HBA fails closed and reveals no hidden source counts or metadata.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header & Library Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-studio-ink">HBA Knowledge Library</h1>
              {firebaseUser && cloudSyncState === 'synced' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cloud Synced</span>
                </span>
              )}
            </div>
            <p className="text-xs text-studio-ink-secondary mt-0.5">
              Governed work references filtered by active identity ({activeIdentity.name}) and
              property ({activePropertyId}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <button
                type="button"
                disabled={driveSyncBusy}
                onClick={() => void handleSyncFromGoogleDrive()}
                className="h-9 px-3 rounded border border-studio-accent bg-studio-accent-tint hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
              >
                {driveSyncBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {driveSyncBusy
                    ? 'Syncing Drive…'
                    : workspaceConnected
                    ? 'Sync from Google Drive'
                    : 'Connect Google Drive'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={backupBusy}
              onClick={() => void handleExportBackup()}
              className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span>Export Backup</span>
            </button>

            {canManage && (
              <>
                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleImportBackupFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                  <span>Import Backup</span>
                </button>

                <button
                  type="button"
                  disabled={sources.length === 0}
                  onClick={openBulkGovernanceModal}
                  className="h-9 px-3 rounded border border-studio-accent bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                >
                  <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    Bulk Governance
                    {visibleCheckedIds.length > 0 ? ` (${visibleCheckedIds.length})` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setUploadOwner(activeIdentity.name);
                    setShowUpload(true);
                  }}
                  className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add Knowledge</span>
                </button>
              </>
            )}
          </div>
        </div>

        {banner && (
          <div
            role="status"
            className={`p-3 rounded border text-xs flex items-center justify-between gap-2 ${
              banner.tone === 'success'
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.tone === 'success' && (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Summary Metrics Strip (Permitted Scope Only) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3">
            <div className="text-[11px] font-medium text-studio-ink-muted">Total visible sources</div>
            <div className="mt-1 text-xl font-bold text-studio-ink tabular-nums">
              {metrics.totalVisible}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3">
            <div className="text-[11px] font-medium text-studio-ink-muted">Approved grounding</div>
            <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {metrics.approvedGrounding}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3">
            <div className="text-[11px] font-medium text-studio-ink-muted">Review required</div>
            <div className="mt-1 text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {metrics.reviewRequired}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3">
            <div className="text-[11px] font-medium text-studio-ink-muted">Categories</div>
            <div className="mt-1 text-xl font-bold text-studio-ink tabular-nums">
              {categories.length}
            </div>
          </div>
        </div>

        {/* Search & Governance Filters */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <label htmlFor="kb-search" className="sr-only">
              Search Knowledge Base
            </label>
            <Search
              className="w-4 h-4 text-studio-ink-muted absolute left-2.5 top-2.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="kb-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, text, OCR, file..."
              className="w-full h-9 pl-8 pr-3 rounded border border-studio-border-strong bg-studio-muted/60 focus:bg-white text-xs text-studio-ink"
            />
          </div>

          <div>
            <label htmlFor="kb-format-filter" className="sr-only">
              Filter by file format
            </label>
            <select
              id="kb-format-filter"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink"
            >
              <option value="All">All file formats</option>
              <option value="pdf">PDF Documents (.pdf)</option>
              <option value="word">Word &amp; Rich Docs (.doc, .docx, .rtf)</option>
              <option value="spreadsheet">Excel &amp; CSV (.xlsx, .xls, .csv)</option>
              <option value="image">Images &amp; Diagrams (.png, .jpg, .webp)</option>
              <option value="text">Text, Markdown &amp; JSON (.txt, .md)</option>
            </select>
          </div>

          <div>
            <label htmlFor="kb-category-filter" className="sr-only">
              Filter by category
            </label>
            <select
              id="kb-category-filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink"
            >
              <option value="All">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="kb-approval-filter" className="sr-only">
              Filter by approval status
            </label>
            <select
              id="kb-approval-filter"
              value={approvalFilter}
              onChange={(e) => setApprovalFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink"
            >
              <option value="All">All approval states</option>
              <option value="Approved">Approved</option>
              <option value="Draft">Draft</option>
              <option value="Reference only">Reference only</option>
              <option value="Review due">Review due</option>
              <option value="Superseded">Superseded</option>
            </select>
          </div>

          <div>
            <label htmlFor="kb-property-filter" className="sr-only">
              Filter by property scope
            </label>
            <select
              id="kb-property-filter"
              value={propertyScopeFilter}
              onChange={(e) => setPropertyScopeFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink"
            >
              <option value="All">All permitted scopes</option>
              <option value="Organisation-wide">Organisation-wide</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.shortCode})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Master-Detail Knowledge Layout */}
        {loading ? (
          <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-sm text-studio-ink-secondary">
            Loading governed Knowledge sources...
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-7">
              <KnowledgeSourceList
                sources={sources}
                selectedId={selectedSource?.id ?? null}
                onSelect={setSelectedSource}
                canBulkSelect={canManage}
                checkedIds={checkedIds}
                onToggleChecked={handleToggleChecked}
                onSelectAllVisible={handleSelectAllVisible}
                onClearChecked={handleClearChecked}
              />
            </div>
            <div className="lg:col-span-5">
              <KnowledgeSourceDetail
                source={selectedSource}
                userId={activeIdentity.id}
                propertyId={activePropertyId}
                categories={categories}
                canManage={canManage}
                onUpdateGovernance={handleUpdateGovernance}
                onUpdateContent={handleUpdateContent}
                onRollbackRevision={handleRollbackRevision}
                onAiAssist={handleAiAssist}
              />
            </div>
          </div>
        )}
      </div>

      {/* Add Knowledge Modal */}
      {showUpload && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-knowledge-title"
        >
          <div className="bg-studio-surface border border-studio-border rounded-md w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-studio-border pb-3">
              <div>
                <h2 id="add-knowledge-title" className="text-base font-bold text-studio-ink">
                  Register Knowledge Source
                </h2>
                <p className="text-xs text-studio-ink-muted">
                  New uploads default safely to Draft and Approved for AI Grounding: No.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUpload(false)}
                aria-label="Close upload dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="space-y-3 text-xs">
              <div>
                <label htmlFor="up-file" className="block font-semibold text-studio-ink mb-1">
                  Upload files (Word .doc/.docx, Excel .xls/.xlsx/.csv, PDF, TXT/MD, PNG/JPG/WEBP)
                </label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsUploadDragOver(true);
                  }}
                  onDragLeave={() => setIsUploadDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsUploadDragOver(false);
                    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                      void queueIncomingFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`p-3 rounded border border-dashed transition-colors ${
                    isUploadDragOver
                      ? 'border-studio-accent bg-studio-accent-tint'
                      : 'border-studio-border-strong bg-studio-muted/60'
                  }`}
                >
                  <input
                    ref={uploadFileInputRef}
                    id="up-file"
                    type="file"
                    multiple
                    accept={ACCEPTED_KNOWLEDGE_FILES}
                    onChange={handleFileChange}
                    className="block w-full text-xs text-studio-ink-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-studio-border-strong file:bg-studio-surface file:text-xs file:font-semibold file:text-studio-ink"
                  />
                  <div className="mt-1.5 text-[11px] text-studio-ink-muted">
                    Select or drag-and-drop one or multiple files (up to 10 MB each). Word docs,
                    Excel workbooks, PDFs, text files, and images (with automatic Vision OCR) are
                    indexed for search, inline viewing, and AI grounding.
                  </div>
                </div>

                {uploadFiles.length > 0 && (
                  <div className="mt-2 divide-y divide-studio-border border border-studio-border rounded bg-studio-surface">
                    {uploadFiles.map((qf) => (
                      <div
                        key={qf.name}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 truncate text-studio-ink font-medium">
                          {qf.name}{' '}
                          <span className="font-mono text-studio-ink-muted tabular-nums">
                            ({formatUploadBytes(qf.sizeBytes)})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveQueuedFile(qf.name)}
                          aria-label={`Remove ${qf.name}`}
                          className="text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="up-title" className="block font-semibold text-studio-ink mb-1">
                    {uploadFiles.length > 1 ? 'Batch Title Prefix (optional)' : 'Title *'}
                  </label>
                  <input
                    id="up-title"
                    required={uploadFiles.length === 0}
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder={
                      uploadFiles.length > 1
                        ? 'Optional prefix (each file name is used automatically)'
                        : 'e.g. BSCP Tariff Schedule or Site Map'
                    }
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  />
                </div>
                <div>
                  <label htmlFor="up-category" className="block font-semibold text-studio-ink mb-1">
                    Category
                  </label>
                  <select
                    id="up-category"
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value)}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="__custom__">+ Custom category...</option>
                  </select>
                </div>
              </div>

              {uploadCategory === '__custom__' && (
                <div>
                  <label htmlFor="up-custom-cat" className="block font-semibold text-studio-ink mb-1">
                    New Category Name
                  </label>
                  <input
                    id="up-custom-cat"
                    required
                    value={uploadCustomCategory}
                    onChange={(e) => setUploadCustomCategory(e.target.value)}
                    placeholder="Enter new category name"
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="up-authority" className="block font-semibold text-studio-ink mb-1">
                    Authority
                  </label>
                  <input
                    id="up-authority"
                    value={uploadAuthority}
                    onChange={(e) => setUploadAuthority(e.target.value)}
                    placeholder="BSCP Park Management"
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  />
                </div>
                <div>
                  <label htmlFor="up-scope" className="block font-semibold text-studio-ink mb-1">
                    Property Scope
                  </label>
                  <select
                    id="up-scope"
                    value={uploadPropertyScope}
                    onChange={(e) =>
                      setUploadPropertyScope(e.target.value as 'Organisation-wide' | PropertyId)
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
                <div>
                  <label htmlFor="up-version" className="block font-semibold text-studio-ink mb-1">
                    Version
                  </label>
                  <input
                    id="up-version"
                    value={uploadVersion}
                    onChange={(e) => setUploadVersion(e.target.value)}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-studio-ink"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="up-owner" className="block font-semibold text-studio-ink mb-1">
                    Owner
                  </label>
                  <input
                    id="up-owner"
                    value={uploadOwner}
                    onChange={(e) => setUploadOwner(e.target.value)}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-studio-ink mb-1">
                    Initial Governance State
                  </label>
                  <div className="h-9 px-2.5 rounded border border-studio-border bg-studio-muted/60 flex items-center text-studio-ink-secondary">
                    Draft · Grounding: No (safe default)
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="up-summary" className="block font-semibold text-studio-ink mb-1">
                  Summary / Scope Note
                </label>
                <input
                  id="up-summary"
                  value={uploadSummary}
                  onChange={(e) => setUploadSummary(e.target.value)}
                  placeholder="Brief description of what this document covers"
                  className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              <div>
                <label htmlFor="up-content" className="block font-semibold text-studio-ink mb-1">
                  Document Text (optional if file uploaded)
                </label>
                <textarea
                  id="up-content"
                  rows={4}
                  value={uploadText}
                  onChange={(e) => setUploadText(e.target.value)}
                  placeholder="Paste reference text to index into the Knowledge Store..."
                  className="w-full p-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              {uploadError && (
                <div
                  className="p-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400"
                  role="alert"
                >
                  {uploadError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
                <button
                  type="button"
                  onClick={() => setShowUpload(false)}
                  className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading || (uploadFiles.length === 0 && !uploadTitle.trim())}
                  className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {uploading
                      ? uploadFiles.length > 1
                        ? `Indexing ${uploadFiles.length} files...`
                        : 'Registering...'
                      : uploadFiles.length > 1
                      ? `Register ${uploadFiles.length} Files as Drafts`
                      : 'Register as Draft'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Bulk Governance Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-governance-title"
        >
          <div className="bg-studio-surface border border-studio-border rounded-md w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-studio-border pb-3">
              <div>
                <h2 id="bulk-governance-title" className="text-base font-bold text-studio-ink">
                  Bulk Governance Update
                </h2>
                <p className="text-xs text-studio-ink-muted">
                  Update Approval Status, Review Status, and AI Grounding across multiple documents at once.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                aria-label="Close bulk governance dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleBulkGovernanceSubmit} className="space-y-4 text-xs">
              {/* Target Scope */}
              <div className="space-y-1.5">
                <span className="block font-semibold text-studio-ink">Apply changes to</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded border cursor-pointer ${
                      bulkScope === 'selected' && visibleCheckedIds.length > 0
                        ? 'border-studio-accent bg-studio-accent-tint text-studio-ink'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary'
                    } ${visibleCheckedIds.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <input
                      type="radio"
                      name="bulk-scope"
                      disabled={visibleCheckedIds.length === 0}
                      checked={bulkScope === 'selected' && visibleCheckedIds.length > 0}
                      onChange={() => setBulkScope('selected')}
                    />
                    <span className="font-medium">
                      Selected documents ({visibleCheckedIds.length})
                    </span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded border cursor-pointer ${
                      bulkScope === 'visible' || visibleCheckedIds.length === 0
                        ? 'border-studio-accent bg-studio-accent-tint text-studio-ink'
                        : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary'
                    }`}
                  >
                    <input
                      type="radio"
                      name="bulk-scope"
                      checked={bulkScope === 'visible' || visibleCheckedIds.length === 0}
                      onChange={() => setBulkScope('visible')}
                    />
                    <span className="font-medium">
                      All visible filtered ({sources.length})
                    </span>
                  </label>
                </div>
              </div>

              {/* Quick Governance Presets */}
              <div className="space-y-1.5">
                <span className="block font-semibold text-studio-ink">Quick presets</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBulkApproval('Approved');
                      setBulkReview('Current');
                      setBulkGrounding('yes');
                    }}
                    className="px-2.5 py-1.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold"
                  >
                    Approve + Current + Enable AI Grounding
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkApproval('Draft');
                      setBulkReview('Draft');
                      setBulkGrounding('no');
                    }}
                    className="px-2.5 py-1.5 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-surface-hover text-studio-ink-secondary font-semibold"
                  >
                    Set Draft + Disable AI Grounding
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkApproval('Review due');
                      setBulkReview('Review due');
                      setBulkGrounding('no');
                    }}
                    className="px-2.5 py-1.5 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-700 dark:text-amber-400 font-semibold"
                  >
                    Flag Review Due
                  </button>
                </div>
              </div>

              {/* Individual Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="bulk-approval" className="block font-semibold text-studio-ink mb-1">
                    Approval Status
                  </label>
                  <select
                    id="bulk-approval"
                    value={bulkApproval}
                    onChange={(e) => {
                      const val = e.target.value as 'unchanged' | KnowledgeApprovalStatus;
                      setBulkApproval(val);
                      if (val !== 'unchanged' && val !== 'Approved') {
                        setBulkGrounding('no');
                      }
                    }}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    <option value="unchanged">(No change)</option>
                    <option value="Approved">Approved</option>
                    <option value="Draft">Draft</option>
                    <option value="Reference only">Reference only</option>
                    <option value="Review due">Review due</option>
                    <option value="Superseded">Superseded</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="bulk-review" className="block font-semibold text-studio-ink mb-1">
                    Review Status
                  </label>
                  <select
                    id="bulk-review"
                    value={bulkReview}
                    onChange={(e) => {
                      const val = e.target.value as 'unchanged' | KnowledgeReviewStatus;
                      setBulkReview(val);
                      if (val !== 'unchanged' && val !== 'Current') {
                        setBulkGrounding('no');
                      }
                    }}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    <option value="unchanged">(No change)</option>
                    <option value="Current">Current</option>
                    <option value="Draft">Draft</option>
                    <option value="Review due">Review due</option>
                    <option value="Superseded">Superseded</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="bulk-grounding" className="block font-semibold text-studio-ink mb-1">
                    AI Grounding
                  </label>
                  <select
                    id="bulk-grounding"
                    value={bulkGrounding}
                    onChange={(e) =>
                      setBulkGrounding(e.target.value as 'unchanged' | 'yes' | 'no')
                    }
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    <option value="unchanged">(No change)</option>
                    <option value="yes">Enable (Yes)</option>
                    <option value="no">Disable (No)</option>
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-studio-ink-muted bg-studio-muted/60 border border-studio-border rounded p-2.5 leading-relaxed">
                Governance safety rule: AI Grounding can only be active when Approval Status is{' '}
                <strong className="text-studio-ink">Approved</strong> and Review Status is{' '}
                <strong className="text-studio-ink">Current</strong>. Documents set to any other
                state will have AI Grounding turned off automatically.
              </p>

              {bulkError && (
                <div
                  className="p-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400"
                  role="alert"
                >
                  {bulkError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bulkBusy}
                  className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {bulkBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {bulkBusy
                      ? 'Applying...'
                      : `Apply to ${
                          bulkScope === 'selected' && visibleCheckedIds.length > 0
                            ? visibleCheckedIds.length
                            : sources.length
                        } document${
                          (bulkScope === 'selected' && visibleCheckedIds.length > 0
                            ? visibleCheckedIds.length
                            : sources.length) === 1
                            ? ''
                            : 's'
                        }`}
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
