export const CAPTURE_RECORD_TYPES = [
  'GENERAL_NOTE',
  'FIELD_OBSERVATION',
  'POI',
  'ASSET',
  'PHOTO_LOCATION',
  'SURVEY_OBSERVATION',
  'GCP_CANDIDATE',
  'ROUTE_NOTE',
  'PROJECT_DOCUMENT',
] as const;

export type CaptureRecordType = (typeof CAPTURE_RECORD_TYPES)[number];
export type CaptureVerificationStatus = 'DRAFT' | 'REVIEWED' | 'VERIFIED' | 'UNVERIFIED';
export type CaptureSyncStatus = 'LOCAL' | 'PENDING_EXPORT' | 'QUEUED' | 'SYNCED' | 'CONFLICT';
export type CaptureMediaStorageStatus = 'STAGED' | 'SAVED' | 'MISSING';
export type CaptureCollectionMethod = 'MANUAL' | 'PHONE_GPS' | 'CAMERA' | 'SURVEY_IMPORT' | 'OTHER';

export interface CaptureCoordinates {
  latitude: number;
  longitude: number;
  altitude?: number;
  horizontalAccuracy?: number;
}

export interface CaptureMediaReference {
  mediaId: string;
  recordId: string;
  mediaType: 'PHOTO' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'OTHER';
  filename: string;
  mimeType: string;
  size: number;
  checksum: string;
  storageReference: string;
  captureTimestamp: string;
  gpsMetadata?: Record<string, unknown>;
  storageStatus?: CaptureMediaStorageStatus;
}

export interface CaptureRelatedEntity {
  entityType: 'HOSPITALITY_PROPERTY' | 'GUEST' | 'ENQUIRY' | 'TASK' | 'PMS_BOOKING' | 'PROJECT' | 'CUSTOM';
  entityId: string;
  relationship?: string;
}

export interface CaptureRecord {
  recordId: string;
  organisationId: string;
  projectId?: string;
  propertyId?: string;
  recordType: CaptureRecordType;
  title: string;
  description?: string;
  latitude?: number;
  longitude?: number;
  altitude?: number;
  horizontalAccuracy?: number;
  timestamp: string;
  media: CaptureMediaReference[];
  tags: string[];
  relatedEntities: CaptureRelatedEntity[];
  sourceDevice?: string;
  collectionMethod: CaptureCollectionMethod;
  verificationStatus: CaptureVerificationStatus;
  syncStatus: CaptureSyncStatus;
  coordinateReferenceSystem: 'EPSG:4326';
  captureMetadata: Record<string, unknown>;
  schemaVersion: '1.0';
  cloudTombstone?: boolean;
  cloudOperationId?: string;
  cloudConflict?: {
    local: CaptureRecord;
    remote: CaptureRecord;
  };
}

export interface CaptureProject {
  projectId: string;
  organisationId: string;
  name: string;
  description?: string;
  projectType: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  propertyIds?: string[];
}

export interface CaptureProperty {
  propertyId: string;
  organisationId: string;
  name: string;
  code?: string;
  propertyType: string;
  location?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CaptureLookupPreset {
  presetId: string;
  organisationId: string;
  kind: 'TAG' | 'DEVICE' | 'PROJECT_TYPE';
  label: string;
  createdAt: string;
}
