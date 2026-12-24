import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  Filter,
  FolderCog,
  Link2,
  LocateFixed,
  MapPin,
  Mic,
  Paperclip,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { auth, captureEmulator } from '../firebase';
import {
  getCaptureEmulatorAuthorization,
  type CaptureEmulatorAuthorization,
} from '../capture/captureEmulatorAuthorization';
import {
  createCaptureDraft,
  filterCaptureRecords,
  isCaptureLocalOnly,
  updateCaptureDraft,
  validateCaptureMedia,
  validateCaptureProject,
  validateCaptureProperty,
  validateCaptureRecord,
  createCaptureFixtureStore,
} from '../capture/captureService';
import {
  seedDevelopmentProjects,
} from '../capture/capturePersistence';
import {
  deleteCaptureMedia,
  deleteCapturePreset,
  deleteCaptureProject,
  deleteCaptureProperty,
  estimateCaptureStorage,
  listCaptureMedia,
  listCapturePresets,
  listCaptureProjects,
  listCaptureProperties,
  listCaptureRecordsIndexedDb,
  putCaptureMedia,
  putCapturePreset,
  putCaptureProject,
  putCaptureProperty,
  putCaptureRecord,
  persistCaptureChange,
  saveCaptureOfflineDraft,
  approveLegacyCaptureCreates,
  reconcileCaptureCloudRecords,
  listCaptureQueue,
  type CaptureQueueOperation,
  type StoredCaptureMedia,
} from '../capture/captureIndexedDb';
import { createCaptureExportZip, validateCaptureExport } from '../capture/captureExport';
import {
  getCaptureSyncConfiguration,
  createCurrentCaptureEmulatorQueueProcessor,
  processCaptureQueue,
  reconcileCaptureEmulatorConflicts,
  selectCaptureEmulatorQueueRecords,
  saveCaptureChange,
  subscribeCaptureCloud,
  type CaptureFirstSyncReview,
} from '../capture/captureSyncService';
import {
  CAPTURE_RECORD_TYPES,
  type CaptureCollectionMethod,
  type CaptureLookupPreset,
  type CaptureMediaReference,
  type CaptureProject,
  type CaptureProperty,
  type CaptureRecord,
  type CaptureRecordType,
  type CaptureRelatedEntity,
} from '../capture/captureTypes';
import {
  CaptureSetupManager,
  DEFAULT_QUICK_TAGS,
  DEFAULT_SOURCE_DEVICES,
  type UnifiedCapturePropertyOption,
} from './CaptureSetupManager';

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
}

async function fileChecksum(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  if (!crypto.subtle) return 'sha256-unavailable-local-development';
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, '0')).join('');
}

function mediaTypeForFile(file: File): CaptureMediaReference['mediaType'] {
  if (file.type.startsWith('image/')) return 'PHOTO';
  if (file.type.startsWith('video/')) return 'VIDEO';
  if (file.type.startsWith('audio/')) return 'AUDIO';
  if (file.type.includes('pdf') || file.type.includes('text') || file.type.includes('document') || file.type.includes('sheet')) return 'DOCUMENT';
  return 'OTHER';
}

function emptyDraft(propertyId?: string, organisationId = 'DEV-ORG'): CaptureRecord {
  const now = new Date().toISOString();
  return {
    recordId: makeId('CAP'),
    organisationId,
    recordType: 'GENERAL_NOTE',
    title: '',
    description: '',
    timestamp: now,
    media: [],
    tags: [],
    relatedEntities: [],
    collectionMethod: 'MANUAL',
    verificationStatus: 'DRAFT',
    syncStatus: 'LOCAL',
    coordinateReferenceSystem: 'EPSG:4326',
    captureMetadata: { interface: 'HBA_CAPTURE_DEV', stagedOnly: true },
    schemaVersion: '1.0',
    propertyId: propertyId || undefined,
  };
}

export const HbaCaptureView: React.FC = () => {
  const { authorized, activeIdentity, activeProperty, activePropertyId, properties: systemProperties, firebaseUser, hasCapability, refreshOperationalContext } = useSecurityContext();
  const [emulatorAccess, setEmulatorAccess] = useState<{
    propertyId: string;
    grant: CaptureEmulatorAuthorization;
  } | null>(null);
  const [lastLocalScope, setLastLocalScope] = useState<{
    propertyId: string;
    grant: CaptureEmulatorAuthorization;
  } | null>(null);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const currentEmulatorAccess = captureEmulator && firebaseUser &&
    emulatorAccess?.propertyId === activePropertyId && emulatorAccess.grant.firebaseUid === firebaseUser.uid
    ? emulatorAccess.grant : null;
  const offlineLocalAccess = captureEmulator && offline && firebaseUser && auth.currentUser === firebaseUser && firebaseUser.emailVerified &&
    !firebaseUser.isAnonymous && lastLocalScope?.propertyId === activePropertyId &&
    lastLocalScope.grant.firebaseUid === firebaseUser.uid ? lastLocalScope.grant : null;
  const scopedAccess = currentEmulatorAccess ?? offlineLocalAccess;
  const canView = captureEmulator ? Boolean((authorized && currentEmulatorAccess?.captureView) || offlineLocalAccess?.captureView)
    : authorized && hasCapability('capture.view');
  const canManage = canView && (captureEmulator ? Boolean(scopedAccess?.captureManage) : hasCapability('capture.manage'));
  const emulatorScope = scopedAccess && activePropertyId
    ? `${scopedAccess.firebaseUid}:${scopedAccess.organisationId}:${activePropertyId}` : null;
  const emulatorScopeRef = useRef(emulatorScope);
  emulatorScopeRef.current = emulatorScope;

  const [records, setRecords] = useState<CaptureRecord[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<{ scope: string; records: CaptureRecord[] } | null>(null);
  const [projects, setProjects] = useState<CaptureProject[]>(seedDevelopmentProjects());
  const [customProperties, setCustomProperties] = useState<CaptureProperty[]>([]);
  const [presets, setPresets] = useState<CaptureLookupPreset[]>([]);
  const [setupManagerTab, setSetupManagerTab] = useState<'projects' | 'properties' | 'presets' | null>(null);
  const [mediaItems, setMediaItems] = useState<StoredCaptureMedia[]>([]);
  const [storageStatus, setStorageStatus] = useState({ usage: 0, quota: null as number | null });
  const [persistenceError, setPersistenceError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CaptureRecord | null>(null);
  const [editingScope, setEditingScope] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<CaptureRecordType | 'ALL'>('ALL');
  const [projectFilter, setProjectFilter] = useState<string | 'ALL'>('ALL');
  const [propertyFilter, setPropertyFilter] = useState<string | 'ALL'>('ALL');
  const [sortNewest, setSortNewest] = useState(true);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [gpsError, setGpsError] = useState('');
  const [gpsBusy, setGpsBusy] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [exportPreview, setExportPreview] = useState<ReturnType<typeof validateCaptureExport> | null>(null);
  const [exportScope, setExportScope] = useState<string | null>(null);
  const [exportError, setExportError] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'OFFLINE' | 'LOCAL' | 'QUEUED' | 'SYNCING' | 'SYNCED' | 'SYNC_FAILED' | 'CONFLICT'>('LOCAL');
  const [lastSuccessfulSync, setLastSuccessfulSync] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [firstSyncReview, setFirstSyncReview] = useState<CaptureFirstSyncReview | null>(null);
  const [reviewScope, setReviewScope] = useState<string | null>(null);
  const [approvedIds, setApprovedIds] = useState<string[]>([]);
  const [legacyReview, setLegacyReview] = useState<Array<{ record: CaptureRecord; operation: CaptureQueueOperation }>>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const update = () => {
      setOffline(!navigator.onLine);
      if (captureEmulator && navigator.onLine && firebaseUser) void refreshOperationalContext();
    };
    window.addEventListener('offline', update);
    window.addEventListener('online', update);
    return () => {
      window.removeEventListener('offline', update);
      window.removeEventListener('online', update);
    };
  }, [firebaseUser, refreshOperationalContext]);

  useEffect(() => {
    if (!offlineLocalAccess || !emulatorScope || !firebaseUser) {
      setOfflineDrafts(null);
      return;
    }
    let active = true;
    void Promise.all([listCaptureRecordsIndexedDb(), listCaptureQueue()]).then(([savedRecords, queue]) => {
      if (!active) return;
      const queued = new Set(queue.map((operation) => operation.recordId));
      setOfflineDrafts({
        scope: emulatorScope,
        records: savedRecords.filter((record) => record.organisationId === offlineLocalAccess.organisationId &&
          record.propertyId === activePropertyId && record.syncStatus === 'LOCAL' && isCaptureLocalOnly(record) &&
          record.captureMetadata.localOwnerUid === firebaseUser.uid && !queued.has(record.recordId)),
      });
    }).catch((error: unknown) => {
      if (active) setPersistenceError(error instanceof Error ? error.message : 'Offline drafts are unavailable.');
    });
    return () => { active = false; };
  }, [offlineLocalAccess, emulatorScope, firebaseUser, activePropertyId]);

  const requireEmulatorManage = async (): Promise<CaptureEmulatorAuthorization> => {
    if (!firebaseUser || !activePropertyId) throw new Error('Capture authorization is unavailable.');
    const grant = await getCaptureEmulatorAuthorization(firebaseUser, activePropertyId);
    if (!grant.captureManage || grant.organisationId !== currentEmulatorAccess?.organisationId) {
      throw new Error('Capture manage permission is required.');
    }
    return grant;
  };

  useEffect(() => {
    if (!captureEmulator || !authorized || !firebaseUser || !activePropertyId) {
      setEmulatorAccess(null);
      return;
    }
    let active = true;
    let timer: number | undefined;
    const verify = async () => {
      setEmulatorAccess(null);
      try {
        const grant = await getCaptureEmulatorAuthorization(firebaseUser, activePropertyId);
        if (active) {
          setEmulatorAccess({ propertyId: activePropertyId, grant });
          setLastLocalScope({ propertyId: activePropertyId, grant });
        }
      } catch (error) {
        if (active) {
          setEmulatorAccess(null);
          setPersistenceError(error instanceof Error ? error.message : 'Capture authorization is unavailable.');
        }
      } finally {
        if (active) timer = window.setTimeout(() => void verify(), 3000);
      }
    };
    const invalidate = () => setEmulatorAccess(null);
    window.addEventListener('offline', invalidate);
    void verify();
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('offline', invalidate);
      setEmulatorAccess(null);
    };
  }, [authorized, firebaseUser, activePropertyId]);

  const syncNow = async (retryApprovedCreates = false) => {
    if (captureEmulator) {
      setSyncStatus('SYNCING');
      try {
        const grant = await requireEmulatorManage();
        const queue = await listCaptureQueue();
        const unverifiedCreates = queue.filter((operation) => operation.operationType === 'CREATE' &&
          !operation.firstSyncApproved && operation.recordSnapshot?.organisationId === grant.organisationId &&
          operation.recordSnapshot.propertyId === activePropertyId);
        const ids = selectCaptureEmulatorQueueRecords(queue, grant.organisationId, activePropertyId, retryApprovedCreates);
        const processor = createCurrentCaptureEmulatorQueueProcessor(grant.organisationId);
        try {
          const result = await processor.process(ids);
          await reconcileCaptureEmulatorConflicts(result.conflicts, grant.organisationId, activePropertyId);
          setSyncStatus(result.conflicts.length ? 'CONFLICT' : result.failed ? 'SYNC_FAILED' : result.processed ? 'SYNCED' : 'QUEUED');
          if (result.failed) {
            const failed = (await listCaptureQueue()).find((operation) => ids.includes(operation.recordId) && operation.status === 'FAILED');
            setPersistenceError(failed?.lastError ? `Capture retry failed: ${failed.lastError}` : 'Capture retry failed; changes remain queued.');
          } else if (retryApprovedCreates && unverifiedCreates.length) {
            setPersistenceError(`${unverifiedCreates.length} pending initial upload(s) lack recorded approval and were not retried.`);
          } else if (result.processed) setPersistenceError('');
          if (result.processed && !result.failed) setLastSuccessfulSync(new Date().toISOString());
        } finally {
          await processor.close();
        }
        await refreshStorage();
      } catch (error) {
        setSyncStatus('SYNC_FAILED');
        setPersistenceError(error instanceof Error ? error.message : 'Cloud sync failed.');
      }
      return;
    }
    if (!getCaptureSyncConfiguration().enabled) {
      setSyncStatus('LOCAL');
      return;
    }
    setSyncStatus('SYNCING');
    try {
      const result = await processCaptureQueue();
      const queue = await listCaptureQueue();
      setPendingSyncCount(queue.filter((operation) => operation.status !== 'SYNCING').length);
      if (result.conflicts.length > 0) setSyncStatus('CONFLICT');
      else if (result.failed > 0) setSyncStatus('SYNC_FAILED');
      else if (result.processed > 0) {
        setLastSuccessfulSync(new Date().toISOString());
        setSyncStatus('SYNCED');
      } else setSyncStatus(queue.length > 0 ? 'QUEUED' : 'SYNCED');
    } catch (error) {
      setSyncStatus('SYNC_FAILED');
      setPersistenceError(error instanceof Error ? error.message : 'Cloud sync failed.');
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      listCaptureRecordsIndexedDb(),
      listCaptureMedia(),
      listCaptureProjects(),
      listCaptureProperties(),
      listCapturePresets(),
      estimateCaptureStorage(),
    ]).then(async ([savedRecords, savedMedia, savedProjects, savedProperties, savedPresets, estimate]) => {
      if (cancelled) return;
      const nextProjects = savedProjects.length > 0 ? savedProjects : seedDevelopmentProjects();
      if (savedProjects.length === 0) {
        for (const project of nextProjects) await putCaptureProject(project);
      }
      const mediaIds = new Set(savedMedia.map((item) => item.mediaId));
      const reconciledRecords = savedRecords.map((record) => ({
        ...record,
        media: record.media.map((media) => ({
          ...media,
          storageStatus: mediaIds.has(media.mediaId) ? 'SAVED' as const : 'MISSING' as const,
        })),
      }));
      setRecords(reconciledRecords);
      setMediaItems(savedMedia);
      setProjects(nextProjects);
      setCustomProperties(savedProperties);
      setPresets(savedPresets);
      setStorageStatus(estimate);
      setPersistenceError('');
    }).catch((error) => {
      if (!cancelled) setPersistenceError(error instanceof Error ? error.message : 'IndexedDB storage is unavailable.');
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!currentEmulatorAccess || !firebaseUser || !activePropertyId) return;
    const processor = createCurrentCaptureEmulatorQueueProcessor(currentEmulatorAccess.organisationId);
    const unsubscribe = processor.subscribeProperty({
      propertyId: activePropertyId,
      indexedDb: indexedDB,
      onApplied: () => {
        void getCaptureEmulatorAuthorization(firebaseUser, activePropertyId)
          .then(() => refreshStorage())
          .catch((error: unknown) => {
            setEmulatorAccess(null);
            setPersistenceError(error instanceof Error ? error.message : 'Capture authorization is unavailable.');
          });
      },
      onError: (error) => {
        setEmulatorAccess(null);
        setPersistenceError(error.message);
      },
    });
    return () => { unsubscribe(); void processor.close(); };
  }, [currentEmulatorAccess, firebaseUser, activePropertyId]);

  useEffect(() => {
    const configuration = getCaptureSyncConfiguration();
    setSyncEnabled(configuration.enabled);
    if (!configuration.enabled) return;
    let unsubscribe = () => {};
    unsubscribe = subscribeCaptureCloud(
      (cloudRecords) => {
        void (async () => {
          await reconcileCaptureCloudRecords(cloudRecords);
          await refreshStorage();
          setLastSuccessfulSync(new Date().toISOString());
        })().catch((error) => {
          setSyncStatus('SYNC_FAILED');
          setPersistenceError(error instanceof Error ? error.message : 'Cloud reconciliation failed.');
        });
      },
      (error) => {
        setSyncStatus('SYNC_FAILED');
        setPersistenceError(error.message);
      }
    );
    const interval = window.setInterval(() => {
      void syncNow();
    }, 30000);
    const handleOnline = () => {
      setSyncStatus('QUEUED');
      void syncNow();
    };
    const handleOffline = () => setSyncStatus('OFFLINE');
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    void syncNow();
    return () => {
      unsubscribe();
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const currentOrgId = scopedAccess?.organisationId ?? 'DEV-ORG';

  const allPropertyOptions = useMemo<UnifiedCapturePropertyOption[]>(() => {
    const result: UnifiedCapturePropertyOption[] = [];
    const seen = new Set<string>();
    const baseIds = captureEmulator
      ? (scopedAccess?.propertyIds ?? [])
      : activeIdentity.assignedProperties;
    for (const propId of baseIds) {
      if (seen.has(propId)) continue;
      seen.add(propId);
      const match = systemProperties.find((p) => p.id === propId);
      result.push({
        id: propId,
        name: match?.name ?? propId,
        code: propId,
        propertyType: 'Hospitality Property',
        location: match?.location,
        isSystemProperty: true,
      });
    }
    if (!captureEmulator && activeProperty && !seen.has(activeProperty.id)) {
      seen.add(activeProperty.id);
      result.push({
        id: activeProperty.id,
        name: activeProperty.name,
        code: activeProperty.id,
        propertyType: 'Hospitality Property',
        location: activeProperty.location,
        isSystemProperty: true,
      });
    }
    if (!captureEmulator) {
      for (const custom of customProperties) {
        if (custom.organisationId !== currentOrgId || seen.has(custom.propertyId)) continue;
        seen.add(custom.propertyId);
        result.push({
          id: custom.propertyId,
          name: custom.name,
          code: custom.code ?? custom.propertyId,
          propertyType: custom.propertyType,
          location: custom.location,
          notes: custom.notes,
          isSystemProperty: false,
        });
      }
    }
    return result;
  }, [activeIdentity.assignedProperties, activeProperty, currentOrgId, customProperties, scopedAccess?.propertyIds, systemProperties]);

  const quickTagOptions = useMemo(() => {
    const merged = [...DEFAULT_QUICK_TAGS];
    for (const preset of presets) {
      if (preset.kind === 'TAG' && !merged.some((t) => t.toLowerCase() === preset.label.toLowerCase())) {
        merged.push(preset.label);
      }
    }
    return merged;
  }, [presets]);

  const sourceDeviceOptions = useMemo(() => {
    const merged = [...DEFAULT_SOURCE_DEVICES];
    for (const preset of presets) {
      if (preset.kind === 'DEVICE' && !merged.some((d) => d.toLowerCase() === preset.label.toLowerCase())) {
        merged.push(preset.label);
      }
    }
    return merged;
  }, [presets]);

  if (!canView) {
    return (
      <div className="h-full overflow-y-auto p-4 sm:p-8 flex items-center justify-center bg-studio-canvas">
        <div className="max-w-lg w-full border border-red-200 dark:border-red-800/70 bg-studio-surface rounded-md p-6 text-center">
          <p className="text-sm font-bold text-red-800 dark:text-red-300">HBA Capture Restricted</p>
          <p className="text-xs text-studio-ink-muted mt-2">Your account is not permitted to view Capture records for this property.</p>
        </div>
      </div>
    );
  }

  const propertyLabel = (propertyId?: string): string => {
    if (!propertyId) return 'No property';
    return allPropertyOptions.find((option) => option.id === propertyId)?.name ?? propertyId;
  };

  const allowedPropertyIds = captureEmulator
    ? new Set(scopedAccess?.propertyIds ?? [])
    : new Set([
        ...activeIdentity.assignedProperties,
        ...(activeProperty ? [activeProperty.id] : []),
        ...customProperties.filter((p) => p.organisationId === currentOrgId).map((p) => p.propertyId),
      ]);
  const sourceRecords = offlineLocalAccess
    ? offlineDrafts?.scope === emulatorScope ? offlineDrafts.records : []
    : records;
  const visibleRecords = sourceRecords.filter(
    (record) =>
      record.organisationId === currentOrgId &&
      (captureEmulator || isCaptureLocalOnly(record)) &&
      (!offlineLocalAccess || (record.syncStatus === 'LOCAL' && isCaptureLocalOnly(record) &&
        record.captureMetadata.localOwnerUid === firebaseUser?.uid)) &&
      (record.propertyId ? allowedPropertyIds.has(record.propertyId) :
        captureEmulator ? Boolean(scopedAccess?.organisationWideCaptureAccess) : true)
  );

  const filtered = filterCaptureRecords(visibleRecords, {
    search,
    recordType: typeFilter,
    projectId: projectFilter,
    propertyId: propertyFilter,
  }).sort((a, b) =>
    sortNewest ? Date.parse(b.timestamp) - Date.parse(a.timestamp) : Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  const selected = selectedId ? filtered.find((record) => record.recordId === selectedId) ?? null : null;

  const startCreate = () => {
    if (!canManage) return;
    const draft = emptyDraft(activePropertyId || undefined, scopedAccess?.organisationId);
    if (captureEmulator && firebaseUser) draft.captureMetadata.localOwnerUid = firebaseUser.uid;
    setSetupManagerTab(null);
    setEditing(draft);
    setEditingScope(emulatorScope);
    setSelectedId(null);
    setIsCreating(true);
    setValidationErrors([]);
  };

  const handleSaveProject = async (project: CaptureProject) => {
    const validation = validateCaptureProject(project);
    if (!validation.valid) throw new Error(validation.errors.join(' '));
    await putCaptureProject(project);
    setProjects((current) => {
      const exists = current.some((item) => item.projectId === project.projectId);
      return exists
        ? current.map((item) => (item.projectId === project.projectId ? project : item))
        : [project, ...current];
    });
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteCaptureProject(projectId);
    setProjects((current) => current.filter((item) => item.projectId !== projectId));
    if (projectFilter === projectId) setProjectFilter('ALL');
  };

  const handleSaveProperty = async (property: CaptureProperty) => {
    const validation = validateCaptureProperty(property);
    if (!validation.valid) throw new Error(validation.errors.join(' '));
    await putCaptureProperty(property);
    setCustomProperties((current) => {
      const exists = current.some((item) => item.propertyId === property.propertyId);
      return exists
        ? current.map((item) => (item.propertyId === property.propertyId ? property : item))
        : [property, ...current];
    });
  };

  const handleDeleteProperty = async (propertyId: string) => {
    await deleteCaptureProperty(propertyId);
    setCustomProperties((current) => current.filter((item) => item.propertyId !== propertyId));
    if (propertyFilter === propertyId) setPropertyFilter('ALL');
  };

  const handleAddPreset = async (kind: CaptureLookupPreset['kind'], label: string) => {
    const preset: CaptureLookupPreset = {
      presetId: makeId('PRESET'),
      organisationId: currentOrgId,
      kind,
      label: label.trim(),
      createdAt: new Date().toISOString(),
    };
    await putCapturePreset(preset);
    setPresets((current) => [...current, preset]);
  };

  const handleDeletePreset = async (presetId: string) => {
    await deleteCapturePreset(presetId);
    setPresets((current) => current.filter((item) => item.presetId !== presetId));
  };

  const quickCreateProject = async (name: string): Promise<CaptureProject> => {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('Enter a project name.');
    const now = new Date().toISOString();
    const baseSlug = cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
    const projectId = `PROJ-${baseSlug || Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const project: CaptureProject = {
      projectId,
      organisationId: currentOrgId,
      name: cleanName,
      projectType: 'Field Capture',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
      propertyIds: editing?.propertyId ? [editing.propertyId] : undefined,
    };
    await handleSaveProject(project);
    return project;
  };

  const quickCreateProperty = async (name: string): Promise<CaptureProperty> => {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('Enter a property or site name.');
    const now = new Date().toISOString();
    const baseSlug = cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
    const propertyId = `SITE-${baseSlug || Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const property: CaptureProperty = {
      propertyId,
      organisationId: currentOrgId,
      name: cleanName,
      code: baseSlug || propertyId,
      propertyType: 'Field / Survey Site',
      createdAt: now,
      updatedAt: now,
    };
    await handleSaveProperty(property);
    return property;
  };

  const refreshStorage = async () => {
    const [savedRecords, savedMedia, savedProjects, savedProperties, savedPresets, estimate, queue] = await Promise.all([
      listCaptureRecordsIndexedDb(),
      listCaptureMedia(),
      listCaptureProjects(),
      listCaptureProperties(),
      listCapturePresets(),
      estimateCaptureStorage(),
      listCaptureQueue(),
    ]);
    setRecords(savedRecords);
    setMediaItems(savedMedia);
    if (savedProjects.length > 0) setProjects(savedProjects);
    setCustomProperties(savedProperties);
    setPresets(savedPresets);
    setStorageStatus(estimate);
    if (offlineLocalAccess && emulatorScope && firebaseUser) {
      const queued = new Set(queue.map((operation) => operation.recordId));
      setOfflineDrafts({
        scope: emulatorScope,
        records: savedRecords.filter((record) => record.organisationId === offlineLocalAccess.organisationId &&
          record.propertyId === activePropertyId && record.syncStatus === 'LOCAL' && isCaptureLocalOnly(record) &&
          record.captureMetadata.localOwnerUid === firebaseUser.uid && !queued.has(record.recordId)),
      });
    }
    setPendingSyncCount(queue.filter((operation) =>
      (!captureEmulator || (operation.recordSnapshot?.organisationId === currentEmulatorAccess?.organisationId &&
        operation.recordSnapshot?.propertyId === activePropertyId))).length);
  };

  const saveDraft = async () => {
    if (!editing || !canManage || (captureEmulator && editingScope !== emulatorScope)) return;
    const validation = validateCaptureRecord(editing);
    setValidationErrors(validation.valid ? [] : validation.errors);
    if (!validation.valid) return;
    try {
      if (offlineLocalAccess && (editing.organisationId !== offlineLocalAccess.organisationId ||
          editing.propertyId !== activePropertyId || editing.captureMetadata.localOwnerUid !== firebaseUser?.uid ||
          editing.syncStatus !== 'LOCAL' || !isCaptureLocalOnly(editing))) {
        throw new Error('Only locally owned drafts for this property can be edited offline.');
      }
      if (captureEmulator && !offlineLocalAccess) {
        if (!firebaseUser || !activePropertyId) throw new Error('Capture authorization is unavailable.');
        const grant = await getCaptureEmulatorAuthorization(firebaseUser, activePropertyId);
        if (!grant.captureManage || editing.organisationId !== grant.organisationId ||
            (editing.propertyId ? !grant.propertyIds.includes(editing.propertyId) : !grant.organisationWideCaptureAccess)) {
          throw new Error('Capture write access is unavailable for this record.');
        }
      }
      if (isCreating) {
        const store = createCaptureFixtureStore();
        projects.forEach((project) => store.projects.set(project.projectId, project));
        const created = createCaptureDraft(store, editing);
        if (offlineLocalAccess && firebaseUser) await saveCaptureOfflineDraft(created, firebaseUser.uid, true);
        else await saveCaptureChange(created, 'CREATE');
        setRecords((current) => [created, ...current]);
        setSelectedId(created.recordId);
      } else {
        let updated: CaptureRecord;
        if (captureEmulator && editing.syncStatus === 'SYNCED') {
          const revision = editing.captureMetadata.revision;
          if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
            throw new Error('Cloud revision is unavailable.');
          }
          updated = { ...editing, syncStatus: 'QUEUED' };
          await persistCaptureChange(updated, 'UPDATE', {
            operationId: crypto.randomUUID(), recordId: updated.recordId, operationType: 'UPDATE',
            localRevision: revision, queuedAt: new Date().toISOString(), attemptCount: 0,
            status: 'QUEUED', recordSnapshot: updated,
          });
        } else {
          const store = createCaptureFixtureStore();
          records.forEach((record) => store.records.set(record.recordId, record));
          projects.forEach((project) => store.projects.set(project.projectId, project));
          updated = updateCaptureDraft(store, editing.recordId, editing);
          if (offlineLocalAccess && firebaseUser) await saveCaptureOfflineDraft(updated, firebaseUser.uid, false);
          else await saveCaptureChange(updated, 'UPDATE');
        }
        setRecords((current) => current.map((record) => record.recordId === updated.recordId ? updated : record));
        setSelectedId(updated.recordId);
      }
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Record could not be saved.');
      return;
    }
    setEditing(null);
    setIsCreating(false);
    setSyncStatus(getCaptureSyncConfiguration().enabled ? 'QUEUED' : 'LOCAL');
    try {
      await refreshStorage();
      if (!offlineLocalAccess && !isCaptureLocalOnly(editing)) await syncNow();
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Record saved, but storage could not be refreshed.');
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by this browser.');
      return;
    }
    setGpsBusy(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!editing) return;
        setEditing({
          ...editing,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          altitude: typeof position.coords.altitude === 'number' ? position.coords.altitude : undefined,
          horizontalAccuracy: position.coords.accuracy,
          timestamp: new Date(position.timestamp).toISOString(),
          collectionMethod: 'PHONE_GPS',
          verificationStatus: 'UNVERIFIED',
        });
        setGpsBusy(false);
      },
      (error) => {
        setGpsBusy(false);
        setGpsError(error.code === error.PERMISSION_DENIED
          ? 'Location permission was denied. Enter coordinates manually or allow location access and retry.'
          : 'Unable to obtain the current location. Enter coordinates manually.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const addMediaFiles = async (files: FileList | null) => {
    if (!editing || !files) return;
    setMediaError('');
    const staged: CaptureMediaReference[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_MEDIA_BYTES) {
        setMediaError(`${file.name} exceeds the 25 MB development staging limit.`);
        continue;
      }
      if (!file.type) {
        setMediaError(`${file.name} has no detectable MIME type.`);
        continue;
      }
      const mediaId = makeId('MEDIA');
      const checksum = await fileChecksum(file);
      const reference: CaptureMediaReference = {
        mediaId,
        recordId: editing.recordId,
        mediaType: mediaTypeForFile(file),
        filename: file.name,
        mimeType: file.type,
        size: file.size,
        checksum,
        storageReference: `local://hba-capture-dev/${mediaId}/${file.name}`,
        captureTimestamp: new Date().toISOString(),
        storageStatus: 'SAVED',
      };
      const mediaValidation = validateCaptureMedia(reference);
      if (!mediaValidation.valid) {
        setMediaError(mediaValidation.errors.join(' '));
        continue;
      }
      try {
        await putCaptureMedia({
          mediaId,
          recordId: editing.recordId,
          reference,
          blob: file,
        });
        staged.push(reference);
      } catch (error) {
        setMediaError(error instanceof Error ? error.message : `Could not store ${file.name} in IndexedDB.`);
      }
    }
    setEditing({ ...editing, media: [...editing.media, ...staged] });
    if (staged.length > 0) void refreshStorage();
  };

  const startVoiceRecording = async () => {
    setMediaError('');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setMediaError('Voice recording is unavailable in this browser. No Gemini or voice service was started.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordingChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (!editing || blob.size === 0) return;
        const file = new File([blob], `capture-voice-${Date.now()}.webm`, { type: blob.type });
        await addMediaFiles({ 0: file, length: 1, item: () => file } as unknown as FileList);
      };
      recorder.start();
      recorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      setMediaError('Microphone permission was denied or recording could not start.');
    }
  };

  const stopVoiceRecording = () => {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setIsRecording(false);
  };

  const spatialPreview = selected ? [{ ...selected }] : [];

  const previewExport = (scope: 'all' | 'selected') => {
    const selectedRecords = scope === 'selected' && selected
      ? [selected]
      : scope === 'selected'
        ? []
        : visibleRecords;
    setExportPreview(validateCaptureExport(selectedRecords, mediaItems));
    setExportScope(emulatorScope);
    setExportError('');
  };

  const downloadExport = async (scope: 'all' | 'selected') => {
    const selectedRecords = scope === 'selected' && selected
      ? [selected]
      : scope === 'selected'
        ? []
        : visibleRecords;
    if (selectedRecords.length === 0) {
      setExportError('No records are available for export.');
      return;
    }
    setExportBusy(true);
    setExportError('');
    try {
      const verifyExport = async () => {
        if (!captureEmulator) return;
        if (!firebaseUser || !activePropertyId) throw new Error('Capture authorization is unavailable.');
        const grant = await getCaptureEmulatorAuthorization(firebaseUser, activePropertyId);
        if (!emulatorScope || emulatorScopeRef.current !== emulatorScope ||
            grant.organisationId !== currentEmulatorAccess?.organisationId ||
            selectedRecords.some((record) => record.organisationId !== grant.organisationId ||
              (record.propertyId ? !grant.propertyIds.includes(record.propertyId) : !grant.organisationWideCaptureAccess))) {
          throw new Error('Capture export access has changed.');
        }
      };
      await verifyExport();
      const result = await createCaptureExportZip(selectedRecords, mediaItems);
      await verifyExport();
      setExportPreview(result.preview);
      setExportScope(emulatorScope);
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `hba-capture-${new Date().toISOString().slice(0, 10)}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'The Capture package could not be created.');
    } finally {
      setExportBusy(false);
    }
  };

  const deleteDraft = async (record: CaptureRecord) => {
    if (!canManage) return;
    try {
      if (captureEmulator) {
        await requireEmulatorManage();
        if (!isCaptureLocalOnly(record) || record.syncStatus !== 'LOCAL') {
          throw new Error('Cloud-linked records cannot be deleted from this interface yet.');
        }
      }
      await saveCaptureChange(record, 'DELETE');
      setRecords((current) => current.filter((item) => item.recordId !== record.recordId));
      setMediaItems((current) => current.filter((item) => item.recordId !== record.recordId));
      setSelectedId(null);
      setSyncStatus(getCaptureSyncConfiguration().enabled ? 'QUEUED' : 'LOCAL');
      await syncNow();
      void refreshStorage();
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Capture draft could not be deleted.');
    }
  };

  const resolveConflict = async (record: CaptureRecord, resolution: 'KEEP_LOCAL' | 'ACCEPT_CLOUD') => {
    if (captureEmulator) {
      try {
        const grant = await requireEmulatorManage();
        if (!window.confirm(resolution === 'KEEP_LOCAL'
          ? 'Keep the local version and upload it? A backup will be retained.'
          : 'Keep the cloud version and replace local changes? A backup will be retained.')) return;
        const processor = createCurrentCaptureEmulatorQueueProcessor(grant.organisationId);
        try {
          await processor.resolveConflict(record.recordId, resolution === 'KEEP_LOCAL' ? 'KEEP_LOCAL' : 'KEEP_CLOUD', true);
          if (resolution === 'KEEP_LOCAL') {
            await requireEmulatorManage();
            const result = await processor.process([record.recordId]);
            await reconcileCaptureEmulatorConflicts(result.conflicts, grant.organisationId, activePropertyId);
            if (result.failed) throw new Error('Conflict upload failed; local changes remain queued.');
          }
        } finally {
          await processor.close();
        }
        await refreshStorage();
      } catch (error) {
        setPersistenceError(error instanceof Error ? error.message : 'Conflict resolution failed.');
      }
      return;
    }
    const configuration = getCaptureSyncConfiguration();
    if (!configuration.enabled) {
      setPersistenceError('Conflict resolution is unavailable while Capture sync is disabled. Both versions have been retained.');
      return;
    }
    const remoteRevision = typeof record.captureMetadata?.remoteRevision === 'number'
      ? record.captureMetadata.remoteRevision
      : localRevisionFallback(record);
    const localSnapshot = record.captureMetadata?.conflictLocalSnapshot as CaptureRecord | undefined;
    const remoteSnapshot = record.captureMetadata?.conflictRemoteSnapshot as CaptureRecord | undefined;
    if (resolution === 'ACCEPT_CLOUD' && remoteSnapshot) {
      const accepted = {
        ...remoteSnapshot,
        syncStatus: 'SYNCED' as const,
        captureMetadata: { ...remoteSnapshot.captureMetadata, revision: remoteRevision },
      };
      await putCaptureRecord(accepted);
      await refreshStorage();
      setSelectedId(accepted.recordId);
      setSyncStatus('SYNCED');
      return;
    }
    if (resolution === 'KEEP_LOCAL' && localSnapshot) {
      const kept = {
        ...localSnapshot,
        syncStatus: 'QUEUED' as const,
        captureMetadata: { ...localSnapshot.captureMetadata, revision: remoteRevision },
      };
      await saveCaptureChange(kept, 'UPDATE');
      await refreshStorage();
      setSelectedId(kept.recordId);
      await syncNow();
    }
  };

  const localRevisionFallback = (record: CaptureRecord): number =>
    typeof record.captureMetadata?.revision === 'number' ? record.captureMetadata.revision : 1;

  const reviewFirstSync = async () => {
    try {
      const grant = await requireEmulatorManage();
      const processor = createCurrentCaptureEmulatorQueueProcessor(grant.organisationId);
      try {
        const review = await processor.reviewFirstSync();
        const queue = await listCaptureQueue();
        const legacy = review.records.flatMap(({ record, status }) => {
          const pending = queue.filter((operation) => operation.recordId === record.recordId);
          const operation = pending[0];
          return status === 'PENDING' && record.organisationId === grant.organisationId &&
            record.propertyId === activePropertyId && pending.length === 1 &&
            operation.operationType === 'CREATE' && !operation.firstSyncApproved &&
            operation.failureKind !== 'CONFLICT' && record.syncStatus === 'QUEUED' &&
            JSON.stringify(operation.recordSnapshot) === JSON.stringify(record)
            ? [{ record, operation }] : [];
        });
        setFirstSyncReview({
          ...review,
          records: review.records.filter((item) => item.record.organisationId === grant.organisationId &&
            item.record.propertyId === activePropertyId),
        });
        setLegacyReview(legacy);
        setReviewScope(emulatorScope);
        setApprovedIds([]);
      } finally {
        await processor.close();
      }
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Capture review failed.');
    }
  };

  const syncSelected = async () => {
    if (!firstSyncReview || approvedIds.length === 0 || reviewScope !== emulatorScope) return;
    try {
      const grant = await requireEmulatorManage();
      const processor = createCurrentCaptureEmulatorQueueProcessor(grant.organisationId);
      try {
        const fresh = await processor.reviewFirstSync();
        for (const id of approvedIds) {
          const previous = firstSyncReview.records.find((item) => item.record.recordId === id);
          const current = fresh.records.find((item) => item.record.recordId === id);
          const eligible = previous?.status === 'READY' || (previous?.status === 'PENDING' &&
            legacyReview.some((item) => item.record.recordId === id));
          if (!previous || !eligible || !current || current.status !== previous.status ||
              JSON.stringify(previous.record) !== JSON.stringify(current.record)) {
            throw new Error('Capture records changed; review them again before syncing.');
          }
        }
        const newIds = firstSyncReview.records.filter((item) => item.status === 'READY' &&
          approvedIds.includes(item.record.recordId)).map((item) => item.record.recordId);
        if (newIds.length) await processor.approveFirstSync(newIds);
        const legacy = legacyReview.filter(({ record }) => approvedIds.includes(record.recordId));
        if (legacy.length) {
          if (!navigator.locks) throw new Error('Web Locks are required for safe Capture approval.');
          await navigator.locks.request('hba-capture-offline-v1-queue', { ifAvailable: true }, async (lock) => {
            if (!lock) throw new Error('A Capture queue processor is already running.');
            await approveLegacyCaptureCreates(legacy);
          });
        }
        await requireEmulatorManage();
        const result = await processor.process(approvedIds);
        await reconcileCaptureEmulatorConflicts(result.conflicts, grant.organisationId, activePropertyId);
        setSyncStatus(result.conflicts.length ? 'CONFLICT' : result.failed ? 'SYNC_FAILED' : 'SYNCED');
        if (result.failed) {
          const failed = (await listCaptureQueue()).find((operation) => approvedIds.includes(operation.recordId) && operation.status === 'FAILED');
          setPersistenceError(failed?.lastError ? `Capture upload failed: ${failed.lastError}` : 'Capture upload failed; changes remain queued.');
        }
        if (!result.failed) setLastSuccessfulSync(new Date().toISOString());
      } finally {
        await processor.close();
      }
      setFirstSyncReview(null);
      setApprovedIds([]);
      setLegacyReview([]);
      await refreshStorage();
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Selected Capture sync failed.');
    }
  };

  return (
    <div className="h-full min-h-0 overflow-hidden bg-studio-canvas flex flex-col">
      <div className="px-3 sm:px-5 py-3 border-b border-studio-border bg-studio-surface shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-studio-ink">HBA Capture</h1>
            <p className="text-xs text-studio-ink-muted mt-0.5">
              {offlineLocalAccess ? 'Offline · local drafts only · cloud records hidden' : captureEmulator || getCaptureSyncConfiguration().enabled
                ? `Emulator-only sync · ${syncStatus.replaceAll('_', ' ')}`
                : 'Development workspace · records remain LOCAL · cloud sync disabled'}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {captureEmulator && currentEmulatorAccess && canManage && (
              <button type="button" onClick={() => void reviewFirstSync()} className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold">Review first sync</button>
            )}
            {(captureEmulator && currentEmulatorAccess && canManage || getCaptureSyncConfiguration().enabled) && (
              <>
                <button type="button" onClick={() => void syncNow()} className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold">Sync now</button>
                {pendingSyncCount > 0 && <button type="button" onClick={() => void syncNow(true)} className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold">Retry failed</button>}
              </>
            )}
            <button type="button" onClick={() => previewExport('all')} className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold">Preview all</button>
            {selected && <button type="button" onClick={() => previewExport('selected')} className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold">Preview selected</button>}
            <button type="button" disabled={exportBusy} onClick={() => void downloadExport('all')} className="h-10 px-3 rounded border border-studio-accent text-studio-accent-ink text-xs font-bold">Export all ZIP</button>
            {selected && <button type="button" disabled={exportBusy} onClick={() => void downloadExport('selected')} className="h-10 px-3 rounded border border-studio-accent text-studio-accent-ink text-xs font-bold">Export selected ZIP</button>}
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setIsCreating(false);
                    setSetupManagerTab((current) => (current ? null : 'projects'));
                  }}
                  className={`h-10 px-3 rounded border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${
                    setupManagerTab
                      ? 'border-studio-accent bg-studio-accent-tint text-studio-ink'
                      : 'border-studio-accent text-studio-accent-ink hover:bg-studio-muted'
                  }`}
                >
                  <FolderCog className="w-4 h-4" /> Projects & Properties
                </button>
                <button type="button" onClick={startCreate} className="h-10 px-3 rounded bg-studio-accent text-white text-xs font-bold inline-flex items-center gap-2 shrink-0">
                  <Plus className="w-4 h-4" /> New capture
                </button>
              </>
            )}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-studio-ink-muted">
          <span>{captureEmulator ? visibleRecords.length : records.length} local records</span>
          <span>{projects.length} projects</span>
          <span>{allPropertyOptions.length} properties</span>
          <span>{captureEmulator ? mediaItems.filter((item) => visibleRecords.some((record) => record.recordId === item.recordId)).length : mediaItems.length} media files</span>
          <span>Estimated IndexedDB usage: {storageStatus.usage ? `${Math.max(1, Math.round(storageStatus.usage / 1024))} KB` : 'Unavailable'}</span>
          {(captureEmulator || getCaptureSyncConfiguration().enabled) && (
            <>
              <span>{pendingSyncCount} pending</span>
              <span>{lastSuccessfulSync ? `Last sync ${new Date(lastSuccessfulSync).toLocaleString()}` : 'No successful sync'}</span>
            </>
          )}
          {persistenceError && <span className="text-red-800 dark:text-red-300 font-semibold">{persistenceError}</span>}
        </div>
        {exportPreview && (!captureEmulator || exportScope === emulatorScope) && (
          <div className="mt-2 rounded border border-studio-border bg-studio-muted/60 p-2 text-[11px]">
            <div className="flex flex-wrap gap-x-4">
              <span>Records: {exportPreview.recordCount}</span>
              <span>Spatial: {exportPreview.spatialCount}</span>
              <span>Media: {exportPreview.mediaCount}</span>
              <span>Missing: {exportPreview.missingMediaCount}</span>
              <span>Invalid: {exportPreview.recordCount - exportPreview.validRecords.length}</span>
            </div>
            {exportPreview.issues.length > 0 && (
              <div className="mt-1 text-red-800 dark:text-red-300">{exportPreview.issues.map((issue) => issue.message).join(' · ')}</div>
            )}
            {exportPreview.issues.length === 0 && <div className="mt-1 text-emerald-800 dark:text-emerald-300 font-semibold">Export preview is valid.</div>}
          </div>
        )}
        {exportError && <p className="mt-2 text-xs font-semibold text-red-800 dark:text-red-300">{exportError}</p>}
        {firstSyncReview && captureEmulator && reviewScope === emulatorScope && (
          <div className="mt-3 rounded border border-studio-border p-3 text-xs">
            <p>{firstSyncReview.records.length} records in this property; {pendingSyncCount} pending operations in this property.</p>
            {firstSyncReview.records.map(({ record, status }) => (
              <label key={record.recordId} className="flex items-center gap-2 mt-2">
                <input type="checkbox" disabled={status !== 'READY' && !legacyReview.some((item) => item.record.recordId === record.recordId)} checked={approvedIds.includes(record.recordId)}
                  onChange={(event) => setApprovedIds((ids) => event.target.checked
                    ? [...ids, record.recordId] : ids.filter((id) => id !== record.recordId))} />
                <span>{record.title} — {status}{legacyReview.some((item) => item.record.recordId === record.recordId) ? ' (confirm approval to retry)' : ''}</span>
              </label>
            ))}
            <button type="button" disabled={approvedIds.length === 0} onClick={() => void syncSelected()} className="mt-2 mr-2 rounded border px-3 py-2">Sync selected</button>
            <button type="button" onClick={() => { setFirstSyncReview(null); setApprovedIds([]); setLegacyReview([]); }} className="mt-2 rounded border px-3 py-2">Cancel</button>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5">
        {setupManagerTab ? (
          <CaptureSetupManager
            initialTab={setupManagerTab}
            organisationId={currentOrgId}
            projects={projects}
            customProperties={customProperties.filter((item) => item.organisationId === currentOrgId)}
            allPropertyOptions={allPropertyOptions}
            presets={presets.filter((item) => item.organisationId === currentOrgId)}
            records={visibleRecords}
            canManage={canManage}
            emulatorRestricted={captureEmulator}
            onSaveProject={handleSaveProject}
            onDeleteProject={handleDeleteProject}
            onSaveProperty={handleSaveProperty}
            onDeleteProperty={handleDeleteProperty}
            onAddPreset={handleAddPreset}
            onDeletePreset={handleDeletePreset}
            onClose={() => setSetupManagerTab(null)}
          />
        ) : editing && (!captureEmulator || editingScope === emulatorScope) ? (
          <CaptureEditor
            editing={editing}
            setEditing={setEditing}
            projects={projects}
            propertyOptions={allPropertyOptions}
            quickTags={quickTagOptions}
            sourceDevices={sourceDeviceOptions}
            allowCustomProperties={!captureEmulator}
            validationErrors={validationErrors}
            gpsError={gpsError}
            gpsBusy={gpsBusy}
            mediaError={mediaError}
            isRecording={isRecording}
            isCreating={isCreating}
            onQuickCreateProject={quickCreateProject}
            onQuickCreateProperty={quickCreateProperty}
            onUseLocation={useCurrentLocation}
            onAddMedia={addMediaFiles}
            onStartVoice={startVoiceRecording}
            onStopVoice={stopVoiceRecording}
            onRemoveMedia={(mediaId) => {
              void deleteCaptureMedia(mediaId).catch((error) => setPersistenceError(error instanceof Error ? error.message : 'Media could not be removed.'));
              setEditing({ ...editing, media: editing.media.filter((item) => item.mediaId !== mediaId) });
              void refreshStorage();
            }}
            onSave={saveDraft}
            onCancel={() => { setEditing(null); setIsCreating(false); setValidationErrors([]); setGpsError(''); }}
          />
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)] gap-3 min-h-0">
            <section className="bg-studio-surface border border-studio-border rounded-md min-w-0 overflow-hidden">
              <div className="p-3 border-b border-studio-border space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-studio-ink-muted" />
                  <input aria-label="Search capture records" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search captures" className="w-full h-10 pl-9 pr-3 rounded border border-studio-border-strong text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label="Filter by capture type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as CaptureRecordType | 'ALL')} className="h-9 min-w-0 rounded border border-studio-border-strong px-2 text-xs">
                    <option value="ALL">All types</option>
                    {CAPTURE_RECORD_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
                  </select>
                  <select aria-label="Filter by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="h-9 min-w-0 rounded border border-studio-border-strong px-2 text-xs">
                    <option value="ALL">All projects</option>
                    {projects.map((project) => <option key={project.projectId} value={project.projectId}>{project.name}</option>)}
                  </select>
                  <select aria-label="Filter by property" value={propertyFilter} onChange={(event) => setPropertyFilter(event.target.value)} className="h-9 min-w-0 rounded border border-studio-border-strong px-2 text-xs">
                    <option value="ALL">All properties</option>
                    {allPropertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
                  </select>
                  <button type="button" onClick={() => setSortNewest((value) => !value)} className="h-9 rounded border border-studio-border-strong px-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5">
                    <Filter className="w-3.5 h-3.5" /> {sortNewest ? 'Newest' : 'Oldest'}
                  </button>
                </div>
              </div>
              <div className="divide-y divide-studio-border max-h-[480px] xl:max-h-[calc(100dvh-210px)] overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="p-8 text-center text-xs text-studio-ink-muted">No Capture records match the current filters.</div>
                ) : filtered.map((record) => (
                  <button
                    type="button"
                    key={record.recordId}
                    onClick={() => setSelectedId(record.recordId)}
                    className={`w-full text-left p-3 transition-colors ${selectedId === record.recordId ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-studio-ink truncate">{record.title}</p>
                        <p className="text-[11px] text-studio-ink-muted mt-1">{record.recordType.replaceAll('_', ' ')}</p>
                      </div>
                      <StatusPills record={record} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-studio-ink-muted">
                      <span>{record.projectId ? projects.find((project) => project.projectId === record.projectId)?.name ?? record.projectId : 'No project'}</span>
                      <span>{propertyLabel(record.propertyId)}</span>
                      <span>{new Date(record.timestamp).toLocaleString()}</span>
                      {typeof record.latitude === 'number' && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> Located</span>}
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section className="bg-studio-surface border border-studio-border rounded-md min-w-0 overflow-hidden">
              {selected ? (
                <CaptureDetails
                  record={selected}
                  projects={projects}
                  propertyName={propertyLabel(selected.propertyId)}
                  canManage={canManage}
                  onEdit={() => {
                    setEditingScope(emulatorScope);
                    setEditing({
                      ...selected,
                      captureMetadata: captureEmulator && currentEmulatorAccess && firebaseUser &&
                        selected.syncStatus === 'LOCAL' && isCaptureLocalOnly(selected) &&
                        selected.captureMetadata.localOwnerUid === undefined
                        ? { ...selected.captureMetadata, localOwnerUid: firebaseUser.uid }
                        : selected.captureMetadata,
                      media: selected.media.map((item) => ({ ...item })),
                    });
                    setIsCreating(false);
                    setValidationErrors([]);
                  }}
                  onDelete={() => void deleteDraft(selected)}
                  onResolveConflict={(resolution) => void resolveConflict(selected, resolution)}
                  showExport={showExport}
                  setShowExport={setShowExport}
                  exportPreview={spatialPreview}
                />
              ) : (
                <div className="h-full min-h-[280px] flex items-center justify-center p-8 text-center text-xs text-studio-ink-muted">
                  Select a Capture record to view details.
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

interface CaptureEditorProps {
  editing: CaptureRecord;
  setEditing: React.Dispatch<React.SetStateAction<CaptureRecord | null>>;
  projects: CaptureProject[];
  propertyOptions: UnifiedCapturePropertyOption[];
  quickTags: string[];
  sourceDevices: string[];
  allowCustomProperties: boolean;
  validationErrors: string[];
  gpsError: string;
  gpsBusy: boolean;
  mediaError: string;
  isRecording: boolean;
  isCreating: boolean;
  onQuickCreateProject: (name: string) => Promise<CaptureProject>;
  onQuickCreateProperty: (name: string) => Promise<CaptureProperty>;
  onUseLocation: () => void;
  onAddMedia: (files: FileList | null) => void;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onRemoveMedia: (mediaId: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

const RELATED_ENTITY_TYPES: CaptureRelatedEntity['entityType'][] = [
  'HOSPITALITY_PROPERTY',
  'PROJECT',
  'TASK',
  'GUEST',
  'ENQUIRY',
  'PMS_BOOKING',
  'CUSTOM',
];

const COLLECTION_METHODS: CaptureCollectionMethod[] = [
  'MANUAL',
  'PHONE_GPS',
  'CAMERA',
  'SURVEY_IMPORT',
  'OTHER',
];

const CaptureEditor: React.FC<CaptureEditorProps> = ({
  editing, setEditing, projects, propertyOptions, quickTags, sourceDevices, allowCustomProperties,
  validationErrors, gpsError, gpsBusy, mediaError, isRecording, isCreating,
  onQuickCreateProject, onQuickCreateProperty, onUseLocation, onAddMedia, onStartVoice, onStopVoice, onRemoveMedia, onSave, onCancel,
}) => {
  const [showQuickProject, setShowQuickProject] = useState(false);
  const [quickProjectName, setQuickProjectName] = useState('');
  const [showQuickProperty, setShowQuickProperty] = useState(false);
  const [quickPropertyName, setQuickPropertyName] = useState('');
  const [quickError, setQuickError] = useState('');
  const [relEntityType, setRelEntityType] = useState<CaptureRelatedEntity['entityType']>('CUSTOM');
  const [relEntityId, setRelEntityId] = useState('');
  const [relRelationship, setRelRelationship] = useState('');

  const handleQuickProjectAdd = async () => {
    setQuickError('');
    try {
      const created = await onQuickCreateProject(quickProjectName);
      setEditing({ ...editing, projectId: created.projectId });
      setQuickProjectName('');
      setShowQuickProject(false);
    } catch (error) {
      setQuickError(error instanceof Error ? error.message : 'Unable to add project.');
    }
  };

  const handleQuickPropertyAdd = async () => {
    setQuickError('');
    try {
      const created = await onQuickCreateProperty(quickPropertyName);
      setEditing({ ...editing, propertyId: created.propertyId });
      setQuickPropertyName('');
      setShowQuickProperty(false);
    } catch (error) {
      setQuickError(error instanceof Error ? error.message : 'Unable to add property.');
    }
  };

  const toggleTag = (tag: string) => {
    const exists = editing.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
    setEditing({
      ...editing,
      tags: exists
        ? editing.tags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
        : [...editing.tags, tag],
    });
  };

  const addRelatedEntity = () => {
    const cleanId = relEntityId.trim();
    if (!cleanId) return;
    setEditing({
      ...editing,
      relatedEntities: [
        ...editing.relatedEntities,
        {
          entityType: relEntityType,
          entityId: cleanId,
          relationship: relRelationship.trim() || undefined,
        },
      ],
    });
    setRelEntityId('');
    setRelRelationship('');
  };

  return (
    <div className="max-w-5xl mx-auto bg-studio-surface border border-studio-border rounded-md overflow-hidden">
      <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between">
        <h2 className="text-sm font-bold text-studio-ink">{isCreating ? 'New Capture draft' : 'Edit Capture draft'}</h2>
        <button type="button" onClick={onCancel} aria-label="Close editor" className="w-9 h-9 rounded border border-studio-border-strong inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
      </div>
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        {validationErrors.length > 0 && (
          <div className="md:col-span-2 border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 rounded p-3 text-xs text-red-800 dark:text-red-300">
            {validationErrors.map((error) => <div key={error}>• {error}</div>)}
          </div>
        )}
        {quickError && (
          <div className="md:col-span-2 border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 rounded p-2.5 text-xs text-red-800 dark:text-red-300">
            {quickError}
          </div>
        )}
        <label className="text-xs font-semibold text-studio-ink-secondary">Record type
          <select value={editing.recordType} onChange={(event) => setEditing({ ...editing, recordType: event.target.value as CaptureRecordType })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm">
            {CAPTURE_RECORD_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-studio-ink-secondary">Title
          <input value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm" placeholder="Capture title" />
        </label>
        <label className="md:col-span-2 text-xs font-semibold text-studio-ink-secondary">Description
          <textarea value={editing.description ?? ''} onChange={(event) => setEditing({ ...editing, description: event.target.value })} className="mt-1.5 w-full min-h-24 rounded border border-studio-border-strong px-3 py-2 text-sm" placeholder="Observed information or context" />
        </label>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="capture-project-select" className="text-xs font-semibold text-studio-ink-secondary">Project</label>
            <button
              type="button"
              onClick={() => { setShowQuickProject((v) => !v); setQuickError(''); }}
              className="text-[11px] font-bold text-studio-accent-ink hover:underline inline-flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" /> {showQuickProject ? 'Cancel' : 'Add project'}
            </button>
          </div>
          <select id="capture-project-select" value={editing.projectId ?? ''} onChange={(event) => setEditing({ ...editing, projectId: event.target.value || undefined })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm">
            <option value="">No project</option>
            {projects.map((project) => <option key={project.projectId} value={project.projectId}>{project.name}</option>)}
          </select>
          {showQuickProject && (
            <div className="mt-2 flex gap-1.5">
              <input
                value={quickProjectName}
                onChange={(e) => setQuickProjectName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleQuickProjectAdd(); } }}
                placeholder="New project name"
                className="flex-1 min-w-0 h-9 rounded border border-studio-accent px-2.5 text-xs"
              />
              <button
                type="button"
                disabled={!quickProjectName.trim()}
                onClick={() => void handleQuickProjectAdd()}
                className="h-9 px-3 rounded bg-studio-accent text-white text-xs font-bold disabled:opacity-50"
              >
                Add
              </button>
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="capture-property-select" className="text-xs font-semibold text-studio-ink-secondary">Property / Site</label>
            {allowCustomProperties && (
              <button
                type="button"
                onClick={() => { setShowQuickProperty((v) => !v); setQuickError(''); }}
                className="text-[11px] font-bold text-studio-accent-ink hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> {showQuickProperty ? 'Cancel' : 'Add property'}
              </button>
            )}
          </div>
          <select id="capture-property-select" value={editing.propertyId ?? ''} onChange={(event) => setEditing({ ...editing, propertyId: event.target.value || undefined })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm">
            <option value="">No property</option>
            {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
          </select>
          {showQuickProperty && allowCustomProperties && (
            <div className="mt-2 flex gap-1.5">
              <input
                value={quickPropertyName}
                onChange={(e) => setQuickPropertyName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleQuickPropertyAdd(); } }}
                placeholder="New property or site name"
                className="flex-1 min-w-0 h-9 rounded border border-studio-accent px-2.5 text-xs"
              />
              <button
                type="button"
                disabled={!quickPropertyName.trim()}
                onClick={() => void handleQuickPropertyAdd()}
                className="h-9 px-3 rounded bg-studio-accent text-white text-xs font-bold disabled:opacity-50"
              >
                Add
              </button>
            </div>
          )}
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-studio-ink-secondary">Tags
            <input value={editing.tags.join(', ')} onChange={(event) => setEditing({ ...editing, tags: event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean) })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm" placeholder="field, access, observation" />
          </label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {quickTags.map((tag) => {
              const active = editing.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                    active
                      ? 'border-studio-accent bg-studio-accent text-white'
                      : 'border-studio-border bg-studio-muted/60 text-studio-ink-secondary hover:border-studio-accent'
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        </div>

        <label className="text-xs font-semibold text-studio-ink-secondary">Capture date/time
          <input type="datetime-local" value={editing.timestamp.slice(0, 16)} onChange={(event) => setEditing({ ...editing, timestamp: new Date(event.target.value).toISOString() })} className="mt-1.5 w-full h-11 rounded border border-studio-border-strong bg-studio-surface text-studio-ink px-3 text-sm" />
        </label>
        <label className="text-xs font-semibold text-studio-ink-secondary">Verification status
          <select
            value={editing.verificationStatus}
            disabled={editing.collectionMethod === 'PHONE_GPS'}
            onChange={(event) => setEditing({ ...editing, verificationStatus: event.target.value as CaptureRecord['verificationStatus'] })}
            className="mt-1.5 w-full h-11 rounded border border-studio-border-strong bg-studio-surface text-studio-ink px-3 text-sm disabled:bg-studio-muted disabled:text-studio-ink-muted"
          >
            <option value="DRAFT">DRAFT</option>
            <option value="REVIEWED">REVIEWED</option>
            <option value="VERIFIED">VERIFIED</option>
            <option value="UNVERIFIED">UNVERIFIED</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-studio-ink-secondary">Collection method
          <select
            value={editing.collectionMethod}
            onChange={(event) => {
              const nextMethod = event.target.value as CaptureCollectionMethod;
              setEditing({
                ...editing,
                collectionMethod: nextMethod,
                verificationStatus: nextMethod === 'PHONE_GPS' ? 'UNVERIFIED' : editing.verificationStatus,
              });
            }}
            className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm"
          >
            {COLLECTION_METHODS.map((method) => (
              <option key={method} value={method}>{method.replaceAll('_', ' ')}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-studio-ink-secondary">Source device
          <input
            list="capture-source-devices-list"
            value={editing.sourceDevice ?? ''}
            onChange={(event) => setEditing({ ...editing, sourceDevice: event.target.value || undefined })}
            placeholder="e.g. iPhone, DJI Mini 4 Pro, Emlid RS3"
            className="mt-1.5 w-full h-11 rounded border border-studio-border-strong px-3 text-sm"
          />
          <datalist id="capture-source-devices-list">
            {sourceDevices.map((device) => <option key={device} value={device} />)}
          </datalist>
        </label>

        <fieldset className="md:col-span-2 border border-studio-border rounded p-3">
          <legend className="px-1 text-xs font-bold text-studio-ink-secondary">Location</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <CoordinateInput label="Latitude" value={editing.latitude} onChange={(value) => setEditing({ ...editing, latitude: value })} />
            <CoordinateInput label="Longitude" value={editing.longitude} onChange={(value) => setEditing({ ...editing, longitude: value })} />
            <CoordinateInput label="Altitude" value={editing.altitude} onChange={(value) => setEditing({ ...editing, altitude: value })} />
            <CoordinateInput label="Accuracy (m)" value={editing.horizontalAccuracy} onChange={(value) => setEditing({ ...editing, horizontalAccuracy: value })} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={gpsBusy} onClick={onUseLocation} className="h-10 px-3 rounded border border-studio-accent text-studio-accent-ink text-xs font-bold inline-flex items-center gap-2">
              <LocateFixed className="w-4 h-4" /> {gpsBusy ? 'Capturing…' : 'Use current location'}
            </button>
            <span className="text-[11px] text-studio-ink-muted">CRS: EPSG:4326 · Phone GPS remains UNVERIFIED</span>
          </div>
          {gpsError && <p className="mt-2 text-xs text-red-800 dark:text-red-300">{gpsError}</p>}
        </fieldset>

        <fieldset className="md:col-span-2 border border-studio-border rounded p-3">
          <legend className="px-1 text-xs font-bold text-studio-ink-secondary">Related entities (optional)</legend>
          <div className="grid grid-cols-1 sm:grid-cols-[180px_minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
            <select
              aria-label="Related entity type"
              value={relEntityType}
              onChange={(e) => setRelEntityType(e.target.value as CaptureRelatedEntity['entityType'])}
              className="h-9 rounded border border-studio-border-strong px-2 text-xs"
            >
              {RELATED_ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>
              ))}
            </select>
            <input
              value={relEntityId}
              onChange={(e) => setRelEntityId(e.target.value)}
              placeholder="Entity reference / ID (e.g. Site 42, Valve SV-3)"
              className="h-9 rounded border border-studio-border-strong px-2.5 text-xs"
            />
            <input
              value={relRelationship}
              onChange={(e) => setRelRelationship(e.target.value)}
              placeholder="Relationship (optional, e.g. located at)"
              className="h-9 rounded border border-studio-border-strong px-2.5 text-xs"
            />
            <button
              type="button"
              disabled={!relEntityId.trim()}
              onClick={addRelatedEntity}
              className="h-9 px-3 rounded border border-studio-accent text-studio-accent-ink text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
            >
              <Link2 className="w-3.5 h-3.5" /> Link
            </button>
          </div>
          {editing.relatedEntities.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {editing.relatedEntities.map((entity, idx) => (
                <span key={`${entity.entityType}-${entity.entityId}-${idx}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-studio-muted/60 border border-studio-border text-xs text-studio-ink">
                  <span className="font-bold text-studio-accent-ink">{entity.entityType.replaceAll('_', ' ')}:</span>
                  <span>{entity.entityId}</span>
                  {entity.relationship && <span className="text-studio-ink-muted">({entity.relationship})</span>}
                  <button
                    type="button"
                    onClick={() => setEditing({ ...editing, relatedEntities: editing.relatedEntities.filter((_, i) => i !== idx) })}
                    aria-label={`Remove linked ${entity.entityId}`}
                    className="text-studio-ink-muted hover:text-red-800 dark:hover:text-red-300"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="md:col-span-2 border border-studio-border rounded p-3">
          <legend className="px-1 text-xs font-bold text-studio-ink-secondary">Staged media</legend>
          <div className="flex flex-wrap gap-2">
            <label className="h-10 px-3 rounded border border-studio-border-strong text-xs font-bold inline-flex items-center gap-2 cursor-pointer">
              <Paperclip className="w-4 h-4" /> Attach files
              <input type="file" multiple accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.xls,.xlsx" onChange={(event) => onAddMedia(event.target.files)} className="sr-only" />
            </label>
            <button type="button" onClick={isRecording ? onStopVoice : onStartVoice} className={`h-10 px-3 rounded border text-xs font-bold inline-flex items-center gap-2 ${isRecording ? 'border-red-600 dark:border-red-500 text-red-800 dark:text-red-300' : 'border-studio-border-strong text-studio-ink-secondary'}`}>
              {isRecording ? <Trash2 className="w-4 h-4" /> : <Mic className="w-4 h-4" />} {isRecording ? 'Stop recording' : 'Record voice note'}
            </button>
          </div>
          {mediaError && <p className="mt-2 text-xs text-red-800 dark:text-red-300">{mediaError}</p>}
          {editing.media.length > 0 ? (
            <div className="mt-3 divide-y divide-studio-border">
              {editing.media.map((media) => (
                <div key={media.mediaId} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{media.filename}</p>
                    <p className="text-[10px] text-studio-ink-muted">{media.mediaType} · {Math.max(1, Math.round(media.size / 1024))} KB · STAGED LOCALLY</p>
                  </div>
                  <button type="button" onClick={() => onRemoveMedia(media.mediaId)} aria-label={`Remove ${media.filename}`} className="w-9 h-9 rounded border border-studio-border-strong inline-flex items-center justify-center shrink-0"><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
            </div>
          ) : <p className="mt-2 text-[11px] text-studio-ink-muted">No media staged. Attachments are metadata-only for this interface.</p>}
        </fieldset>
      </div>
      <div className="px-4 py-3 border-t border-studio-border flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-10 px-4 rounded border border-studio-border-strong text-xs font-bold">Cancel</button>
        <button type="button" onClick={onSave} className="h-10 px-4 rounded bg-studio-accent text-white text-xs font-bold inline-flex items-center gap-2"><Save className="w-4 h-4" /> Save local draft</button>
      </div>
    </div>
  );
};

const CoordinateInput: React.FC<{ label: string; value?: number; onChange: (value: number | undefined) => void }> = ({ label, value, onChange }) => (
  <label className="text-xs font-semibold text-studio-ink-secondary">{label}
    <input type="number" step="any" value={typeof value === 'number' ? value : ''} onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value))} className="mt-1.5 w-full h-10 rounded border border-studio-border-strong px-3 text-sm" />
  </label>
);

const StatusPills: React.FC<{ record: CaptureRecord }> = ({ record }) => (
  <div className="flex flex-col items-end gap-1 shrink-0">
    <span className="px-2 py-0.5 rounded-full bg-studio-accent-tint text-studio-accent-ink text-[10px] font-bold">{record.verificationStatus}</span>
    <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">{record.syncStatus}</span>
  </div>
);

const CaptureDetails: React.FC<{
  record: CaptureRecord;
  projects: CaptureProject[];
  propertyName: string;
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onResolveConflict: (resolution: 'KEEP_LOCAL' | 'ACCEPT_CLOUD') => void;
  showExport: boolean;
  setShowExport: (value: boolean) => void;
  exportPreview: CaptureRecord[];
}> = ({ record, projects, propertyName, canManage, onEdit, onDelete, onResolveConflict, showExport, setShowExport, exportPreview }) => (
  <div className="h-full min-h-[280px]">
    <div className="px-4 py-3 border-b border-studio-border flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] text-studio-ink-muted">{record.recordId}</p>
        <h2 className="text-base font-bold text-studio-ink mt-0.5 truncate">{record.title}</h2>
      </div>
      {canManage && (
        <div className="flex gap-2 shrink-0">
          <button type="button" onClick={onEdit} className="h-9 px-3 rounded border border-studio-border-strong text-xs font-bold">Edit</button>
          <button type="button" onClick={onDelete} className="h-9 px-3 rounded border border-red-200 dark:border-red-800/70 text-red-800 dark:text-red-300 text-xs font-bold">Delete draft</button>
        </div>
      )}
    </div>
    {record.syncStatus === 'CONFLICT' && canManage && (
      <div className="mx-4 mt-3 border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 rounded p-3">
        <p className="text-xs font-bold text-red-800 dark:text-red-300">Cloud conflict requires resolution</p>
        <p className="text-[11px] text-studio-ink-muted mt-1">Both local and cloud versions are preserved until you choose one.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => onResolveConflict('KEEP_LOCAL')} className="h-9 px-3 rounded border border-red-700 dark:border-red-500 text-red-800 dark:text-red-300 text-xs font-bold">Keep local</button>
          <button type="button" onClick={() => onResolveConflict('ACCEPT_CLOUD')} className="h-9 px-3 rounded border border-studio-border-strong text-xs font-bold">Accept cloud</button>
        </div>
      </div>
    )}
    <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
      <Detail label="Type" value={record.recordType.replaceAll('_', ' ')} />
      <Detail label="Project" value={record.projectId ? projects.find((project) => project.projectId === record.projectId)?.name ?? record.projectId : 'No project'} />
      <Detail label="Property / Site" value={propertyName} />
      <Detail label="Date/time" value={new Date(record.timestamp).toLocaleString()} />
      <Detail label="Verification" value={record.verificationStatus} />
      <Detail label="Synchronisation" value={record.syncStatus} />
      <Detail label="Collection method" value={record.collectionMethod.replaceAll('_', ' ')} />
      <Detail label="Source device" value={record.sourceDevice || 'Not specified'} />
      <Detail label="CRS" value={record.coordinateReferenceSystem} />
      <Detail label="Location" value={typeof record.latitude === 'number' && typeof record.longitude === 'number'
        ? `${record.latitude.toFixed(6)}, ${record.longitude.toFixed(6)}`
        : 'No coordinates'} />
      <div className="sm:col-span-2"><Detail label="Description" value={record.description || 'No description'} /></div>
      <div className="sm:col-span-2"><Detail label="Tags" value={record.tags.length ? record.tags.join(', ') : 'No tags'} /></div>
      {record.relatedEntities.length > 0 && (
        <div className="sm:col-span-2">
          <p className="text-[10px] uppercase tracking-wide font-bold text-studio-ink-muted mb-1">Related entities</p>
          <div className="flex flex-wrap gap-1.5">
            {record.relatedEntities.map((entity, idx) => (
              <span key={`${entity.entityType}-${entity.entityId}-${idx}`} className="px-2 py-0.5 rounded bg-studio-muted/60 border border-studio-border text-xs text-studio-ink">
                {entity.entityType.replaceAll('_', ' ')}: {entity.entityId}{entity.relationship ? ` (${entity.relationship})` : ''}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="sm:col-span-2">
        <p className="text-[10px] uppercase tracking-wide font-bold text-studio-ink-muted mb-1">Media</p>
        {record.media.length ? record.media.map((media) => (
          <div key={media.mediaId} className="border border-studio-border rounded p-2 mb-1 flex items-center gap-2">
            {media.mediaType === 'PHOTO' ? <Camera className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
            <span className="min-w-0 truncate">{media.filename}</span>
            <span className="ml-auto text-[10px] text-studio-ink-muted shrink-0">STAGED</span>
          </div>
        )) : <p className="text-studio-ink-muted">No media staged.</p>}
      </div>
    </div>
    {typeof record.latitude === 'number' && typeof record.longitude === 'number' && (
      <div className="px-4 pb-4">
        <button type="button" onClick={() => setShowExport(!showExport)} className="h-9 px-3 rounded border border-studio-border-strong text-xs font-bold">
          {showExport ? 'Hide export preview' : 'Preview spatial export'}
        </button>
        {showExport && (
          <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-900 dark:bg-slate-800 text-white p-3 text-[11px] whitespace-pre-wrap">{JSON.stringify(exportPreview, null, 2)}</pre>
        )}
      </div>
    )}
  </div>
);

const Detail: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <p className="text-[10px] uppercase tracking-wide font-bold text-studio-ink-muted mb-1">{label}</p>
    <p className="text-studio-ink break-words">{value}</p>
  </div>
);
