import JSZip from 'jszip';
import { validateCaptureRecord } from './captureService';
import type { CaptureMediaReference, CaptureRecord } from './captureTypes';
import type { StoredCaptureMedia } from './captureIndexedDb';

export interface ExportIssue {
  recordId?: string;
  mediaId?: string;
  message: string;
}

export interface CaptureExportPreview {
  issues: ExportIssue[];
  recordCount: number;
  spatialCount: number;
  mediaCount: number;
  missingMediaCount: number;
  validRecords: CaptureRecord[];
  geojson: {
    type: 'FeatureCollection';
    features: Array<Record<string, unknown>>;
  };
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '_').slice(0, 100) || 'file';
}

export function validateCaptureExport(
  records: CaptureRecord[],
  mediaItems: StoredCaptureMedia[]
): CaptureExportPreview {
  const issues: ExportIssue[] = [];
  const seen = new Set<string>();
  const validRecords: CaptureRecord[] = [];
  const mediaById = new Map(mediaItems.map((item) => [item.mediaId, item]));

  for (const record of records) {
    if (seen.has(record.recordId)) {
      issues.push({ recordId: record.recordId, message: `Duplicate recordId: ${record.recordId}` });
      continue;
    }
    seen.add(record.recordId);
    const validation = validateCaptureRecord(record);
    if (!validation.valid) {
      validation.errors.forEach((message) => issues.push({ recordId: record.recordId, message }));
      continue;
    }
    validRecords.push(record);
  }

  let missingMediaCount = 0;
  for (const record of validRecords) {
    const mediaIds = new Set<string>();
    for (const media of record.media) {
      if (mediaIds.has(media.mediaId)) {
        issues.push({ recordId: record.recordId, mediaId: media.mediaId, message: 'Duplicate mediaId in record.' });
      }
      mediaIds.add(media.mediaId);
      const stored = mediaById.get(media.mediaId);
      if (!stored || stored.blob.size !== media.size) {
        missingMediaCount += 1;
        issues.push({ recordId: record.recordId, mediaId: media.mediaId, message: `Missing or size-mismatched media: ${media.filename}` });
      }
    }
  }

  const features = validRecords
    .filter((record) => typeof record.longitude === 'number' && typeof record.latitude === 'number')
    .map((record) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [record.longitude, record.latitude],
      },
      properties: {
        recordId: record.recordId,
        projectId: record.projectId ?? null,
        propertyId: record.propertyId ?? null,
        recordType: record.recordType,
        title: record.title,
        description: record.description ?? '',
        accuracy: record.horizontalAccuracy ?? null,
        altitude: record.altitude ?? null,
        verificationStatus: record.verificationStatus,
        timestamp: record.timestamp,
        tags: record.tags,
        mediaIds: record.media.map((media) => media.mediaId),
        schemaVersion: record.schemaVersion,
      },
    }));

  return {
    issues,
    recordCount: records.length,
    spatialCount: features.length,
    mediaCount: validRecords.reduce((count, record) => count + record.media.length, 0),
    missingMediaCount,
    validRecords,
    geojson: { type: 'FeatureCollection', features },
  };
}

export async function createCaptureExportZip(
  records: CaptureRecord[],
  mediaItems: StoredCaptureMedia[]
): Promise<{ blob: Blob; preview: CaptureExportPreview }> {
  const preview = validateCaptureExport(records, mediaItems);
  if (preview.issues.length > 0) {
    throw new Error(preview.issues.map((issue) => issue.message).join(' | '));
  }

  const zip = new JSZip();
  const manifestMedia = mediaItems
    .filter((item) => records.some((record) => record.recordId === item.recordId))
    .map((item) => ({
      mediaId: item.mediaId,
      recordId: item.recordId,
      filename: item.reference.filename,
      relativePath: `media/${safeFilePart(item.recordId)}/${safeFilePart(item.mediaId)}-${safeFilePart(item.reference.filename)}`,
      mimeType: item.reference.mimeType,
      size: item.reference.size,
      checksum: item.reference.checksum,
      captureTimestamp: item.reference.captureTimestamp,
    }));

  zip.file('manifest.json', JSON.stringify({
    format: 'hba-capture-offline-package',
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    source: 'HBA Capture development',
    recordCount: preview.recordCount,
    spatialCount: preview.spatialCount,
    media: manifestMedia,
  }, null, 2));
  zip.file('records.geojson', JSON.stringify(preview.geojson, null, 2));
  zip.file('records.json', JSON.stringify(records, null, 2));

  for (const item of mediaItems) {
    if (!records.some((record) => record.recordId === item.recordId)) continue;
    const relativePath = manifestMedia.find((media) => media.mediaId === item.mediaId)?.relativePath;
    if (relativePath) zip.file(relativePath, item.blob);
  }

  return {
    blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }),
    preview,
  };
}
