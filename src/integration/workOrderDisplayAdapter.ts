/**
 * Stage 8B Phase 5 — Read-Only Work-Order Summary Display Adapter.
 *
 * Adapts canonical `@hba/integration-contract@1.0.0` `WorkOrderSummary` payloads
 * for read-only display inside HBA Hub while enforcing single-authority rules:
 * HBA Maintenance Studio is the SOLE authority for creating, deleting, cancelling,
 * approving, and scheduling formal work orders.
 *
 * Live Work-Order fetching remains DISABLED (`liveIntegrationEnabled: false`).
 */

import {
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  assertWorkOrderAuthority,
  checkContractCompatibility,
  validateWorkOrderSummary,
  type HbaIntegrationErrorCode,
  type ValidationIssue,
  type WorkOrderAttemptedAction,
  type WorkOrderSummary,
} from '@hba/integration-contract';
import type { PropertyId as HbaHubPropertyId } from '../types/hba';
import {
  isContractPropertyAuthorizedForHubUser,
  resolveHubContractPropertyMapping,
} from './contractIdentifiers';

export interface HubWorkOrderDisplayItem {
  readonly summary: Readonly<WorkOrderSummary>;
  readonly hbaHubPropertyCode: HbaHubPropertyId;
  readonly maintenanceStudioPropertyId: string;
  readonly readOnlyForHbaHub: true;
  readonly soleAuthority: 'HBA Maintenance Studio';
  readonly canCreateOrMutateWorkOrderInHub: false;
  readonly canSubmitFieldEvents: boolean;
}

export interface WorkOrderDisplayAdaptResult {
  valid: boolean;
  item?: HubWorkOrderDisplayItem;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export interface WorkOrderDisplayBatchResult {
  authorizedItems: readonly HubWorkOrderDisplayItem[];
  rejected: readonly {
    workOrderId: string;
    errorCode: HbaIntegrationErrorCode;
    reason: string;
  }[];
}

/**
 * Validates a canonical `WorkOrderSummary`, checks contract version compatibility,
 * verifies client/property mapping alignment and caller property scope, and
 * returns a frozen read-only display view model for HBA Hub.
 */
export function adaptWorkOrderSummaryForHubDisplay(
  rawSummary: unknown,
  callerAssignedProperties: readonly string[],
  options: { callerCanSubmitFieldEvents?: boolean } = {}
): WorkOrderDisplayAdaptResult {
  const validation = validateWorkOrderSummary(rawSummary);
  if (!validation.valid || !validation.value) {
    return {
      valid: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  const summary = validation.value;

  const versionCompat = checkContractCompatibility(summary.contractVersion, HBA_CONTRACT_VERSION);
  if (!versionCompat.compatible) {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      issues: [
        {
          field: 'contractVersion',
          code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
          message: versionCompat.reason,
        },
      ],
    };
  }

  const mappingLookup = resolveHubContractPropertyMapping(summary.propertyId);
  if (!mappingLookup.found || !mappingLookup.mapping) {
    const code =
      mappingLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING;
    return {
      valid: false,
      errorCode: code,
      issues: [{ field: 'propertyId', code, message: mappingLookup.reason }],
    };
  }

  const mapping = mappingLookup.mapping;
  if (
    summary.organisationId !== mapping.organisationId ||
    summary.clientId !== mapping.clientId
  ) {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
      issues: [
        {
          field: 'organisationId,clientId',
          code: HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
          message: `WorkOrderSummary tenant (${summary.organisationId}/${summary.clientId}) does not match canonical mapping for property "${mapping.canonicalPropertyId}".`,
        },
      ],
    };
  }

  const authCheck = isContractPropertyAuthorizedForHubUser(
    summary.propertyId,
    callerAssignedProperties
  );
  if (!authCheck.authorized) {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
      issues: [
        {
          field: 'propertyId',
          code: HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION,
          message: authCheck.reason,
        },
      ],
    };
  }

  const hubCode = mapping.hbaHubPropertyCode;
  if (hubCode !== 'BSCP' && hubCode !== 'DEMO-RMS') {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      issues: [
        {
          field: 'propertyId',
          code: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
          message: `Unsupported HBA Hub property code "${hubCode}".`,
        },
      ],
    };
  }

  const isTerminal =
    summary.currentStatus === 'Completed' || summary.currentStatus === 'Cancelled';

  return {
    valid: true,
    item: Object.freeze({
      summary: Object.freeze({ ...summary }),
      hbaHubPropertyCode: hubCode,
      maintenanceStudioPropertyId: mapping.maintenanceStudioPropertyId,
      readOnlyForHbaHub: true as const,
      soleAuthority: 'HBA Maintenance Studio' as const,
      canCreateOrMutateWorkOrderInHub: false as const,
      canSubmitFieldEvents: Boolean(options.callerCanSubmitFieldEvents) && !isTerminal,
    }),
    issues: [],
  };
}

/**
 * Filters a batch of WorkOrderSummary records through strict validation and
 * caller property isolation so cross-property or invalid records are never displayed.
 */
export function filterAuthorizedWorkOrderSummaries(
  rawSummaries: readonly unknown[],
  callerAssignedProperties: readonly string[],
  options: { callerCanSubmitFieldEvents?: boolean } = {}
): WorkOrderDisplayBatchResult {
  const authorizedItems: HubWorkOrderDisplayItem[] = [];
  const rejected: {
    workOrderId: string;
    errorCode: HbaIntegrationErrorCode;
    reason: string;
  }[] = [];

  for (const raw of rawSummaries) {
    const res = adaptWorkOrderSummaryForHubDisplay(
      raw,
      callerAssignedProperties,
      options
    );
    if (res.valid && res.item) {
      authorizedItems.push(res.item);
    } else {
      const id =
        raw && typeof raw === 'object' && 'workOrderId' in raw
          ? String((raw as { workOrderId?: unknown }).workOrderId ?? 'unknown')
          : 'unknown';
      rejected.push({
        workOrderId: id,
        errorCode: res.errorCode ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        reason: res.issues.map((i) => i.message).join('; ') || 'Rejected work order summary.',
      });
    }
  }

  return { authorizedItems, rejected };
}

/**
 * Single-authority guard for HBA Hub actions on formal Work Orders.
 * Permits ONLY `READ_SUMMARY` and `SUBMIT_FIELD_EVENT`; blocks creation, deletion,
 * cancellation, approval, and schedule/decision-history mutation.
 */
export function guardHubWorkOrderAction(action: WorkOrderAttemptedAction) {
  return assertWorkOrderAuthority('HBA Hub', action);
}

/**
 * Disabled live fetch gate for Work-Order Summaries.
 * Live cross-project calls to Maintenance Studio remain disabled in Stage 8B.
 */
export function fetchWorkOrderSummariesDisabledGate(): {
  fetched: false;
  liveIntegrationEnabled: false;
  errorCode: typeof HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED;
  reason: string;
  summaries: readonly WorkOrderSummary[];
} {
  return {
    fetched: false,
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
    reason:
      'Live WorkOrderSummary fetching from HBA Maintenance Studio is disabled in Stage 8B.',
    summaries: [],
  };
}
