import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  createCaptureDraft,
  createCaptureFixtureStore,
  prepareCaptureExport,
  filterCaptureRecords,
  isCaptureLocalOnly,
  validateCaptureMedia,
  validateCaptureRecord,
} from '../src/capture/captureService.ts';
import type { CaptureRecord } from '../src/capture/captureTypes.ts';
import { createCaptureExportZip, validateCaptureExport } from '../src/capture/captureExport.ts';
import { detectCaptureRevisionConflict } from '../src/capture/captureSyncContracts.ts';
import type { HbaIdentity, KnowledgeSource, SavedReportFile } from '../src/types/hba.ts';
import {
  canApproveKnowledge,
  deduplicateReports,
  filterMappingRecordsByProperty,
  hasCapability,
  isActiveAuthorizedUser,
  isKnowledgeGroundingEligible,
  resolvePropertyAccess,
  selectLatestReportSeries,
} from '../src/utils/hbaRegressionUtils.ts';
import {
  createDevelopmentBackup,
  restoreVerify,
  verifyBackupIntegrity,
} from '../server/utils/devDataBackup.ts';

function identity(overrides: Partial<HbaIdentity> = {}): HbaIdentity {
  return {
    id: 'USR-TEST',
    name: 'Test User',
    profileTitle: 'Test',
    note: '',
    identityMode: 'Firebase Auth',
    assignedProperties: ['BSCP'],
    capabilities: ['knowledge.view', 'knowledge.manage', 'mapping.view'],
    ...overrides,
  };
}

function knowledge(overrides: Partial<KnowledgeSource> = {}): KnowledgeSource {
  return {
    id: 'KB-TEST',
    title: 'Test Knowledge',
    category: 'Test',
    authority: 'Test Authority',
    sourceType: 'Policy',
    propertyScope: 'Organisation-wide',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: '1.0',
    owner: 'Test',
    retrievalStatus: 'Local metadata catalogue',
    citationId: 'CIT-TEST',
    citationLabel: 'Test Knowledge',
    summary: 'Synthetic test',
    isDemonstrationSample: true,
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

function capture(overrides: Partial<CaptureRecord> = {}): CaptureRecord {
  return {
    recordId: 'CAP-TEST-1',
    organisationId: 'ORG-TEST',
    projectId: 'PROJ-TEST',
    propertyId: 'BSCP',
    recordType: 'FIELD_OBSERVATION',
    title: 'Synthetic field observation',
    timestamp: '2026-12-18T00:00:00.000Z',
    media: [],
    tags: ['test'],
    relatedEntities: [],
    collectionMethod: 'MANUAL',
    verificationStatus: 'UNVERIFIED',
    syncStatus: 'LOCAL',
    coordinateReferenceSystem: 'EPSG:4326',
    captureMetadata: { synthetic: true },
    schemaVersion: '1.0',
    ...overrides,
  };
}

describe('HBA governance regression utilities', () => {
  it('denies unknown users and inactive users', () => {
    expect(resolvePropertyAccess({ identity: identity({ id: 'unknown' }), propertyId: 'BSCP' })).toBe(false);
    expect(isActiveAuthorizedUser(identity(), false)).toBe(false);
  });

  it('enforces property access and capabilities', () => {
    expect(resolvePropertyAccess({ identity: identity(), propertyId: 'BSCP' })).toBe(true);
    expect(resolvePropertyAccess({ identity: identity(), propertyId: 'DEMO-RMS' })).toBe(false);
    expect(hasCapability(identity(), 'mapping.view')).toBe(true);
    expect(hasCapability(identity({ capabilities: ['knowledge.view'] }), 'mapping.view')).toBe(false);
  });

  it('allows knowledge approval only with manage capability', () => {
    expect(canApproveKnowledge(identity())).toBe(true);
    expect(canApproveKnowledge(identity({ capabilities: ['knowledge.view'] }))).toBe(false);
  });

  it('requires approved, current, grounded knowledge and property access', () => {
    expect(isKnowledgeGroundingEligible({ identity: identity(), propertyId: 'BSCP' }, knowledge())).toBe(true);
    expect(isKnowledgeGroundingEligible(
      { identity: identity(), propertyId: 'BSCP' },
      knowledge({ approvalStatus: 'Draft', groundingEligible: false })
    )).toBe(false);
  });

  it('deduplicates reports and selects the latest report in each property series', () => {
    const reports = [
      { id: '1', propertyId: 'BSCP', category: 'General Report', fileName: 'daily.pdf', reportDate: '2026-12-17', reportSeriesKey: 'daily' },
      { id: '2', propertyId: 'BSCP', category: 'General Report', fileName: 'daily.pdf', reportDate: '2026-12-17', reportSeriesKey: 'daily' },
      { id: '3', propertyId: 'BSCP', category: 'General Report', fileName: 'daily.pdf', reportDate: '2026-12-18', reportSeriesKey: 'daily' },
      { id: '4', propertyId: 'BSCP', category: 'General Report', fileName: 'weekly.pdf', reportDate: '2026-12-18', reportSeriesKey: 'weekly' },
    ] as SavedReportFile[];
    expect(deduplicateReports(reports)).toHaveLength(2);
    expect(selectLatestReportSeries(reports, 'BSCP').map((item) => item.id).sort()).toEqual(['3', '4']);
  });

  it('isolates mapping records by organisation and optional property', () => {
    const records = [
      { organisationId: 'ORG-A', propertyId: 'BSCP', id: '1' },
      { organisationId: 'ORG-A', propertyId: 'DEMO-RMS', id: '2' },
      { organisationId: 'ORG-B', propertyId: 'BSCP', id: '3' },
    ];
    expect(filterMappingRecordsByProperty(records, 'ORG-A', 'BSCP').map((item) => item.id)).toEqual(['1']);
  });
});

describe('HBA Capture foundation', () => {
  it('fails closed for cloud-linked records without hiding ordinary offline drafts', () => {
    expect(isCaptureLocalOnly(capture())).toBe(true);
    expect(isCaptureLocalOnly(capture({ syncStatus: 'QUEUED' }))).toBe(true);
    expect(isCaptureLocalOnly(capture({ syncStatus: 'SYNCED' }))).toBe(false);
    expect(isCaptureLocalOnly(capture({ captureMetadata: { revision: 1 } }))).toBe(false);
    expect(isCaptureLocalOnly(capture({ cloudOperationId: 'uploaded' }))).toBe(false);
    expect(isCaptureLocalOnly(capture({ syncStatus: 'CONFLICT' }))).toBe(false);
  });
  it('validates provider-neutral records and allows coordinate-free captures', () => {
    expect(validateCaptureRecord(capture()).valid).toBe(true);
    expect(validateCaptureRecord(capture({ latitude: -1 })).valid).toBe(false);
  });

  it('keeps phone GPS records unverified and creates local drafts', () => {
    const record = capture({
      collectionMethod: 'PHONE_GPS',
      latitude: -27.63,
      longitude: 153.08,
      horizontalAccuracy: 8,
      verificationStatus: 'REVIEWED',
    });
    expect(validateCaptureRecord(record).valid).toBe(false);
    const store = createCaptureFixtureStore();
    expect(createCaptureDraft(store, capture({
      recordId: 'CAP-PHONE',
      collectionMethod: 'PHONE_GPS',
      latitude: -27.63,
      longitude: 153.08,
    })).verificationStatus).toBe('UNVERIFIED');
  });

  it('prepares EPSG:4326 exchange exports without creating operational writes', () => {
    const store = createCaptureFixtureStore();
    createCaptureDraft(store, capture());
    expect(prepareCaptureExport(store)[0].coordinateReferenceSystem).toBe('EPSG:4326');
  });

  it('filters capture records without cross-property leakage', () => {
    const records = [
      capture({ recordId: 'CAP-A', propertyId: 'BSCP', title: 'BSCP note' }),
      capture({ recordId: 'CAP-B', propertyId: 'DEMO-RMS', title: 'RMS note' }),
      capture({ recordId: 'CAP-C', propertyId: undefined, title: 'Organisation note' }),
    ];
    expect(filterCaptureRecords(records, { propertyId: 'BSCP' }).map((record) => record.recordId)).toEqual(['CAP-A']);
    expect(filterCaptureRecords(records, { search: 'organisation' }).map((record) => record.recordId)).toEqual(['CAP-C']);
  });

  it('validates staged media metadata', () => {
    expect(validateCaptureMedia({
      mediaId: 'MEDIA-1',
      recordId: 'CAP-1',
      mediaType: 'PHOTO',
      filename: 'field.jpg',
      mimeType: 'image/jpeg',
      size: 1024,
      checksum: 'a'.repeat(64),
      storageReference: 'local://hba-capture-dev/MEDIA-1/field.jpg',
      captureTimestamp: '2026-12-18T00:00:00.000Z',
    }).valid).toBe(true);
  });
});

describe('Capture synchronisation contracts', () => {
  it('detects revision mismatches and rejects duplicate revisions', () => {
    expect(detectCaptureRevisionConflict(1, 1)).toBe(false);
    expect(detectCaptureRevisionConflict(1, 2)).toBe(true);
    expect(detectCaptureRevisionConflict(2, 1)).toBe(true);
  });

  it('does not treat invalid revisions as conflict-safe', () => {
    expect(detectCaptureRevisionConflict(0, 1)).toBe(true);
    expect(detectCaptureRevisionConflict(NaN, 1)).toBe(true);
  });
});

describe('Offline Capture export', () => {
  it('creates valid longitude-first GeoJSON and keeps non-spatial records in manifest data', () => {
    const spatial = capture({
      recordId: 'CAP-SPATIAL',
      latitude: -27.63,
      longitude: 153.08,
      horizontalAccuracy: 8,
      verificationStatus: 'UNVERIFIED',
      collectionMethod: 'PHONE_GPS',
    });
    const nonSpatial = capture({ recordId: 'CAP-NONSPATIAL', latitude: undefined, longitude: undefined });
    const preview = validateCaptureExport([spatial, nonSpatial], []);
    expect(preview.spatialCount).toBe(1);
    expect(preview.geojson.features[0]).toMatchObject({
      geometry: { type: 'Point', coordinates: [153.08, -27.63] },
    });
  });

  it('detects duplicate IDs, invalid coordinates and missing media', () => {
    const duplicateA = capture({ recordId: 'CAP-DUP', latitude: -27.63, longitude: 153.08 });
    const duplicateB = capture({ recordId: 'CAP-DUP', latitude: -27.63, longitude: 153.08 });
    const invalid = capture({ recordId: 'CAP-BAD', latitude: 95, longitude: 153.08 });
    const missingMedia = capture({
      recordId: 'CAP-MEDIA',
      media: [{
        mediaId: 'MEDIA-MISSING',
        recordId: 'CAP-MEDIA',
        mediaType: 'PHOTO',
        filename: 'missing.jpg',
        mimeType: 'image/jpeg',
        size: 3,
        checksum: 'a'.repeat(64),
        storageReference: 'local://missing',
        captureTimestamp: '2026-12-18T00:00:00.000Z',
        storageStatus: 'MISSING',
      }],
    });
    const preview = validateCaptureExport([duplicateA, duplicateB, invalid, missingMedia], []);
    expect(preview.issues.some((issue) => issue.message.includes('Duplicate recordId'))).toBe(true);
    expect(preview.issues.some((issue) => issue.message.includes('latitude'))).toBe(true);
    expect(preview.missingMediaCount).toBe(1);
  });

  it('builds a ZIP manifest and records package with original media', async () => {
    const record = capture({
      recordId: 'CAP-ZIP',
      latitude: -27.63,
      longitude: 153.08,
      media: [{
        mediaId: 'MEDIA-ZIP',
        recordId: 'CAP-ZIP',
        mediaType: 'PHOTO',
        filename: 'field photo.jpg',
        mimeType: 'image/jpeg',
        size: 7,
        checksum: 'b'.repeat(64),
        storageReference: 'local://media/MEDIA-ZIP',
        captureTimestamp: '2026-12-18T00:00:00.000Z',
        storageStatus: 'SAVED',
      }],
    });
    const blob = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7])], { type: 'image/jpeg' });
    const result = await createCaptureExportZip([record], [{
      mediaId: 'MEDIA-ZIP',
      recordId: 'CAP-ZIP',
      reference: record.media[0],
      blob,
    }]);
    expect(result.preview.recordCount).toBe(1);
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    expect(zip.file('manifest.json')).not.toBeNull();
    expect(zip.file('records.geojson')).not.toBeNull();
    expect(zip.file('records.json')).not.toBeNull();
    expect(Object.keys(zip.files).some((name) => name.startsWith('media/'))).toBe(true);
  });
});

describe('Development backup and restore verification', () => {
  it('creates a manifest, verifies checksums, and restores only into a temporary directory', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-foundation-test-'));
    const source = path.join(parent, 'source');
    const backup = path.join(parent, 'backup');
    fs.mkdirSync(path.join(source, 'knowledge-files', 'KB-TEST'), { recursive: true });
    fs.writeFileSync(path.join(source, 'hba-knowledge-store.json'), '{"sources":[]}');
    fs.writeFileSync(path.join(source, 'knowledge-files', 'KB-TEST', 'attachment.txt'), 'synthetic');
    fs.writeFileSync(path.join(source, '.env'), 'SECRET=DO_NOT_COPY');

    const manifest = createDevelopmentBackup(source, backup);
    expect(manifest.files.some((file) => file.relativePath.includes('.env'))).toBe(false);
    expect(verifyBackupIntegrity(backup)).toEqual({ valid: true, filesChecked: 2 });

    const restored = restoreVerify(backup);
    expect(restored.valid).toBe(true);
    if (restored.valid) {
      expect(fs.existsSync(path.join(restored.restoredDirectory, 'knowledge-files', 'KB-TEST', 'attachment.txt'))).toBe(true);
    }
  });

  it('detects missing files and checksum corruption', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-foundation-test-'));
    const source = path.join(parent, 'source');
    const backup = path.join(parent, 'backup');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'record.json'), 'original');
    createDevelopmentBackup(source, backup);
    fs.writeFileSync(path.join(backup, 'record.json'), 'corrupt');
    expect(verifyBackupIntegrity(backup).valid).toBe(false);
  });

  it('rejects unsafe restore destinations', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-foundation-test-'));
    const backup = path.join(parent, 'backup');
    fs.mkdirSync(backup);
    fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({
      format: 'hba-dev-data-backup',
      schemaVersion: 1,
      createdAt: '2026-12-18T00:00:00.000Z',
      sourceRoot: '/synthetic',
      files: [{ relativePath: '../escaped.txt', sha256: 'x', size: 1 }],
    }));
    expect(restoreVerify(backup, os.homedir()).valid).toBe(false);
  });
});
