import type { Timestamp } from 'firebase/firestore';
import type { CaptureRecord } from './captureTypes';

/**
 * A server-maintained projection of existing User Setup authorization.
 * No client may create or modify this document.
 */
export interface CaptureAuthorizationProjection {
  uid: string;
  firebaseUid: string;
  hbaUserId: string;
  organisationId: string;
  active: boolean;
  captureView: boolean;
  captureManage: boolean;
  propertyIds: string[];
  capabilities: Array<'capture.view' | 'capture.manage'>;
  assignedProperties: string[];
  organisationWideCaptureAccess: boolean;
  revision: number;
  updatedAt: Timestamp;
  updatedBy: string;
  validUntil: Timestamp;
  schemaVersion: 1;
}

export interface CaptureCloudRecord
  extends Omit<CaptureRecord, 'propertyId' | 'syncStatus'> {
  propertyId: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  revision: number;
  syncOperationId?: string;
  tombstone?: boolean;
}

export type CaptureTransferStatus =
  | 'LOCAL'
  | 'QUEUED'
  | 'SYNCING'
  | 'SYNCED'
  | 'FAILED'
  | 'CONFLICT';

export interface CaptureSyncConflict {
  recordId: string;
  local: CaptureRecord;
  remote: CaptureCloudRecord;
}

export interface CaptureSyncState {
  status: CaptureTransferStatus;
  lastSuccessfulSync: string | null;
  error?: string;
  conflict?: CaptureSyncConflict;
}

export function detectCaptureRevisionConflict(
  localRevision: number,
  remoteRevision: number
): boolean {
  if (!Number.isInteger(localRevision) || !Number.isInteger(remoteRevision)) return true;
  if (localRevision < 1 || remoteRevision < 1) return true;
  return localRevision !== remoteRevision;
}

export interface CaptureCloudPayload {
  recordId: string;
  organisationId: string;
  projectId?: string;
  propertyId: string | null;
  recordType: CaptureRecord['recordType'];
  title: string;
  description?: string;
  latitude?: number;
  longitude?: number;
  altitude?: number;
  horizontalAccuracy?: number;
  timestamp: string;
  media: CaptureRecord['media'];
  tags: string[];
  relatedEntities: CaptureRecord['relatedEntities'];
  sourceDevice?: string;
  collectionMethod: CaptureRecord['collectionMethod'];
  verificationStatus: CaptureRecord['verificationStatus'];
  coordinateReferenceSystem: 'EPSG:4326';
  captureMetadata: CaptureRecord['captureMetadata'];
  schemaVersion: '1.0';
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  revision: number;
}
