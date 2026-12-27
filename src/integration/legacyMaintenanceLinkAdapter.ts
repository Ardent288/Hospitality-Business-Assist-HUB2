/**
 * Stage 8B Phase 8 — Legacy Maintenance Record Link Adapter.
 *
 * Bridges all 5 existing HBA Hub maintenance-related record sources documented in
 * `src/integration/maintenanceInventory.ts` to the canonical
 * `@hba/integration-contract@1.0.0` `LegacyMaintenanceRecordLink` schema:
 *   1. `maintenance_communication_log` -> `MAINTENANCE_COMMUNICATION_LOG`
 *   2. `park_planning_works_notes`     -> `PARK_PLANNING_MAP_WORKS_NOTES`
 *   3. `daily_briefing_tasks`          -> `DAILY_BRIEFING_TASKS`
 *   4. `notes_workspace_reminders`     -> `NOTES_WORKSPACE_REMINDERS`
 *   5. `bscp_navigator_maintenance`    -> `BSCP_NAVIGATOR_MAINTENANCE_RECORDS`
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Strictly read-only reference links or manual manager import candidates.
 * - NEVER automatically migrates records (`autoMigrateProhibited: true`).
 * - NEVER deletes historical HBA Hub records (`deleteOriginalProhibited: true`).
 * - NEVER creates duplicate Work Orders (`createDuplicateWorkOrderProhibited: true`).
 */

import {
  HBA_CONTRACT_VERSION,
  HBA_INTEGRATION_ERROR_CODES,
  LEGACY_HBA_HUB_RECORD_SOURCES,
  validateLegacyRecordLink,
  type HbaIntegrationErrorCode,
  type LegacyHbaHubRecordSource,
  type LegacyMaintenanceRecordLink,
  type ValidationIssue,
} from '@hba/integration-contract';
import {
  isContractPropertyAuthorizedForHubUser,
  resolveHubContractPropertyMapping,
} from './contractIdentifiers';
import type {
  MaintenanceSourceKey,
  NormalizedMaintenanceCandidate,
} from './maintenanceInventory';

export { LEGACY_HBA_HUB_RECORD_SOURCES };

export const HUB_SOURCE_KEY_TO_CONTRACT_MODULE: Readonly<
  Record<MaintenanceSourceKey, LegacyHbaHubRecordSource>
> = Object.freeze({
  maintenance_communication_log: 'MAINTENANCE_COMMUNICATION_LOG',
  park_planning_works_notes: 'PARK_PLANNING_MAP_WORKS_NOTES',
  daily_briefing_tasks: 'DAILY_BRIEFING_TASKS',
  notes_workspace_reminders: 'NOTES_WORKSPACE_REMINDERS',
  bscp_navigator_maintenance: 'BSCP_NAVIGATOR_MAINTENANCE_RECORDS',
});

export interface CreateLegacyMaintenanceLinkInput {
  linkId: string;
  /** Any valid HBA Hub code (`BSCP`), slug (`bridport-seaside`), or Studio ID (`prop-bridport`). */
  propertyId: string;
  callerAssignedProperties: readonly string[];
  sourceKey: MaintenanceSourceKey;
  originalSourceRecordId: string;
  originalCreatedAt: string;
  originalAuthor?: string;
  summary: string;
  linkedMaintenanceRequestId?: string | null;
  linkedWorkOrderId?: string | null;
  linkMode?: LegacyMaintenanceRecordLink['linkMode'];
}

export interface LegacyMaintenanceLinkBuildResult {
  valid: boolean;
  link?: LegacyMaintenanceRecordLink;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
}

export function mapHubSourceKeyToContractSourceModule(
  sourceKey: MaintenanceSourceKey
): LegacyHbaHubRecordSource {
  return HUB_SOURCE_KEY_TO_CONTRACT_MODULE[sourceKey];
}

/**
 * Builds and validates a canonical `LegacyMaintenanceRecordLink` preserving
 * original HBA Hub record identity and enforcing all non-destructive safeguards.
 */
export function buildValidatedLegacyMaintenanceRecordLink(
  input: CreateLegacyMaintenanceLinkInput
): LegacyMaintenanceLinkBuildResult {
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
  const sourceModule = mapHubSourceKeyToContractSourceModule(input.sourceKey);

  const candidate: LegacyMaintenanceRecordLink = {
    contractVersion: HBA_CONTRACT_VERSION,
    linkId: input.linkId,
    organisationId: mapping.organisationId,
    clientId: mapping.clientId,
    propertyId: mapping.canonicalPropertyId,
    sourceSystem: 'HBA Hub',
    sourceModule,
    originalSourceRecordId: input.originalSourceRecordId,
    originalCreatedAt: input.originalCreatedAt,
    ...(input.originalAuthor ? { originalAuthor: input.originalAuthor } : {}),
    summary: input.summary,
    linkedMaintenanceRequestId: input.linkedMaintenanceRequestId ?? null,
    linkedWorkOrderId: input.linkedWorkOrderId ?? null,
    linkMode: input.linkMode ?? 'READ_ONLY_REFERENCE_LINK',
    autoMigrateProhibited: true,
    deleteOriginalProhibited: true,
    createDuplicateWorkOrderProhibited: true,
  };

  const validation = validateLegacyRecordLink(candidate);
  if (!validation.valid || !validation.value) {
    return {
      valid: false,
      errorCode: validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: validation.issues,
    };
  }

  return {
    valid: true,
    link: Object.freeze(validation.value),
    issues: [],
  };
}

/**
 * Converts read-only normalized HBA Hub maintenance candidates into canonical
 * `LegacyMaintenanceRecordLink` items strictly within caller property scope.
 */
export function buildLegacyLinksFromNormalizedCandidates(
  candidates: readonly NormalizedMaintenanceCandidate[],
  callerAssignedProperties: readonly string[],
  linkMode: LegacyMaintenanceRecordLink['linkMode'] = 'READ_ONLY_REFERENCE_LINK'
): {
  links: readonly LegacyMaintenanceRecordLink[];
  rejected: readonly {
    originalSourceRecordId: string;
    errorCode: HbaIntegrationErrorCode;
    reason: string;
  }[];
} {
  const links: LegacyMaintenanceRecordLink[] = [];
  const rejected: {
    originalSourceRecordId: string;
    errorCode: HbaIntegrationErrorCode;
    reason: string;
  }[] = [];

  for (const candidate of candidates) {
    const safeIdPart = candidate.recordId.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 64);
    const linkId = `leglink-${candidate.source.slice(0, 12).replace(/_/g, '-')}-${safeIdPart}`;
    const createdAtIso = /^\d{4}-\d{2}-\d{2}$/.test(candidate.dateIso)
      ? `${candidate.dateIso}T00:00:00Z`
      : candidate.dateIso;
    const summaryText = candidate.description
      ? `${candidate.title}: ${candidate.description}`.slice(0, 500)
      : candidate.title.slice(0, 500);

    const res = buildValidatedLegacyMaintenanceRecordLink({
      linkId,
      propertyId: candidate.propertyId,
      callerAssignedProperties,
      sourceKey: candidate.source,
      originalSourceRecordId: candidate.recordId,
      originalCreatedAt: createdAtIso,
      summary: summaryText,
      linkMode,
    });

    if (res.valid && res.link) {
      links.push(res.link);
    } else {
      rejected.push({
        originalSourceRecordId: candidate.recordId,
        errorCode: res.errorCode ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        reason: res.issues.map((i) => i.message).join('; '),
      });
    }
  }

  return { links, rejected };
}

/**
 * Explicit safeguard confirming automatic legacy maintenance migration is prohibited.
 */
export function assertLegacyAutoMigrationDisabled(): {
  allowed: false;
  errorCode: typeof HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED;
  reason: string;
} {
  return {
    allowed: false,
    errorCode: HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED,
    reason:
      'Automatic migration or deletion of legacy HBA Hub maintenance records is prohibited in Stage 8B. Use read-only reference links or explicit manual manager review only.',
  };
}
