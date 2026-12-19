import {
  collection,
  connectFirestoreEmulator,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type DocumentData,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { deleteApp, FirebaseError, initializeApp } from 'firebase/app';
import { auth, captureEmulator, db } from '../firebase';
import type { CaptureRecord } from './captureTypes';
import { validateCaptureRecord } from './captureService';
import type { CaptureCloudPayload, CaptureCloudRecord, CaptureSyncConflict } from './captureSyncContracts';
import {
  acknowledgeCaptureQueueOperation,
  beginCaptureQueueOperation,
  failCaptureQueueOperation,
  listCaptureQueue,
  listCaptureRecordsIndexedDb,
  persistCaptureChange,
  prepareCaptureConflictResolution,
  queueCaptureFirstSync,
  reconcileCaptureCloudRecords,
  type CaptureQueueOperation,
} from './captureIndexedDb';

export interface CaptureSyncConfiguration {
  enabled: boolean;
  reason: string;
  organisationId: string | null;
  emulatorHost: string | null;
  emulatorPort: number | null;
  authEmulatorHost: string | null;
  authEmulatorPort: number | null;
}

export interface CaptureFirstSyncReview {
  localRecordCount: number;
  pendingOperationCount: number;
  records: Array<{
    record: CaptureRecord;
    status: 'READY' | 'DUPLICATE' | 'CONFLICT' | 'PENDING' | 'ACCESS_DENIED' | 'INVALID';
  }>;
}

export function selectCaptureEmulatorQueueRecords(
  queue: CaptureQueueOperation[], organisationId: string, propertyId: string, retryApprovedCreates: boolean
): string[] {
  const blockedCreates = new Set(queue.filter((operation) =>
    operation.operationType === 'CREATE' && (!retryApprovedCreates ||
      !operation.firstSyncApproved || operation.failureKind === 'CONFLICT')).map((operation) => operation.recordId));
  return queue.filter((operation) => !blockedCreates.has(operation.recordId) &&
    (operation.operationType !== 'CREATE' || (retryApprovedCreates &&
      operation.firstSyncApproved && operation.failureKind !== 'CONFLICT')) &&
    operation.recordSnapshot?.organisationId === organisationId &&
    operation.recordSnapshot.propertyId === propertyId)
    .map((operation) => operation.recordId);
}

export function getCaptureSyncConfiguration(): CaptureSyncConfiguration {
  return {
    enabled: false,
    reason: 'Cloud sync is disabled until trusted identity mapping and safe synchronization are verified.',
    organisationId: null,
    emulatorHost: null,
    emulatorPort: null,
    authEmulatorHost: null,
    authEmulatorPort: null,
  };
}

let emulatorConnected = false;
let authEmulatorConnected = false;
function ensureEmulator(configuration: CaptureSyncConfiguration): void {
  if (!configuration.enabled || !configuration.emulatorHost || !configuration.emulatorPort) {
    throw new Error(configuration.reason);
  }
  if (!emulatorConnected) {
    connectFirestoreEmulator(db, configuration.emulatorHost, configuration.emulatorPort);
    emulatorConnected = true;
  }
  if (!authEmulatorConnected && configuration.authEmulatorHost && configuration.authEmulatorPort) {
    connectAuthEmulator(auth, `http://${configuration.authEmulatorHost}:${configuration.authEmulatorPort}`);
    authEmulatorConnected = true;
  }
}

function localRevision(record: CaptureRecord): number {
  const revision = record.captureMetadata?.revision;
  return typeof revision === 'number' && Number.isInteger(revision) && revision > 0 ? revision : 1;
}

function asCloudPayload(record: CaptureRecord, uid: string, revision: number): Omit<CaptureCloudPayload, 'createdAt' | 'updatedAt'> & {
  createdAt: unknown;
  updatedAt: unknown;
} {
  return {
    recordId: record.recordId,
    organisationId: record.organisationId,
    ...(record.projectId ? { projectId: record.projectId } : {}),
    propertyId: record.propertyId ?? null,
    recordType: record.recordType,
    title: record.title,
    ...(record.description ? { description: record.description } : {}),
    ...(typeof record.latitude === 'number' ? { latitude: record.latitude } : {}),
    ...(typeof record.longitude === 'number' ? { longitude: record.longitude } : {}),
    ...(typeof record.altitude === 'number' ? { altitude: record.altitude } : {}),
    ...(typeof record.horizontalAccuracy === 'number' ? { horizontalAccuracy: record.horizontalAccuracy } : {}),
    timestamp: record.timestamp,
    media: record.media.map(({ gpsMetadata, storageStatus, ...media }) => ({
      ...media,
      ...(gpsMetadata === undefined ? {} : { gpsMetadata }),
      ...(storageStatus === undefined ? {} : { storageStatus }),
    })),
    tags: record.tags,
    relatedEntities: record.relatedEntities,
    ...(record.sourceDevice ? { sourceDevice: record.sourceDevice } : {}),
    collectionMethod: record.collectionMethod,
    verificationStatus: record.verificationStatus,
    coordinateReferenceSystem: 'EPSG:4326',
    captureMetadata: record.captureMetadata,
    schemaVersion: '1.0',
    createdBy: uid,
    updatedBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    revision,
  };
}

export async function saveCaptureChange(
  record: CaptureRecord,
  operationType: 'CREATE' | 'UPDATE' | 'DELETE'
): Promise<void> {
  const configuration = getCaptureSyncConfiguration();
  const operation: CaptureQueueOperation | undefined = configuration.enabled ? {
    operationId: crypto.randomUUID(),
    recordId: record.recordId,
    operationType,
    localRevision: localRevision(record),
    queuedAt: new Date().toISOString(),
    attemptCount: 0,
    status: 'QUEUED',
    recordSnapshot: record,
  } : undefined;
  await persistCaptureChange(record, operationType, operation);
}

export async function processCaptureQueue(): Promise<{
  processed: number;
  failed: number;
  conflicts: CaptureSyncConflict[];
}> {
  throw new Error(getCaptureSyncConfiguration().reason);
}

class CaptureUploadConflict extends Error {
  constructor(message: string, readonly remote?: CaptureCloudRecord) {
    super(message);
  }
}

async function uploadCaptureOperation(
  firestore: Firestore, uid: string, organisationId: string, operation: CaptureQueueOperation
): Promise<void> {
  const record = operation.recordSnapshot;
  if (!record || record.recordId !== operation.recordId || record.organisationId !== organisationId ||
      !Number.isSafeInteger(operation.localRevision) || operation.localRevision < 1 ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(operation.operationId)) {
    throw new Error('Invalid Capture queue operation or snapshot.');
  }
  const ref = doc(firestore, 'organisations', organisationId, 'captures', operation.recordId);
  if (operation.operationType === 'CREATE') {
    try {
      // The rules reject a blind revision-1 write over any existing valid record.
      await runTransaction(firestore, async (transaction) => {
        transaction.set(ref, { ...asCloudPayload(record, uid, 1), syncOperationId: operation.operationId, tombstone: false });
      });
    } catch (writeError) {
      let existing;
      try {
        existing = await getDocFromServer(ref);
      } catch (readError) {
        throw new Error(
          `Capture create could not be confirmed: ${writeError instanceof Error ? writeError.message : String(writeError)}; ` +
          `confirmation failed: ${readError instanceof Error ? readError.message : String(readError)}`
        );
      }
      if (existing.data()?.syncOperationId === operation.operationId) return;
      if (existing.exists()) throw new CaptureUploadConflict('Capture record already exists.', existing.data() as CaptureCloudRecord);
      throw writeError;
    }
    return;
  }
  await runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const remote = snapshot.data();
    if (remote?.syncOperationId === operation.operationId) return;
    if (!snapshot.exists() || !remote) throw new CaptureUploadConflict('Capture record is missing in Firestore.');
    if (remote.revision !== operation.localRevision || remote.tombstone === true) {
      throw new CaptureUploadConflict('Capture revision conflict.', remote as CaptureCloudRecord);
    }
    if (operation.operationType === 'DELETE') {
      transaction.update(ref, {
        syncOperationId: operation.operationId, tombstone: true,
        revision: operation.localRevision + 1, updatedBy: uid, updatedAt: serverTimestamp(),
      });
    } else if (operation.operationType === 'UPDATE') {
      transaction.set(ref, {
        ...asCloudPayload(record, uid, operation.localRevision + 1),
        createdBy: remote.createdBy, createdAt: remote.createdAt,
        syncOperationId: operation.operationId, tombstone: false,
      });
    } else {
      throw new Error('Unsupported Capture queue operation.');
    }
  });
}

export interface CaptureEmulatorQueueProcessor {
  process: (selectedRecordIds?: string[]) => Promise<{ processed: number; failed: number; conflicts: CaptureSyncConflict[] }>;
  reviewFirstSync: () => Promise<CaptureFirstSyncReview>;
  approveFirstSync: (selectedRecordIds: string[]) => Promise<void>;
  subscribeProperty: (options: {
    propertyId: string;
    indexedDb: IDBFactory;
    onApplied: () => void;
    onError: (error: Error) => void;
  }) => () => void;
  setOnline: (online: boolean) => Promise<void>;
  resolveConflict: (recordId: string, choice: 'KEEP_LOCAL' | 'KEEP_CLOUD', confirmed: boolean) => Promise<void>;
  close: () => Promise<void>;
}

export async function createCaptureEmulatorQueueProcessor(options: {
  email: string;
  password: string;
  organisationId: string;
}): Promise<CaptureEmulatorQueueProcessor> {
  if (!options.email.endsWith('.test') || !/^[a-zA-Z0-9_-]{1,128}$/.test(options.organisationId)) {
    throw new Error('Capture emulator requires a synthetic test account and organisation.');
  }
  const app = initializeApp({ projectId: 'demo-hba-capture', apiKey: 'synthetic-key' }, `capture-queue-${crypto.randomUUID()}`);
  const emulatorAuth = getAuth(app);
  const firestore = getFirestore(app);
  connectAuthEmulator(emulatorAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(firestore, '127.0.0.1', 8187);
  let uid: string;
  try {
    const credential = await signInWithEmailAndPassword(emulatorAuth, options.email, options.password);
    if (!credential.user.emailVerified || credential.user.isAnonymous) {
      throw new Error('Capture emulator account must have a verified email.');
    }
    uid = credential.user.uid;
  } catch (error) {
    await deleteApp(app);
    throw error;
  }
  return makeCaptureEmulatorQueueProcessor(firestore, uid, options.organisationId, () => deleteApp(app));
}

export function createCurrentCaptureEmulatorQueueProcessor(organisationId: string): CaptureEmulatorQueueProcessor {
  const user = auth.currentUser;
  if (!captureEmulator || auth.app.options.projectId !== 'demo-hba-capture' || !auth.emulatorConfig ||
      !user || user.isAnonymous || !user.emailVerified || !/^[a-zA-Z0-9_-]{1,128}$/.test(organisationId)) {
    throw new Error('Verified Capture emulator identity is required.');
  }
  return makeCaptureEmulatorQueueProcessor(db, user.uid, organisationId, async () => {});
}

function makeCaptureEmulatorQueueProcessor(
  firestore: Firestore,
  uid: string,
  organisationId: string,
  dispose: () => Promise<void>
): CaptureEmulatorQueueProcessor {
  const subscriptions = new Set<() => void>();
  let lastReview: CaptureFirstSyncReview | undefined;
  const reviewFirstSync = async (): Promise<CaptureFirstSyncReview> => {
    const records = await listCaptureRecordsIndexedDb();
    const queue = await listCaptureQueue();
    const localRecords = records.filter((record) => record.syncStatus !== 'SYNCED');
    const properties = new Map<string, Set<string> | null>();
    for (const record of localRecords) {
      if (record.organisationId !== organisationId || !record.propertyId || properties.has(record.propertyId)) continue;
      try {
        const remote = await getDocsFromServer(query(
          collection(firestore, 'organisations', organisationId, 'captures'),
          where('propertyId', '==', record.propertyId)
        ));
        properties.set(record.propertyId, new Set(remote.docs.map((item) => item.id)));
      } catch (error) {
        if (!(error instanceof FirebaseError) || error.code !== 'permission-denied') throw error;
        properties.set(record.propertyId, null);
      }
    }
    return {
      localRecordCount: localRecords.length,
      pendingOperationCount: queue.length,
      records: localRecords.map((record) => {
        let status: CaptureFirstSyncReview['records'][number]['status'];
        if (record.organisationId !== organisationId || !record.propertyId || !validateCaptureRecord(record).valid) status = 'INVALID';
        else if (record.syncStatus === 'CONFLICT' || record.cloudConflict) status = 'CONFLICT';
        else if (queue.some((operation) => operation.recordId === record.recordId)) status = 'PENDING';
        else if (properties.get(record.propertyId) === null) status = 'ACCESS_DENIED';
        else if (properties.get(record.propertyId)?.has(record.recordId)) status = 'DUPLICATE';
        else if (record.syncStatus !== 'LOCAL' || record.cloudOperationId || record.cloudTombstone ||
                 typeof record.captureMetadata.revision === 'number') status = 'INVALID';
        else status = 'READY';
        return { record, status };
      }),
    };
  };
  return {
    setOnline: (online) => online ? enableNetwork(firestore) : disableNetwork(firestore),
    close: async () => {
      for (const unsubscribe of subscriptions) unsubscribe();
      subscriptions.clear();
      lastReview = undefined;
      await dispose();
    },
    reviewFirstSync: async () => {
      const review = await reviewFirstSync();
      lastReview = structuredClone(review);
      return review;
    },
    approveFirstSync: async (selectedRecordIds) => {
      if (!lastReview || selectedRecordIds.length === 0 || new Set(selectedRecordIds).size !== selectedRecordIds.length) {
        throw new Error('Review and select distinct Capture records before approval.');
      }
      if (!globalThis.navigator?.locks) throw new Error('Web Locks are required for safe Capture approval.');
      await navigator.locks.request('hba-capture-offline-v1-queue', { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('A Capture queue processor is already running.');
        const fresh = await reviewFirstSync();
        const selected = selectedRecordIds.map((id) => {
          const previous = lastReview!.records.find((item) => item.record.recordId === id);
          const current = fresh.records.find((item) => item.record.recordId === id);
          if (!previous || !current || previous.status !== 'READY' || current.status !== 'READY' ||
              JSON.stringify(previous.record) !== JSON.stringify(current.record)) {
            throw new Error('Capture review or access changed; review records again.');
          }
          return current.record;
        });
        await queueCaptureFirstSync(selected);
        lastReview = undefined;
      });
    },
    resolveConflict: async (recordId, choice, confirmed) => {
      if (!confirmed) throw new Error('Conflict resolution requires explicit confirmation.');
      if (!globalThis.navigator?.locks) throw new Error('Web Locks are required for safe Capture conflict resolution.');
      await navigator.locks.request('hba-capture-offline-v1-queue', { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('A Capture queue processor is already running.');
        const record = (await listCaptureRecordsIndexedDb()).find((item) => item.recordId === recordId);
        if (!record?.cloudConflict || record.organisationId !== organisationId) {
          throw new Error('Capture conflict not found.');
        }
        const snapshot = await getDocFromServer(doc(firestore, 'organisations', organisationId, 'captures', recordId));
        if (!snapshot.exists()) throw new Error('Cloud Capture record is unavailable.');
        const cloud = parseCaptureCloudRecord(snapshot.data(), snapshot.id, organisationId);
        await prepareCaptureConflictResolution(record, cloud, choice);
      });
    },
    subscribeProperty: ({ propertyId, indexedDb, onApplied, onError }) => {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(propertyId)) throw new Error('Invalid Capture property ID.');
      const ref = query(collection(firestore, 'organisations', organisationId, 'captures'), where('propertyId', '==', propertyId));
      let active = true;
      let pending = Promise.resolve();
      const unsubscribe = onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        pending = pending.then(async () => {
          if (!active) return;
          const records = snapshot.docs.map((item) => parseCaptureCloudRecord(item.data(), item.id, organisationId));
          await reconcileCaptureCloudRecords(records, indexedDb);
          if (active) onApplied();
        }).catch((error: unknown) => {
          if (active) onError(error instanceof Error ? error : new Error(String(error)));
        });
      }, (error) => { if (active) onError(error); });
      const stop = () => {
        active = false;
        unsubscribe();
        subscriptions.delete(stop);
      };
      subscriptions.add(stop);
      return stop;
    },
    process: async (selectedRecordIds) => {
      if (!globalThis.navigator?.locks) throw new Error('Web Locks are required for safe Capture queue processing.');
      const selected = selectedRecordIds ? new Set(selectedRecordIds) : null;
      return navigator.locks.request('hba-capture-offline-v1-queue', { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('A Capture queue processor is already running.');
        const result: { processed: number; failed: number; conflicts: CaptureSyncConflict[] } = {
          processed: 0, failed: 0, conflicts: [],
        };
        const queue = await listCaptureQueue();
        const blocked = new Set(queue.filter((item) => item.failureKind === 'CONFLICT').map((item) => item.recordId));
        for (const queued of queue) {
          if (selected && !selected.has(queued.recordId)) continue;
          if (queued.failureKind === 'CONFLICT') {
            result.failed++;
            continue;
          }
          if (blocked.has(queued.recordId)) continue;
          const operation = await beginCaptureQueueOperation(queued.operationId);
          if (!operation) continue;
          try {
            await uploadCaptureOperation(firestore, uid, organisationId, operation);
            await acknowledgeCaptureQueueOperation(operation);
            result.processed++;
          } catch (error) {
            const conflict = error instanceof CaptureUploadConflict;
            await failCaptureQueueOperation(
              operation, error instanceof Error ? error.message : String(error),
              conflict ? 'CONFLICT' : 'ERROR'
            );
            if (conflict && error.remote && operation.recordSnapshot) {
              result.conflicts.push({ recordId: operation.recordId, local: operation.recordSnapshot, remote: error.remote });
            }
            blocked.add(operation.recordId);
            result.failed++;
          }
        }
        return result;
      });
    },
  };
}

function parseCaptureCloudRecord(data: DocumentData, recordId: string, organisationId: string): CaptureRecord {
  if (data.recordId !== recordId || data.organisationId !== organisationId ||
      !Number.isSafeInteger(data.revision) || data.revision < 1 ||
      !data.captureMetadata || typeof data.captureMetadata !== 'object' || Array.isArray(data.captureMetadata) ||
      (data.tombstone !== undefined && typeof data.tombstone !== 'boolean') ||
      (data.syncOperationId !== undefined && typeof data.syncOperationId !== 'string')) {
    throw new Error('Invalid cloud Capture identity, metadata or revision.');
  }
  const record = {
    recordId: data.recordId,
    organisationId: data.organisationId,
    ...(typeof data.projectId === 'string' ? { projectId: data.projectId } : {}),
    ...(typeof data.propertyId === 'string' ? { propertyId: data.propertyId } : {}),
    recordType: data.recordType,
    title: data.title,
    description: typeof data.description === 'string' ? data.description : undefined,
    latitude: typeof data.latitude === 'number' ? data.latitude : undefined,
    longitude: typeof data.longitude === 'number' ? data.longitude : undefined,
    altitude: typeof data.altitude === 'number' ? data.altitude : undefined,
    horizontalAccuracy: typeof data.horizontalAccuracy === 'number' ? data.horizontalAccuracy : undefined,
    timestamp: data.timestamp,
    media: data.media,
    tags: data.tags,
    relatedEntities: data.relatedEntities,
    sourceDevice: typeof data.sourceDevice === 'string' ? data.sourceDevice : undefined,
    collectionMethod: data.collectionMethod,
    verificationStatus: data.verificationStatus,
    syncStatus: 'SYNCED',
    coordinateReferenceSystem: data.coordinateReferenceSystem,
    captureMetadata: { ...data.captureMetadata, revision: data.revision },
    schemaVersion: data.schemaVersion,
    cloudTombstone: data.tombstone === true,
    ...(typeof data.syncOperationId === 'string' ? { cloudOperationId: data.syncOperationId } : {}),
  } as CaptureRecord;
  const validation = validateCaptureRecord(record);
  if (!validation.valid) throw new Error(`Invalid cloud Capture record: ${validation.errors.join(' ')}`);
  return record;
}

export async function reconcileCaptureEmulatorConflicts(
  conflicts: CaptureSyncConflict[],
  organisationId: string,
  propertyId: string
): Promise<void> {
  const records = conflicts.map((conflict) => {
    const record = parseCaptureCloudRecord(conflict.remote, conflict.recordId, organisationId);
    if (record.propertyId !== propertyId) throw new Error('Conflict is outside the authorized property.');
    return record;
  });
  if (records.length) await reconcileCaptureCloudRecords(records);
}

export function subscribeCaptureCloud(
  onRecords: (records: CaptureRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  const configuration = getCaptureSyncConfiguration();
  if (!configuration.enabled) return () => {};
  ensureEmulator(configuration);
  const user = auth.currentUser;
  if (!user) return () => {};
  const ref = collection(db, 'organisations', configuration.organisationId!, 'captures');
  const unsubscribe: Unsubscribe = onSnapshot(ref, (snapshot) => {
    try {
      const records = snapshot.docs.map((item) => parseCaptureCloudRecord(item.data(), item.id, configuration.organisationId!));
      onRecords(records);
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  }, (error) => onError(error instanceof Error ? error : new Error(String(error))));
  return unsubscribe;
}
