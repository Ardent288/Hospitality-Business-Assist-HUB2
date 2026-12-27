/**
 * Stage 8B Phase 2 — Canonical Shared Identifier Alignment Layer.
 *
 * Uses `@hba/integration-contract` (v1.0.0) as the single source of truth for
 * cross-application identifier translation between HBA Hub and HBA Maintenance Studio:
 *   BSCP     <-> bridport-seaside <-> prop-bridport
 *   DEMO-RMS <-> demo-rms-park    <-> prop-demo-rms
 *
 * Never renames existing HBA Hub production records.
 * Never matches properties solely by display names (blocks display names from BOTH apps).
 * Fails closed on unknown, empty, or ambiguous mappings.
 */

import {
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  HBA_PROPERTY_ALIAS_MAPPINGS,
  checkContractCompatibility,
  resolvePropertyMapping,
  translatePropertyId,
  type BackendCallerIdentity,
  type CanonicalPropertyAliasMapping,
  type PropertyIdentifierTarget,
  type PropertyTranslationResult,
} from '@hba/integration-contract';
import type { HbaCapability, HbaUserRole, PropertyId as HbaHubPropertyId } from '../types/hba';
import { BUILT_IN_PROPERTY_REGISTRY } from './propertyIdentifierRegistry';

export {
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  HBA_PROPERTY_ALIAS_MAPPINGS,
  checkContractCompatibility,
};

/**
 * Resolves any known property identifier (`BSCP`, `bridport-seaside`, `prop-bridport`,
 * `DEMO-RMS`, `demo-rms-park`, `prop-demo-rms`) using the canonical shared contract.
 *
 * Also rejects HBA Hub's local non-authoritative display names (e.g. "Demo RMS Holiday Park")
 * with `DISPLAY_NAME_JOIN_PROHIBITED`, and rejects duplicate/ambiguous custom mappings.
 */
export function resolveHubContractPropertyMapping(
  inputId: string,
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS
): PropertyTranslationResult {
  const trimmed = typeof inputId === 'string' ? inputId.trim() : '';
  if (!trimmed) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      reason: 'Property identifier cannot be empty.',
    };
  }

  // Reject ambiguous mappings where more than one mapping claims the same identifier
  const exactMatches = mappings.filter(
    (m) =>
      m.hbaHubPropertyCode === trimmed ||
      m.hbaHubPropertySlug === trimmed ||
      m.canonicalPropertyId === trimmed ||
      m.maintenanceStudioPropertyId === trimmed
  );
  if (exactMatches.length > 1) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      reason: `Ambiguous property identifier "${trimmed}" matched ${exactMatches.length} mappings; failing closed.`,
    };
  }

  // Reject HBA Hub's own local display names in addition to Maintenance Studio's display labels
  const matchedHubDisplayName = BUILT_IN_PROPERTY_REGISTRY.find(
    (rec) => rec.displayName.toLowerCase() === trimmed.toLowerCase()
  );
  if (matchedHubDisplayName) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED,
      reason: `Display-name join prohibited for "${trimmed}". Use explicit identifier mapping ("${matchedHubDisplayName.canonicalId}" or "${matchedHubDisplayName.hubSlugId}").`,
    };
  }

  return resolvePropertyMapping(trimmed, mappings);
}

/**
 * Translates a property identifier bidirectionally across HBA Hub codes, HBA Hub slugs,
 * canonical contract property IDs, and Maintenance Studio property IDs using the shared contract.
 */
export function translateHubContractPropertyId(
  inputId: string,
  target: PropertyIdentifierTarget,
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS
): PropertyTranslationResult {
  const checked = resolveHubContractPropertyMapping(inputId, mappings);
  if (!checked.found) return checked;
  return translatePropertyId(inputId, target, mappings);
}

/**
 * Converts any valid contract/Studio/Hub property identifier into HBA Hub's preserved
 * internal `PropertyId` (`'BSCP' | 'DEMO-RMS'`) without altering production documents.
 */
export function toPreservedHbaHubPropertyCode(
  inputId: string,
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS
): HbaHubPropertyId | null {
  const res = translateHubContractPropertyId(inputId, 'hbaHubPropertyCode', mappings);
  if (!res.found || (res.resolvedId !== 'BSCP' && res.resolvedId !== 'DEMO-RMS')) {
    return null;
  }
  return res.resolvedId;
}

/**
 * Verifies whether a caller's authorised HBA Hub properties grant access to a target
 * canonical/Studio/Hub property identifier (fail-closed across client and property boundaries).
 */
export function isContractPropertyAuthorizedForHubUser(
  targetPropertyId: string,
  assignedHubProperties: readonly string[],
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS
): { authorized: boolean; mapping?: CanonicalPropertyAliasMapping; reason: string } {
  const target = resolveHubContractPropertyMapping(targetPropertyId, mappings);
  if (!target.found || !target.mapping) {
    return {
      authorized: false,
      reason: target.reason,
    };
  }

  const assignedCanonicalIds = new Set<string>();
  for (const rawAssigned of assignedHubProperties) {
    const resolved = resolveHubContractPropertyMapping(rawAssigned, mappings);
    if (resolved.found && resolved.mapping) {
      assignedCanonicalIds.add(resolved.mapping.canonicalPropertyId);
    }
  }

  if (!assignedCanonicalIds.has(target.mapping.canonicalPropertyId)) {
    return {
      authorized: false,
      mapping: target.mapping,
      reason: `Property "${target.mapping.canonicalPropertyId}" is outside caller authorised HBA Hub property scope.`,
    };
  }

  return {
    authorized: true,
    mapping: target.mapping,
    reason: `Authorised for "${target.mapping.canonicalPropertyId}" (${target.mapping.hbaHubPropertyCode}).`,
  };
}

/**
 * Maps HBA Hub user roles & capabilities to `@hba/integration-contract` caller/actor roles.
 *
 * - `admin`   -> `'hba_admin'`
 * - `manager` -> `'property_manager'`
 * - `viewer` with explicit field-capture write capability (`capture.manage`)
 *             -> `'authorised_staff'`
 * - `viewer` without write capability
 *             -> `'contractor_viewer'` (read-only; blocked from submitting mutating field events)
 */
export function mapHubRoleToContractRole(
  role: HbaUserRole | undefined,
  capabilities: readonly HbaCapability[] = []
): BackendCallerIdentity['callerRole'] {
  if (role === 'admin') return 'hba_admin';
  if (role === 'manager') return 'property_manager';
  if (capabilities.includes('capture.manage')) {
    return 'authorised_staff';
  }
  return 'contractor_viewer';
}
