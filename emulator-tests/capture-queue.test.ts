import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { doc, getDoc, setDoc, Timestamp, type DocumentData } from 'firebase/firestore';
import {
  listCaptureConflictBackups, listCaptureQueue, listCaptureRecordsIndexedDb, persistCaptureChange, putCaptureQueueOperation,
  type CaptureQueueOperation,
} from '../src/capture/captureIndexedDb';
import type { CaptureRecord } from '../src/capture/captureTypes';

vi.mock('../src/firebase', () => ({ auth: {}, db: {} }));
const faults = vi.hoisted(() => ({ nextTransactionFails: false }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    runTransaction: (...args: Parameters<typeof actual.runTransaction>) => {
      if (faults.nextTransactionFails) {
        faults.nextTransactionFails = false;
        throw new Error('Synthetic temporary Firestore failure');
      }
      return actual.runTransaction(...args);
    },
  };
});

import { createCaptureEmulatorQueueProcessor } from '../src/capture/captureSyncService';

const uid = 'queue-test-user';
const email = 'queue-synthetic@example.test';
const password = 'synthetic-password-123';
const org = 'queue-test-org';
let environment: RulesTestEnvironment;
let admin: App;
let processor: Awaited<ReturnType<typeof createCaptureEmulatorQueueProcessor>>;

const record: CaptureRecord = {
  recordId: 'queue-record', organisationId: org, propertyId: 'property-a', recordType: 'GENERAL_NOTE',
  title: 'original', timestamp: '2026-01-01T00:00:00.000Z', latitude: -27, longitude: 153,
  horizontalAccuracy: 4, media: [{
    mediaId: 'media-1', recordId: 'queue-record', mediaType: 'PHOTO', filename: 'photo.jpg',
    mimeType: 'image/jpeg', size: 12, checksum: 'synthetic', storageReference: 'local-only',
    captureTimestamp: '2026-01-01T00:00:00.000Z',
  }], tags: [], relatedEntities: [],
  collectionMethod: 'MANUAL', verificationStatus: 'DRAFT', syncStatus: 'QUEUED',
  coordinateReferenceSystem: 'EPSG:4326', captureMetadata: { fixture: true }, schemaVersion: '1.0',
};

function operation(id: string, type: CaptureQueueOperation['operationType'], snapshot = record, revision = 1): CaptureQueueOperation {
  return {
    operationId: id, operationType: type, recordId: snapshot.recordId, recordSnapshot: snapshot,
    localRevision: revision, queuedAt: new Date().toISOString(), attemptCount: 0, status: 'QUEUED',
  };
}

async function grant(active = true) {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'captureAuthorization', uid), {
      uid, firebaseUid: uid, hbaUserId: 'queue-test-hba', organisationId: org, active,
      captureView: true, captureManage: true, capabilities: ['capture.view', 'capture.manage'],
      propertyIds: ['property-a'], assignedProperties: ['property-a'], organisationWideCaptureAccess: false,
      revision: 1, updatedAt: Timestamp.now(), updatedBy: 'test',
      validUntil: Timestamp.fromMillis(Date.now() + 3600000), schemaVersion: 1,
    });
  });
}

async function cloudRecord() {
  let data: DocumentData | undefined;
  await environment.withSecurityRulesDisabled(async (context) => {
    data = (await getDoc(doc(context.firestore(), 'organisations', org, 'captures', record.recordId))).data();
  });
  return data;
}

beforeAll(async () => {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') {
    throw new Error('Queue tests require the isolated demo emulators.');
  }
  environment = await initializeTestEnvironment({
    projectId: 'demo-hba-capture',
    firestore: { host: '127.0.0.1', port: 8187, rules: readFileSync('security/capture.firestore.rules', 'utf8') },
  });
  admin = initializeApp({ projectId: 'demo-hba-capture' }, 'queue-test-admin');
  await getAuth(admin).createUser({ uid, email, password, emailVerified: true });
  let locked = false;
  vi.stubGlobal('navigator', {
    locks: {
      request: async (_name: string, _options: unknown, callback: (lock: object | null) => Promise<unknown>) => {
        if (locked) return callback(null);
        locked = true;
        try { return await callback({}); } finally { locked = false; }
      },
    },
  });
  processor = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
});

beforeEach(async () => {
  faults.nextTransactionFails = false;
  vi.stubGlobal('indexedDB', new IDBFactory());
  await environment.clearFirestore();
  await grant();
});

afterAll(async () => {
  if (processor) await processor.close();
  if (admin) {
    await getAuth(admin).deleteUser(uid);
    await deleteApp(admin);
  }
  if (environment) await environment.cleanup();
  vi.unstubAllGlobals();
});

describe('Capture emulator upload queue', () => {
  it('creates a record and safely retries an interrupted acknowledgement', async () => {
    const create = operation('create-1', 'CREATE');
    await persistCaptureChange(record, 'CREATE', create);
    expect(await processor.process()).toMatchObject({ processed: 1, failed: 0 });
    expect(await cloudRecord()).toMatchObject({
      recordId: record.recordId, revision: 1, captureMetadata: { fixture: true },
      latitude: -27, longitude: 153, horizontalAccuracy: 4, media: record.media,
    });
    expect(await listCaptureRecordsIndexedDb()).toEqual([{
      ...record, syncStatus: 'SYNCED', captureMetadata: { fixture: true, revision: 1 },
    }]);
    await persistCaptureChange(record, 'UPDATE');
    await putCaptureQueueOperation({ ...create, status: 'SYNCING', attemptCount: 1 });
    expect(await processor.process()).toMatchObject({ processed: 1, failed: 0 });
    expect((await cloudRecord())?.revision).toBe(1);
    expect(await listCaptureQueue()).toEqual([]);
  });

  it('revision-checks updates and retains stale changes', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create-2', 'CREATE'));
    expect((await processor.process()).processed).toBe(1);
    const updated = { ...record, title: 'updated' };
    await persistCaptureChange(updated, 'UPDATE', operation('update-2', 'UPDATE', updated));
    expect((await processor.process()).processed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ title: 'updated', revision: 2 });
    const stale = { ...record, title: 'stale' };
    await persistCaptureChange(stale, 'UPDATE', operation('stale-2', 'UPDATE', stale));
    expect((await processor.process()).failed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ title: 'updated', revision: 2 });
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', failureKind: 'CONFLICT' });
    expect(await listCaptureRecordsIndexedDb()).toEqual([stale]);
    expect(await processor.process()).toMatchObject({ processed: 0, failed: 1 });
  });

  it('writes a revision-checked tombstone while retaining the remote record', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create-3', 'CREATE'));
    expect((await processor.process()).processed).toBe(1);
    await persistCaptureChange(record, 'DELETE', operation('delete-3', 'DELETE'));
    expect((await processor.process()).processed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ title: 'original', revision: 2, tombstone: true });
  });

  it('does not replace an existing record or tombstone a newer revision', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create-original', 'CREATE'));
    expect((await processor.process()).processed).toBe(1);
    const conflicting = { ...record, title: 'different create' };
    await persistCaptureChange(conflicting, 'CREATE', operation('create-collision', 'CREATE', conflicting));
    expect((await processor.process()).failed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ title: 'original', revision: 1, tombstone: false });

    vi.stubGlobal('indexedDB', new IDBFactory());
    const updated = { ...record, title: 'new revision' };
    await persistCaptureChange(updated, 'UPDATE', operation('update-before-delete', 'UPDATE', updated));
    expect((await processor.process()).processed).toBe(1);
    await persistCaptureChange(record, 'DELETE', operation('stale-delete', 'DELETE'));
    expect((await processor.process()).failed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ title: 'new revision', revision: 2, tombstone: false });
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', failureKind: 'CONFLICT' });
  });

  it('retains a denied upload and retries after access is restored', async () => {
    await grant(false);
    await persistCaptureChange(record, 'CREATE', operation('create-4', 'CREATE'));
    expect((await processor.process()).failed).toBe(1);
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', attemptCount: 1 });
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    await grant();
    expect((await processor.process()).processed).toBe(1);
    expect((await cloudRecord())?.revision).toBe(1);
  });

  it('retains and retries a temporary upload failure', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create-temporary', 'CREATE'));
    faults.nextTransactionFails = true;
    expect((await processor.process()).failed).toBe(1);
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', attemptCount: 1 });
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    expect((await processor.process()).processed).toBe(1);
    expect(await cloudRecord()).toMatchObject({ revision: 1 });
  });

  it('uploads existing local media references with an undefined optional GPS field', async () => {
    const withMedia = { ...record, media: [{ ...record.media[0], gpsMetadata: undefined }] };
    await persistCaptureChange(withMedia, 'CREATE', operation('create-media', 'CREATE', withMedia));
    expect(await processor.process()).toMatchObject({ processed: 1, failed: 0 });
    expect((await cloudRecord())?.media).toMatchObject([{ filename: 'photo.jpg' }]);
  });

  it('serializes concurrent processors', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create-5', 'CREATE'));
    const second = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
    try {
      const results = await Promise.allSettled([processor.process(), second.process()]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await cloudRecord()).toMatchObject({ revision: 1, syncOperationId: 'create-5' });
      expect(await listCaptureQueue()).toEqual([]);
    } finally {
      await second.close();
    }
  });

  it('requires review and queues only selected unchanged local records', async () => {
    const first = { ...record, recordId: 'review-one', syncStatus: 'LOCAL' as const, media: [] };
    const second = { ...record, recordId: 'review-two', syncStatus: 'LOCAL' as const, media: [] };
    await persistCaptureChange(first, 'CREATE');
    await persistCaptureChange(second, 'CREATE');
    await expect(processor.approveFirstSync([first.recordId])).rejects.toThrow('Review');
    const review = await processor.reviewFirstSync();
    expect(review.localRecordCount).toBe(2);
    expect(review.pendingOperationCount).toBe(0);
    expect(review.records.map((item) => item.status)).toEqual(['READY', 'READY']);
    expect(await listCaptureQueue()).toEqual([]);
    await processor.approveFirstSync([first.recordId]);
    expect(await listCaptureQueue()).toMatchObject([{ recordId: first.recordId, operationType: 'CREATE', firstSyncApproved: true }]);
    expect(await processor.process([first.recordId])).toMatchObject({ processed: 1, failed: 0 });
    expect(await listCaptureRecordsIndexedDb()).toMatchObject([
      { recordId: first.recordId, syncStatus: 'SYNCED' }, { recordId: second.recordId, syncStatus: 'LOCAL' },
    ]);
    await environment.withSecurityRulesDisabled(async (context) => {
      expect((await getDoc(doc(context.firestore(), 'organisations', org, 'captures', first.recordId))).exists()).toBe(true);
      expect((await getDoc(doc(context.firestore(), 'organisations', org, 'captures', second.recordId))).exists()).toBe(false);
    });
  });

  it('rejects first-sync approval if access or local data changes after review', async () => {
    const local = { ...record, syncStatus: 'LOCAL' as const };
    await persistCaptureChange(local, 'CREATE');
    expect((await processor.reviewFirstSync()).records[0].status).toBe('READY');
    await persistCaptureChange({ ...local, title: 'changed after review' }, 'UPDATE');
    await expect(processor.approveFirstSync([local.recordId])).rejects.toThrow('review');
    expect(await listCaptureQueue()).toEqual([]);
    expect((await processor.reviewFirstSync()).records[0].status).toBe('READY');
    await grant(false);
    await expect(processor.approveFirstSync([local.recordId])).rejects.toThrow('review');
    expect(await listCaptureQueue()).toEqual([]);
  });

  it('flags duplicate, pending and wrong-organisation records during review', async () => {
    await persistCaptureChange(record, 'CREATE', operation('remote-fixture', 'CREATE'));
    expect((await processor.process()).processed).toBe(1);
    vi.stubGlobal('indexedDB', new IDBFactory());
    const duplicate = { ...record, syncStatus: 'LOCAL' as const };
    const wrongOrg = { ...duplicate, recordId: 'wrong-org', organisationId: 'other-org' };
    const pending = { ...duplicate, recordId: 'pending', syncStatus: 'QUEUED' as const };
    await persistCaptureChange(duplicate, 'CREATE');
    await persistCaptureChange(wrongOrg, 'CREATE');
    await persistCaptureChange(pending, 'CREATE', operation('pending-op', 'CREATE', pending));
    const review = await processor.reviewFirstSync();
    expect(review.records.map((item) => [item.record.recordId, item.status])).toEqual([
      ['pending', 'PENDING'], ['queue-record', 'DUPLICATE'], ['wrong-org', 'INVALID'],
    ]);
    expect(review.pendingOperationCount).toBe(1);
    await expect(processor.approveFirstSync([duplicate.recordId])).rejects.toThrow('review');
  });

  it('exchanges records and tombstones through two independent local stores', async () => {
    const deviceA = new IDBFactory();
    const deviceB = new IDBFactory();
    const errors: Error[] = [];
    const second = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
    const stopA = processor.subscribeProperty({
      propertyId: 'property-a', indexedDb: deviceA, onApplied: () => {}, onError: (error) => errors.push(error),
    });
    const stopB = second.subscribeProperty({
      propertyId: 'property-a', indexedDb: deviceB, onApplied: () => {}, onError: (error) => errors.push(error),
    });
    try {
      vi.stubGlobal('indexedDB', deviceA);
      await persistCaptureChange(record, 'CREATE', operation('two-device-create', 'CREATE'));
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'original' }]);
      }, { timeout: 10000 });

      vi.stubGlobal('indexedDB', deviceB);
      const bRecord = (await listCaptureRecordsIndexedDb(false, deviceB))[0];
      const bEdit = { ...bRecord, title: 'device B edit', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(bEdit, 'UPDATE', operation('two-device-update', 'UPDATE', bEdit));
      expect((await second.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceA)).toMatchObject([{ title: 'device B edit' }]);
      }, { timeout: 10000 });

      vi.stubGlobal('indexedDB', deviceA);
      const aRecord = (await listCaptureRecordsIndexedDb(false, deviceA))[0];
      await processor.setOnline(false);
      const offlineEdit = { ...aRecord, title: 'offline A edit', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(offlineEdit, 'UPDATE', operation('two-device-offline', 'UPDATE', offlineEdit, 2));
      expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'device B edit' }]);
      await processor.setOnline(true);
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'offline A edit' }]);
      }, { timeout: 10000 });

      const current = (await listCaptureRecordsIndexedDb(false, deviceA))[0];
      await persistCaptureChange(current, 'DELETE', operation('two-device-delete', 'DELETE', current, 3));
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toEqual([]);
        expect(await listCaptureRecordsIndexedDb(true, deviceB)).toMatchObject([{ cloudTombstone: true }]);
      }, { timeout: 10000 });
      expect(errors).toEqual([]);
    } finally {
      stopA();
      stopB();
      await second.close();
    }
  }, 45000);

  it('retains both versions when an offline edit meets a newer cloud revision', async () => {
    const deviceA = new IDBFactory();
    const deviceB = new IDBFactory();
    const errors: Error[] = [];
    const second = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
    const stop = second.subscribeProperty({
      propertyId: 'property-a', indexedDb: deviceB, onApplied: () => {}, onError: (error) => errors.push(error),
    });
    try {
      vi.stubGlobal('indexedDB', deviceA);
      await persistCaptureChange(record, 'CREATE', operation('conflict-create', 'CREATE'));
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'original' }]);
      }, { timeout: 10000 });
      await second.setOnline(false);
      vi.stubGlobal('indexedDB', deviceB);
      const local = { ...(await listCaptureRecordsIndexedDb(false, deviceB))[0], title: 'offline B', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(local, 'UPDATE', operation('conflict-b', 'UPDATE', local, 1));

      vi.stubGlobal('indexedDB', deviceA);
      const remote = { ...(await listCaptureRecordsIndexedDb(false, deviceA))[0], title: 'online A', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(remote, 'UPDATE', operation('conflict-a', 'UPDATE', remote, 1));
      expect((await processor.process()).processed).toBe(1);
      await second.setOnline(true);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{
          syncStatus: 'CONFLICT', cloudConflict: { local: { title: 'offline B' }, remote: { title: 'online A' } },
        }]);
      }, { timeout: 10000 });
      vi.stubGlobal('indexedDB', deviceB);
      expect(await second.process()).toMatchObject({ processed: 0, failed: 1 });
      expect((await listCaptureQueue())[0]).toMatchObject({ failureKind: 'CONFLICT' });
      await expect(second.resolveConflict(record.recordId, 'KEEP_LOCAL', false)).rejects.toThrow('confirmation');
      await second.resolveConflict(record.recordId, 'KEEP_LOCAL', true);
      expect((await listCaptureRecordsIndexedDb())[0]).toMatchObject({ syncStatus: 'CONFLICT' });
      faults.nextTransactionFails = true;
      expect(await second.process()).toMatchObject({ processed: 0, failed: 1 });
      expect((await listCaptureRecordsIndexedDb())[0]).toMatchObject({ syncStatus: 'CONFLICT', title: 'offline B' });
      expect(await second.process()).toMatchObject({ processed: 1, failed: 0 });
      expect(await cloudRecord()).toMatchObject({ revision: 3, title: 'offline B' });
      expect((await listCaptureRecordsIndexedDb())[0]).toMatchObject({ syncStatus: 'SYNCED', title: 'offline B' });
      expect((await listCaptureRecordsIndexedDb())[0].cloudConflict).toBeUndefined();
      expect(await listCaptureConflictBackups()).toMatchObject([{
        conflict: { cloudConflict: { local: { title: 'offline B' }, remote: { title: 'online A' } } },
      }]);
      expect(errors).toEqual([]);
    } finally {
      stop();
      await second.close();
    }
  }, 45000);

  it('requires confirmation to keep cloud and archives the displaced local changes', async () => {
    const deviceA = new IDBFactory();
    const deviceB = new IDBFactory();
    const second = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
    const errors: Error[] = [];
    const stop = second.subscribeProperty({
      propertyId: 'property-a', indexedDb: deviceB, onApplied: () => {}, onError: (error) => errors.push(error),
    });
    try {
      vi.stubGlobal('indexedDB', deviceA);
      await persistCaptureChange(record, 'CREATE', operation('keep-cloud-create', 'CREATE'));
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'original' }]);
      }, { timeout: 10000 });
      await second.setOnline(false);
      vi.stubGlobal('indexedDB', deviceB);
      const local = { ...(await listCaptureRecordsIndexedDb())[0], title: 'preserve locally', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(local, 'UPDATE', operation('keep-cloud-local', 'UPDATE', local, 1));
      vi.stubGlobal('indexedDB', deviceA);
      const updated = { ...(await listCaptureRecordsIndexedDb())[0], title: 'keep cloud', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(updated, 'UPDATE', operation('keep-cloud-remote', 'UPDATE', updated, 1));
      expect((await processor.process()).processed).toBe(1);
      await second.setOnline(true);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ syncStatus: 'CONFLICT' }]);
      }, { timeout: 10000 });
      vi.stubGlobal('indexedDB', deviceB);
      await expect(second.resolveConflict(record.recordId, 'KEEP_CLOUD', false)).rejects.toThrow('confirmation');
      expect(await listCaptureQueue()).toHaveLength(1);
      await second.resolveConflict(record.recordId, 'KEEP_CLOUD', true);
      expect(await listCaptureRecordsIndexedDb()).toMatchObject([{ title: 'keep cloud', syncStatus: 'SYNCED' }]);
      expect(await listCaptureQueue()).toEqual([]);
      expect(await listCaptureConflictBackups()).toMatchObject([{
        conflict: { cloudConflict: { local: { title: 'preserve locally' } } },
        operations: [{ operationId: 'keep-cloud-local' }],
      }]);
      expect(errors).toEqual([]);
    } finally {
      stop();
      await second.close();
    }
  }, 45000);

  it('rejects another cloud edit after keep-local has been prepared', async () => {
    const deviceA = new IDBFactory();
    const deviceB = new IDBFactory();
    const second = await createCaptureEmulatorQueueProcessor({ email, password, organisationId: org });
    const errors: Error[] = [];
    const stop = second.subscribeProperty({
      propertyId: 'property-a', indexedDb: deviceB, onApplied: () => {}, onError: (error) => errors.push(error),
    });
    try {
      vi.stubGlobal('indexedDB', deviceA);
      await persistCaptureChange(record, 'CREATE', operation('race-create', 'CREATE'));
      expect((await processor.process()).processed).toBe(1);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ title: 'original' }]);
      }, { timeout: 10000 });
      await second.setOnline(false);
      vi.stubGlobal('indexedDB', deviceB);
      const local = { ...(await listCaptureRecordsIndexedDb())[0], title: 'local edit', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(local, 'UPDATE', operation('race-b', 'UPDATE', local, 1));
      vi.stubGlobal('indexedDB', deviceA);
      const first = { ...(await listCaptureRecordsIndexedDb())[0], title: 'first cloud edit', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(first, 'UPDATE', operation('race-a1', 'UPDATE', first, 1));
      expect((await processor.process()).processed).toBe(1);
      await second.setOnline(true);
      await vi.waitFor(async () => {
        expect(await listCaptureRecordsIndexedDb(false, deviceB)).toMatchObject([{ syncStatus: 'CONFLICT' }]);
      }, { timeout: 10000 });
      stop();
      vi.stubGlobal('indexedDB', deviceB);
      await second.resolveConflict(record.recordId, 'KEEP_LOCAL', true);
      vi.stubGlobal('indexedDB', deviceA);
      const later = { ...(await listCaptureRecordsIndexedDb())[0], title: 'later cloud edit', syncStatus: 'QUEUED' as const };
      await persistCaptureChange(later, 'UPDATE', operation('race-a2', 'UPDATE', later, 2));
      expect((await processor.process()).processed).toBe(1);
      vi.stubGlobal('indexedDB', deviceB);
      expect(await second.process()).toMatchObject({ processed: 0, failed: 1 });
      expect(await cloudRecord()).toMatchObject({ title: 'later cloud edit', revision: 3 });
      expect(await listCaptureRecordsIndexedDb()).toMatchObject([{ title: 'local edit', syncStatus: 'CONFLICT' }]);
      expect(await listCaptureQueue()).toMatchObject([{ failureKind: 'CONFLICT' }]);
      expect(errors).toEqual([]);
    } finally {
      stop();
      await second.close();
    }
  }, 45000);
});
