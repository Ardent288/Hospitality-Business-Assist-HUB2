/**
 * Stage 8B Phase 6 — Field Event Adapter.
 *
 * Constructs and validates canonical `@hba/integration-contract@1.0.0`
 * `CanonicalFieldEvent` records for all 8 lifecycle/progress event types:
 *   1. WORK_STARTED
 *   2. WORK_PAUSED
 *   3. WORK_RESUMED
 *   4. PROGRESS_UPDATED
 *   5. WORK_PARTIALLY_COMPLETED
 *   6. WORK_COMPLETED
 *   7. ADDITIONAL_PROBLEM_REPORTED
 *   8. SUPPORTING_EVIDENCE_ADDED
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Enforces HBA Hub caller property scope and role authorization (blocks read-only
 *   `contractor_viewer` actors from submitting mutating field events).
 * - Blocks schedule or decision-history mutation (`attemptsScheduleOrDecisionMutation`).
 * - Always leaves `serverReceivedTimestamp: null` on locally created events.
 * - Live network submission to Maintenance Studio remains DISABLED (`liveIntegrationEnabled: false`).
 */

import {
  FIELD_EVENT_TYPES,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  assertWorkOrderAuthority,
  validateFieldEvent,
  type CanonicalFieldEvent,
  type FieldEventPayload,
  type FieldEventType,
  type HbaIntegrationErrorCode,
  type ValidationIssue,
} from '@hba/integration-contract';
import type { HbaCapability, HbaUserRole } from '../types/hba';
import {
  isContractPropertyAuthorizedForHubUser,
  mapHubRoleToContractRole,
  resolveHubContractPropertyMapping,
} from './contractIdentifiers';

export { FIELD_EVENT_TYPES };

export interface BuildHubFieldEventInput {
  eventId: string;
  workOrderId: string;
  /** Any valid HBA Hub code (`BSCP`), slug (`bridport-seaside`), or Studio ID (`prop-bridport`). */
  propertyId: string;
  callerAssignedProperties: readonly string[];
  actor: {
    uid: string;
    staffMemberId?: string;
    displayName: string;
    hubRole?: HbaUserRole;
    hubCapabilities?: readonly HbaCapability[];
    /** Optional explicit canonical role override (used when caller already resolved canonical role). */
    canonicalRoleOverride?: CanonicalFieldEvent['actorIdentity']['role'];
  };
  eventType: FieldEventType;
  clientTimestamp?: string;
  expectedWorkOrderVersion: number;
  offlineSequenceNumber: number;
  /** Optional explicit idempotency key; defaults to deterministic composite key. */
  idempotencyKey?: string;
  payload?: FieldEventPayload;
}

export interface FieldEventBuildResult {
  valid: boolean;
  event?: CanonicalFieldEvent;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export interface DisabledFieldEventSubmitResult {
  submitted: false;
  liveIntegrationEnabled: false;
  errorCode: HbaIntegrationErrorCode;
  reason: string;
  eventValid: boolean;
  issues: ValidationIssue[];
}

/**
 * Generates a deterministic idempotency key bound to tenant, property, work order,
 * event type, and event ID so offline retries never double-apply state transitions.
 */
export function buildDeterministicFieldEventIdempotencyKey(params: {
  clientId: string;
  propertyId: string;
  workOrderId: string;
  eventType: FieldEventType;
  eventId: string;
}): string {
  return `${params.clientId}:${params.propertyId}:${params.workOrderId}:${params.eventType}:${params.eventId}`;
}

/**
 * Constructs and validates a canonical `CanonicalFieldEvent` from HBA Hub field staff.
 * Enforces authority checks, property scope isolation, role restrictions, and payload rules.
 */
export function buildValidatedFieldEvent(
  input: BuildHubFieldEventInput
): FieldEventBuildResult {
  const authority = assertWorkOrderAuthority('HBA Hub', 'SUBMIT_FIELD_EVENT');
  if (!authority.allowed) {
    const code =
      authority.code ?? HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION;
    return {
      valid: false,
      errorCode: code,
      issues: [{ field: 'authority', code, message: authority.reason }],
    };
  }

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

  if (
    typeof input.offlineSequenceNumber !== 'number' ||
    !Number.isInteger(input.offlineSequenceNumber) ||
    input.offlineSequenceNumber < 1
  ) {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: [
        {
          field: 'offlineSequenceNumber',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'offlineSequenceNumber must be a positive integer.',
        },
      ],
    };
  }

  const mapping = auth.mapping;
  const canonicalRole =
    input.actor.canonicalRoleOverride ??
    mapHubRoleToContractRole(input.actor.hubRole, input.actor.hubCapabilities ?? []);

  const idempotencyKey =
    input.idempotencyKey?.trim() ||
    buildDeterministicFieldEventIdempotencyKey({
      clientId: mapping.clientId,
      propertyId: mapping.canonicalPropertyId,
      workOrderId: input.workOrderId,
      eventType: input.eventType,
      eventId: input.eventId,
    });

  const candidate: CanonicalFieldEvent = {
    contractVersion: HBA_CONTRACT_VERSION,
    eventId: input.eventId,
    workOrderId: input.workOrderId,
    organisationId: mapping.organisationId,
    clientId: mapping.clientId,
    propertyId: mapping.canonicalPropertyId,
    actorIdentity: {
      uid: input.actor.uid,
      ...(input.actor.staffMemberId ? { staffMemberId: input.actor.staffMemberId } : {}),
      displayName: input.actor.displayName,
      role: canonicalRole,
    },
    eventType: input.eventType,
    clientTimestamp: input.clientTimestamp ?? new Date().toISOString(),
    serverReceivedTimestamp: null,
    expectedWorkOrderVersion: input.expectedWorkOrderVersion,
    idempotencyKey,
    offlineSequenceNumber: input.offlineSequenceNumber,
    payload: { ...(input.payload ?? {}) },
  };

  const validation = validateFieldEvent(candidate);
  if (!validation.valid || !validation.value) {
    return {
      valid: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  return {
    valid: true,
    event: Object.freeze(validation.value),
    issues: [],
  };
}

/**
 * Disabled live network submission gate for field events.
 * Validates the event against `@hba/integration-contract` and ALWAYS refuses live
 * network transmission while `liveIntegrationEnabled === false`.
 */
export function submitFieldEventDisabledGate(
  event: unknown
): DisabledFieldEventSubmitResult {
  const validation = validateFieldEvent(event);
  if (!validation.valid) {
    return {
      submitted: false,
      liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      reason: 'Field event failed canonical contract validation; submission blocked.',
      eventValid: false,
      issues: validation.issues,
    };
  }

  return {
    submitted: false,
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
    reason:
      'Live field event transmission to HBA Maintenance Studio is disabled in Stage 8B. Queue locally in hba-maintenance-events-offline-v1 instead.',
    eventValid: true,
    issues: [],
  };
}
