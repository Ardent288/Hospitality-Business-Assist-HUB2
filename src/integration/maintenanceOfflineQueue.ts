/**
 * Stage 8B Phase 7 — Separate IndexedDB Offline Maintenance Event Queue.
 *
 * Uses a dedicated IndexedDB database (`hba-maintenance-events-offline-v1`)
 * that is 100% isolated from HBA Capture's offline database (`hba-capture-offline-v1`).
 * NEVER opens, reads, writes, or modifies `hba-capture-offline-v1`.
 *
 * Delegates queueing, deterministic ordering, and server-receipt state transitions
 * directly to `@hba/integration-contract@1.0.0`:
 *   - `validateFieldEvent`
 *   - `enqueueOfflineFieldEvent`
 *   - `sortOfflineQueueDeterministically`
 *   - `applyServerReceiptToQueueItem`
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Events are NEVER marked `SYNCHRONISED` without an explicit receiving-service
 *   `FieldEventReceipt` (`ACCEPTED` or `DUPLICATE_ALREADY_PROCESSED`).
 * - Duplicate `idempotencyKey` entries are ignored idempotently without double-queueing.
 * - Conflicts (`CONFLICT_MANAGER_REVIEW_REQUIRED`) preserve the full event payload
 *   in the local `conflicts` store for manager review — never silently overwritten.
 * - Live synchronisation to Maintenance Studio remains DISABLED (`liveIntegrationEnabled: false`).
 */

import {
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  applyServerReceiptToQueueItem,
  enqueueOfflineFieldEvent,
  sortOfflineQueueDeterministically,
  validateFieldEvent,
  type CanonicalFieldEvent,
  type FieldEventReceipt,
  type HbaIntegrationErrorCode,
  type ManagerConflictReviewItem,
  type OfflineQueueItem,
  type ValidationIssue,
} from '@hba/integration-contract';
import { resolveHubContractPropertyMapping } from './contractIdentifiers';

export const MAINTENANCE_OFFLINE_DB_NAME = 'hba-maintenance-events-offline-v1' as const;
export const MAINTENANCE_OFFLINE_DB_VERSION = 1 as const;
export const MAINTENANCE_EVENT_QUEUE_STORE = 'eventQueue' as const;
export const MAINTENANCE_CONFLICT_STORE = 'conflicts' as const;

export interface MaintenanceOfflineQueueOptions {
  /** Optional IDBFactory injection for deterministic Node/Vitest tests with `fake-indexeddb`. */
  idb?: IDBFactory;
}

export interface EnqueueOfflineResult {
  queued: boolean;
  duplicate: boolean;
  item?: OfflineQueueItem;
  queueLength: number;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export interface ApplyReceiptStoreResult {
  found: boolean;
  updatedItem?: OfflineQueueItem;
  conflictStored: boolean;
}

export interface DisabledSyncGateResult {
  synced: false;
  liveIntegrationEnabled: false;
  errorCode: typeof HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED;
  reason: string;
  pendingCount: number;
}

function getIndexedDbFactory(options?: MaintenanceOfflineQueueOptions): IDBFactory {
  const factory = options?.idb ?? globalThis.indexedDB;
  if (!factory) {
    throw new Error('IndexedDB is unavailable in the current runtime environment.');
  }
  return factory;
}

function openMaintenanceOfflineDb(
  options?: MaintenanceOfflineQueueOptions
): Promise<IDBDatabase> {
  const factory = getIndexedDbFactory(options);
  return new Promise((resolve, reject) => {
    const request = factory.open(MAINTENANCE_OFFLINE_DB_NAME, MAINTENANCE_OFFLINE_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MAINTENANCE_EVENT_QUEUE_STORE)) {
        const queueStore = db.createObjectStore(MAINTENANCE_EVENT_QUEUE_STORE, {
          keyPath: 'queueId',
        });
        queueStore.createIndex('by_idempotencyKey', 'event.idempotencyKey', { unique: true });
        queueStore.createIndex('by_propertyId', 'event.propertyId', { unique: false });
        queueStore.createIndex('by_syncStatus', 'syncStatus', { unique: false });
      }
      if (!db.objectStoreNames.contains(MAINTENANCE_CONFLICT_STORE)) {
        const conflictStore = db.createObjectStore(MAINTENANCE_CONFLICT_STORE, {
          keyPath: 'conflictId',
        });
        conflictStore.createIndex('by_workOrderId', 'workOrderId', { unique: false });
        conflictStore.createIndex('by_propertyId', 'propertyId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open maintenance offline IndexedDB.'));
  });
}

function readAllFromStore<T>(store: IDBObjectStore): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('Failed to read IndexedDB object store.'));
  });
}

function getByKey<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read key from IndexedDB.'));
  });
}

function putInStore<T>(store: IDBObjectStore, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to persist IndexedDB record.'));
  });
}

function awaitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

const SENSITIVE_CREDENTIAL_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\b(?:AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|sk-[0-9A-Za-z_-]{16,})\b|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password)\s*[:=]\s*[^\s,;}"']+/i;

/**
 * Checks whether a serialized event payload contains sensitive credential or token patterns
 * that MUST NEVER be persisted in browser IndexedDB.
 */
export function containsSensitiveCredentialMaterial(value: unknown): boolean {
  try {
    return SENSITIVE_CREDENTIAL_PATTERN.test(JSON.stringify(value));
  } catch {
    return true;
  }
}

/**
 * Validates and durably enqueues a canonical `CanonicalFieldEvent` into the
 * separate `hba-maintenance-events-offline-v1` IndexedDB database.
 *
 * Uses `@hba/integration-contract`'s `enqueueOfflineFieldEvent` for idempotency-key
 * deduplication and initial `QUEUED_LOCAL` state (`serverReceivedTimestamp: null`).
 */
export async function enqueueMaintenanceEventOffline(
  event: CanonicalFieldEvent,
  options?: MaintenanceOfflineQueueOptions
): Promise<EnqueueOfflineResult> {
  const validation = validateFieldEvent(event);
  if (!validation.valid || !validation.value) {
    return {
      queued: false,
      duplicate: false,
      queueLength: 0,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  // Enforce canonical client/organisation/property scope integrity
  const mappingLookup = resolveHubContractPropertyMapping(validation.value.propertyId);
  if (!mappingLookup.found || !mappingLookup.mapping) {
    const code = mappingLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING;
    return {
      queued: false,
      duplicate: false,
      queueLength: 0,
      errorCode: code,
      issues: [{ field: 'propertyId', code, message: mappingLookup.reason }],
    };
  }
  if (
    validation.value.organisationId !== mappingLookup.mapping.organisationId ||
    validation.value.clientId !== mappingLookup.mapping.clientId
  ) {
    const code = HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION;
    return {
      queued: false,
      duplicate: false,
      queueLength: 0,
      errorCode: code,
      issues: [
        {
          field: 'clientId',
          code,
          message: `Event client "${validation.value.clientId}" / org "${validation.value.organisationId}" does not match canonical owner "${mappingLookup.mapping.clientId}" for property "${validation.value.propertyId}".`,
        },
      ],
    };
  }

  // Refuse persisting sensitive credentials/tokens in browser IndexedDB
  if (containsSensitiveCredentialMaterial(validation.value)) {
    const code = HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE;
    return {
      queued: false,
      duplicate: false,
      queueLength: 0,
      errorCode: code,
      issues: [
        {
          field: 'event',
          code,
          message: 'Sensitive credentials or tokens must never be stored in the offline IndexedDB queue.',
        },
      ],
    };
  }

  const db = await openMaintenanceOfflineDb(options);
  try {
    const tx = db.transaction([MAINTENANCE_EVENT_QUEUE_STORE], 'readwrite');
    const store = tx.objectStore(MAINTENANCE_EVENT_QUEUE_STORE);
    const existing = await readAllFromStore<OfflineQueueItem>(store);

    const existingDuplicate = existing.find(
      (item) => item.event.idempotencyKey === validation.value!.idempotencyKey
    );
    if (existingDuplicate) {
      await awaitTx(tx);
      return {
        queued: false,
        duplicate: true,
        item: existingDuplicate,
        queueLength: existing.length,
        issues: [],
      };
    }

    const updatedQueue = enqueueOfflineFieldEvent(existing, validation.value);
    const createdItem = updatedQueue[updatedQueue.length - 1];
    await putInStore(store, createdItem);
    await awaitTx(tx);

    return {
      queued: true,
      duplicate: false,
      item: createdItem,
      queueLength: updatedQueue.length,
      issues: [],
    };
  } finally {
    db.close();
  }
}

/**
 * Lists all queued maintenance field events in deterministic replay order
 * (`offlineSequenceNumber`, then `clientTimestamp`, then `eventId`).
 */
export async function listMaintenanceEventQueue(
  options?: MaintenanceOfflineQueueOptions & { propertyId?: string }
): Promise<OfflineQueueItem[]> {
  const db = await openMaintenanceOfflineDb(options);
  try {
    const tx = db.transaction([MAINTENANCE_EVENT_QUEUE_STORE], 'readonly');
    const store = tx.objectStore(MAINTENANCE_EVENT_QUEUE_STORE);
    const items = await readAllFromStore<OfflineQueueItem>(store);
    await awaitTx(tx);

    const filtered = options?.propertyId
      ? items.filter((item) => item.event.propertyId === options.propertyId)
      : items;
    return sortOfflineQueueDeterministically(filtered);
  } finally {
    db.close();
  }
}

/**
 * Applies an explicit receiving-service `FieldEventReceipt` (or `null` on missing
 * confirmation) to a queued item using `@hba/integration-contract`'s
 * `applyServerReceiptToQueueItem`.
 *
 * - Never marks an event `SYNCHRONISED` when `receipt === null`.
 * - Preserves conflicts in the dedicated `conflicts` store for manager review.
 */
export async function recordMaintenanceEventServerReceipt(
  queueId: string,
  receipt: FieldEventReceipt | null,
  attemptTimestamp: string,
  options?: MaintenanceOfflineQueueOptions & {
    retryDelaySeconds?: number;
    conflictDetail?: ManagerConflictReviewItem;
  }
): Promise<ApplyReceiptStoreResult> {
  const db = await openMaintenanceOfflineDb(options);
  try {
    const tx = db.transaction(
      [MAINTENANCE_EVENT_QUEUE_STORE, MAINTENANCE_CONFLICT_STORE],
      'readwrite'
    );
    const queueStore = tx.objectStore(MAINTENANCE_EVENT_QUEUE_STORE);
    const conflictStore = tx.objectStore(MAINTENANCE_CONFLICT_STORE);

    const current = await getByKey<OfflineQueueItem>(queueStore, queueId);
    if (!current) {
      await awaitTx(tx);
      return { found: false, conflictStored: false };
    }

    const updated = applyServerReceiptToQueueItem(
      current,
      receipt,
      attemptTimestamp,
      options?.retryDelaySeconds
    );
    await putInStore(queueStore, updated);

    let conflictStored = false;
    if (receipt?.status === 'CONFLICT_MANAGER_REVIEW_REQUIRED') {
      if (
        options?.conflictDetail &&
        (options.conflictDetail.clientId !== current.event.clientId ||
          options.conflictDetail.propertyId !== current.event.propertyId ||
          options.conflictDetail.workOrderId !== current.event.workOrderId)
      ) {
        throw new Error(
          'Conflict review detail cannot silently change originating clientId, propertyId, or workOrderId.'
        );
      }
      const conflictRecord: ManagerConflictReviewItem = options?.conflictDetail ?? {
        conflictId: `conf-${updated.event.eventId}`,
        eventId: updated.event.eventId,
        workOrderId: updated.event.workOrderId,
        clientId: updated.event.clientId,
        propertyId: updated.event.propertyId,
        expectedVersion: updated.event.expectedWorkOrderVersion,
        actualServerVersion: receipt.newWorkOrderVersion ?? updated.event.expectedWorkOrderVersion,
        actualServerStatus: 'In Progress',
        preservedEvent: {
          ...updated.event,
          serverReceivedTimestamp: receipt.serverReceivedTimestamp,
        },
        detectedAt: receipt.serverReceivedTimestamp,
        reviewStatus: 'Pending Manager Review',
      };
      await putInStore(conflictStore, conflictRecord);
      conflictStored = true;
    }

    await awaitTx(tx);
    return {
      found: true,
      updatedItem: updated,
      conflictStored,
    };
  } finally {
    db.close();
  }
}

/**
 * Lists all locally preserved conflict records awaiting manager review.
 */
export async function listMaintenanceConflictReviews(
  options?: MaintenanceOfflineQueueOptions & { propertyId?: string }
): Promise<ManagerConflictReviewItem[]> {
  const db = await openMaintenanceOfflineDb(options);
  try {
    const tx = db.transaction([MAINTENANCE_CONFLICT_STORE], 'readonly');
    const store = tx.objectStore(MAINTENANCE_CONFLICT_STORE);
    const conflicts = await readAllFromStore<ManagerConflictReviewItem>(store);
    await awaitTx(tx);

    const filtered = options?.propertyId
      ? conflicts.filter((c) => c.propertyId === options.propertyId)
      : conflicts;
    return filtered.sort((a, b) => a.detectedAt.localeCompare(b.detectedAt));
  } finally {
    db.close();
  }
}

/**
 * Disabled live synchronisation gate for the offline maintenance event queue.
 * Live synchronisation MUST remain disabled in Stage 8B — never performs network calls
 * and never marks queued events as `SYNCHRONISED`.
 */
export async function attemptLiveMaintenanceSyncDisabledGate(
  options?: MaintenanceOfflineQueueOptions
): Promise<DisabledSyncGateResult> {
  const queue = await listMaintenanceEventQueue(options);
  const pendingCount = queue.filter((item) => item.syncStatus !== 'SYNCHRONISED').length;

  return {
    synced: false,
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
    reason:
      'Live Maintenance Studio offline synchronisation is disabled in Stage 8B. All queued events remain preserved locally without being marked SYNCHRONISED.',
    pendingCount,
  };
}

/**
 * Clears ONLY the separate `hba-maintenance-events-offline-v1` IndexedDB database
 * (for deterministic test isolation). Never touches `hba-capture-offline-v1`.
 */
export async function clearMaintenanceOfflineQueueForTesting(
  options?: MaintenanceOfflineQueueOptions
): Promise<void> {
  const factory = getIndexedDbFactory(options);
  await new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(MAINTENANCE_OFFLINE_DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to delete maintenance offline IndexedDB.'));
    req.onblocked = () => resolve();
  });
}
