import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  Filter,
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
import {
  createCaptureDraft,
  filterCaptureRecords,
  updateCaptureDraft,
  validateCaptureMedia,
  validateCaptureRecord,
  createCaptureFixtureStore,
} from '../capture/captureService';
import {
  seedDevelopmentProjects,
} from '../capture/capturePersistence';
import {
  deleteCaptureMedia,
  deleteCaptureRecord,
  estimateCaptureStorage,
  listCaptureMedia,
  listCaptureProjects,
  listCaptureRecordsIndexedDb,
  putCaptureMedia,
  putCaptureProject,
  putCaptureRecord,
  type StoredCaptureMedia,
} from '../capture/captureIndexedDb';
import { createCaptureExportZip, validateCaptureExport } from '../capture/captureExport';
import {
  CAPTURE_RECORD_TYPES,
  type CaptureMediaReference,
  type CaptureProject,
  type CaptureRecord,
  type CaptureRecordType,
} from '../capture/captureTypes';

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

function emptyDraft(propertyId?: string): CaptureRecord {
  const now = new Date().toISOString();
  return {
    recordId: makeId('CAP'),
    organisationId: 'DEV-ORG',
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
  const { authorized, activeIdentity, activeProperty, activePropertyId, hasCapability } = useSecurityContext();
  const canView = authorized && hasCapability('capture.view');
  const canManage = canView && hasCapability('capture.manage');

  const [records, setRecords] = useState<CaptureRecord[]>([]);
  const [projects, setProjects] = useState<CaptureProject[]>(seedDevelopmentProjects());
  const [mediaItems, setMediaItems] = useState<StoredCaptureMedia[]>([]);
  const [storageStatus, setStorageStatus] = useState({ usage: 0, quota: null as number | null });
  const [persistenceError, setPersistenceError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CaptureRecord | null>(null);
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
  const [exportError, setExportError] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      listCaptureRecordsIndexedDb(),
      listCaptureMedia(),
      listCaptureProjects(),
      estimateCaptureStorage(),
    ]).then(async ([savedRecords, savedMedia, savedProjects, estimate]) => {
      if (cancelled) return;
      const nextProjects = savedProjects.length > 0 ? savedProjects : seedDevelopmentProjects();
      if (savedProjects.length === 0) {
        for (const project of nextProjects) await putCaptureProject(project);
      }
      const mediaIds = new Set(savedMedia.map((item) => item.mediaId));
      const reconciledRecords = savedRecords.map((record) => ({
        ...record,
        syncStatus: record.syncStatus === 'SYNCED' ? 'LOCAL' as const : record.syncStatus,
        media: record.media.map((media) => ({
          ...media,
          storageStatus: mediaIds.has(media.mediaId) ? 'SAVED' as const : 'MISSING' as const,
        })),
      }));
      for (const record of reconciledRecords) await putCaptureRecord(record);
      setRecords(reconciledRecords);
      setMediaItems(savedMedia);
      setProjects(nextProjects);
      setStorageStatus(estimate);
      setPersistenceError('');
    }).catch((error) => {
      if (!cancelled) setPersistenceError(error instanceof Error ? error.message : 'IndexedDB storage is unavailable.');
    });
    return () => { cancelled = true; };
  }, []);

  if (!canView) {
    return (
      <div className="h-full overflow-y-auto p-4 sm:p-8 flex items-center justify-center bg-[#F4F5FA]">
        <div className="max-w-lg w-full border border-[#E9B4B4] bg-white rounded-md p-6 text-center">
          <p className="text-sm font-bold text-[#991B1B]">HBA Capture Restricted</p>
          <p className="text-xs text-[#5E698E] mt-2">Your account is not permitted to view Capture records for this property.</p>
        </div>
      </div>
    );
  }

  const allowedPropertyIds = new Set(activeIdentity.assignedProperties);
  const visibleRecords = records.filter(
    (record) =>
      record.organisationId === 'DEV-ORG' &&
      (!record.propertyId || allowedPropertyIds.has(record.propertyId))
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
    setEditing(emptyDraft(activePropertyId || undefined));
    setSelectedId(null);
    setIsCreating(true);
    setValidationErrors([]);
  };

  const refreshStorage = async () => {
    const [savedRecords, savedMedia, estimate] = await Promise.all([
      listCaptureRecordsIndexedDb(),
      listCaptureMedia(),
      estimateCaptureStorage(),
    ]);
    setRecords(savedRecords);
    setMediaItems(savedMedia);
    setStorageStatus(estimate);
  };

  const saveDraft = () => {
    if (!editing || !canManage) return;
    const validation = validateCaptureRecord(editing);
    setValidationErrors(validation.valid ? [] : validation.errors);
    if (!validation.valid) return;
    if (isCreating) {
      const store = createCaptureFixtureStore();
      projects.forEach((project) => store.projects.set(project.projectId, project));
      const created = createCaptureDraft(store, editing);
      void putCaptureRecord(created).then(() => {
        setRecords((current) => [created, ...current]);
        setSelectedId(created.recordId);
        void refreshStorage();
      }).catch((error) => setPersistenceError(error instanceof Error ? error.message : 'Record could not be saved.'));
    } else {
      const store = createCaptureFixtureStore();
      records.forEach((record) => store.records.set(record.recordId, record));
      projects.forEach((project) => store.projects.set(project.projectId, project));
      const updated = updateCaptureDraft(store, editing.recordId, editing);
      void putCaptureRecord(updated).then(() => {
        setRecords((current) => current.map((record) => record.recordId === updated.recordId ? updated : record));
        setSelectedId(updated.recordId);
        void refreshStorage();
      }).catch((error) => setPersistenceError(error instanceof Error ? error.message : 'Record could not be updated.'));
    }
    setEditing(null);
    setIsCreating(false);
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
        gpsMetadata: undefined,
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
      const result = await createCaptureExportZip(selectedRecords, mediaItems);
      setExportPreview(result.preview);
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
      await deleteCaptureRecord(record.recordId);
      for (const media of record.media) await deleteCaptureMedia(media.mediaId);
      setRecords((current) => current.filter((item) => item.recordId !== record.recordId));
      setMediaItems((current) => current.filter((item) => item.recordId !== record.recordId));
      setSelectedId(null);
      void refreshStorage();
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : 'Capture draft could not be deleted.');
    }
  };

  return (
    <div className="h-full min-h-0 overflow-hidden bg-[#F4F5FA] flex flex-col">
      <div className="px-3 sm:px-5 py-3 border-b border-[#D9DDEC] bg-white shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#1B2340]">HBA Capture</h1>
            <p className="text-xs text-[#5E698E] mt-0.5">Development workspace · records remain LOCAL</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => previewExport('all')} className="h-10 px-3 rounded border border-[#C2C8DF] text-xs font-bold">Preview all</button>
            {selected && <button type="button" onClick={() => previewExport('selected')} className="h-10 px-3 rounded border border-[#C2C8DF] text-xs font-bold">Preview selected</button>}
            <button type="button" disabled={exportBusy} onClick={() => void downloadExport('all')} className="h-10 px-3 rounded border border-[#2F3B69] text-[#2F3B69] text-xs font-bold">Export all ZIP</button>
            {selected && <button type="button" disabled={exportBusy} onClick={() => void downloadExport('selected')} className="h-10 px-3 rounded border border-[#2F3B69] text-[#2F3B69] text-xs font-bold">Export selected ZIP</button>}
            {canManage && (
              <button type="button" onClick={startCreate} className="h-10 px-3 rounded bg-[#2F3B69] text-white text-xs font-bold inline-flex items-center gap-2 shrink-0">
                <Plus className="w-4 h-4" /> New capture
              </button>
            )}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#5E698E]">
          <span>{records.length} local records</span>
          <span>{mediaItems.length} media files</span>
          <span>Estimated IndexedDB usage: {storageStatus.usage ? `${Math.max(1, Math.round(storageStatus.usage / 1024))} KB` : 'Unavailable'}</span>
          {persistenceError && <span className="text-[#991B1B] font-semibold">{persistenceError}</span>}
        </div>
        {exportPreview && (
          <div className="mt-2 rounded border border-[#D9DDEC] bg-[#F8F9FC] p-2 text-[11px]">
            <div className="flex flex-wrap gap-x-4">
              <span>Records: {exportPreview.recordCount}</span>
              <span>Spatial: {exportPreview.spatialCount}</span>
              <span>Media: {exportPreview.mediaCount}</span>
              <span>Missing: {exportPreview.missingMediaCount}</span>
              <span>Invalid: {exportPreview.recordCount - exportPreview.validRecords.length}</span>
            </div>
            {exportPreview.issues.length > 0 && (
              <div className="mt-1 text-[#991B1B]">{exportPreview.issues.map((issue) => issue.message).join(' · ')}</div>
            )}
            {exportPreview.issues.length === 0 && <div className="mt-1 text-[#166534] font-semibold">Export preview is valid.</div>}
          </div>
        )}
        {exportError && <p className="mt-2 text-xs font-semibold text-[#991B1B]">{exportError}</p>}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5">
        {editing ? (
          <CaptureEditor
            editing={editing}
            setEditing={setEditing}
            projects={projects}
            activeProperty={activeProperty}
            validationErrors={validationErrors}
            gpsError={gpsError}
            gpsBusy={gpsBusy}
            mediaError={mediaError}
            isRecording={isRecording}
            isCreating={isCreating}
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
            <section className="bg-white border border-[#D9DDEC] rounded-md min-w-0 overflow-hidden">
              <div className="p-3 border-b border-[#D9DDEC] space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#7A829D]" />
                  <input aria-label="Search capture records" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search captures" className="w-full h-10 pl-9 pr-3 rounded border border-[#C2C8DF] text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label="Filter by capture type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as CaptureRecordType | 'ALL')} className="h-9 min-w-0 rounded border border-[#C2C8DF] px-2 text-xs">
                    <option value="ALL">All types</option>
                    {CAPTURE_RECORD_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
                  </select>
                  <select aria-label="Filter by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="h-9 min-w-0 rounded border border-[#C2C8DF] px-2 text-xs">
                    <option value="ALL">All projects</option>
                    {projects.map((project) => <option key={project.projectId} value={project.projectId}>{project.name}</option>)}
                  </select>
                  <select aria-label="Filter by property" value={propertyFilter} onChange={(event) => setPropertyFilter(event.target.value)} className="h-9 min-w-0 rounded border border-[#C2C8DF] px-2 text-xs">
                    <option value="ALL">All properties</option>
                    {activeIdentity.assignedProperties.map((property) => <option key={property} value={property}>{property}</option>)}
                  </select>
                  <button type="button" onClick={() => setSortNewest((value) => !value)} className="h-9 rounded border border-[#C2C8DF] px-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5">
                    <Filter className="w-3.5 h-3.5" /> {sortNewest ? 'Newest' : 'Oldest'}
                  </button>
                </div>
              </div>
              <div className="divide-y divide-[#E7E9F2] max-h-[480px] xl:max-h-[calc(100dvh-210px)] overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#5E698E]">No Capture records match the current filters.</div>
                ) : filtered.map((record) => (
                  <button
                    type="button"
                    key={record.recordId}
                    onClick={() => setSelectedId(record.recordId)}
                    className={`w-full text-left p-3 transition-colors ${selectedId === record.recordId ? 'bg-[#ECEDF7]' : 'hover:bg-[#F8F9FC]'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#1B2340] truncate">{record.title}</p>
                        <p className="text-[11px] text-[#5E698E] mt-1">{record.recordType.replaceAll('_', ' ')}</p>
                      </div>
                      <StatusPills record={record} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#5E698E]">
                      <span>{record.projectId ? projects.find((project) => project.projectId === record.projectId)?.name ?? record.projectId : 'No project'}</span>
                      <span>{record.propertyId ?? 'No property'}</span>
                      <span>{new Date(record.timestamp).toLocaleString()}</span>
                      {typeof record.latitude === 'number' && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> Located</span>}
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section className="bg-white border border-[#D9DDEC] rounded-md min-w-0 overflow-hidden">
              {selected ? (
                <CaptureDetails
                  record={selected}
                  projects={projects}
                  canManage={canManage}
                  onEdit={() => { setEditing({ ...selected, media: selected.media.map((item) => ({ ...item })) }); setIsCreating(false); setValidationErrors([]); }}
                  onDelete={() => void deleteDraft(selected)}
                  showExport={showExport}
                  setShowExport={setShowExport}
                  exportPreview={spatialPreview}
                />
              ) : (
                <div className="h-full min-h-[280px] flex items-center justify-center p-8 text-center text-xs text-[#5E698E]">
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
  activeProperty: { id: string; name: string } | null;
  validationErrors: string[];
  gpsError: string;
  gpsBusy: boolean;
  mediaError: string;
  isRecording: boolean;
  isCreating: boolean;
  onUseLocation: () => void;
  onAddMedia: (files: FileList | null) => void;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onRemoveMedia: (mediaId: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

const CaptureEditor: React.FC<CaptureEditorProps> = ({
  editing, setEditing, projects, activeProperty, validationErrors, gpsError, gpsBusy, mediaError, isRecording, isCreating,
  onUseLocation, onAddMedia, onStartVoice, onStopVoice, onRemoveMedia, onSave, onCancel,
}) => (
  <div className="max-w-5xl mx-auto bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
    <div className="px-4 py-3 border-b border-[#D9DDEC] flex items-center justify-between">
      <h2 className="text-sm font-bold text-[#1B2340]">{isCreating ? 'New Capture draft' : 'Edit Capture draft'}</h2>
      <button type="button" onClick={onCancel} aria-label="Close editor" className="w-9 h-9 rounded border border-[#C2C8DF] inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
    </div>
    <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
      {validationErrors.length > 0 && (
        <div className="md:col-span-2 border border-[#E9B4B4] bg-[#FFF7F7] rounded p-3 text-xs text-[#991B1B]">
          {validationErrors.map((error) => <div key={error}>• {error}</div>)}
        </div>
      )}
      <label className="text-xs font-semibold text-[#434E72]">Record type
        <select value={editing.recordType} onChange={(event) => setEditing({ ...editing, recordType: event.target.value as CaptureRecordType })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm">
          {CAPTURE_RECORD_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Title
        <input value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm" placeholder="Capture title" />
      </label>
      <label className="md:col-span-2 text-xs font-semibold text-[#434E72]">Description
        <textarea value={editing.description ?? ''} onChange={(event) => setEditing({ ...editing, description: event.target.value })} className="mt-1.5 w-full min-h-24 rounded border border-[#C2C8DF] px-3 py-2 text-sm" placeholder="Observed information or context" />
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Project
        <select value={editing.projectId ?? ''} onChange={(event) => setEditing({ ...editing, projectId: event.target.value || undefined })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm">
          <option value="">No project</option>
          {projects.map((project) => <option key={project.projectId} value={project.projectId}>{project.name}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Property
        <select value={editing.propertyId ?? ''} onChange={(event) => setEditing({ ...editing, propertyId: event.target.value || undefined })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm">
          <option value="">No property</option>
          {activeProperty && <option value={activeProperty.id}>{activeProperty.name}</option>}
        </select>
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Tags
        <input value={editing.tags.join(', ')} onChange={(event) => setEditing({ ...editing, tags: event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean) })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm" placeholder="field, access, observation" />
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Capture date/time
        <input type="datetime-local" value={editing.timestamp.slice(0, 16)} onChange={(event) => setEditing({ ...editing, timestamp: new Date(event.target.value).toISOString() })} className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm" />
      </label>
      <label className="text-xs font-semibold text-[#434E72]">Verification status
        <select
          value={editing.verificationStatus}
          disabled={editing.collectionMethod === 'PHONE_GPS'}
          onChange={(event) => setEditing({ ...editing, verificationStatus: event.target.value as CaptureRecord['verificationStatus'] })}
          className="mt-1.5 w-full h-11 rounded border border-[#C2C8DF] px-3 text-sm disabled:bg-[#F4F5FA]"
        >
          <option value="DRAFT">DRAFT</option>
          <option value="REVIEWED">REVIEWED</option>
          <option value="VERIFIED">VERIFIED</option>
          <option value="UNVERIFIED">UNVERIFIED</option>
        </select>
      </label>

      <fieldset className="md:col-span-2 border border-[#D9DDEC] rounded p-3">
        <legend className="px-1 text-xs font-bold text-[#434E72]">Location</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <CoordinateInput label="Latitude" value={editing.latitude} onChange={(value) => setEditing({ ...editing, latitude: value })} />
          <CoordinateInput label="Longitude" value={editing.longitude} onChange={(value) => setEditing({ ...editing, longitude: value })} />
          <CoordinateInput label="Altitude" value={editing.altitude} onChange={(value) => setEditing({ ...editing, altitude: value })} />
          <CoordinateInput label="Accuracy (m)" value={editing.horizontalAccuracy} onChange={(value) => setEditing({ ...editing, horizontalAccuracy: value })} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" disabled={gpsBusy} onClick={onUseLocation} className="h-10 px-3 rounded border border-[#2F3B69] text-[#2F3B69] text-xs font-bold inline-flex items-center gap-2">
            <LocateFixed className="w-4 h-4" /> {gpsBusy ? 'Capturing…' : 'Use current location'}
          </button>
          <span className="text-[11px] text-[#5E698E]">CRS: EPSG:4326 · Phone GPS remains UNVERIFIED</span>
        </div>
        {gpsError && <p className="mt-2 text-xs text-[#991B1B]">{gpsError}</p>}
      </fieldset>

      <fieldset className="md:col-span-2 border border-[#D9DDEC] rounded p-3">
        <legend className="px-1 text-xs font-bold text-[#434E72]">Staged media</legend>
        <div className="flex flex-wrap gap-2">
          <label className="h-10 px-3 rounded border border-[#C2C8DF] text-xs font-bold inline-flex items-center gap-2 cursor-pointer">
            <Paperclip className="w-4 h-4" /> Attach files
            <input type="file" multiple accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.xls,.xlsx" onChange={(event) => onAddMedia(event.target.files)} className="sr-only" />
          </label>
          <button type="button" onClick={isRecording ? onStopVoice : onStartVoice} className={`h-10 px-3 rounded border text-xs font-bold inline-flex items-center gap-2 ${isRecording ? 'border-[#DC2626] text-[#991B1B]' : 'border-[#C2C8DF] text-[#434E72]'}`}>
            {isRecording ? <Trash2 className="w-4 h-4" /> : <Mic className="w-4 h-4" />} {isRecording ? 'Stop recording' : 'Record voice note'}
          </button>
        </div>
        {mediaError && <p className="mt-2 text-xs text-[#991B1B]">{mediaError}</p>}
        {editing.media.length > 0 ? (
          <div className="mt-3 divide-y divide-[#E7E9F2]">
            {editing.media.map((media) => (
              <div key={media.mediaId} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{media.filename}</p>
                  <p className="text-[10px] text-[#5E698E]">{media.mediaType} · {Math.max(1, Math.round(media.size / 1024))} KB · STAGED LOCALLY</p>
                </div>
                <button type="button" onClick={() => onRemoveMedia(media.mediaId)} aria-label={`Remove ${media.filename}`} className="w-9 h-9 rounded border border-[#C2C8DF] inline-flex items-center justify-center shrink-0"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
        ) : <p className="mt-2 text-[11px] text-[#5E698E]">No media staged. Attachments are metadata-only for this interface.</p>}
      </fieldset>
    </div>
    <div className="px-4 py-3 border-t border-[#D9DDEC] flex justify-end gap-2">
      <button type="button" onClick={onCancel} className="h-10 px-4 rounded border border-[#C2C8DF] text-xs font-bold">Cancel</button>
      <button type="button" onClick={onSave} className="h-10 px-4 rounded bg-[#2F3B69] text-white text-xs font-bold inline-flex items-center gap-2"><Save className="w-4 h-4" /> Save local draft</button>
    </div>
  </div>
);

const CoordinateInput: React.FC<{ label: string; value?: number; onChange: (value: number | undefined) => void }> = ({ label, value, onChange }) => (
  <label className="text-xs font-semibold text-[#434E72]">{label}
    <input type="number" step="any" value={typeof value === 'number' ? value : ''} onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value))} className="mt-1.5 w-full h-10 rounded border border-[#C2C8DF] px-3 text-sm" />
  </label>
);

const StatusPills: React.FC<{ record: CaptureRecord }> = ({ record }) => (
  <div className="flex flex-col items-end gap-1 shrink-0">
    <span className="px-2 py-0.5 rounded-full bg-[#ECEDF7] text-[#2F3B69] text-[10px] font-bold">{record.verificationStatus}</span>
    <span className="px-2 py-0.5 rounded-full bg-[#F0FDF4] text-[#166534] text-[10px] font-bold">{record.syncStatus}</span>
  </div>
);

const CaptureDetails: React.FC<{
  record: CaptureRecord;
  projects: CaptureProject[];
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
  showExport: boolean;
  setShowExport: (value: boolean) => void;
  exportPreview: CaptureRecord[];
}> = ({ record, projects, canManage, onEdit, onDelete, showExport, setShowExport, exportPreview }) => (
  <div className="h-full min-h-[280px]">
    <div className="px-4 py-3 border-b border-[#D9DDEC] flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] text-[#5E698E]">{record.recordId}</p>
        <h2 className="text-base font-bold text-[#1B2340] mt-0.5 truncate">{record.title}</h2>
      </div>
      {canManage && (
        <div className="flex gap-2 shrink-0">
          <button type="button" onClick={onEdit} className="h-9 px-3 rounded border border-[#C2C8DF] text-xs font-bold">Edit</button>
          <button type="button" onClick={onDelete} className="h-9 px-3 rounded border border-[#E9B4B4] text-[#991B1B] text-xs font-bold">Delete draft</button>
        </div>
      )}
    </div>
    <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
      <Detail label="Type" value={record.recordType.replaceAll('_', ' ')} />
      <Detail label="Project" value={record.projectId ? projects.find((project) => project.projectId === record.projectId)?.name ?? record.projectId : 'No project'} />
      <Detail label="Property" value={record.propertyId ?? 'No property'} />
      <Detail label="Date/time" value={new Date(record.timestamp).toLocaleString()} />
      <Detail label="Verification" value={record.verificationStatus} />
      <Detail label="Synchronisation" value={record.syncStatus} />
      <Detail label="CRS" value={record.coordinateReferenceSystem} />
      <Detail label="Location" value={typeof record.latitude === 'number' && typeof record.longitude === 'number'
        ? `${record.latitude.toFixed(6)}, ${record.longitude.toFixed(6)}`
        : 'No coordinates'} />
      <div className="sm:col-span-2"><Detail label="Description" value={record.description || 'No description'} /></div>
      <div className="sm:col-span-2"><Detail label="Tags" value={record.tags.length ? record.tags.join(', ') : 'No tags'} /></div>
      <div className="sm:col-span-2">
        <p className="text-[10px] uppercase tracking-wide font-bold text-[#5E698E] mb-1">Media</p>
        {record.media.length ? record.media.map((media) => (
          <div key={media.mediaId} className="border border-[#E7E9F2] rounded p-2 mb-1 flex items-center gap-2">
            {media.mediaType === 'PHOTO' ? <Camera className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
            <span className="min-w-0 truncate">{media.filename}</span>
            <span className="ml-auto text-[10px] text-[#5E698E] shrink-0">STAGED</span>
          </div>
        )) : <p className="text-[#5E698E]">No media staged.</p>}
      </div>
    </div>
    {typeof record.latitude === 'number' && typeof record.longitude === 'number' && (
      <div className="px-4 pb-4">
        <button type="button" onClick={() => setShowExport(!showExport)} className="h-9 px-3 rounded border border-[#C2C8DF] text-xs font-bold">
          {showExport ? 'Hide export preview' : 'Preview spatial export'}
        </button>
        {showExport && (
          <pre className="mt-2 max-h-64 overflow-auto rounded bg-[#1B2340] text-[#FAFAFF] p-3 text-[11px] whitespace-pre-wrap">{JSON.stringify(exportPreview, null, 2)}</pre>
        )}
      </div>
    )}
  </div>
);

const Detail: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <p className="text-[10px] uppercase tracking-wide font-bold text-[#5E698E] mb-1">{label}</p>
    <p className="text-[#1B2340] break-words">{value}</p>
  </div>
);
