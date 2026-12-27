/**
 * @hba/integration-contract — Canonical Domain Contracts, Runtime Validators,
 * Authority Enforcement, and Deterministic Offline Synchronisation Engine.
 *
 * Covers Stage 8A Sections 2 through 9:
 *  2. Cross-Project Authenticated Backend Contract (ffjrthyf <-> gen-lang-client-0738554975)
 *  3. Read-Only Property & Park Planning Map Spatial Catalogue Contract (Google Maps / WGS84 EPSG:4326)
 *  4. Maintenance Request Contract (Issue reporting -> triage only, never auto Work Order)
 *  5. Read-Only Work-Order Summary Contract & Single-Authority Guard
 *  6. Field Event Contract (8 lifecycle/progress event types + evidence/decision protection)
 *  7. Offline Synchronisation Engine (local queue, deterministic replay, idempotency, conflict review, retry)
 *  8. Media Attachment Metadata Contract (object storage only, base64 prohibited, binary upload disabled)
 *  9. Legacy Maintenance Records Link/Import Contract (no auto-migrate, no delete, no duplicate WOs)
 */

import {
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  checkContractCompatibility,
  type HbaIntegrationErrorCode,
  type ValidationIssue,
  type ValidationResult,
} from './version';
import {
  isValidCanonicalId,
  type AccommodationSiteId,
  type AssetId,
  type ClientId,
  type IntegrationEventId,
  type MaintenanceAreaId,
  type MaintenanceRequestId,
  type MaintenanceZoneId,
  type MapFeatureId,
  type OrganisationId,
  type PropertyId,
  type StaffMemberId,
  type WorkOrderId,
} from './identifiers';

// =========================================================================
// SHARED HELPER VALIDATORS
// =========================================================================

function isNonEmptyString(value: unknown, maxLen = 4000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
}

// =========================================================================
// 2. AUTHENTICATION CONTRACT (SEPARATE FIREBASE PROJECTS)
// =========================================================================

export type IntegrationSourceApplication = 'HBA Hub' | 'HBA Maintenance Studio';

export type PermittedIntegrationOperation =
  | 'SPATIAL_CATALOGUE_READ'
  | 'MAINTENANCE_REQUEST_CREATE'
  | 'MAINTENANCE_REQUEST_READ'
  | 'WORK_ORDER_SUMMARY_READ'
  | 'FIELD_EVENT_SUBMIT'
  | 'ATTACHMENT_METADATA_REGISTER'
  | 'LEGACY_RECORD_LINK_READ';

export const PERMITTED_INTEGRATION_OPERATIONS: readonly PermittedIntegrationOperation[] = [
  'SPATIAL_CATALOGUE_READ',
  'MAINTENANCE_REQUEST_CREATE',
  'MAINTENANCE_REQUEST_READ',
  'WORK_ORDER_SUMMARY_READ',
  'FIELD_EVENT_SUBMIT',
  'ATTACHMENT_METADATA_REGISTER',
  'LEGACY_RECORD_LINK_READ',
] as const;

export type BackendAuthMechanism =
  | 'SERVICE_TO_SERVICE_SIGNED_ASSERTION'
  | 'MUTUAL_TLS_BACKEND_GATEWAY';

export interface BackendCallerIdentity {
  verifiedUid: string;
  staffMemberId?: StaffMemberId;
  emailVerified: boolean;
  sourceApplication: IntegrationSourceApplication;
  sourceFirebaseProjectId: 'ffjrthyf' | 'gen-lang-client-0738554975';
  callerRole: 'hba_admin' | 'client_manager' | 'property_manager' | 'authorised_staff' | 'contractor_viewer';
  /** Verified by the origin backend — never copied from an unverified browser token */
  verifiedByOriginBackend: true;
}

export interface AuthenticatedBackendRequestEnvelope<TPayload = unknown> {
  contractVersion: string;
  requestId: string;
  /** Nonce bound to requestTimestamp for replay protection */
  replayNonce: string;
  requestTimestamp: string;
  authMechanism: BackendAuthMechanism;
  /** Must NEVER be a forwarded raw browser Firebase ID token */
  containsForwardedFirebaseIdToken: false;
  /** Service credentials must NEVER be exposed to browser runtimes */
  executedInBrowserRuntime: false;
  liveAuthEnabled: false;
  caller: BackendCallerIdentity;
  authorizedOrganisationId: OrganisationId;
  authorizedClientId: ClientId;
  authorizedPropertyIds: PropertyId[];
  targetOrganisationId: OrganisationId;
  targetClientId: ClientId;
  targetPropertyId: PropertyId;
  operation: PermittedIntegrationOperation;
  permittedOperations: PermittedIntegrationOperation[];
  auditContext: {
    correlationId: string;
    originService: string;
    ipHash?: string;
    userAgentSummary?: string;
  };
  payload: TPayload;
}

export interface ReplayProtectionRegistry {
  seenNonces: Record<string, string>; // nonce -> requestTimestamp
}

export function validateBackendAuthEnvelope<TPayload>(
  envelope: unknown,
  options: {
    nowIso: string;
    maxClockSkewSeconds?: number;
    replayRegistry?: ReplayProtectionRegistry;
  },
): ValidationResult<AuthenticatedBackendRequestEnvelope<TPayload>> {
  const issues: ValidationIssue[] = [];
  const maxSkewSec = options.maxClockSkewSeconds ?? 300;

  if (!envelope || typeof envelope !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'envelope',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Backend auth envelope must be a non-null object.',
        },
      ],
    };
  }

  const e = envelope as Record<string, unknown>;

  // Version check
  const compat = checkContractCompatibility(String(e.contractVersion ?? ''));
  if (!compat.compatible) {
    issues.push({
      field: 'contractVersion',
      code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      message: compat.reason,
    });
  }

  // Reject insecure token forwarding or browser credential execution
  if (e.containsForwardedFirebaseIdToken !== false) {
    issues.push({
      field: 'containsForwardedFirebaseIdToken',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_TOKEN_FORWARDING_PROHIBITED,
      message:
        'Cross-project Firebase ID token forwarding is prohibited (ffjrthyf and gen-lang-client-0738554975 are separate Firebase projects).',
    });
  }
  if (e.executedInBrowserRuntime !== false) {
    issues.push({
      field: 'executedInBrowserRuntime',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE,
      message:
        'Backend service-to-service integration credentials must never be executed or exposed inside browser runtimes.',
    });
  }

  // Caller verification
  const caller = e.caller as Record<string, unknown> | undefined;
  if (
    !caller ||
    !isValidCanonicalId(caller.verifiedUid) ||
    caller.emailVerified !== true ||
    caller.verifiedByOriginBackend !== true
  ) {
    issues.push({
      field: 'caller',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'Caller identity must be verified by the origin backend with emailVerified=true.',
    });
  } else {
    const expectedProject =
      caller.sourceApplication === 'HBA Hub'
        ? HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId
        : HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;
    if (caller.sourceFirebaseProjectId !== expectedProject) {
      issues.push({
        field: 'caller.sourceFirebaseProjectId',
        code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        message: `Source Firebase project "${String(caller.sourceFirebaseProjectId)}" does not match expected project "${expectedProject}" for ${String(caller.sourceApplication)}.`,
      });
    }
  }

  // Request timestamp & replay protection
  if (!isIsoTimestamp(e.requestTimestamp)) {
    issues.push({
      field: 'requestTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_TIMESTAMP_OUT_OF_WINDOW,
      message: 'requestTimestamp must be a valid ISO-8601 timestamp.',
    });
  } else {
    const reqMs = Date.parse(e.requestTimestamp);
    const nowMs = Date.parse(options.nowIso);
    const skewSec = Math.abs(nowMs - reqMs) / 1000;
    if (skewSec > maxSkewSec) {
      issues.push({
        field: 'requestTimestamp',
        code: HBA_INTEGRATION_ERROR_CODES.AUTH_TIMESTAMP_OUT_OF_WINDOW,
        message: `Request timestamp skew (${Math.round(skewSec)}s) exceeds replay protection window (${maxSkewSec}s).`,
      });
    }
  }

  if (!isNonEmptyString(e.replayNonce, 128)) {
    issues.push({
      field: 'replayNonce',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'replayNonce is required for replay protection.',
    });
  } else if (options.replayRegistry?.seenNonces[e.replayNonce]) {
    issues.push({
      field: 'replayNonce',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_REPLAY_DETECTED,
      message: `Replay detected: nonce "${e.replayNonce}" has already been consumed.`,
    });
  }

  // Client & organisation isolation
  if (
    !isValidCanonicalId(e.authorizedOrganisationId) ||
    !isValidCanonicalId(e.targetOrganisationId) ||
    e.authorizedOrganisationId !== e.targetOrganisationId ||
    !isValidCanonicalId(e.authorizedClientId) ||
    !isValidCanonicalId(e.targetClientId) ||
    e.authorizedClientId !== e.targetClientId
  ) {
    issues.push({
      field: 'targetClientId',
      code: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
      message: 'Target organisation/client does not match caller authorised organisation/client scope.',
    });
  }

  // Property isolation (fail-closed)
  const authProps = Array.isArray(e.authorizedPropertyIds) ? e.authorizedPropertyIds : [];
  if (!isValidCanonicalId(e.targetPropertyId) || !authProps.includes(e.targetPropertyId)) {
    issues.push({
      field: 'targetPropertyId',
      code: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
      message: `Target property "${String(e.targetPropertyId)}" is outside caller authorisedPropertyIds scope.`,
    });
  }

  // Permitted operation check
  const permittedOps = Array.isArray(e.permittedOperations) ? e.permittedOperations : [];
  if (
    !PERMITTED_INTEGRATION_OPERATIONS.includes(e.operation as PermittedIntegrationOperation) ||
    !permittedOps.includes(e.operation)
  ) {
    issues.push({
      field: 'operation',
      code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
      message: `Operation "${String(e.operation)}" is not permitted for this caller assertion.`,
    });
  }

  // Audit info
  const audit = e.auditContext as Record<string, unknown> | undefined;
  if (!audit || !isNonEmptyString(audit.correlationId, 128) || !isNonEmptyString(audit.originService, 128)) {
    issues.push({
      field: 'auditContext',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'auditContext with correlationId and originService is required.',
    });
  }

  if (issues.length === 0 && options.replayRegistry && typeof e.replayNonce === 'string' && typeof e.requestTimestamp === 'string') {
    options.replayRegistry.seenNonces[e.replayNonce] = e.requestTimestamp;
  }

  return issues.length === 0
    ? { valid: true, value: e as unknown as AuthenticatedBackendRequestEnvelope<TPayload>, issues: [] }
    : { valid: false, issues };
}

// =========================================================================
// 3. PROPERTY & MAP SPATIAL CATALOGUE CONTRACT (HBA HUB AUTHORITATIVE)
// =========================================================================

export const AUTHORITATIVE_MAP_CRS = 'EPSG:4326' as const;

export type SpatialFeatureCategory =
  | 'BUILT_IN_SITE_POINT'
  | 'CUSTOM_POINT'
  | 'CUSTOM_LINE'
  | 'CUSTOM_POLYGON'
  | 'INFRASTRUCTURE_POINT';

export type SpatialFeatureStatus = 'Active' | 'Inactive' | 'Archived';

export interface Wgs84Coordinate {
  latitude: number;
  longitude: number;
}

export type SpatialFeatureOptionalGeometry =
  | { type: 'Point'; coordinates: [number, number] } // [lng, lat] GeoJSON WGS84
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'Polygon'; coordinates: [number, number][][] };

export interface SpatialCatalogueFeature {
  propertyId: PropertyId;
  featureId: MapFeatureId;
  featureCategory: SpatialFeatureCategory;
  siteCode?: string;
  accommodationSiteId?: AccommodationSiteId;
  latitude: number;
  longitude: number;
  /**
   * Optional geometry ONLY when authored inside HBA Hub (custom point/line/polygon).
   * Built-in accommodation sites are point features — Maintenance Studio MUST NOT invent site polygons.
   */
  optionalGeometry?: SpatialFeatureOptionalGeometry;
  coordinateReferenceSystem: typeof AUTHORITATIVE_MAP_CRS;
  /** Nullable / snapshot hash because HBA Hub currently has no dedicated map versioning service */
  sourceVersion: string | null;
  featureStatus: SpatialFeatureStatus;
  readOnlyAuthoritativeGeometry: true;
}

export interface SpatialCatalogueResponse {
  contractVersion: string;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  hbaHubPropertyAlias: string;
  authoritativeOwner: 'HBA Hub';
  mapEngine: 'Google Maps JavaScript API';
  coordinateReferenceSystem: typeof AUTHORITATIVE_MAP_CRS;
  georeferencingTransformationsPreserved: true;
  authoritativeSiteBoundaryPolygonsAvailable: false;
  mapVersioningServiceAvailable: false;
  snapshotGeneratedAt: string;
  sourceVersion: string | null;
  readOnlyAuthoritativeGeometry: true;
  features: SpatialCatalogueFeature[];
}

export function isValidWgs84Coordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function validateSpatialCatalogueFeature(
  feature: unknown,
): ValidationResult<SpatialCatalogueFeature> {
  const issues: ValidationIssue[] = [];
  if (!feature || typeof feature !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'feature',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Spatial catalogue feature must be an object.',
        },
      ],
    };
  }

  const f = feature as Record<string, unknown>;
  if (!isValidCanonicalId(f.propertyId)) {
    issues.push({
      field: 'propertyId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid propertyId is required.',
    });
  }
  if (!isValidCanonicalId(f.featureId)) {
    issues.push({
      field: 'featureId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Stable featureId is required.',
    });
  }
  if (!isValidWgs84Coordinate(f.latitude, f.longitude)) {
    issues.push({
      field: 'latitude,longitude',
      code: HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE,
      message: 'Coordinates must be valid WGS84 EPSG:4326 numbers (lat [-90,90], lng [-180,180]).',
    });
  }
  if (f.coordinateReferenceSystem !== AUTHORITATIVE_MAP_CRS) {
    issues.push({
      field: 'coordinateReferenceSystem',
      code: HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE,
      message: `Coordinate reference system must be "${AUTHORITATIVE_MAP_CRS}".`,
    });
  }
  if (f.readOnlyAuthoritativeGeometry !== true) {
    issues.push({
      field: 'readOnlyAuthoritativeGeometry',
      code: HBA_INTEGRATION_ERROR_CODES.READ_ONLY_MAP_MUTATION_PROHIBITED,
      message: 'Authoritative HBA Hub spatial features must be strictly read-only.',
    });
  }

  // Built-in site features in HBA Hub are point features — never invent authoritative site boundary polygons
  if (
    f.featureCategory === 'BUILT_IN_SITE_POINT' &&
    f.optionalGeometry &&
    typeof f.optionalGeometry === 'object' &&
    (f.optionalGeometry as { type?: string }).type === 'Polygon'
  ) {
    issues.push({
      field: 'optionalGeometry',
      code: HBA_INTEGRATION_ERROR_CODES.INVENTED_SITE_POLYGON_PROHIBITED,
      message:
        'HBA Hub has no authoritative site boundary polygons; Maintenance Studio must not invent site polygons on BUILT_IN_SITE_POINT features.',
    });
  }

  // Validate optional geometry coordinates if present
  if (f.optionalGeometry && typeof f.optionalGeometry === 'object') {
    const geom = f.optionalGeometry as { type?: string; coordinates?: unknown };
    const checkPair = (pair: unknown, label: string) => {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isValidWgs84Coordinate(pair[1], pair[0]) // GeoJSON order: [lng, lat]
      ) {
        issues.push({
          field: label,
          code: HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE,
          message: `Invalid GeoJSON [lng, lat] WGS84 pair at ${label}.`,
        });
      }
    };
    if (geom.type === 'Point') {
      checkPair(geom.coordinates, 'optionalGeometry.coordinates');
    } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((pt, idx) => checkPair(pt, `optionalGeometry.coordinates[${idx}]`));
    } else if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      (geom.coordinates as unknown[]).forEach((ring, rIdx) => {
        if (Array.isArray(ring)) {
          ring.forEach((pt, pIdx) => checkPair(pt, `optionalGeometry.coordinates[${rIdx}][${pIdx}]`));
        }
      });
    }
  }

  return issues.length === 0
    ? { valid: true, value: f as unknown as SpatialCatalogueFeature, issues: [] }
    : { valid: false, issues };
}

export function assertReadOnlyMapProtection(
  attemptedAction:
    | 'READ_SPATIAL_CATALOGUE'
    | 'STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY'
    | 'MODIFY_HBA_HUB_FEATURE_GEOMETRY'
    | 'ALTER_GEOREFERENCING_TRANSFORM'
    | 'INVENT_AUTHORITATIVE_SITE_POLYGON',
): { allowed: boolean; code?: HbaIntegrationErrorCode; reason: string } {
  if (
    attemptedAction === 'READ_SPATIAL_CATALOGUE' ||
    attemptedAction === 'STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY'
  ) {
    return {
      allowed: true,
      reason: `Action ${attemptedAction} preserves HBA Hub authoritative Park Planning Map integrity.`,
    };
  }
  if (attemptedAction === 'INVENT_AUTHORITATIVE_SITE_POLYGON') {
    return {
      allowed: false,
      code: HBA_INTEGRATION_ERROR_CODES.INVENTED_SITE_POLYGON_PROHIBITED,
      reason: 'Inventing authoritative accommodation site polygons is prohibited.',
    };
  }
  return {
    allowed: false,
    code: HBA_INTEGRATION_ERROR_CODES.READ_ONLY_MAP_MUTATION_PROHIBITED,
    reason: `Action ${attemptedAction} is prohibited; HBA Hub Park Planning Map geometry and transformations are strictly read-only.`,
  };
}

// =========================================================================
// 4. MAINTENANCE REQUEST CONTRACT (ISSUE REPORTING -> TRIAGE ONLY)
// =========================================================================

export type MaintenanceRequestPrioritySuggestion = 'Safety Critical' | 'High' | 'Medium' | 'Low';

export type MaintenanceRequestStatus =
  | 'Submitted'
  | 'Under Review'
  | 'Promoted to Work Order'
  | 'Declined'
  | 'Duplicate';

export interface MaintenanceRequest {
  contractVersion: string;
  requestId: MaintenanceRequestId;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  mapFeatureId?: MapFeatureId;
  siteReference?: string;
  accommodationSiteId?: AccommodationSiteId;
  location: {
    description: string;
    coordinate?: Wgs84Coordinate;
    coordinateReferenceSystem?: typeof AUTHORITATIVE_MAP_CRS;
  };
  description: string;
  prioritySuggestion: MaintenanceRequestPrioritySuggestion;
  reporterIdentity: {
    uid: string;
    staffMemberId?: StaffMemberId;
    displayName: string;
    sourceApplication: 'HBA Hub';
  };
  reportTimestamp: string;
  supportingAttachmentIds: string[];
  requestStatus: MaintenanceRequestStatus;
  /** Hard invariant: submitting a request NEVER automatically creates a Work Order */
  autoCreatesWorkOrder: false;
  /** Populated ONLY after authorised Maintenance Studio review workflow promotes the request */
  promotedWorkOrderId: WorkOrderId | null;
}

export function validateMaintenanceRequest(
  request: unknown,
): ValidationResult<MaintenanceRequest> {
  const issues: ValidationIssue[] = [];
  if (!request || typeof request !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'request',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Maintenance request must be an object.',
        },
      ],
    };
  }

  const r = request as Record<string, unknown>;
  const compat = checkContractCompatibility(String(r.contractVersion ?? ''));
  if (!compat.compatible) {
    issues.push({
      field: 'contractVersion',
      code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      message: compat.reason,
    });
  }
  if (!isValidCanonicalId(r.requestId)) {
    issues.push({
      field: 'requestId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid requestId is required.',
    });
  }
  if (!isValidCanonicalId(r.organisationId) || !isValidCanonicalId(r.clientId) || !isValidCanonicalId(r.propertyId)) {
    issues.push({
      field: 'organisationId,clientId,propertyId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid organisationId, clientId, and propertyId are required.',
    });
  }
  if (!isNonEmptyString(r.description, 2000)) {
    issues.push({
      field: 'description',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Non-empty issue description (max 2000 chars) is required.',
    });
  }
  const loc = r.location as Record<string, unknown> | undefined;
  if (!loc || !isNonEmptyString(loc.description, 500)) {
    issues.push({
      field: 'location.description',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Location description is required.',
    });
  } else if (loc.coordinate !== undefined) {
    const c = loc.coordinate as Record<string, unknown>;
    if (!isValidWgs84Coordinate(c?.latitude, c?.longitude)) {
      issues.push({
        field: 'location.coordinate',
        code: HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE,
        message: 'Provided location coordinate must be valid WGS84 EPSG:4326.',
      });
    }
  }
  const rep = r.reporterIdentity as Record<string, unknown> | undefined;
  if (!rep || !isValidCanonicalId(rep.uid) || !isNonEmptyString(rep.displayName, 160)) {
    issues.push({
      field: 'reporterIdentity',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Verified reporterIdentity (uid and displayName) is required.',
    });
  }
  if (!isIsoTimestamp(r.reportTimestamp)) {
    issues.push({
      field: 'reportTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'reportTimestamp must be a valid ISO-8601 timestamp.',
    });
  }
  if (r.autoCreatesWorkOrder !== false) {
    issues.push({
      field: 'autoCreatesWorkOrder',
      code: HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION,
      message: 'HBA Hub maintenance requests must never automatically create a formal work order.',
    });
  }
  if (r.requestStatus === 'Submitted' && r.promotedWorkOrderId !== null) {
    issues.push({
      field: 'promotedWorkOrderId',
      code: HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION,
      message: 'A newly Submitted request cannot carry a pre-assigned promotedWorkOrderId.',
    });
  }

  return issues.length === 0
    ? { valid: true, value: r as unknown as MaintenanceRequest, issues: [] }
    : { valid: false, issues };
}

// =========================================================================
// 5. READ-ONLY WORK ORDER SUMMARY CONTRACT (STUDIO SOLE AUTHORITY)
// =========================================================================

export type CanonicalWorkOrderStatus =
  | 'Draft'
  | 'Ready to Schedule'
  | 'Scheduled'
  | 'In Progress'
  | 'Blocked'
  | 'Awaiting Approval'
  | 'Awaiting External Action'
  | 'Completed'
  | 'Cancelled';

export interface WorkOrderSummary {
  contractVersion: string;
  workOrderId: WorkOrderId;
  workOrderCode: string;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  maintenanceAreaId: MaintenanceAreaId;
  maintenanceAreaName: string;
  maintenanceZoneId?: MaintenanceZoneId;
  maintenanceZoneName?: string;
  location: {
    description: string;
    mapFeatureId?: MapFeatureId;
    accommodationSiteIds?: AccommodationSiteId[];
    coordinate?: Wgs84Coordinate;
  };
  description: string;
  priority: 'Safety Critical' | 'High' | 'Medium' | 'Low';
  assignedStaffOrTeam: {
    executingParty: string;
    assignedStaffIds: StaffMemberId[];
  };
  scheduledDate: string | null;
  scheduledSlot: string | null;
  currentStatus: CanonicalWorkOrderStatus;
  relevantInstructions: string;
  version: number;
  lastUpdatedTimestamp: string;
  soleAuthority: 'HBA Maintenance Studio';
  readOnlyForHbaHub: true;
}

export type WorkOrderAttemptedAction =
  | 'READ_SUMMARY'
  | 'SUBMIT_FIELD_EVENT'
  | 'CREATE_WORK_ORDER'
  | 'DELETE_WORK_ORDER'
  | 'CANCEL_WORK_ORDER'
  | 'APPROVE_WORK_ORDER'
  | 'MODIFY_SCHEDULE_OR_DECISION_HISTORY';

export function assertWorkOrderAuthority(
  sourceApp: IntegrationSourceApplication,
  action: WorkOrderAttemptedAction,
): { allowed: boolean; code?: HbaIntegrationErrorCode; reason: string } {
  if (sourceApp === 'HBA Maintenance Studio') {
    return { allowed: true, reason: 'HBA Maintenance Studio is the sole authority for formal work orders.' };
  }
  if (action === 'READ_SUMMARY' || action === 'SUBMIT_FIELD_EVENT') {
    return { allowed: true, reason: `HBA Hub is permitted to perform ${action}.` };
  }
  return {
    allowed: false,
    code:
      action === 'MODIFY_SCHEDULE_OR_DECISION_HISTORY'
        ? HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED
        : HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION,
    reason: `HBA Hub is prohibited from executing ${action}. Only HBA Maintenance Studio may create, delete, cancel, approve, or schedule formal work orders.`,
  };
}

export function validateWorkOrderSummary(summary: unknown): ValidationResult<WorkOrderSummary> {
  const issues: ValidationIssue[] = [];
  if (!summary || typeof summary !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'summary',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'WorkOrderSummary must be an object.',
        },
      ],
    };
  }
  const w = summary as Record<string, unknown>;
  if (!isValidCanonicalId(w.workOrderId) || !isValidCanonicalId(w.propertyId) || !isValidCanonicalId(w.clientId)) {
    issues.push({
      field: 'workOrderId,clientId,propertyId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'workOrderId, clientId, and propertyId must be valid canonical IDs.',
    });
  }
  if (typeof w.version !== 'number' || !Number.isInteger(w.version) || w.version < 1) {
    issues.push({
      field: 'version',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'WorkOrderSummary version must be a positive integer.',
    });
  }
  if (w.soleAuthority !== 'HBA Maintenance Studio' || w.readOnlyForHbaHub !== true) {
    issues.push({
      field: 'soleAuthority',
      code: HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION,
      message: 'WorkOrderSummary must explicitly declare HBA Maintenance Studio as sole authority and readOnlyForHbaHub=true.',
    });
  }
  if (!isIsoTimestamp(w.lastUpdatedTimestamp)) {
    issues.push({
      field: 'lastUpdatedTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'lastUpdatedTimestamp must be a valid ISO-8601 timestamp.',
    });
  }
  return issues.length === 0
    ? { valid: true, value: w as unknown as WorkOrderSummary, issues: [] }
    : { valid: false, issues };
}

// =========================================================================
// 6. FIELD EVENT CONTRACT (ALL 8 EVENT TYPES)
// =========================================================================

export const FIELD_EVENT_TYPES = [
  'WORK_STARTED',
  'WORK_PAUSED',
  'WORK_RESUMED',
  'PROGRESS_UPDATED',
  'WORK_PARTIALLY_COMPLETED',
  'WORK_COMPLETED',
  'ADDITIONAL_PROBLEM_REPORTED',
  'SUPPORTING_EVIDENCE_ADDED',
] as const;

export type FieldEventType = (typeof FIELD_EVENT_TYPES)[number];

export interface FieldEventPayload {
  progressPct?: number;
  note?: string;
  pauseReason?: string;
  partialCompletionSummary?: string;
  remainingWorkNote?: string;
  completionSummary?: string;
  hoursSpent?: number;
  additionalProblemDescription?: string;
  additionalProblemSeverity?: MaintenanceRequestPrioritySuggestion;
  attachmentIds?: string[];
  /** Explicit guard: field events must NEVER attempt to overwrite scheduling decisions or historical evidence */
  attemptsScheduleOrDecisionMutation?: boolean;
}

export interface CanonicalFieldEvent {
  contractVersion: string;
  eventId: IntegrationEventId;
  workOrderId: WorkOrderId;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  actorIdentity: {
    uid: string;
    staffMemberId?: StaffMemberId;
    displayName: string;
    role: 'hba_admin' | 'client_manager' | 'property_manager' | 'authorised_staff' | 'contractor_viewer';
  };
  eventType: FieldEventType;
  clientTimestamp: string;
  /** Set by Maintenance Studio when received; null while still queued offline on field device */
  serverReceivedTimestamp: string | null;
  expectedWorkOrderVersion: number;
  idempotencyKey: string;
  /** Monotonic per-device sequence number for deterministic offline replay */
  offlineSequenceNumber: number;
  payload: FieldEventPayload;
}

export function validateFieldEvent(event: unknown): ValidationResult<CanonicalFieldEvent> {
  const issues: ValidationIssue[] = [];
  if (!event || typeof event !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'event',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Field event must be an object.',
        },
      ],
    };
  }
  const ev = event as Record<string, unknown>;
  const compat = checkContractCompatibility(String(ev.contractVersion ?? ''));
  if (!compat.compatible) {
    issues.push({
      field: 'contractVersion',
      code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      message: compat.reason,
    });
  }
  if (!isValidCanonicalId(ev.eventId) || !isValidCanonicalId(ev.workOrderId)) {
    issues.push({
      field: 'eventId,workOrderId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid eventId and workOrderId are required.',
    });
  }
  if (
    !isValidCanonicalId(ev.organisationId) ||
    !isValidCanonicalId(ev.clientId) ||
    !isValidCanonicalId(ev.propertyId)
  ) {
    issues.push({
      field: 'organisationId,clientId,propertyId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid organisationId, clientId, and propertyId are required.',
    });
  }
  if (!FIELD_EVENT_TYPES.includes(ev.eventType as FieldEventType)) {
    issues.push({
      field: 'eventType',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Unsupported field eventType "${String(ev.eventType)}".`,
    });
  }
  if (!isIsoTimestamp(ev.clientTimestamp)) {
    issues.push({
      field: 'clientTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'clientTimestamp must be a valid ISO-8601 timestamp.',
    });
  }
  if (ev.serverReceivedTimestamp !== null && !isIsoTimestamp(ev.serverReceivedTimestamp)) {
    issues.push({
      field: 'serverReceivedTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'serverReceivedTimestamp must be null or a valid ISO-8601 timestamp.',
    });
  }
  if (
    typeof ev.expectedWorkOrderVersion !== 'number' ||
    !Number.isInteger(ev.expectedWorkOrderVersion) ||
    ev.expectedWorkOrderVersion < 1
  ) {
    issues.push({
      field: 'expectedWorkOrderVersion',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'expectedWorkOrderVersion must be a positive integer.',
    });
  }
  if (!isNonEmptyString(ev.idempotencyKey, 256)) {
    issues.push({
      field: 'idempotencyKey',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Deterministic idempotencyKey is required.',
    });
  }
  const actor = ev.actorIdentity as Record<string, unknown> | undefined;
  if (!actor || !isValidCanonicalId(actor.uid) || !isNonEmptyString(actor.displayName, 160)) {
    issues.push({
      field: 'actorIdentity',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'actorIdentity with uid and displayName is required.',
    });
  } else if (actor.role === 'contractor_viewer') {
    issues.push({
      field: 'actorIdentity.role',
      code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
      message: 'contractor_viewer is read-only and cannot submit mutating field events.',
    });
  }

  const payload = (ev.payload ?? {}) as FieldEventPayload;
  if (payload.attemptsScheduleOrDecisionMutation === true) {
    issues.push({
      field: 'payload.attemptsScheduleOrDecisionMutation',
      code: HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED,
      message: 'Field events cannot modify scheduling decisions or immutable historical evidence.',
    });
  }
  if (ev.eventType === 'WORK_COMPLETED' && !isNonEmptyString(payload.completionSummary, 2000)) {
    issues.push({
      field: 'payload.completionSummary',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'WORK_COMPLETED requires a non-empty completionSummary.',
    });
  }
  if (
    ev.eventType === 'ADDITIONAL_PROBLEM_REPORTED' &&
    !isNonEmptyString(payload.additionalProblemDescription, 2000)
  ) {
    issues.push({
      field: 'payload.additionalProblemDescription',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'ADDITIONAL_PROBLEM_REPORTED requires additionalProblemDescription.',
    });
  }

  return issues.length === 0
    ? { valid: true, value: ev as unknown as CanonicalFieldEvent, issues: [] }
    : { valid: false, issues };
}

// =========================================================================
// 7. OFFLINE SYNCHRONISATION ENGINE
// =========================================================================

export type OfflineQueueItemStatus =
  | 'QUEUED_LOCAL'
  | 'IN_FLIGHT_AWAITING_CONFIRMATION'
  | 'SYNCHRONISED'
  | 'RETRY_SCHEDULED'
  | 'CONFLICT_PENDING_MANAGER_REVIEW'
  | 'REJECTED_PERMANENT';

export interface OfflineQueueItem {
  queueId: string;
  event: CanonicalFieldEvent;
  syncStatus: OfflineQueueItemStatus;
  attemptCount: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  serverConfirmedAt: string | null;
  lastErrorCode: HbaIntegrationErrorCode | null;
  lastMessage: string;
}

export interface ManagerConflictReviewItem {
  conflictId: string;
  eventId: IntegrationEventId;
  workOrderId: WorkOrderId;
  clientId: ClientId;
  propertyId: PropertyId;
  expectedVersion: number;
  actualServerVersion: number;
  actualServerStatus: CanonicalWorkOrderStatus;
  preservedEvent: CanonicalFieldEvent;
  detectedAt: string;
  reviewStatus: 'Pending Manager Review';
}

export interface FieldEventReceipt {
  accepted: boolean;
  status:
    | 'ACCEPTED'
    | 'DUPLICATE_ALREADY_PROCESSED'
    | 'CONFLICT_MANAGER_REVIEW_REQUIRED'
    | 'REJECTED';
  eventId: IntegrationEventId;
  idempotencyKey: string;
  serverReceivedTimestamp: string;
  newWorkOrderVersion?: number;
  errorCode?: HbaIntegrationErrorCode;
  message: string;
}

export interface StudioFieldEventProcessorState {
  workOrders: Record<string, WorkOrderSummary>;
  processedIdempotencyKeys: Record<string, IntegrationEventId>;
  conflicts: ManagerConflictReviewItem[];
  additionalProblemsQueued: {
    sourceEventId: IntegrationEventId;
    workOrderId: WorkOrderId;
    clientId: ClientId;
    propertyId: PropertyId;
    description: string;
    severity: MaintenanceRequestPrioritySuggestion;
    createdAt: string;
  }[];
  auditTrail: {
    eventId: IntegrationEventId;
    idempotencyKey: string;
    workOrderId: WorkOrderId;
    eventType: FieldEventType;
    clientTimestamp: string;
    serverReceivedTimestamp: string;
    receiptStatus: FieldEventReceipt['status'];
    message: string;
  }[];
}

export function enqueueOfflineFieldEvent(
  queue: readonly OfflineQueueItem[],
  event: CanonicalFieldEvent,
): OfflineQueueItem[] {
  // Prevent duplicate local queueing of same idempotencyKey
  if (queue.some((q) => q.event.idempotencyKey === event.idempotencyKey)) {
    return [...queue];
  }
  return [
    ...queue,
    {
      queueId: `oq-${event.eventId}`,
      event: { ...event, serverReceivedTimestamp: null },
      syncStatus: 'QUEUED_LOCAL',
      attemptCount: 0,
      lastAttemptAt: null,
      nextRetryAt: null,
      serverConfirmedAt: null,
      lastErrorCode: null,
      lastMessage: 'Queued locally while awaiting receiving-service confirmation.',
    },
  ];
}

export function sortOfflineQueueDeterministically(
  queue: readonly OfflineQueueItem[],
): OfflineQueueItem[] {
  return [...queue].sort((a, b) => {
    if (a.event.offlineSequenceNumber !== b.event.offlineSequenceNumber) {
      return a.event.offlineSequenceNumber - b.event.offlineSequenceNumber;
    }
    const tsCmp = a.event.clientTimestamp.localeCompare(b.event.clientTimestamp);
    if (tsCmp !== 0) return tsCmp;
    return a.event.eventId.localeCompare(b.event.eventId);
  });
}

/**
 * Marks an offline event as SYNCHRONISED strictly upon explicit receiving-service confirmation.
 * Transient failures transition to RETRY_SCHEDULED; version conflicts preserve payload for manager review.
 */
export function applyServerReceiptToQueueItem(
  item: OfflineQueueItem,
  receipt: FieldEventReceipt | null,
  attemptTimestamp: string,
  retryDelaySeconds = 60,
): OfflineQueueItem {
  // Never mark synchronised without explicit confirmation from receiving service
  if (!receipt) {
    const nextMs = Date.parse(attemptTimestamp) + retryDelaySeconds * 1000 * Math.pow(2, Math.min(item.attemptCount, 5));
    return {
      ...item,
      syncStatus: 'RETRY_SCHEDULED',
      attemptCount: item.attemptCount + 1,
      lastAttemptAt: attemptTimestamp,
      nextRetryAt: new Date(nextMs).toISOString(),
      serverConfirmedAt: null,
      lastErrorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
      lastMessage: 'No confirmation received from receiving service; retry scheduled.',
    };
  }

  if (receipt.status === 'ACCEPTED' || receipt.status === 'DUPLICATE_ALREADY_PROCESSED') {
    return {
      ...item,
      event: { ...item.event, serverReceivedTimestamp: receipt.serverReceivedTimestamp },
      syncStatus: 'SYNCHRONISED',
      attemptCount: item.attemptCount + 1,
      lastAttemptAt: attemptTimestamp,
      nextRetryAt: null,
      serverConfirmedAt: receipt.serverReceivedTimestamp,
      lastErrorCode: receipt.errorCode ?? null,
      lastMessage: receipt.message,
    };
  }

  if (receipt.status === 'CONFLICT_MANAGER_REVIEW_REQUIRED') {
    return {
      ...item,
      syncStatus: 'CONFLICT_PENDING_MANAGER_REVIEW',
      attemptCount: item.attemptCount + 1,
      lastAttemptAt: attemptTimestamp,
      nextRetryAt: null,
      serverConfirmedAt: null,
      lastErrorCode: receipt.errorCode ?? HBA_INTEGRATION_ERROR_CODES.STALE_WORK_ORDER_VERSION,
      lastMessage: receipt.message,
    };
  }

  return {
    ...item,
    syncStatus: 'REJECTED_PERMANENT',
    attemptCount: item.attemptCount + 1,
    lastAttemptAt: attemptTimestamp,
    nextRetryAt: null,
    serverConfirmedAt: null,
    lastErrorCode: receipt.errorCode ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
    lastMessage: receipt.message,
  };
}

/**
 * Maintenance Studio server-side deterministic processor for a validated field event.
 * Never silently overwrites newer work-order versions or terminal statuses.
 */
export function processStudioFieldEvent(
  state: StudioFieldEventProcessorState,
  event: CanonicalFieldEvent,
  serverReceivedTimestamp: string,
): { nextState: StudioFieldEventProcessorState; receipt: FieldEventReceipt } {
  const nextState: StudioFieldEventProcessorState = {
    workOrders: { ...state.workOrders },
    processedIdempotencyKeys: { ...state.processedIdempotencyKeys },
    conflicts: [...state.conflicts],
    additionalProblemsQueued: [...state.additionalProblemsQueued],
    auditTrail: [...state.auditTrail],
  };

  const finish = (receipt: FieldEventReceipt) => {
    nextState.auditTrail.push({
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      workOrderId: event.workOrderId,
      eventType: event.eventType,
      clientTimestamp: event.clientTimestamp,
      serverReceivedTimestamp,
      receiptStatus: receipt.status,
      message: receipt.message,
    });
    return { nextState, receipt };
  };

  const validation = validateFieldEvent(event);
  if (!validation.valid) {
    return finish({
      accepted: false,
      status: 'REJECTED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: validation.issues[0].code,
      message: validation.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
    });
  }

  // Duplicate prevention via idempotency key
  const priorEventId = state.processedIdempotencyKeys[event.idempotencyKey];
  if (priorEventId) {
    return finish({
      accepted: true,
      status: 'DUPLICATE_ALREADY_PROCESSED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
      message: `Duplicate event ignored via idempotencyKey (originally processed as ${priorEventId}).`,
    });
  }

  const wo = state.workOrders[event.workOrderId];
  if (!wo) {
    return finish({
      accepted: false,
      status: 'REJECTED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_NOT_FOUND,
      message: `Work order ${event.workOrderId} does not exist in Maintenance Studio.`,
    });
  }

  // Strict client & property isolation
  if (wo.organisationId !== event.organisationId || wo.clientId !== event.clientId) {
    return finish({
      accepted: false,
      status: 'REJECTED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
      message: 'Field event organisation/client does not match authoritative work order tenant.',
    });
  }
  if (wo.propertyId !== event.propertyId) {
    return finish({
      accepted: false,
      status: 'REJECTED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
      message: 'Field event propertyId does not match authoritative work order property.',
    });
  }

  // Terminal status conflict check
  if (wo.currentStatus === 'Completed' || wo.currentStatus === 'Cancelled') {
    nextState.processedIdempotencyKeys[event.idempotencyKey] = event.eventId;
    nextState.conflicts.push({
      conflictId: `conf-${event.eventId}`,
      eventId: event.eventId,
      workOrderId: wo.workOrderId,
      clientId: wo.clientId,
      propertyId: wo.propertyId,
      expectedVersion: event.expectedWorkOrderVersion,
      actualServerVersion: wo.version,
      actualServerStatus: wo.currentStatus,
      preservedEvent: { ...event, serverReceivedTimestamp },
      detectedAt: serverReceivedTimestamp,
      reviewStatus: 'Pending Manager Review',
    });
    return finish({
      accepted: false,
      status: 'CONFLICT_MANAGER_REVIEW_REQUIRED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.TERMINAL_WORK_ORDER_CONFLICT,
      message: `Work order ${wo.workOrderCode} is already ${wo.currentStatus}; event preserved for manager review without overwriting.`,
    });
  }

  // Stale work-order version check (never silently overwrite newer work-order data)
  if (event.expectedWorkOrderVersion !== wo.version) {
    nextState.processedIdempotencyKeys[event.idempotencyKey] = event.eventId;
    nextState.conflicts.push({
      conflictId: `conf-${event.eventId}`,
      eventId: event.eventId,
      workOrderId: wo.workOrderId,
      clientId: wo.clientId,
      propertyId: wo.propertyId,
      expectedVersion: event.expectedWorkOrderVersion,
      actualServerVersion: wo.version,
      actualServerStatus: wo.currentStatus,
      preservedEvent: { ...event, serverReceivedTimestamp },
      detectedAt: serverReceivedTimestamp,
      reviewStatus: 'Pending Manager Review',
    });
    return finish({
      accepted: false,
      status: 'CONFLICT_MANAGER_REVIEW_REQUIRED',
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      serverReceivedTimestamp,
      errorCode: HBA_INTEGRATION_ERROR_CODES.STALE_WORK_ORDER_VERSION,
      message: `Stale work-order version (expected v${event.expectedWorkOrderVersion}, current v${wo.version}); event queued for manager review without overwriting.`,
    });
  }

  // Apply authorised field event
  let nextStatus: CanonicalWorkOrderStatus = wo.currentStatus;
  if (event.eventType === 'WORK_STARTED' || event.eventType === 'WORK_RESUMED') {
    nextStatus = 'In Progress';
  } else if (event.eventType === 'WORK_PAUSED') {
    nextStatus = 'Blocked';
  } else if (event.eventType === 'WORK_COMPLETED') {
    nextStatus = 'Completed';
  } else if (event.eventType === 'ADDITIONAL_PROBLEM_REPORTED') {
    nextState.additionalProblemsQueued.push({
      sourceEventId: event.eventId,
      workOrderId: wo.workOrderId,
      clientId: wo.clientId,
      propertyId: wo.propertyId,
      description: event.payload.additionalProblemDescription ?? '',
      severity: event.payload.additionalProblemSeverity ?? 'Medium',
      createdAt: serverReceivedTimestamp,
    });
  }

  const nextVersion = wo.version + 1;
  nextState.processedIdempotencyKeys[event.idempotencyKey] = event.eventId;
  nextState.workOrders[wo.workOrderId] = {
    ...wo,
    currentStatus: nextStatus,
    version: nextVersion,
    lastUpdatedTimestamp: serverReceivedTimestamp,
  };

  return finish({
    accepted: true,
    status: 'ACCEPTED',
    eventId: event.eventId,
    idempotencyKey: event.idempotencyKey,
    serverReceivedTimestamp,
    newWorkOrderVersion: nextVersion,
    message: `Applied ${event.eventType} to ${wo.workOrderCode} (v${wo.version} -> v${nextVersion}).`,
  });
}

// =========================================================================
// 8. MEDIA ATTACHMENTS METADATA CONTRACT (OBJECT STORAGE ONLY)
// =========================================================================

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
] as const;

export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export interface MediaAttachmentMetadata {
  contractVersion: string;
  attachmentId: string;
  relatedEntityType: 'MAINTENANCE_REQUEST' | 'WORK_ORDER';
  relatedEntityId: MaintenanceRequestId | WorkOrderId;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  fileName: string;
  fileType: AllowedAttachmentMimeType;
  sizeBytes: number;
  sha256Checksum: string;
  /** Object storage reference URI (e.g. gs:// or https:// object path); base64/data URIs prohibited */
  storageReference: string;
  uploadedBy: {
    uid: string;
    staffMemberId?: StaffMemberId;
    displayName: string;
  };
  uploadTimestamp: string;
  accessPermissions: {
    clientScopedOnly: true;
    authorisedPropertyId: PropertyId;
    allowedRoles: ('hba_admin' | 'client_manager' | 'property_manager' | 'authorised_staff' | 'contractor_viewer')[];
    publicReadProhibited: true;
  };
  embeddedBase64Prohibited: true;
  assumesFirebaseStorageConfigured: false;
  binaryUploadEnabled: false;
}

export function validateMediaAttachmentMetadata(
  attachment: unknown,
): ValidationResult<MediaAttachmentMetadata> {
  const issues: ValidationIssue[] = [];
  if (!attachment || typeof attachment !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'attachment',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Attachment metadata must be an object.',
        },
      ],
    };
  }
  const a = attachment as Record<string, unknown>;

  if (!isValidCanonicalId(a.attachmentId) || !isValidCanonicalId(a.relatedEntityId)) {
    issues.push({
      field: 'attachmentId,relatedEntityId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid attachmentId and relatedEntityId are required.',
    });
  }
  if (!isValidCanonicalId(a.organisationId) || !isValidCanonicalId(a.clientId) || !isValidCanonicalId(a.propertyId)) {
    issues.push({
      field: 'organisationId,clientId,propertyId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Valid organisationId, clientId, and propertyId are required.',
    });
  }
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(a.fileType as AllowedAttachmentMimeType)) {
    issues.push({
      field: 'fileType',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `File type "${String(a.fileType)}" is not in allowed attachment MIME types.`,
    });
  }
  if (typeof a.sizeBytes !== 'number' || a.sizeBytes <= 0 || a.sizeBytes > 25 * 1024 * 1024) {
    issues.push({
      field: 'sizeBytes',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'sizeBytes must be between 1 byte and 25 MB.',
    });
  }

  // Strictly block base64/data URIs and unsafe URI schemes
  const ref = typeof a.storageReference === 'string' ? a.storageReference.trim() : '';
  if (!ref) {
    issues.push({
      field: 'storageReference',
      code: HBA_INTEGRATION_ERROR_CODES.UNSAFE_STORAGE_URI,
      message: 'storageReference object storage URI is required.',
    });
  } else if (/^data:/i.test(ref) || /;base64,/i.test(ref)) {
    issues.push({
      field: 'storageReference',
      code: HBA_INTEGRATION_ERROR_CODES.EMBEDDED_BASE64_ATTACHMENT_PROHIBITED,
      message: 'Embedded base64/data URI attachments are prohibited; use object storage references only.',
    });
  } else if (!/^(gs:\/\/|https:\/\/|object-storage-pending:\/\/)/i.test(ref)) {
    issues.push({
      field: 'storageReference',
      code: HBA_INTEGRATION_ERROR_CODES.UNSAFE_STORAGE_URI,
      message: 'storageReference must use an approved object storage scheme (gs://, https://, or object-storage-pending://).',
    });
  }

  // Also reject any accidental raw base64 property attached to payload
  if ('base64Data' in a || 'inlineBinary' in a) {
    issues.push({
      field: 'base64Data',
      code: HBA_INTEGRATION_ERROR_CODES.EMBEDDED_BASE64_ATTACHMENT_PROHIBITED,
      message: 'Raw base64Data or inlineBinary fields must never be embedded inside Firestore attachment metadata.',
    });
  }

  if (!isIsoTimestamp(a.uploadTimestamp)) {
    issues.push({
      field: 'uploadTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'uploadTimestamp must be a valid ISO-8601 timestamp.',
    });
  }

  const perms = a.accessPermissions as Record<string, unknown> | undefined;
  if (
    !perms ||
    perms.clientScopedOnly !== true ||
    perms.publicReadProhibited !== true ||
    perms.authorisedPropertyId !== a.propertyId
  ) {
    issues.push({
      field: 'accessPermissions',
      code: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
      message: 'accessPermissions must enforce clientScopedOnly=true, publicReadProhibited=true, and matching authorisedPropertyId.',
    });
  }

  if (a.binaryUploadEnabled !== false) {
    issues.push({
      field: 'binaryUploadEnabled',
      code: HBA_INTEGRATION_ERROR_CODES.BINARY_UPLOAD_DISABLED,
      message: 'Binary upload integration must remain disabled (binaryUploadEnabled: false) in Stage 8A.',
    });
  }

  return issues.length === 0
    ? { valid: true, value: a as unknown as MediaAttachmentMetadata, issues: [] }
    : { valid: false, issues };
}

// =========================================================================
// 9. LEGACY MAINTENANCE RECORDS LINK / IMPORT CONTRACT
// =========================================================================

export const LEGACY_HBA_HUB_RECORD_SOURCES = [
  'MAINTENANCE_COMMUNICATION_LOG',
  'PARK_PLANNING_MAP_WORKS_NOTES',
  'DAILY_BRIEFING_TASKS',
  'NOTES_WORKSPACE_REMINDERS',
  'BSCP_NAVIGATOR_MAINTENANCE_RECORDS',
] as const;

export type LegacyHbaHubRecordSource = (typeof LEGACY_HBA_HUB_RECORD_SOURCES)[number];

export interface LegacyMaintenanceRecordLink {
  contractVersion: string;
  linkId: string;
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  sourceSystem: 'HBA Hub';
  sourceModule: LegacyHbaHubRecordSource;
  originalSourceRecordId: string;
  originalCreatedAt: string;
  originalAuthor?: string;
  summary: string;
  linkedMaintenanceRequestId: MaintenanceRequestId | null;
  linkedWorkOrderId: WorkOrderId | null;
  /** Explicit safeguards: no automatic migration, no deletion of historical records, no duplicate WOs */
  linkMode: 'READ_ONLY_REFERENCE_LINK' | 'MANUAL_MANAGER_IMPORT_CANDIDATE';
  autoMigrateProhibited: true;
  deleteOriginalProhibited: true;
  createDuplicateWorkOrderProhibited: true;
}

export function validateLegacyRecordLink(
  link: unknown,
): ValidationResult<LegacyMaintenanceRecordLink> {
  const issues: ValidationIssue[] = [];
  if (!link || typeof link !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'link',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Legacy record link must be an object.',
        },
      ],
    };
  }
  const l = link as Record<string, unknown>;
  if (!isValidCanonicalId(l.linkId) || !isNonEmptyString(l.originalSourceRecordId, 256)) {
    issues.push({
      field: 'linkId,originalSourceRecordId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'linkId and preserved originalSourceRecordId are required.',
    });
  }
  if (!LEGACY_HBA_HUB_RECORD_SOURCES.includes(l.sourceModule as LegacyHbaHubRecordSource)) {
    issues.push({
      field: 'sourceModule',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Unsupported legacy HBA Hub sourceModule "${String(l.sourceModule)}".`,
    });
  }
  if (
    l.autoMigrateProhibited !== true ||
    l.deleteOriginalProhibited !== true ||
    l.createDuplicateWorkOrderProhibited !== true
  ) {
    issues.push({
      field: 'safeguards',
      code: HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED,
      message:
        'Legacy record links must enforce autoMigrateProhibited=true, deleteOriginalProhibited=true, and createDuplicateWorkOrderProhibited=true.',
    });
  }
  return issues.length === 0
    ? { valid: true, value: l as unknown as LegacyMaintenanceRecordLink, issues: [] }
    : { valid: false, issues };
}

export const STAGE8A_CONTRACT_METADATA = {
  packageName: '@hba/integration-contract' as const,
  contractVersion: HBA_CONTRACT_VERSION,
  firebaseProjects: HBA_FIREBASE_PROJECTS,
  liveIntegrationEnabled: false as const,
  binaryUploadEnabled: false as const,
  legacyAutoMigrationEnabled: false as const,
  authoritativeMapCrs: AUTHORITATIVE_MAP_CRS,
  fieldEventTypes: FIELD_EVENT_TYPES,
  legacySources: LEGACY_HBA_HUB_RECORD_SOURCES,
} as const;
