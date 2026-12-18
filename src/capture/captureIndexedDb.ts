import type { CaptureMediaReference, CaptureProject, CaptureRecord } from './captureTypes';

const DB_NAME = 'hba-capture-offline-v1';
const DB_VERSION = 1;

export interface StoredCaptureMedia {
  mediaId: string;
  recordId: string;
  reference: CaptureMediaReference;
  blob: Blob;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'recordId' });
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'mediaId' });
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'projectId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open IndexedDB.'));
  });
}

function transaction<T>(
  db: IDBDatabase,
  storeName: 'records' | 'media' | 'projects',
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

export async function listCaptureRecordsIndexedDb(): Promise<CaptureRecord[]> {
  const db = await openDatabase();
  const records = await transaction<CaptureRecord[]>(db, 'records', 'readonly', (store) => store.getAll());
  db.close();
  return records;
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

export async function listCaptureProjects(): Promise<CaptureProject[]> {
  const db = await openDatabase();
  const projects = await transaction<CaptureProject[]>(db, 'projects', 'readonly', (store) => store.getAll());
  db.close();
  return projects;
}

export async function estimateCaptureStorage(): Promise<{ usage: number; quota: number | null }> {
  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? null };
  }
  return { usage: 0, quota: null };
}
