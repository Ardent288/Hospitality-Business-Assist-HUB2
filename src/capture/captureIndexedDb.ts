import type {
  CaptureLookupPreset,
  CaptureMediaReference,
  CaptureProject,
  CaptureProperty,
  CaptureRecord,
} from './captureTypes';

const DB_NAME = 'hba-capture-offline-v1';
const DB_VERSION = 4;

export type CaptureQueueOperationType = 'CREATE' | 'UPDATE' | 'DELETE';
export type CaptureQueueStatus = 'QUEUED' | 'SYNCING' | 'FAILED';

export interface CaptureQueueOperation {
  operationId: string;
  recordId: string;
  operationType: CaptureQueueOperationType;
  localRevision: number;
  queuedAt: string;
  attemptCount: number;
  lastError?: string;
  status: CaptureQueueStatus;
  failureKind?: 'CONFLICT' | 'ERROR';
  claimId?: string;
  resolution?: 'KEEP_LOCAL';
  firstSyncApproved?: true;
  recordSnapshot?: CaptureRecord;
}

export interface CaptureConflictBackup {
  backupId: string;
  recordId: string;
  savedAt: string;
  conflict: CaptureRecord;
  operations: CaptureQueueOperation[];
}

export interface StoredCaptureMedia {
  mediaId: string;
  recordId: string;
  reference: CaptureMediaReference;
  blob: Blob;
}

export async function saveCaptureOfflineDraft(record: CaptureRecord, ownerUid: string, creating: boolean): Promise<void> {
  if (!ownerUid || record.syncStatus !== 'LOCAL' || record.captureMetadata.localOwnerUid !== ownerUid ||
      record.cloudConflict || record.cloudOperationId || record.cloudTombstone ||
      typeof record.captureMetadata.revision === 'number') {
    throw new Error('Only locally owned, unlinked drafts can be saved offline.');
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue'], 'readwrite');
      const store = tx.objectStore('records');
      const queue = tx.objectStore('syncQueue').getAll();
      const existing = store.get(record.recordId);
      existing.onsuccess = () => {
        const current = existing.result as CaptureRecord | undefined;
        const pending = queue.result as CaptureQueueOperation[];
        if (pending.some((operation) => operation.recordId === record.recordId) ||
            (creating ? Boolean(current) : !current || current.syncStatus !== 'LOCAL' ||
              current.captureMetadata.localOwnerUid !== ownerUid || current.organisationId !== record.organisationId ||
              current.propertyId !== record.propertyId || current.cloudConflict ||
              current.cloudOperationId || current.cloudTombstone ||
              typeof current.captureMetadata.revision === 'number')) {
          tx.abort();
          return;
        }
        store.put(record);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Draft changed or was queued; reconnect to review it.'));
    });
  } finally {
    db.close();
  }
}

export async function persistCaptureChange(
  record: CaptureRecord,
  operationType: CaptureQueueOperationType,
  operation?: CaptureQueueOperation
): Promise<void> {
  if (operation && (operation.recordId !== record.recordId || operation.operationType !== operationType)) {
    throw new Error('Queue operation does not match the Capture change.');
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue', 'media'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Capture change transaction aborted.'));
      try {
        if (operationType === 'DELETE') {
          tx.objectStore('records').delete(record.recordId);
          if (!operation) {
            for (const media of record.media) tx.objectStore('media').delete(media.mediaId);
          }
        } else {
          tx.objectStore('records').put(record);
        }
        if (operation) tx.objectStore('syncQueue').add(operation);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function reconcileCaptureCloudRecords(cloudRecords: CaptureRecord[], factory?: IDBFactory): Promise<void> {
  const ids = new Set<string>();
  for (const record of cloudRecords) {
    const revision = record.captureMetadata.revision;
    if (ids.has(record.recordId) || record.syncStatus !== 'SYNCED' ||
        typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
      throw new Error('Invalid or duplicate cloud Capture record.');
    }
    ids.add(record.recordId);
  }
  const db = await openDatabase(factory);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue'], 'readwrite');
      const records = tx.objectStore('records');
      const queueRequest = tx.objectStore('syncQueue').getAll();
      const recordRequest = records.getAll();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Capture reconciliation transaction aborted.'));
      recordRequest.onsuccess = () => {
        try {
          const queue = queueRequest.result as CaptureQueueOperation[];
          const queueStore = tx.objectStore('syncQueue');
          const existing = new Map((recordRequest.result as CaptureRecord[]).map((item) => [item.recordId, item]));
          for (const cloud of cloudRecords) {
            const local = existing.get(cloud.recordId);
            const pending = queue.filter((item) => item.recordId === cloud.recordId);
            if (pending.some((item) => item.operationId === cloud.cloudOperationId)) continue;
            if (pending.length > 0) {
              const baseRevision = Math.min(...pending.map((item) => item.localRevision));
              const isCreateCollision = pending.some((item) => item.operationType === 'CREATE');
              if (!isCreateCollision && (cloud.captureMetadata.revision as number) <= baseRevision) continue;
              const localSnapshot = local?.cloudConflict?.local ?? local ?? pending[0].recordSnapshot;
              if (!localSnapshot || localSnapshot.organisationId !== cloud.organisationId) continue;
              const previousRemote = local?.cloudConflict?.remote;
              if (previousRemote && typeof previousRemote.captureMetadata.revision === 'number' &&
                  previousRemote.captureMetadata.revision > (cloud.captureMetadata.revision as number)) continue;
              records.put({
                ...localSnapshot,
                syncStatus: 'CONFLICT',
                cloudTombstone: false,
                cloudConflict: { local: localSnapshot, remote: cloud },
              });
              for (const item of pending) {
                queueStore.put({ ...item, status: 'FAILED', failureKind: 'CONFLICT',
                  lastError: 'Cloud revision conflicts with pending local changes.' });
              }
              continue;
            }
            if (local) {
              const localRevision = local.captureMetadata.revision;
              const cloudRevision = cloud.captureMetadata.revision as number;
              if (local.organisationId !== cloud.organisationId || local.syncStatus !== 'SYNCED' ||
                  (local.cloudTombstone && !cloud.cloudTombstone) ||
                  typeof localRevision !== 'number' || !Number.isSafeInteger(localRevision) ||
                  localRevision < 1 || cloudRevision <= localRevision) continue;
            }
            records.put(cloud);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

function openDatabase(factory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const databaseFactory = factory ?? (typeof indexedDB === 'undefined' ? undefined : indexedDB);
    if (!databaseFactory) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = databaseFactory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'recordId' });
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'mediaId' });
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('properties')) db.createObjectStore('properties', { keyPath: 'propertyId' });
      if (!db.objectStoreNames.contains('presets')) db.createObjectStore('presets', { keyPath: 'presetId' });
      if (!db.objectStoreNames.contains('syncQueue')) db.createObjectStore('syncQueue', { keyPath: 'operationId' });
      if (!db.objectStoreNames.contains('conflictBackups')) db.createObjectStore('conflictBackups', { keyPath: 'backupId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open IndexedDB.'));
  });
}

function transaction<T>(
  db: IDBDatabase,
  storeName: 'records' | 'media' | 'projects' | 'properties' | 'presets' | 'syncQueue' | 'conflictBackups',
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error ?? new Error(`IndexedDB ${storeName} transaction failed.`));
    transaction.onabort = () => reject(transaction.error ?? new Error(`IndexedDB ${storeName} transaction aborted.`));
  });
}

export async function putCaptureRecord(record: CaptureRecord): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'records', 'readwrite', (store) => store.put(record));
  db.close();
}

export async function deleteCaptureRecord(recordId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'records', 'readwrite', (store) => store.delete(recordId));
  db.close();
}

export async function listCaptureRecordsIndexedDb(includeTombstones = false, factory?: IDBFactory): Promise<CaptureRecord[]> {
  const db = await openDatabase(factory);
  const records = await transaction<CaptureRecord[]>(db, 'records', 'readonly', (store) => store.getAll());
  db.close();
  return includeTombstones ? records : records.filter((record) => !record.cloudTombstone);
}

export async function putCaptureMedia(media: StoredCaptureMedia): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'media', 'readwrite', (store) => store.put(media));
  db.close();
}

export async function getCaptureMedia(mediaId: string): Promise<StoredCaptureMedia | undefined> {
  const db = await openDatabase();
  const media = await transaction<StoredCaptureMedia | undefined>(db, 'media', 'readonly', (store) => store.get(mediaId));
  db.close();
  return media;
}

export async function listCaptureMedia(): Promise<StoredCaptureMedia[]> {
  const db = await openDatabase();
  const media = await transaction<StoredCaptureMedia[]>(db, 'media', 'readonly', (store) => store.getAll());
  db.close();
  return media;
}

export async function deleteCaptureMedia(mediaId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'media', 'readwrite', (store) => store.delete(mediaId));
  db.close();
}

export async function putCaptureProject(project: CaptureProject): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'projects', 'readwrite', (store) => store.put(project));
  db.close();
}

export async function deleteCaptureProject(projectId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'projects', 'readwrite', (store) => store.delete(projectId));
  db.close();
}

export async function listCaptureProjects(): Promise<CaptureProject[]> {
  const db = await openDatabase();
  const projects = await transaction<CaptureProject[]>(db, 'projects', 'readonly', (store) => store.getAll());
  db.close();
  return projects;
}

export async function putCaptureProperty(property: CaptureProperty): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'properties', 'readwrite', (store) => store.put(property));
  db.close();
}

export async function deleteCaptureProperty(propertyId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'properties', 'readwrite', (store) => store.delete(propertyId));
  db.close();
}

export async function listCaptureProperties(): Promise<CaptureProperty[]> {
  const db = await openDatabase();
  const properties = await transaction<CaptureProperty[]>(db, 'properties', 'readonly', (store) => store.getAll());
  db.close();
  return properties;
}

export async function putCapturePreset(preset: CaptureLookupPreset): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'presets', 'readwrite', (store) => store.put(preset));
  db.close();
}

export async function deleteCapturePreset(presetId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'presets', 'readwrite', (store) => store.delete(presetId));
  db.close();
}

export async function listCapturePresets(): Promise<CaptureLookupPreset[]> {
  const db = await openDatabase();
  const presets = await transaction<CaptureLookupPreset[]>(db, 'presets', 'readonly', (store) => store.getAll());
  db.close();
  return presets;
}

export async function estimateCaptureStorage(): Promise<{ usage: number; quota: number | null }> {
  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? null };
  }
  return { usage: 0, quota: null };
}

export async function putCaptureQueueOperation(operation: CaptureQueueOperation): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'syncQueue', 'readwrite', (store) => store.put(operation));
  db.close();
}

export async function listCaptureQueue(): Promise<CaptureQueueOperation[]> {
  const db = await openDatabase();
  const operations = await transaction<CaptureQueueOperation[]>(db, 'syncQueue', 'readonly', (store) => store.getAll());
  db.close();
  return operations.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
}

export async function queueCaptureFirstSync(recordsToApprove: CaptureRecord[]): Promise<void> {
  const ids = new Set(recordsToApprove.map((record) => record.recordId));
  if (ids.size !== recordsToApprove.length || recordsToApprove.length === 0) {
    throw new Error('Select one or more distinct Capture records.');
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue'], 'readwrite');
      const records = tx.objectStore('records');
      const queue = tx.objectStore('syncQueue');
      const queueRequest = queue.getAll();
      const recordsRequest = records.getAll();
      recordsRequest.onsuccess = () => {
        try {
          const current = new Map((recordsRequest.result as CaptureRecord[]).map((record) => [record.recordId, record]));
          const queued = new Set((queueRequest.result as CaptureQueueOperation[]).map((operation) => operation.recordId));
          for (const reviewed of recordsToApprove) {
            const existing = current.get(reviewed.recordId);
            if (!existing || JSON.stringify(existing) !== JSON.stringify(reviewed) || queued.has(reviewed.recordId) ||
                existing.syncStatus !== 'LOCAL' || existing.cloudConflict || existing.cloudOperationId ||
                existing.cloudTombstone || typeof existing.captureMetadata.revision === 'number') {
              tx.abort();
              return;
            }
            const snapshot: CaptureRecord = { ...existing, syncStatus: 'QUEUED' };
            const operation: CaptureQueueOperation = {
              operationId: crypto.randomUUID(), recordId: snapshot.recordId, operationType: 'CREATE',
              localRevision: 1, queuedAt: new Date().toISOString(), attemptCount: 0,
              status: 'QUEUED', firstSyncApproved: true, recordSnapshot: snapshot,
            };
            records.put(snapshot);
            queue.add(operation);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Capture records changed before approval.'));
    });
  } finally {
    db.close();
  }
}

export async function approveLegacyCaptureCreates(
  reviewed: Array<{ record: CaptureRecord; operation: CaptureQueueOperation }>
): Promise<void> {
  if (!reviewed.length || new Set(reviewed.map(({ record }) => record.recordId)).size !== reviewed.length) {
    throw new Error('Select distinct pending Capture records.');
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue'], 'readwrite');
      const queue = tx.objectStore('syncQueue');
      const recordsRequest = tx.objectStore('records').getAll();
      const queueRequest = queue.getAll();
      queueRequest.onsuccess = () => {
        const records = recordsRequest.result as CaptureRecord[];
        const operations = queueRequest.result as CaptureQueueOperation[];
        for (const item of reviewed) {
          const record = records.find((candidate) => candidate.recordId === item.record.recordId);
          const pending = operations.filter((candidate) => candidate.recordId === item.record.recordId);
          const operation = pending[0];
          if (!record || JSON.stringify(record) !== JSON.stringify(item.record) ||
              pending.length !== 1 || JSON.stringify(operation) !== JSON.stringify(item.operation) ||
              operation.operationType !== 'CREATE' || operation.firstSyncApproved ||
              operation.failureKind === 'CONFLICT' || record.syncStatus !== 'QUEUED' ||
              record.cloudConflict || record.cloudOperationId || record.cloudTombstone ||
              typeof record.captureMetadata.revision === 'number' ||
              JSON.stringify(operation.recordSnapshot) !== JSON.stringify(record)) {
            tx.abort();
            return;
          }
          queue.put({ ...operation, firstSyncApproved: true });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Pending records changed; review them again.'));
    });
  } finally {
    db.close();
  }
}

export async function listCaptureConflictBackups(): Promise<CaptureConflictBackup[]> {
  const db = await openDatabase();
  try {
    return await transaction<CaptureConflictBackup[]>(db, 'conflictBackups', 'readonly', (store) => store.getAll());
  } finally {
    db.close();
  }
}

export async function prepareCaptureConflictResolution(
  expected: CaptureRecord,
  cloud: CaptureRecord,
  choice: 'KEEP_LOCAL' | 'KEEP_CLOUD'
): Promise<void> {
  const remoteRevision = cloud.captureMetadata.revision;
  if (!expected.cloudConflict || expected.syncStatus !== 'CONFLICT' ||
      cloud.syncStatus !== 'SYNCED' || cloud.recordId !== expected.recordId ||
      cloud.organisationId !== expected.organisationId ||
      !Number.isSafeInteger(remoteRevision) || typeof remoteRevision !== 'number' || remoteRevision < 1 ||
      expected.cloudConflict.remote.captureMetadata.revision !== remoteRevision ||
      (choice === 'KEEP_LOCAL' && cloud.cloudTombstone)) {
    throw new Error('Conflict or cloud revision changed; review it again.');
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue', 'conflictBackups'], 'readwrite');
      const records = tx.objectStore('records');
      const queue = tx.objectStore('syncQueue');
      const queueRequest = queue.getAll();
      const recordRequest = records.get(expected.recordId);
      recordRequest.onsuccess = () => {
        try {
          const current: CaptureRecord | undefined = recordRequest.result;
          const operations = (queueRequest.result as CaptureQueueOperation[]).filter((item) => item.recordId === expected.recordId);
          if (!current || JSON.stringify(current) !== JSON.stringify(expected) ||
              operations.some((item) => item.status === 'SYNCING')) {
            tx.abort();
            return;
          }
          tx.objectStore('conflictBackups').add({
            backupId: crypto.randomUUID(), recordId: expected.recordId,
            savedAt: new Date().toISOString(), conflict: current, operations,
          } satisfies CaptureConflictBackup);
          for (const operation of operations) queue.delete(operation.operationId);
          if (choice === 'KEEP_CLOUD') {
            records.put(cloud);
          } else {
            const local: CaptureRecord = {
              ...expected.cloudConflict!.local,
              syncStatus: 'CONFLICT',
              cloudConflict: { local: expected.cloudConflict!.local, remote: cloud },
            };
            const operation: CaptureQueueOperation = {
              operationId: crypto.randomUUID(), recordId: local.recordId, operationType: 'UPDATE',
              localRevision: remoteRevision, queuedAt: new Date().toISOString(), attemptCount: 0,
              status: 'QUEUED', resolution: 'KEEP_LOCAL', recordSnapshot: local,
            };
            records.put(local);
            queue.add(operation);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Conflict changed before it could be resolved.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteCaptureQueueOperation(operationId: string): Promise<void> {
  const db = await openDatabase();
  await transaction(db, 'syncQueue', 'readwrite', (store) => store.delete(operationId));
  db.close();
}

export async function beginCaptureQueueOperation(operationId: string): Promise<CaptureQueueOperation | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('syncQueue', 'readwrite');
      const store = tx.objectStore('syncQueue');
      const request = store.get(operationId);
      let claimed: CaptureQueueOperation | undefined;
      request.onsuccess = () => {
        const current: CaptureQueueOperation | undefined = request.result;
        if (!current || current.failureKind === 'CONFLICT') return;
        claimed = { ...current, status: 'SYNCING', attemptCount: current.attemptCount + 1, claimId: crypto.randomUUID() };
        delete claimed.lastError;
        delete claimed.failureKind;
        store.put(claimed);
      };
      tx.oncomplete = () => resolve(claimed);
      tx.onabort = () => reject(tx.error ?? new Error('Unable to claim Capture queue operation.'));
    });
  } finally {
    db.close();
  }
}

export async function failCaptureQueueOperation(
  operation: CaptureQueueOperation, message: string, kind: 'CONFLICT' | 'ERROR'
): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('syncQueue', 'readwrite');
      const store = tx.objectStore('syncQueue');
      const request = store.get(operation.operationId);
      request.onsuccess = () => {
        const current: CaptureQueueOperation | undefined = request.result;
        if (!current || current.claimId !== operation.claimId || current.failureKind === 'CONFLICT') {
          tx.abort();
          return;
        }
        store.put({ ...current, status: 'FAILED', lastError: message, failureKind: kind });
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Unable to persist Capture queue failure.'));
    });
  } finally {
    db.close();
  }
}

export async function acknowledgeCaptureQueueOperation(operation: CaptureQueueOperation): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['records', 'syncQueue'], 'readwrite');
      const queue = tx.objectStore('syncQueue');
      const records = tx.objectStore('records');
      const queueRequest = queue.getAll();
      const recordRequest = records.get(operation.recordId);
      recordRequest.onsuccess = () => {
        try {
          const all = queueRequest.result as CaptureQueueOperation[];
          const current = all.find((item) => item.operationId === operation.operationId);
          if (!current || current.claimId !== operation.claimId || current.failureKind === 'CONFLICT') {
            tx.abort();
            return;
          }
          const local: CaptureRecord | undefined = recordRequest.result;
          const hasLaterChange = all.some((item) => item.recordId === operation.recordId && item.operationId !== operation.operationId);
          if (operation.operationType !== 'DELETE' && !hasLaterChange &&
              (!local || !operation.recordSnapshot || JSON.stringify(local) !== JSON.stringify(operation.recordSnapshot))) {
            tx.abort();
            return;
          }
          if (operation.operationType !== 'DELETE' && local && !hasLaterChange) {
            const { cloudConflict, ...resolvedLocal } = local;
            records.put({
              ...(operation.resolution === 'KEEP_LOCAL' ? resolvedLocal : local), syncStatus: 'SYNCED',
              captureMetadata: {
                ...local.captureMetadata,
                revision: operation.operationType === 'CREATE' ? 1 : operation.localRevision + 1,
              },
            });
          }
          queue.delete(operation.operationId);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Unable to acknowledge Capture queue operation.'));
    });
  } finally {
    db.close();
  }
}
