import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../src/capture/captureIndexedDb', () => ({
  deleteCaptureQueueOperation: vi.fn(),
  listCaptureQueue: vi.fn(),
  putCaptureQueueOperation: vi.fn(),
  putCaptureRecord: vi.fn(),
}));

import { listCaptureQueue } from '../src/capture/captureIndexedDb';
import {
  getCaptureSyncConfiguration,
  processCaptureQueue,
  selectCaptureEmulatorQueueRecords,
  subscribeCaptureCloud,
} from '../src/capture/captureSyncService';
import type { CaptureQueueOperation } from '../src/capture/captureIndexedDb';
import type { CaptureRecord } from '../src/capture/captureTypes';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('Capture sync safety gate', () => {
  it('only retries explicitly approved initial uploads in the current scope', () => {
    const snapshot: CaptureRecord = {
      recordId: 'approved', organisationId: 'org', propertyId: 'property', recordType: 'GENERAL_NOTE',
      title: 'draft', timestamp: '2026-01-01T00:00:00.000Z', media: [], tags: [], relatedEntities: [],
      collectionMethod: 'MANUAL', verificationStatus: 'DRAFT', syncStatus: 'QUEUED',
      coordinateReferenceSystem: 'EPSG:4326', captureMetadata: {}, schemaVersion: '1.0',
    };
    const create = (id: string, extra: Partial<CaptureQueueOperation> = {}): CaptureQueueOperation => ({
      operationId: id, recordId: id, operationType: 'CREATE', localRevision: 1,
      queuedAt: '2026-01-01T00:00:00.000Z', attemptCount: 1, status: 'FAILED',
      recordSnapshot: { ...snapshot, recordId: id }, ...extra,
    });
    const approved = create('approved', { firstSyncApproved: true });
    const legacy = create('legacy');
    const conflict = create('conflict', { firstSyncApproved: true, failureKind: 'CONFLICT' });
    const otherScope = create('other', {
      firstSyncApproved: true, recordSnapshot: { ...snapshot, recordId: 'other', propertyId: 'other' },
    });
    const sameRecordUpdate = create('legacy-update', {
      recordId: 'legacy', operationType: 'UPDATE', recordSnapshot: { ...snapshot, recordId: 'legacy' },
    });
    const queue = [approved, legacy, conflict, otherScope, sameRecordUpdate];
    expect(selectCaptureEmulatorQueueRecords(queue, 'org', 'property', false)).toEqual([]);
    expect(selectCaptureEmulatorQueueRecords(queue, 'org', 'property', true)).toEqual(['approved']);
  });

  it('does not enable the prototype even with emulator settings', async () => {
    vi.stubEnv('VITE_CAPTURE_CLOUD_SYNC', 'emulator');
    vi.stubEnv('VITE_CAPTURE_EMULATOR_ORGANISATION_ID', 'DEV-ORG');
    vi.stubEnv('VITE_CAPTURE_EMULATOR_HOST', '127.0.0.1');
    vi.stubEnv('VITE_CAPTURE_EMULATOR_PORT', '8187');
    vi.stubEnv('VITE_CAPTURE_AUTH_EMULATOR_HOST', '127.0.0.1');
    vi.stubEnv('VITE_CAPTURE_AUTH_EMULATOR_PORT', '9099');

    expect(getCaptureSyncConfiguration().enabled).toBe(false);
    await expect(processCaptureQueue()).rejects.toThrow('Cloud sync is disabled');
    expect(listCaptureQueue).not.toHaveBeenCalled();
    const onRecords = vi.fn();
    const onError = vi.fn();
    subscribeCaptureCloud(onRecords, onError)();
    expect(onRecords).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
