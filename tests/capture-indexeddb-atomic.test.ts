import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgeCaptureQueueOperation,
  approveLegacyCaptureCreates,
  beginCaptureQueueOperation,
  failCaptureQueueOperation,
  getCaptureMedia,
  listCaptureQueue,
  listCaptureConflictBackups,
  listCaptureRecordsIndexedDb,
  persistCaptureChange,
  saveCaptureOfflineDraft,
  prepareCaptureConflictResolution,
  putCaptureMedia,
  putCaptureQueueOperation,
  queueCaptureFirstSync,
  reconcileCaptureCloudRecords,
  type CaptureQueueOperation,
} from '../src/capture/captureIndexedDb';
import type { CaptureRecord } from '../src/capture/captureTypes';

const record: CaptureRecord = {
  recordId: 'record-1',
  organisationId: 'test-org',
  recordType: 'GENERAL_NOTE',
  title: 'original',
  timestamp: '2026-01-01T00:00:00.000Z',
  media: [],
  tags: [],
  relatedEntities: [],
  collectionMethod: 'MANUAL',
  verificationStatus: 'DRAFT',
  syncStatus: 'LOCAL',
  coordinateReferenceSystem: 'EPSG:4326',
  captureMetadata: {},
  schemaVersion: '1.0',
};

function operation(id: string, operationType: CaptureQueueOperation['operationType']): CaptureQueueOperation {
  return {
    operationId: id,
    recordId: record.recordId,
    operationType,
    localRevision: 1,
    queuedAt: '2026-01-01T00:00:00.000Z',
    attemptCount: 0,
    status: 'QUEUED',
    recordSnapshot: record,
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('Capture atomic persistence', () => {
  it('preserves existing records and queue entries when adding conflict backups', async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('hba-capture-offline-v1', 2);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('records', { keyPath: 'recordId' });
        request.result.createObjectStore('syncQueue', { keyPath: 'operationId' });
        request.result.createObjectStore('media', { keyPath: 'mediaId' });
        request.result.createObjectStore('projects', { keyPath: 'projectId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(['records', 'syncQueue'], 'readwrite');
      tx.objectStore('records').put(record);
      tx.objectStore('syncQueue').put(operation('old-pending', 'CREATE'));
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    database.close();
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    expect(await listCaptureQueue()).toMatchObject([{ operationId: 'old-pending' }]);
    expect(await listCaptureConflictBackups()).toEqual([]);
  });

  it('persists record changes and their queue entries together', async () => {
    await persistCaptureChange(record, 'CREATE', operation('create', 'CREATE'));
    const updated = { ...record, title: 'updated' };
    await persistCaptureChange(updated, 'UPDATE', { ...operation('update', 'UPDATE'), recordSnapshot: updated });
    expect(await listCaptureRecordsIndexedDb()).toEqual([updated]);
    expect((await listCaptureQueue()).map((entry) => entry.operationId).sort()).toEqual(['create', 'update']);
  });

  it('saves owned offline drafts with media and coordinates, but rejects pending or cloud-linked records', async () => {
    const local = {
      ...record, latitude: -27, longitude: 153,
      captureMetadata: { localOwnerUid: 'owner' },
      media: [{
        mediaId: 'offline-media', recordId: record.recordId, mediaType: 'PHOTO' as const,
        filename: 'photo.jpg', mimeType: 'image/jpeg', size: 1, checksum: 'synthetic',
        storageReference: 'local', captureTimestamp: record.timestamp,
      }],
    };
    await saveCaptureOfflineDraft(local, 'owner', true);
    await saveCaptureOfflineDraft({ ...local, title: 'offline edit' }, 'owner', false);
    expect(await listCaptureRecordsIndexedDb()).toEqual([{ ...local, title: 'offline edit' }]);
    await expect(saveCaptureOfflineDraft(local, 'other-user', false)).rejects.toThrow();
    await persistCaptureChange(local, 'UPDATE', operation('pending', 'UPDATE'));
    await expect(saveCaptureOfflineDraft(local, 'owner', false)).rejects.toThrow('queued');
    expect(await listCaptureQueue()).toHaveLength(1);
    await expect(saveCaptureOfflineDraft({ ...local, captureMetadata: { localOwnerUid: 'owner', revision: 1 } }, 'owner', false)).rejects.toThrow();
  });

  it('rolls back all first-sync approvals when a reviewed record changed', async () => {
    const second = { ...record, recordId: 'record-2' };
    await persistCaptureChange(record, 'CREATE');
    await persistCaptureChange(second, 'CREATE');
    await persistCaptureChange({ ...second, title: 'changed' }, 'UPDATE');
    await expect(queueCaptureFirstSync([record, second])).rejects.toThrow('changed');
    expect(await listCaptureRecordsIndexedDb()).toEqual([record, { ...second, title: 'changed' }]);
    expect(await listCaptureQueue()).toEqual([]);
  });

  it('does not approve a record with an existing pending operation', async () => {
    await persistCaptureChange(record, 'CREATE', operation('existing', 'CREATE'));
    await expect(queueCaptureFirstSync([record])).rejects.toThrow('changed before approval');
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    expect(await listCaptureQueue()).toMatchObject([{ operationId: 'existing' }]);
  });

  it('reconfirms an unchanged legacy pending create without changing its operation identity', async () => {
    await persistCaptureChange(record, 'CREATE');
    await queueCaptureFirstSync([record]);
    const operation = (await listCaptureQueue())[0];
    delete operation.firstSyncApproved;
    await putCaptureQueueOperation(operation);
    const pending = (await listCaptureRecordsIndexedDb())[0];
    await expect(approveLegacyCaptureCreates([{ record: { ...pending, title: 'stale' }, operation }])).rejects.toThrow('changed');
    expect((await listCaptureQueue())[0].firstSyncApproved).toBeUndefined();
    await approveLegacyCaptureCreates([{ record: pending, operation }]);
    expect(await listCaptureQueue()).toMatchObject([{ operationId: operation.operationId, firstSyncApproved: true }]);
  });

  it('rolls back a record update and delete when a queue ID already exists', async () => {
    await persistCaptureChange(record, 'CREATE', operation('existing', 'CREATE'));
    await expect(persistCaptureChange({ ...record, title: 'lost' }, 'UPDATE', operation('existing', 'UPDATE'))).rejects.toThrow();
    await expect(persistCaptureChange(record, 'DELETE', operation('existing', 'DELETE'))).rejects.toThrow();
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    expect(await listCaptureQueue()).toHaveLength(1);
  });

  it('preserves local media for a queued deletion and removes it for a local-only deletion', async () => {
    const reference = {
      mediaId: 'media-1', recordId: record.recordId, mediaType: 'PHOTO' as const,
      filename: 'test.png', mimeType: 'image/png', size: 1, checksum: 'test',
      storageReference: 'local', captureTimestamp: record.timestamp,
    };
    const withMedia = { ...record, media: [reference] };
    await persistCaptureChange(withMedia, 'CREATE');
    await putCaptureMedia({ mediaId: reference.mediaId, recordId: record.recordId, reference, blob: new Blob(['x']) });
    await persistCaptureChange(withMedia, 'DELETE', { ...operation('delete', 'DELETE'), recordSnapshot: withMedia });
    expect(await listCaptureRecordsIndexedDb()).toEqual([]);
    expect(await getCaptureMedia(reference.mediaId)).toBeDefined();
    expect((await listCaptureQueue())[0].recordSnapshot).toEqual(withMedia);
    await persistCaptureChange(withMedia, 'CREATE');
    await persistCaptureChange(withMedia, 'DELETE');
    expect(await getCaptureMedia(reference.mediaId)).toBeUndefined();
  });

  it('only replaces a synced record with a newer cloud revision and never overwrites queued edits', async () => {
    const synced: CaptureRecord = { ...record, syncStatus: 'SYNCED', captureMetadata: { revision: 2 } };
    const older = { ...synced, title: 'old cloud', captureMetadata: { revision: 1 } };
    const newer = { ...synced, title: 'new cloud', captureMetadata: { revision: 3 } };
    await persistCaptureChange(synced, 'CREATE');
    await reconcileCaptureCloudRecords([older]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([synced]);
    await reconcileCaptureCloudRecords([newer]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([newer]);
    const local = { ...newer, title: 'local edit', syncStatus: 'QUEUED' as const };
    await persistCaptureChange(local, 'UPDATE', { ...operation('edit', 'UPDATE'), recordSnapshot: local });
    const later = { ...newer, title: 'later cloud', captureMetadata: { revision: 4 } };
    await reconcileCaptureCloudRecords([later]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([{
      ...local, syncStatus: 'CONFLICT', cloudTombstone: false,
      cloudConflict: { local, remote: later },
    }]);
    expect((await listCaptureQueue())[0]).toMatchObject({ failureKind: 'CONFLICT', status: 'FAILED' });
  });

  it('does not resurrect a queued deletion or overwrite a local-only record', async () => {
    const cloud: CaptureRecord = { ...record, title: 'cloud', syncStatus: 'SYNCED', captureMetadata: { revision: 1 } };
    await persistCaptureChange(record, 'CREATE');
    await reconcileCaptureCloudRecords([cloud]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
    await persistCaptureChange(record, 'DELETE', operation('delete', 'DELETE'));
    await reconcileCaptureCloudRecords([cloud]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([]);
  });

  it('rejects malformed or duplicate cloud records without changing local data', async () => {
    const cloud: CaptureRecord = { ...record, syncStatus: 'SYNCED', captureMetadata: { revision: 1 } };
    await persistCaptureChange(record, 'CREATE');
    await expect(reconcileCaptureCloudRecords([{ ...cloud, captureMetadata: {} }])).rejects.toThrow();
    await expect(reconcileCaptureCloudRecords([cloud, cloud])).rejects.toThrow();
    expect(await listCaptureRecordsIndexedDb()).toEqual([record]);
  });

  it('retains tombstones without listing or resurrecting deleted records', async () => {
    const cloud: CaptureRecord = { ...record, syncStatus: 'SYNCED', captureMetadata: { revision: 2 }, cloudTombstone: true };
    await reconcileCaptureCloudRecords([cloud]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([]);
    expect(await listCaptureRecordsIndexedDb(true)).toEqual([cloud]);
    await reconcileCaptureCloudRecords([{ ...cloud, cloudTombstone: false, captureMetadata: { revision: 1 } }]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([]);
    expect(await listCaptureRecordsIndexedDb(true)).toEqual([cloud]);
    await reconcileCaptureCloudRecords([{ ...cloud, cloudTombstone: false, captureMetadata: { revision: 3 } }]);
    expect(await listCaptureRecordsIndexedDb(true)).toEqual([cloud]);
  });

  it('preserves both versions and blocks queued edits when a tombstone arrives', async () => {
    const local: CaptureRecord = { ...record, syncStatus: 'QUEUED', captureMetadata: { revision: 1 } };
    const remote: CaptureRecord = {
      ...record, title: 'deleted elsewhere', syncStatus: 'SYNCED',
      captureMetadata: { revision: 2 }, cloudTombstone: true,
    };
    await persistCaptureChange(local, 'UPDATE', { ...operation('edit', 'UPDATE'), recordSnapshot: local });
    await reconcileCaptureCloudRecords([remote]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([{
      ...local, syncStatus: 'CONFLICT', cloudTombstone: false, cloudConflict: { local, remote },
    }]);
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', failureKind: 'CONFLICT' });
  });

  it('does not classify a confirmation of the pending operation as a conflict', async () => {
    const local: CaptureRecord = { ...record, syncStatus: 'QUEUED' };
    await persistCaptureChange(local, 'CREATE', { ...operation('create', 'CREATE'), recordSnapshot: local });
    await reconcileCaptureCloudRecords([{
      ...record, syncStatus: 'SYNCED', captureMetadata: { revision: 1 }, cloudOperationId: 'create',
    }]);
    expect(await listCaptureRecordsIndexedDb()).toEqual([local]);
    expect((await listCaptureQueue())[0].status).toBe('QUEUED');
  });

  it('retains a delete/edit conflict after the local record was removed from active storage', async () => {
    const pending = operation('delete', 'DELETE');
    await persistCaptureChange(record, 'DELETE', pending);
    const cloud: CaptureRecord = { ...record, title: 'remote edit', syncStatus: 'SYNCED', captureMetadata: { revision: 2 } };
    await reconcileCaptureCloudRecords([cloud]);
    expect((await listCaptureRecordsIndexedDb())[0]).toMatchObject({
      syncStatus: 'CONFLICT', cloudConflict: { local: record, remote: cloud },
    });
    expect((await listCaptureQueue())[0]).toMatchObject({ failureKind: 'CONFLICT' });
  });

  it('retains the queue entry when the local record changed before acknowledgement', async () => {
    await persistCaptureChange(record, 'CREATE', operation('pending', 'CREATE'));
    const claimed = await beginCaptureQueueOperation('pending');
    expect(claimed).toBeDefined();
    const changed = { ...record, title: 'newer local edit' };
    await persistCaptureChange(changed, 'UPDATE');
    await expect(acknowledgeCaptureQueueOperation(claimed!)).rejects.toThrow();
    await failCaptureQueueOperation(claimed!, 'Local change could not be acknowledged', 'ERROR');
    expect(await listCaptureRecordsIndexedDb()).toEqual([changed]);
    expect((await listCaptureQueue())[0]).toMatchObject({ status: 'FAILED', operationId: 'pending' });
  });

  it('does not acknowledge or overwrite an operation whose claim changed', async () => {
    await persistCaptureChange(record, 'CREATE', operation('pending', 'CREATE'));
    const first = await beginCaptureQueueOperation('pending');
    const second = await beginCaptureQueueOperation('pending');
    expect(first?.claimId).not.toBe(second?.claimId);
    await expect(acknowledgeCaptureQueueOperation(first!)).rejects.toThrow();
    await expect(failCaptureQueueOperation(first!, 'stale failure', 'ERROR')).rejects.toThrow();
    expect((await listCaptureQueue())[0]).toMatchObject({ claimId: second?.claimId, status: 'SYNCING' });
  });

  it('rejects stale conflict resolution without changing the local record or queue', async () => {
    const local: CaptureRecord = { ...record, syncStatus: 'QUEUED', captureMetadata: { revision: 1 } };
    const cloud: CaptureRecord = { ...record, title: 'cloud', syncStatus: 'SYNCED', captureMetadata: { revision: 2 } };
    await persistCaptureChange(local, 'UPDATE', { ...operation('edit', 'UPDATE'), recordSnapshot: local });
    await reconcileCaptureCloudRecords([cloud]);
    const conflict = (await listCaptureRecordsIndexedDb())[0];
    await expect(prepareCaptureConflictResolution(
      conflict, { ...cloud, captureMetadata: { revision: 3 } }, 'KEEP_CLOUD'
    )).rejects.toThrow('review');
    expect(await listCaptureRecordsIndexedDb()).toEqual([conflict]);
    expect(await listCaptureQueue()).toHaveLength(1);
    expect(await listCaptureConflictBackups()).toEqual([]);
  });
});
