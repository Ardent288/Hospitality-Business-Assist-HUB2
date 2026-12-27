/**
 * Stage 8C.1 — Cross-Project Identity Mapping Model & Local Validation Registry.
 *
 * Enforces strict separation between:
 * - HBA Hub Firebase project: `ffjrthyf`
 * - HBA Maintenance Studio Firebase project: `gen-lang-client-0738554975`
 *
 * NON-NEGOTIABLE SECURITY INVARIANTS:
 * 1. Firebase UIDs from different projects are NEVER assumed to represent the same person.
 * 2. Matching email addresses alone NEVER establish cross-project permissions.
 * 3. Every cross-project mapping requires explicit administrator approval with
 *    independent UID binding confirmation and an audit reference.
 * 4. Unmapped users, revoked mappings, suspended/disabled accounts, role mismatches,
 *    cross-client requests, and cross-property requests fail closed.
 * 5. Live identity mappings remain disabled in Stage 8C.1 (`liveIdentityMappingEnabled: false`).
 * 6. Automated mapping operations NEVER grant new administrator privileges.
 */

import {
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  isValidCanonicalId,
  type BackendCallerIdentity,
  type HbaIntegrationErrorCode,
  type IntegrationSourceApplication,
  type PermittedIntegrationOperation,
  type ValidationIssue,
  type ValidationResult,
} from '@hba/integration-contract';
import { resolveHubContractPropertyMapping } from './contractIdentifiers';

export type CrossProjectFirebaseId =
  | typeof HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId
  | typeof HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;

export type CrossProjectApprovedRole = BackendCallerIdentity['callerRole'];

export type CrossProjectMappingStatus =
  | 'PENDING_APPROVAL'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'REVOKED';

export type CrossProjectAccountStatus = 'ACTIVE' | 'DISABLED' | 'SUSPENDED';

export interface CrossProjectApprovalAuthority {
  approverUid: string;
  approverRole: 'hba_admin';
  explicitAdminApproval: true;
  independentUidBindingConfirmed: true;
}

export interface CrossProjectRevocationStatus {
  revoked: boolean;
  revokedAt: string | null;
  revokedByUid: string | null;
  reason: string | null;
}

export interface CrossProjectIdentityMapping {
  mappingId: string;
  sourceApplication: IntegrationSourceApplication;
  sourceFirebaseProject: CrossProjectFirebaseId;
  sourceUid: string;
  destinationApplication: IntegrationSourceApplication;
  destinationFirebaseProject: CrossProjectFirebaseId;
  destinationUid: string;
  clientId: string;
  propertyId: string;
  approvedRole: CrossProjectApprovedRole;
  approvalAuthority: CrossProjectApprovalAuthority;
  approvalTimestamp: string;
  mappingStatus: CrossProjectMappingStatus;
  revocationStatus: CrossProjectRevocationStatus;
  accountStatus: CrossProjectAccountStatus;
  auditReference: string;
  /** Hard invariant: matching email addresses alone MUST NEVER grant cross-project access. */
  emailMatchOnlyProhibited: true;
  /** Hard Stage 8C.1 invariant: no live cross-project identity bindings are activated yet. */
  liveIdentityMappingEnabled: false;
}

export interface CrossProjectIdentityResolutionInput {
  sourceApplication: IntegrationSourceApplication;
  sourceFirebaseProject: CrossProjectFirebaseId;
  sourceUid: string;
  targetClientId: string;
  targetPropertyId: string;
  requiredOperation?: PermittedIntegrationOperation;
}

export interface CrossProjectIdentityResolutionResult {
  authorized: boolean;
  mapping?: CrossProjectIdentityMapping;
  errorCode?: HbaIntegrationErrorCode;
  denialCategory?:
    | 'UNMAPPED_USER'
    | 'EMAIL_MATCH_PROHIBITED'
    | 'MAPPING_NOT_ACTIVE'
    | 'MAPPING_REVOKED'
    | 'ACCOUNT_DISABLED_OR_SUSPENDED'
    | 'TENANT_CLIENT_MISMATCH'
    | 'PROPERTY_SCOPE_MISMATCH'
    | 'OPERATION_NOT_PERMITTED'
    | 'CONFLICTING_IDENTITY';
  reason: string;
}

const VALID_APPROVED_ROLES: readonly CrossProjectApprovedRole[] = [
  'hba_admin',
  'client_manager',
  'property_manager',
  'authorised_staff',
  'contractor_viewer',
] as const;

const ROLE_PERMITTED_OPERATIONS: Readonly<
  Record<CrossProjectApprovedRole, readonly PermittedIntegrationOperation[]>
> = Object.freeze({
  hba_admin: [
    'SPATIAL_CATALOGUE_READ',
    'MAINTENANCE_REQUEST_CREATE',
    'MAINTENANCE_REQUEST_READ',
    'WORK_ORDER_SUMMARY_READ',
    'FIELD_EVENT_SUBMIT',
    'ATTACHMENT_METADATA_REGISTER',
    'LEGACY_RECORD_LINK_READ',
  ],
  client_manager: [
    'SPATIAL_CATALOGUE_READ',
    'MAINTENANCE_REQUEST_CREATE',
    'MAINTENANCE_REQUEST_READ',
    'WORK_ORDER_SUMMARY_READ',
    'FIELD_EVENT_SUBMIT',
    'ATTACHMENT_METADATA_REGISTER',
    'LEGACY_RECORD_LINK_READ',
  ],
  property_manager: [
    'SPATIAL_CATALOGUE_READ',
    'MAINTENANCE_REQUEST_CREATE',
    'MAINTENANCE_REQUEST_READ',
    'WORK_ORDER_SUMMARY_READ',
    'FIELD_EVENT_SUBMIT',
    'ATTACHMENT_METADATA_REGISTER',
    'LEGACY_RECORD_LINK_READ',
  ],
  authorised_staff: [
    'SPATIAL_CATALOGUE_READ',
    'MAINTENANCE_REQUEST_CREATE',
    'MAINTENANCE_REQUEST_READ',
    'WORK_ORDER_SUMMARY_READ',
    'FIELD_EVENT_SUBMIT',
    'ATTACHMENT_METADATA_REGISTER',
  ],
  contractor_viewer: ['WORK_ORDER_SUMMARY_READ'],
});

function expectedProjectForApplication(app: IntegrationSourceApplication): CrossProjectFirebaseId {
  return app === 'HBA Hub'
    ? HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId
    : HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 20 && !Number.isNaN(Date.parse(value));
}

/**
 * Validates a `CrossProjectIdentityMapping` record against all Stage 8C.1
 * cross-project boundary, admin approval, revocation, and canonical property rules.
 */
export function validateCrossProjectIdentityMapping(
  candidate: unknown
): ValidationResult<CrossProjectIdentityMapping> {
  const issues: ValidationIssue[] = [];
  if (!candidate || typeof candidate !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'mapping',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Cross-project identity mapping must be a non-null object.',
        },
      ],
    };
  }

  const m = candidate as Record<string, unknown>;

  if (!isValidCanonicalId(m.mappingId)) {
    issues.push({
      field: 'mappingId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'mappingId must be a valid canonical identifier.',
    });
  }

  const validApps: readonly IntegrationSourceApplication[] = [
    'HBA Hub',
    'HBA Maintenance Studio',
  ];
  const srcApp = m.sourceApplication as IntegrationSourceApplication;
  const dstApp = m.destinationApplication as IntegrationSourceApplication;
  if (!validApps.includes(srcApp)) {
    issues.push({
      field: 'sourceApplication',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'sourceApplication must be "HBA Hub" or "HBA Maintenance Studio".',
    });
  }
  if (!validApps.includes(dstApp)) {
    issues.push({
      field: 'destinationApplication',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'destinationApplication must be "HBA Hub" or "HBA Maintenance Studio".',
    });
  }
  if (validApps.includes(srcApp) && validApps.includes(dstApp) && srcApp === dstApp) {
    issues.push({
      field: 'destinationApplication',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Cross-project identity mapping requires distinct source and destination applications.',
    });
  }

  if (validApps.includes(srcApp) && m.sourceFirebaseProject !== expectedProjectForApplication(srcApp)) {
    issues.push({
      field: 'sourceFirebaseProject',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: `sourceFirebaseProject must be "${expectedProjectForApplication(srcApp)}" for ${srcApp}.`,
    });
  }
  if (validApps.includes(dstApp) && m.destinationFirebaseProject !== expectedProjectForApplication(dstApp)) {
    issues.push({
      field: 'destinationFirebaseProject',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: `destinationFirebaseProject must be "${expectedProjectForApplication(dstApp)}" for ${dstApp}.`,
    });
  }

  if (!isValidCanonicalId(m.sourceUid)) {
    issues.push({
      field: 'sourceUid',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'sourceUid must be a valid non-empty Firebase UID.',
    });
  }
  if (!isValidCanonicalId(m.destinationUid)) {
    issues.push({
      field: 'destinationUid',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'destinationUid must be a valid non-empty Firebase UID.',
    });
  }

  // Canonical property & client consistency
  const propLookup = resolveHubContractPropertyMapping(String(m.propertyId ?? ''));
  if (!propLookup.found || !propLookup.mapping) {
    issues.push({
      field: 'propertyId',
      code: propLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      message: propLookup.reason,
    });
  } else {
    if (m.propertyId !== propLookup.mapping.canonicalPropertyId) {
      issues.push({
        field: 'propertyId',
        code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        message: `propertyId must use canonical slug "${propLookup.mapping.canonicalPropertyId}".`,
      });
    }
    if (m.clientId !== propLookup.mapping.clientId) {
      issues.push({
        field: 'clientId',
        code: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
        message: `clientId "${String(m.clientId)}" does not match canonical client "${propLookup.mapping.clientId}" for property "${propLookup.mapping.canonicalPropertyId}".`,
      });
    }
  }

  if (!VALID_APPROVED_ROLES.includes(m.approvedRole as CrossProjectApprovedRole)) {
    issues.push({
      field: 'approvedRole',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `approvedRole "${String(m.approvedRole)}" is not a recognised canonical role.`,
    });
  }

  // Explicit administrator approval authority (no self-approval)
  const authority = m.approvalAuthority as Record<string, unknown> | undefined;
  if (
    !authority ||
    !isValidCanonicalId(authority.approverUid) ||
    authority.approverRole !== 'hba_admin' ||
    authority.explicitAdminApproval !== true ||
    authority.independentUidBindingConfirmed !== true
  ) {
    issues.push({
      field: 'approvalAuthority',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message:
        'Cross-project identity mapping requires explicit hba_admin approval with independent UID binding confirmation.',
    });
  } else if (
    authority.approverUid === m.sourceUid ||
    authority.approverUid === m.destinationUid
  ) {
    issues.push({
      field: 'approvalAuthority.approverUid',
      code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
      message: 'Administrators cannot self-approve their own cross-project identity mapping.',
    });
  }

  if (!isIsoTimestamp(m.approvalTimestamp)) {
    issues.push({
      field: 'approvalTimestamp',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'approvalTimestamp must be a valid ISO-8601 timestamp.',
    });
  }

  const validStatuses: readonly CrossProjectMappingStatus[] = [
    'PENDING_APPROVAL',
    'ACTIVE',
    'SUSPENDED',
    'REVOKED',
  ];
  if (!validStatuses.includes(m.mappingStatus as CrossProjectMappingStatus)) {
    issues.push({
      field: 'mappingStatus',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Invalid mappingStatus "${String(m.mappingStatus)}".`,
    });
  }

  const validAccountStatuses: readonly CrossProjectAccountStatus[] = [
    'ACTIVE',
    'DISABLED',
    'SUSPENDED',
  ];
  if (!validAccountStatuses.includes(m.accountStatus as CrossProjectAccountStatus)) {
    issues.push({
      field: 'accountStatus',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Invalid accountStatus "${String(m.accountStatus)}".`,
    });
  }

  const rev = m.revocationStatus as Record<string, unknown> | undefined;
  if (!rev || typeof rev.revoked !== 'boolean') {
    issues.push({
      field: 'revocationStatus',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'revocationStatus must specify a boolean revoked flag.',
    });
  } else if (rev.revoked) {
    if (m.mappingStatus !== 'REVOKED') {
      issues.push({
        field: 'mappingStatus',
        code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        message: 'Revoked identity mapping must have mappingStatus="REVOKED".',
      });
    }
    if (
      !isIsoTimestamp(rev.revokedAt) ||
      !isValidCanonicalId(rev.revokedByUid) ||
      typeof rev.reason !== 'string' ||
      !rev.reason.trim()
    ) {
      issues.push({
        field: 'revocationStatus',
        code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        message: 'Revoked mapping must include revokedAt, revokedByUid, and reason.',
      });
    }
  } else if (m.mappingStatus === 'REVOKED') {
    issues.push({
      field: 'revocationStatus.revoked',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'mappingStatus="REVOKED" requires revocationStatus.revoked=true.',
    });
  }

  if (!isValidCanonicalId(m.auditReference)) {
    issues.push({
      field: 'auditReference',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'auditReference must be a valid canonical audit trail reference ID.',
    });
  }

  if (m.emailMatchOnlyProhibited !== true) {
    issues.push({
      field: 'emailMatchOnlyProhibited',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'emailMatchOnlyProhibited must be true; email matching alone is prohibited.',
    });
  }

  if (m.liveIdentityMappingEnabled !== false) {
    issues.push({
      field: 'liveIdentityMappingEnabled',
      code: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
      message: 'Live cross-project identity mappings remain disabled in Stage 8C.1.',
    });
  }

  return issues.length === 0
    ? { valid: true, value: m as unknown as CrossProjectIdentityMapping, issues: [] }
    : { valid: false, issues };
}

/**
 * Local in-memory Cross-Project Identity Mapping Registry for Stage 8C.1
 * design verification and synthetic security testing.
 *
 * Never persists to production Firestore or activates live cross-project bindings.
 */
export class CrossProjectIdentityRegistry {
  private readonly mappings = new Map<string, CrossProjectIdentityMapping>();
  private readonly auditTrail: Array<{
    auditReference: string;
    action: 'REGISTER' | 'REVOKE' | 'ROLE_CHANGE' | 'ACCOUNT_STATUS_CHANGE';
    mappingId: string;
    actorUid: string;
    timestamp: string;
    detail: string;
  }> = [];

  listMappings(): readonly CrossProjectIdentityMapping[] {
    return Array.from(this.mappings.values()).map((m) => ({
      ...m,
      approvalAuthority: { ...m.approvalAuthority },
      revocationStatus: { ...m.revocationStatus },
    }));
  }

  getAuditTrail() {
    return [...this.auditTrail];
  }

  /**
   * Registers a validated cross-project identity mapping while rejecting
   * conflicting UID bindings across the same property and project pair.
   */
  registerApprovedMapping(
    candidate: CrossProjectIdentityMapping
  ): ValidationResult<CrossProjectIdentityMapping> {
    const validated = validateCrossProjectIdentityMapping(candidate);
    if (!validated.valid || !validated.value) {
      return validated;
    }
    const mapping = validated.value;

    if (this.mappings.has(mapping.mappingId)) {
      return {
        valid: false,
        issues: [
          {
            field: 'mappingId',
            code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
            message: `Mapping "${mapping.mappingId}" already exists.`,
          },
        ],
      };
    }

    // Conflict detection: reject conflicting source->dest or dest->source bindings for the same property
    for (const existing of this.mappings.values()) {
      if (existing.mappingStatus === 'REVOKED') continue;
      const sameDirectionAndProp =
        existing.sourceFirebaseProject === mapping.sourceFirebaseProject &&
        existing.destinationFirebaseProject === mapping.destinationFirebaseProject &&
        existing.propertyId === mapping.propertyId;
      if (!sameDirectionAndProp) continue;

      if (existing.sourceUid === mapping.sourceUid) {
        return {
          valid: false,
          issues: [
            {
              field: 'sourceUid',
              code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
              message: `Conflicting identity binding: source UID "${mapping.sourceUid}" already has a non-revoked mapping ("${existing.mappingId}") for property "${mapping.propertyId}".`,
            },
          ],
        };
      }

      if (existing.destinationUid === mapping.destinationUid) {
        return {
          valid: false,
          issues: [
            {
              field: 'destinationUid',
              code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
              message: `Conflicting identity binding: destination UID "${mapping.destinationUid}" is already bound to another source UID ("${existing.sourceUid}") for property "${mapping.propertyId}".`,
            },
          ],
        };
      }
    }

    this.mappings.set(mapping.mappingId, {
      ...mapping,
      approvalAuthority: { ...mapping.approvalAuthority },
      revocationStatus: { ...mapping.revocationStatus },
    });
    this.auditTrail.push({
      auditReference: mapping.auditReference,
      action: 'REGISTER',
      mappingId: mapping.mappingId,
      actorUid: mapping.approvalAuthority.approverUid,
      timestamp: mapping.approvalTimestamp,
      detail: `Registered ${mapping.mappingStatus} mapping (${mapping.sourceFirebaseProject}:${mapping.sourceUid} -> ${mapping.destinationFirebaseProject}:${mapping.destinationUid}) for ${mapping.propertyId} as ${mapping.approvedRole}.`,
    });

    return { valid: true, value: mapping, issues: [] };
  }

  /**
   * Explicitly rejects email-only cross-project resolution attempts.
   */
  resolveByEmailOnly(email: string): CrossProjectIdentityResolutionResult {
    return {
      authorized: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      denialCategory: 'EMAIL_MATCH_PROHIBITED',
      reason: `Matching email "${email.trim().toLowerCase()}" alone cannot establish cross-project permissions between ffjrthyf and gen-lang-client-0738554975. An administrator-approved UID mapping is required.`,
    };
  }

  /**
   * Resolves whether a verified source-project UID is authorised for the target
   * client, property, and optional integration operation. Fails closed on every error.
   */
  resolveAuthorizedIdentity(
    input: CrossProjectIdentityResolutionInput
  ): CrossProjectIdentityResolutionResult {
    const propLookup = resolveHubContractPropertyMapping(input.targetPropertyId);
    if (!propLookup.found || !propLookup.mapping) {
      return {
        authorized: false,
        errorCode: propLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
        denialCategory: 'PROPERTY_SCOPE_MISMATCH',
        reason: propLookup.reason,
      };
    }

    const canonicalPropId = propLookup.mapping.canonicalPropertyId;
    if (input.targetClientId !== propLookup.mapping.clientId) {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
        denialCategory: 'TENANT_CLIENT_MISMATCH',
        reason: `Target client "${input.targetClientId}" does not match canonical client "${propLookup.mapping.clientId}" for property "${canonicalPropId}".`,
      };
    }

    const matches = Array.from(this.mappings.values()).filter(
      (m) =>
        m.sourceApplication === input.sourceApplication &&
        m.sourceFirebaseProject === input.sourceFirebaseProject &&
        m.sourceUid === input.sourceUid &&
        m.propertyId === canonicalPropId
    );

    if (matches.length === 0) {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        denialCategory: 'UNMAPPED_USER',
        reason: `No approved cross-project identity mapping found for ${input.sourceFirebaseProject}:${input.sourceUid} on property "${canonicalPropId}".`,
      };
    }

    const activeMatches = matches.filter((m) => m.mappingStatus !== 'REVOKED');
    if (activeMatches.length > 1) {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        denialCategory: 'CONFLICTING_IDENTITY',
        reason: `Multiple non-revoked cross-project mappings detected for ${input.sourceUid} on property "${canonicalPropId}". Failing closed.`,
      };
    }

    const mapping = activeMatches[0] ?? matches[0];

    if (mapping.revocationStatus.revoked || mapping.mappingStatus === 'REVOKED') {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        denialCategory: 'MAPPING_REVOKED',
        reason: `Cross-project identity mapping "${mapping.mappingId}" has been revoked.`,
      };
    }

    if (mapping.mappingStatus !== 'ACTIVE') {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        denialCategory: 'MAPPING_NOT_ACTIVE',
        reason: `Cross-project identity mapping "${mapping.mappingId}" is "${mapping.mappingStatus}" and not active.`,
      };
    }

    if (mapping.accountStatus !== 'ACTIVE') {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        denialCategory: 'ACCOUNT_DISABLED_OR_SUSPENDED',
        reason: `Mapped account "${mapping.sourceUid}" is "${mapping.accountStatus}". Access denied.`,
      };
    }

    if (mapping.clientId !== input.targetClientId) {
      return {
        authorized: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
        denialCategory: 'TENANT_CLIENT_MISMATCH',
        reason: `Mapping client "${mapping.clientId}" does not match target client "${input.targetClientId}".`,
      };
    }

    if (input.requiredOperation) {
      const allowedOps = ROLE_PERMITTED_OPERATIONS[mapping.approvedRole] ?? [];
      if (!allowedOps.includes(input.requiredOperation)) {
        return {
          authorized: false,
          errorCode: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
          denialCategory: 'OPERATION_NOT_PERMITTED',
          reason: `Role "${mapping.approvedRole}" is not permitted to perform "${input.requiredOperation}".`,
        };
      }
    }

    return {
      authorized: true,
      mapping: {
        ...mapping,
        approvalAuthority: { ...mapping.approvalAuthority },
        revocationStatus: { ...mapping.revocationStatus },
      },
      reason: `Authorised ${mapping.sourceFirebaseProject}:${mapping.sourceUid} -> ${mapping.destinationFirebaseProject}:${mapping.destinationUid} for ${mapping.propertyId} (${mapping.approvedRole}).`,
    };
  }

  /**
   * Immediately revokes a cross-project identity mapping with audit tracking.
   */
  revokeMapping(
    mappingId: string,
    input: {
      revokedByUid: string;
      revokedAt: string;
      reason: string;
      auditReference: string;
    }
  ): ValidationResult<CrossProjectIdentityMapping> {
    const existing = this.mappings.get(mappingId);
    if (!existing) {
      return {
        valid: false,
        issues: [
          {
            field: 'mappingId',
            code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
            message: `Mapping "${mappingId}" not found.`,
          },
        ],
      };
    }

    const updated: CrossProjectIdentityMapping = {
      ...existing,
      mappingStatus: 'REVOKED',
      revocationStatus: {
        revoked: true,
        revokedAt: input.revokedAt,
        revokedByUid: input.revokedByUid,
        reason: input.reason,
      },
      auditReference: input.auditReference,
    };

    const checked = validateCrossProjectIdentityMapping(updated);
    if (!checked.valid) return checked;

    this.mappings.set(mappingId, updated);
    this.auditTrail.push({
      auditReference: input.auditReference,
      action: 'REVOKE',
      mappingId,
      actorUid: input.revokedByUid,
      timestamp: input.revokedAt,
      detail: `Revoked mapping "${mappingId}": ${input.reason}`,
    });
    return { valid: true, value: updated, issues: [] };
  }

  /**
   * Updates an approved non-admin role under explicit hba_admin authority.
   * Explicitly refuses granting new `hba_admin` privileges in Stage 8C.1.
   */
  changeApprovedRole(
    mappingId: string,
    input: {
      newRole: CrossProjectApprovedRole;
      approverUid: string;
      approverRole: CrossProjectApprovedRole;
      timestamp: string;
      auditReference: string;
    }
  ): ValidationResult<CrossProjectIdentityMapping> {
    const existing = this.mappings.get(mappingId);
    if (!existing) {
      return {
        valid: false,
        issues: [
          {
            field: 'mappingId',
            code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
            message: `Mapping "${mappingId}" not found.`,
          },
        ],
      };
    }
    if (input.approverRole !== 'hba_admin') {
      return {
        valid: false,
        issues: [
          {
            field: 'approverRole',
            code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
            message: 'Only an hba_admin may modify cross-project identity mapping roles.',
          },
        ],
      };
    }
    if (input.newRole === 'hba_admin' && existing.approvedRole !== 'hba_admin') {
      return {
        valid: false,
        issues: [
          {
            field: 'newRole',
            code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
            message: 'Granting new hba_admin privileges via cross-project identity mapping is prohibited in Stage 8C.1.',
          },
        ],
      };
    }
    if (existing.mappingStatus === 'REVOKED') {
      return {
        valid: false,
        issues: [
          {
            field: 'mappingStatus',
            code: HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED,
            message: 'Cannot change role of a revoked mapping.',
          },
        ],
      };
    }

    const updated: CrossProjectIdentityMapping = {
      ...existing,
      approvedRole: input.newRole,
      approvalTimestamp: input.timestamp,
      approvalAuthority: {
        ...existing.approvalAuthority,
        approverUid: input.approverUid,
      },
      auditReference: input.auditReference,
    };

    const checked = validateCrossProjectIdentityMapping(updated);
    if (!checked.valid) return checked;

    this.mappings.set(mappingId, updated);
    this.auditTrail.push({
      auditReference: input.auditReference,
      action: 'ROLE_CHANGE',
      mappingId,
      actorUid: input.approverUid,
      timestamp: input.timestamp,
      detail: `Changed role on "${mappingId}" from ${existing.approvedRole} to ${input.newRole}.`,
    });
    return { valid: true, value: updated, issues: [] };
  }

  /**
   * Updates account status (`ACTIVE` / `DISABLED` / `SUSPENDED`) so deactivated
   * staff lose cross-project authorisation immediately.
   */
  setAccountStatus(
    mappingId: string,
    input: {
      accountStatus: CrossProjectAccountStatus;
      actorUid: string;
      timestamp: string;
      auditReference: string;
    }
  ): ValidationResult<CrossProjectIdentityMapping> {
    const existing = this.mappings.get(mappingId);
    if (!existing) {
      return {
        valid: false,
        issues: [
          {
            field: 'mappingId',
            code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
            message: `Mapping "${mappingId}" not found.`,
          },
        ],
      };
    }

    const updated: CrossProjectIdentityMapping = {
      ...existing,
      accountStatus: input.accountStatus,
      auditReference: input.auditReference,
    };
    const checked = validateCrossProjectIdentityMapping(updated);
    if (!checked.valid) return checked;

    this.mappings.set(mappingId, updated);
    this.auditTrail.push({
      auditReference: input.auditReference,
      action: 'ACCOUNT_STATUS_CHANGE',
      mappingId,
      actorUid: input.actorUid,
      timestamp: input.timestamp,
      detail: `Updated accountStatus on "${mappingId}" to ${input.accountStatus}.`,
    });
    return { valid: true, value: updated, issues: [] };
  }
}
