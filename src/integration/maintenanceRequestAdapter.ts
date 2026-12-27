/**
 * Stage 8B Phase 4 — Maintenance Request & Attachment Metadata Adapter.
 *
 * Constructs and validates HBA Hub maintenance issue reports using the canonical
 * `@hba/integration-contract@1.0.0` `MaintenanceRequest` and `MediaAttachmentMetadata`
 * schemas.
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Submitting a MaintenanceRequest NEVER automatically creates a formal Work Order
 *   (`autoCreatesWorkOrder: false`, `promotedWorkOrderId: null`).
 * - Attachments use object storage metadata references ONLY — embedded base64/data
 *   URIs are rejected and binary upload remains disabled (`binaryUploadEnabled: false`).
 * - Caller property scope is enforced fail-closed.
 * - Live submission to Maintenance Studio remains DISABLED (`liveIntegrationEnabled: false`).
 */

import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  AUTHORITATIVE_MAP_CRS,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  validateMaintenanceRequest,
  validateMediaAttachmentMetadata,
  type AllowedAttachmentMimeType,
  type HbaIntegrationErrorCode,
  type MaintenanceRequest,
  type MaintenanceRequestPrioritySuggestion,
  type MediaAttachmentMetadata,
  type ValidationIssue,
  type Wgs84Coordinate,
} from '@hba/integration-contract';
import {
  isContractPropertyAuthorizedForHubUser,
  resolveHubContractPropertyMapping,
} from './contractIdentifiers';

export interface CreateHubAttachmentMetadataInput {
  attachmentId: string;
  relatedEntityType: 'MAINTENANCE_REQUEST' | 'WORK_ORDER';
  relatedEntityId: string;
  propertyId: string;
  callerAssignedProperties: readonly string[];
  fileName: string;
  fileType: string;
  sizeBytes: number;
  sha256Checksum: string;
  storageReference: string;
  uploadedBy: {
    uid: string;
    staffMemberId?: string;
    displayName: string;
  };
  uploadTimestamp?: string;
  allowedRoles?: MediaAttachmentMetadata['accessPermissions']['allowedRoles'];
}

export interface AttachmentMetadataBuildResult {
  valid: boolean;
  attachment?: MediaAttachmentMetadata;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export interface CreateHubMaintenanceRequestInput {
  requestId: string;
  /** Any valid HBA Hub code (`BSCP`), slug (`bridport-seaside`), or Studio ID (`prop-bridport`). */
  propertyId: string;
  callerAssignedProperties: readonly string[];
  mapFeatureId?: string;
  siteReference?: string;
  accommodationSiteId?: string;
  locationDescription: string;
  coordinate?: Wgs84Coordinate;
  description: string;
  prioritySuggestion: MaintenanceRequestPrioritySuggestion;
  reporterIdentity: {
    uid: string;
    staffMemberId?: string;
    displayName: string;
  };
  reportTimestamp?: string;
  supportingAttachmentIds?: readonly string[];
  attachments?: readonly MediaAttachmentMetadata[];
}

export interface MaintenanceRequestBuildResult {
  valid: boolean;
  request?: MaintenanceRequest;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export interface DisabledSubmissionGateResult {
  submitted: false;
  liveIntegrationEnabled: false;
  workOrderCreated: false;
  errorCode: HbaIntegrationErrorCode;
  reason: string;
  requestValid: boolean;
  issues: ValidationIssue[];
}

const DEFAULT_ATTACHMENT_ALLOWED_ROLES: MediaAttachmentMetadata['accessPermissions']['allowedRoles'] =
  ['hba_admin', 'client_manager', 'property_manager', 'authorised_staff'];

/**
 * Builds and validates a canonical `MediaAttachmentMetadata` record for a
 * Maintenance Request or Work Order without enabling binary upload or allowing base64.
 */
export function buildValidatedAttachmentMetadata(
  input: CreateHubAttachmentMetadataInput
): AttachmentMetadataBuildResult {
  const auth = isContractPropertyAuthorizedForHubUser(
    input.propertyId,
    input.callerAssignedProperties
  );
  if (!auth.authorized || !auth.mapping) {
    const mappingCheck = resolveHubContractPropertyMapping(input.propertyId);
    const code = !mappingCheck.found
      ? mappingCheck.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING
      : HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION;
    return {
      valid: false,
      errorCode: code,
      issues: [{ field: 'propertyId', code, message: auth.reason }],
    };
  }

  const mapping = auth.mapping;
  const candidate = {
    contractVersion: HBA_CONTRACT_VERSION,
    attachmentId: input.attachmentId,
    relatedEntityType: input.relatedEntityType,
    relatedEntityId: input.relatedEntityId,
    organisationId: mapping.organisationId,
    clientId: mapping.clientId,
    propertyId: mapping.canonicalPropertyId,
    fileName: input.fileName,
    fileType: input.fileType as AllowedAttachmentMimeType,
    sizeBytes: input.sizeBytes,
    sha256Checksum: input.sha256Checksum,
    storageReference: input.storageReference,
    uploadedBy: {
      uid: input.uploadedBy.uid,
      ...(input.uploadedBy.staffMemberId
        ? { staffMemberId: input.uploadedBy.staffMemberId }
        : {}),
      displayName: input.uploadedBy.displayName,
    },
    uploadTimestamp: input.uploadTimestamp ?? new Date().toISOString(),
    accessPermissions: {
      clientScopedOnly: true as const,
      authorisedPropertyId: mapping.canonicalPropertyId,
      allowedRoles: input.allowedRoles ?? [...DEFAULT_ATTACHMENT_ALLOWED_ROLES],
      publicReadProhibited: true as const,
    },
    embeddedBase64Prohibited: true as const,
    assumesFirebaseStorageConfigured: false as const,
    binaryUploadEnabled: false as const,
  };

  const validation = validateMediaAttachmentMetadata(candidate);
  if (!validation.valid || !validation.value) {
    return {
      valid: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  return {
    valid: true,
    attachment: Object.freeze(validation.value),
    issues: [],
  };
}

/**
 * Constructs and validates a canonical `@hba/integration-contract` `MaintenanceRequest`
 * originating from HBA Hub.
 *
 * Guarantees `autoCreatesWorkOrder: false`, `promotedWorkOrderId: null`, and
 * strict caller property isolation.
 */
export function buildValidatedMaintenanceRequest(
  input: CreateHubMaintenanceRequestInput
): MaintenanceRequestBuildResult {
  const auth = isContractPropertyAuthorizedForHubUser(
    input.propertyId,
    input.callerAssignedProperties
  );
  if (!auth.authorized || !auth.mapping) {
    const mappingCheck = resolveHubContractPropertyMapping(input.propertyId);
    const code = !mappingCheck.found
      ? mappingCheck.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING
      : HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION;
    return {
      valid: false,
      errorCode: code,
      issues: [{ field: 'propertyId', code, message: auth.reason }],
    };
  }

  const mapping = auth.mapping;
  const attachmentIssues: ValidationIssue[] = [];
  const collectedAttachmentIds = new Set<string>(input.supportingAttachmentIds ?? []);

  for (const att of input.attachments ?? []) {
    const attResult = validateMediaAttachmentMetadata(att);
    if (!attResult.valid) {
      for (const issue of attResult.issues) {
        attachmentIssues.push({
          field: `attachments[${att.attachmentId}].${issue.field}`,
          code: issue.code,
          message: issue.message,
        });
      }
      continue;
    }
    if (att.propertyId !== mapping.canonicalPropertyId || att.clientId !== mapping.clientId) {
      attachmentIssues.push({
        field: `attachments[${att.attachmentId}].propertyId`,
        code: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
        message: 'Attachment client/property scope does not match MaintenanceRequest scope.',
      });
      continue;
    }
    collectedAttachmentIds.add(att.attachmentId);
  }

  if (attachmentIssues.length > 0) {
    return {
      valid: false,
      errorCode: attachmentIssues[0].code,
      issues: attachmentIssues,
    };
  }

  const candidate: MaintenanceRequest = {
    contractVersion: HBA_CONTRACT_VERSION,
    requestId: input.requestId,
    organisationId: mapping.organisationId,
    clientId: mapping.clientId,
    propertyId: mapping.canonicalPropertyId,
    ...(input.mapFeatureId ? { mapFeatureId: input.mapFeatureId } : {}),
    ...(input.siteReference ? { siteReference: input.siteReference } : {}),
    ...(input.accommodationSiteId
      ? { accommodationSiteId: input.accommodationSiteId }
      : {}),
    location: {
      description: input.locationDescription,
      ...(input.coordinate
        ? {
            coordinate: input.coordinate,
            coordinateReferenceSystem: AUTHORITATIVE_MAP_CRS,
          }
        : {}),
    },
    description: input.description,
    prioritySuggestion: input.prioritySuggestion,
    reporterIdentity: {
      uid: input.reporterIdentity.uid,
      ...(input.reporterIdentity.staffMemberId
        ? { staffMemberId: input.reporterIdentity.staffMemberId }
        : {}),
      displayName: input.reporterIdentity.displayName,
      sourceApplication: 'HBA Hub',
    },
    reportTimestamp: input.reportTimestamp ?? new Date().toISOString(),
    supportingAttachmentIds: Array.from(collectedAttachmentIds),
    requestStatus: 'Submitted',
    autoCreatesWorkOrder: false,
    promotedWorkOrderId: null,
  };

  const validation = validateMaintenanceRequest(candidate);
  if (!validation.valid || !validation.value) {
    return {
      valid: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  return {
    valid: true,
    request: Object.freeze(validation.value),
    issues: [],
  };
}

/**
 * Disabled live-submission gate for HBA Hub Maintenance Requests.
 * Validates the payload against `@hba/integration-contract` and ALWAYS refuses
 * live transmission while `liveIntegrationEnabled === false`.
 */
export function submitMaintenanceRequestDisabledGate(
  request: unknown
): DisabledSubmissionGateResult {
  const validation = validateMaintenanceRequest(request);
  if (!validation.valid) {
    return {
      submitted: false,
      liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
      workOrderCreated: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      reason: 'MaintenanceRequest failed canonical contract validation; submission blocked.',
      requestValid: false,
      issues: validation.issues,
    };
  }

  return {
    submitted: false,
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    workOrderCreated: false,
    errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
    reason:
      'Live Maintenance Studio request submission is disabled in Stage 8B. Payload validated locally; no network call occurred and no work order was created.',
    requestValid: true,
    issues: [],
  };
}

export { ALLOWED_ATTACHMENT_MIME_TYPES };
