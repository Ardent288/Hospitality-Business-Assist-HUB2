/**
 * Maintenance Studio Integration Contracts & Disabled Integration Gate (Phase F).
 *
 * Defines provider-neutral, strongly typed contracts between:
 *  - HBA Hub (Park & Venue Management Authority)
 *  - HBA Maintenance Studio (Formal Maintenance Work-Order Authority)
 *
 * INTEGRATION STATUS: INTENTIONALLY DISABLED (`enabled: false`).
 * No live endpoints, webhooks, or cross-project calls are active.
 */

import type { HbaUserRole } from '../types/hba';
import {
  DEFAULT_HBA_CLIENT,
  getPropertyIdentifierRecord,
  resolveCanonicalPropertyId,
} from './propertyIdentifierRegistry';
import type { SpatialCatalogueGeometry, Wgs84CoordinateReference } from './spatialCatalogueContract';

export const MAINTENANCE_STUDIO_CONTRACT_VERSION = '1.0.0-prep' as const;

export const MAINTENANCE_STUDIO_INTEGRATION_CONFIG = Object.freeze({
  enabled: false as const,
  contractVersion: MAINTENANCE_STUDIO_CONTRACT_VERSION,
  workOrderAuthority: 'HBA_MAINTENANCE_STUDIO' as const,
  parkManagementAuthority: 'HBA_HUB' as const,
  reason:
    'Maintenance Studio integration is intentionally disabled during foundation preparation. Requires manual approval, security rule deployment, and identity reconciliation.',
});

export function isMaintenanceStudioIntegrationEnabled(): false {
  return MAINTENANCE_STUDIO_INTEGRATION_CONFIG.enabled;
}

export function assertMaintenanceStudioIntegrationDisabled(): void {
  if (MAINTENANCE_STUDIO_INTEGRATION_CONFIG.enabled) {
    throw new Error('Maintenance Studio integration must remain disabled during preparation.');
  }
}

// ---------------------------------------------------------------------------
// 1. Property, Site & Map Feature References
// ---------------------------------------------------------------------------

export interface IntegrationPropertyReference {
  clientId: string;
  organisationId: string;
  propertyId: string; // Canonical ID (e.g. 'BSCP', 'DEMO-RMS', or future dynamic ID)
  hubSlugId: string; // Legacy Hub slug alias (e.g. 'bridport-seaside')
  displayName: string;
  timezone: string;
}

export interface IntegrationSiteReference {
  propertyId: string;
  featureId: string; // Canonical map feature ID (e.g. 'site-14', 'site-cabin')
  siteCode: string; // Short code (e.g. '14', 'CABIN', 'AMN-161')
  siteCategory: string; // e.g. 'Powered Site', 'Camp Site', 'Annual Site', 'Cabin', 'Facility'
  label: string;
  precinct?: string;
}

export interface IntegrationMapFeatureReference {
  propertyId: string;
  featureId: string;
  featureCategory: string;
  siteCode: string;
  latitude: number;
  longitude: number;
  coordinateReference: Readonly<Wgs84CoordinateReference>;
  geometry?: SpatialCatalogueGeometry;
  sourceDataVersion: string;
}

// ---------------------------------------------------------------------------
// 2. Staff Identity Reference
// ---------------------------------------------------------------------------

export interface IntegrationStaffIdentity {
  /** Stable Firebase Auth UID when available. */
  firebaseUid: string;
  /** Preserved legacy HBA Hub directory ID (optional during transition). */
  legacyDirectoryId?: string;
  email: string;
  displayName: string;
  clientId: string;
  organisationId: string;
  role: HbaUserRole;
  assignedProperties: readonly string[];
  active: boolean;
}

// ---------------------------------------------------------------------------
// 3. Maintenance Fault Submission (HBA Hub -> Maintenance Studio)
// ---------------------------------------------------------------------------

export type FaultSubmissionPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export interface FaultMediaAttachmentRef {
  mediaId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Cloud Storage URI or staged reference (never inline base64 in Firestore documents). */
  storageUri: string;
  capturedAt: string;
}

export interface MaintenanceFaultSubmission {
  contractVersion: typeof MAINTENANCE_STUDIO_CONTRACT_VERSION;
  submissionId: string;
  idempotencyKey: string;
  property: IntegrationPropertyReference;
  site?: IntegrationSiteReference;
  mapFeature?: IntegrationMapFeatureReference;
  assetReference?: {
    assetId?: string;
    assetLabel: string;
    assetCategory?: string;
  };
  title: string;
  description: string;
  category: string;
  priority: FaultSubmissionPriority;
  reportedBy: Pick<IntegrationStaffIdentity, 'firebaseUid' | 'email' | 'displayName'>;
  reportedAt: string; // ISO-8601
  attachments: readonly FaultMediaAttachmentRef[];
  sourceModule:
    | 'park_planning_map'
    | 'maintenance_log'
    | 'notes_workspace'
    | 'hba_capture'
    | 'daily_briefing';
  sourceRecordId?: string;
}

// ---------------------------------------------------------------------------
// 4. Work-Order Status Display (Maintenance Studio -> HBA Hub, Read-Only)
// ---------------------------------------------------------------------------

export type MaintenanceWorkOrderStatus =
  | 'Submitted'
  | 'Triaged'
  | 'Scheduled'
  | 'In Progress'
  | 'Awaiting Parts'
  | 'On Hold'
  | 'Completed'
  | 'Verified'
  | 'Cancelled';

export interface WorkOrderStatusDisplay {
  contractVersion: typeof MAINTENANCE_STUDIO_CONTRACT_VERSION;
  authority: 'HBA_MAINTENANCE_STUDIO';
  workOrderId: string;
  workOrderNumber: string;
  clientId: string;
  propertyId: string;
  featureId?: string;
  siteCode?: string;
  maintenanceZoneId?: string; // Owned exclusively by Maintenance Studio
  latitude?: number;
  longitude?: number;
  title: string;
  category: string;
  status: MaintenanceWorkOrderStatus;
  priority: FaultSubmissionPriority;
  assignedTechnicianName?: string;
  assignedTechnicianUid?: string;
  scheduledFor?: string; // ISO-8601
  dueAt?: string; // ISO-8601
  updatedAt: string; // ISO-8601
  deepLinkUrl?: string;
}

// ---------------------------------------------------------------------------
// 5. Field Progress Updates & Completion Records
// ---------------------------------------------------------------------------

export interface FieldProgressUpdateEvent {
  contractVersion: typeof MAINTENANCE_STUDIO_CONTRACT_VERSION;
  eventId: string;
  workOrderId: string;
  propertyId: string;
  previousStatus: MaintenanceWorkOrderStatus;
  newStatus: MaintenanceWorkOrderStatus;
  summary: string;
  updatedByUid: string;
  updatedByName: string;
  occurredAt: string; // ISO-8601
  checklistCompletedCount?: number;
  checklistTotalCount?: number;
  attachmentRefs?: readonly FaultMediaAttachmentRef[];
}

export interface WorkOrderCompletionRecord {
  contractVersion: typeof MAINTENANCE_STUDIO_CONTRACT_VERSION;
  completionId: string;
  workOrderId: string;
  workOrderNumber: string;
  propertyId: string;
  featureId?: string;
  siteCode?: string;
  completedByUid: string;
  completedByName: string;
  completedAt: string; // ISO-8601
  verifiedByUid?: string;
  verifiedAt?: string;
  resolutionSummary: string;
  labourMinutes?: number;
  totalCostExGst?: number;
  completionAttachments: readonly FaultMediaAttachmentRef[];
  followUpRequired: boolean;
}

// ---------------------------------------------------------------------------
// 6. Contract Builders & Validators (Pure, Local, Zero Network Calls)
// ---------------------------------------------------------------------------

export function buildIntegrationPropertyReference(
  rawPropertyId: string
): IntegrationPropertyReference | null {
  const canonical = resolveCanonicalPropertyId(rawPropertyId);
  if (!canonical) return null;
  const record = getPropertyIdentifierRecord(canonical);
  if (!record) return null;
  return {
    clientId: record.clientId ?? DEFAULT_HBA_CLIENT.clientId,
    organisationId: record.organisationId,
    propertyId: record.canonicalId,
    hubSlugId: record.hubSlugId,
    displayName: record.displayName,
    timezone: record.timezone,
  };
}

export interface ContractValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateFaultSubmission(
  submission: MaintenanceFaultSubmission
): ContractValidationResult {
  const errors: string[] = [];

  if (submission.contractVersion !== MAINTENANCE_STUDIO_CONTRACT_VERSION) {
    errors.push(`Unsupported contractVersion "${String(submission.contractVersion)}".`);
  }
  if (!submission.submissionId.trim()) errors.push('submissionId is required.');
  if (!submission.idempotencyKey.trim()) errors.push('idempotencyKey is required.');
  if (!resolveCanonicalPropertyId(submission.property?.propertyId)) {
    errors.push(`Unknown propertyId "${submission.property?.propertyId ?? ''}".`);
  }
  if (!submission.title.trim()) errors.push('title is required.');
  if (!submission.description.trim()) errors.push('description is required.');
  if (!submission.reportedBy?.firebaseUid?.trim()) {
    errors.push('reportedBy.firebaseUid is required.');
  }
  if (submission.mapFeature) {
    if (
      submission.mapFeature.coordinateReference.crs !== 'EPSG:4326' ||
      !Number.isFinite(submission.mapFeature.latitude) ||
      !Number.isFinite(submission.mapFeature.longitude) ||
      submission.mapFeature.latitude < -90 ||
      submission.mapFeature.latitude > 90 ||
      submission.mapFeature.longitude < -180 ||
      submission.mapFeature.longitude > 180
    ) {
      errors.push('mapFeature coordinates must be valid WGS84 (EPSG:4326) decimal degrees.');
    }
    if (
      resolveCanonicalPropertyId(submission.mapFeature.propertyId) !==
      resolveCanonicalPropertyId(submission.property?.propertyId)
    ) {
      errors.push('mapFeature.propertyId must match property.propertyId.');
    }
  }
  for (const attachment of submission.attachments) {
    if (attachment.storageUri.startsWith('data:')) {
      errors.push(
        `Attachment "${attachment.filename}" uses inline base64 data URI; Cloud Storage URI is required.`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
