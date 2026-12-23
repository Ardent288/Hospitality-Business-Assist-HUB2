import {
  CAPTURE_RECORD_TYPES,
  type CaptureProject,
  type CaptureProperty,
  type CaptureRecord,
  type CaptureMediaReference,
} from './captureTypes.ts';

export type CaptureValidationResult =
  | { valid: true; errors: [] }
  | { valid: false; errors: string[] };

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

export function validateCaptureRecord(record: CaptureRecord): CaptureValidationResult {
  const errors: string[] = [];
  if (!record.recordId?.trim()) errors.push('recordId is required.');
  if (!record.organisationId?.trim()) errors.push('organisationId is required.');
  if (!record.title?.trim()) errors.push('title is required.');
  if (!CAPTURE_RECORD_TYPES.includes(record.recordType)) errors.push('recordType is unsupported.');
  if (!isIsoTimestamp(record.timestamp)) errors.push('timestamp must be a valid ISO date.');
  if (record.coordinateReferenceSystem !== 'EPSG:4326') {
    errors.push('coordinateReferenceSystem must be EPSG:4326.');
  }
  if (record.schemaVersion !== '1.0') errors.push('schemaVersion must be 1.0.');
  if (!Array.isArray(record.media)) errors.push('media must be an array.');
  if (!Array.isArray(record.tags)) errors.push('tags must be an array.');
  if (!Array.isArray(record.relatedEntities)) errors.push('relatedEntities must be an array.');
  if (!['DRAFT', 'REVIEWED', 'VERIFIED', 'UNVERIFIED'].includes(record.verificationStatus)) {
    errors.push('verificationStatus is unsupported.');
  }
  if (!['LOCAL', 'PENDING_EXPORT', 'QUEUED', 'SYNCED', 'CONFLICT'].includes(record.syncStatus)) {
    errors.push('syncStatus is unsupported.');
  }

  const hasLatitude = typeof record.latitude === 'number';
  const hasLongitude = typeof record.longitude === 'number';
  if (hasLatitude !== hasLongitude) {
    errors.push('latitude and longitude must be supplied together.');
  }
  if (hasLatitude && (record.latitude! < -90 || record.latitude! > 90)) {
    errors.push('latitude is outside the EPSG:4326 range.');
  }
  if (hasLongitude && (record.longitude! < -180 || record.longitude! > 180)) {
    errors.push('longitude is outside the EPSG:4326 range.');
  }
  if (record.collectionMethod === 'PHONE_GPS' && record.verificationStatus !== 'UNVERIFIED') {
    errors.push('PHONE_GPS records must remain UNVERIFIED until independently checked.');
  }
  return errors.length === 0 ? { valid: true, errors: [] } : { valid: false, errors };
}

export function validateCaptureProject(project: CaptureProject): CaptureValidationResult {
  const errors: string[] = [];
  if (!project.projectId?.trim()) errors.push('projectId is required.');
  if (!project.organisationId?.trim()) errors.push('organisationId is required.');
  if (!project.name?.trim()) errors.push('name is required.');
  if (!project.projectType?.trim()) errors.push('projectType is required.');
  if (!isIsoTimestamp(project.createdAt)) errors.push('createdAt must be a valid ISO date.');
  if (!isIsoTimestamp(project.updatedAt)) errors.push('updatedAt must be a valid ISO date.');
  return errors.length === 0 ? { valid: true, errors: [] } : { valid: false, errors };
}

export function validateCaptureProperty(property: CaptureProperty): CaptureValidationResult {
  const errors: string[] = [];
  if (!property.propertyId?.trim()) errors.push('propertyId is required.');
  if (!property.organisationId?.trim()) errors.push('organisationId is required.');
  if (!property.name?.trim()) errors.push('Property name is required.');
  if (!property.propertyType?.trim()) errors.push('Property type is required.');
  if (!isIsoTimestamp(property.createdAt)) errors.push('createdAt must be a valid ISO date.');
  if (!isIsoTimestamp(property.updatedAt)) errors.push('updatedAt must be a valid ISO date.');
  return errors.length === 0 ? { valid: true, errors: [] } : { valid: false, errors };
}

export interface CaptureFixtureStore {
  records: Map<string, CaptureRecord>;
  projects: Map<string, CaptureProject>;
}

export function createCaptureFixtureStore(): CaptureFixtureStore {
  return { records: new Map(), projects: new Map() };
}

export function createCaptureDraft(
  store: CaptureFixtureStore,
  record: CaptureRecord
): CaptureRecord {
  const validation = validateCaptureRecord(record);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const draft: CaptureRecord = {
    ...record,
    syncStatus: 'LOCAL',
    verificationStatus: record.collectionMethod === 'PHONE_GPS' ? 'UNVERIFIED' : record.verificationStatus,
  };
  store.records.set(draft.recordId, draft);
  return draft;
}

export function getCaptureRecord(store: CaptureFixtureStore, recordId: string): CaptureRecord | undefined {
  return store.records.get(recordId);
}

export function listCaptureRecords(store: CaptureFixtureStore): CaptureRecord[] {
  return Array.from(store.records.values());
}

export function isCaptureLocalOnly(record: CaptureRecord): boolean {
  return record.syncStatus !== 'SYNCED' &&
    record.syncStatus !== 'CONFLICT' &&
    !record.cloudConflict &&
    !record.cloudOperationId &&
    !record.cloudTombstone &&
    typeof record.captureMetadata?.revision !== 'number';
}

export function updateCaptureDraft(
  store: CaptureFixtureStore,
  recordId: string,
  updates: Partial<CaptureRecord>
): CaptureRecord {
  const current = store.records.get(recordId);
  if (!current) throw new Error('Capture record not found.');
  if (current.syncStatus !== 'LOCAL') throw new Error('Only LOCAL records can be updated.');
  const updated = { ...current, ...updates, recordId, syncStatus: 'LOCAL' as const };
  const validation = validateCaptureRecord(updated);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  store.records.set(recordId, updated);
  return updated;
}

export function prepareCaptureExport(store: CaptureFixtureStore, recordIds?: string[]): CaptureRecord[] {
  const selected = recordIds
    ? recordIds.map((id) => store.records.get(id)).filter((r): r is CaptureRecord => Boolean(r))
    : listCaptureRecords(store);
  return selected.map((record) => ({
    ...record,
    coordinateReferenceSystem: 'EPSG:4326',
  }));
}

export function validateCaptureMedia(media: CaptureMediaReference): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!media.mediaId?.trim()) errors.push('mediaId is required.');
  if (!media.recordId?.trim()) errors.push('Media recordId is required.');
  if (!media.filename?.trim()) errors.push('Media filename is required.');
  if (!media.mimeType?.trim()) errors.push('Media MIME type is required.');
  if (!Number.isFinite(media.size) || media.size < 0) errors.push('Media size is invalid.');
  if (!media.checksum?.trim()) errors.push('Media checksum is required.');
  if (!media.storageReference?.trim()) errors.push('Media storageReference is required.');
  return { valid: errors.length === 0, errors };
}

export function filterCaptureRecords(
  records: CaptureRecord[],
  filters: {
    search?: string;
    recordType?: CaptureRecord['recordType'] | 'ALL';
    projectId?: string | 'ALL';
    propertyId?: string | 'ALL';
  }
): CaptureRecord[] {
  const search = filters.search?.trim().toLowerCase() ?? '';
  return records.filter((record) => {
    if (filters.recordType && filters.recordType !== 'ALL' && record.recordType !== filters.recordType) return false;
    if (filters.projectId && filters.projectId !== 'ALL' && record.projectId !== filters.projectId) return false;
    if (filters.propertyId && filters.propertyId !== 'ALL' && record.propertyId !== filters.propertyId) return false;
    if (!search) return true;
    const haystack = [
      record.title,
      record.description ?? '',
      record.recordId,
      record.projectId ?? '',
      record.propertyId ?? '',
      record.tags.join(' '),
    ].join(' ').toLowerCase();
    return haystack.includes(search);
  });
}
