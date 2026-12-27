/**
 * Canonical Client & Property Identifier Mapping Layer (Phase C).
 *
 * Preserves all existing HBA Hub identifiers (`BSCP`, `DEMO-RMS`,
 * `bridport-seaside`, `demo-rms-park`) without modifying or migrating
 * existing production records, while preparing the codebase for future
 * multi-client and dynamic property registries.
 */

import { HBA_PROPERTY_ALIAS_MAPPINGS } from '@hba/integration-contract';
import type { PropertyId } from '../types/hba';

const BSCP_CONTRACT_MAPPING = HBA_PROPERTY_ALIAS_MAPPINGS.find(
  (m) => m.hbaHubPropertyCode === 'BSCP'
);
const DEMO_RMS_CONTRACT_MAPPING = HBA_PROPERTY_ALIAS_MAPPINGS.find(
  (m) => m.hbaHubPropertyCode === 'DEMO-RMS'
);

export type CanonicalClientId = string;
export type CanonicalPropertyId = PropertyId | (string & {});
export type HubSlugPropertyId = 'bridport-seaside' | 'demo-rms-park' | (string & {});

export interface ClientOrganisationRecord {
  clientId: CanonicalClientId;
  organisationId: string;
  displayName: string;
  legacyAliases: readonly string[];
  status: 'active' | 'inactive' | 'setup';
  isDefaultSingleTenant: boolean;
}

export interface PropertyIdentifierRecord {
  canonicalId: PropertyId;
  clientId: CanonicalClientId;
  organisationId: string;
  hubSlugId: 'bridport-seaside' | 'demo-rms-park';
  maintenanceStudioPropertyId: string;
  shortCode: string;
  displayName: string;
  pmsProvider: 'NewBook' | 'RMS' | 'None';
  timezone: string;
  legacyAliases: readonly string[];
  hasAuthoritativeMapCatalog: boolean;
  isDemonstration: boolean;
  status: 'active' | 'inactive' | 'setup';
}

export interface DynamicPropertyRegistrationInput {
  canonicalId: string;
  clientId: string;
  organisationId: string;
  hubSlugId: string;
  maintenanceStudioPropertyId?: string;
  shortCode: string;
  displayName: string;
  pmsProvider: 'NewBook' | 'RMS' | 'None';
  timezone: string;
  legacyAliases?: readonly string[];
  hasAuthoritativeMapCatalog?: boolean;
  isDemonstration?: boolean;
}

export interface DynamicPropertyIdentifierRecord {
  canonicalId: string;
  clientId: string;
  organisationId: string;
  hubSlugId: string;
  maintenanceStudioPropertyId?: string;
  shortCode: string;
  displayName: string;
  pmsProvider: 'NewBook' | 'RMS' | 'None';
  timezone: string;
  legacyAliases: readonly string[];
  hasAuthoritativeMapCatalog: boolean;
  isDemonstration: boolean;
  status: 'active' | 'inactive' | 'setup';
}

export const DEFAULT_HBA_CLIENT: Readonly<ClientOrganisationRecord> = Object.freeze({
  clientId: 'CLI-HBA-DEFAULT',
  organisationId: 'hospitality-business-assist',
  displayName: 'Hospitality Business Assist',
  legacyAliases: Object.freeze(['hospitality-business-assist', 'HBA', 'DEV-ORG']),
  status: 'active',
  isDefaultSingleTenant: true,
});

export const BUILT_IN_PROPERTY_REGISTRY: readonly Readonly<PropertyIdentifierRecord>[] = Object.freeze([
  Object.freeze({
    canonicalId: 'BSCP',
    clientId: DEFAULT_HBA_CLIENT.clientId,
    organisationId: DEFAULT_HBA_CLIENT.organisationId,
    hubSlugId: 'bridport-seaside',
    maintenanceStudioPropertyId: BSCP_CONTRACT_MAPPING?.maintenanceStudioPropertyId ?? 'prop-bridport',
    shortCode: 'BSCP',
    displayName: 'Bridport Seaside Caravan Park',
    pmsProvider: 'NewBook',
    timezone: 'Australia/Hobart',
    legacyAliases: Object.freeze([
      'BSCP',
      'bridport-seaside',
      'bridport_seaside',
      ...(BSCP_CONTRACT_MAPPING ? [BSCP_CONTRACT_MAPPING.maintenanceStudioPropertyId] : []),
    ]),
    hasAuthoritativeMapCatalog: true,
    isDemonstration: false,
    status: 'active',
  }),
  Object.freeze({
    canonicalId: 'DEMO-RMS',
    clientId: DEFAULT_HBA_CLIENT.clientId,
    organisationId: DEFAULT_HBA_CLIENT.organisationId,
    hubSlugId: 'demo-rms-park',
    maintenanceStudioPropertyId:
      DEMO_RMS_CONTRACT_MAPPING?.maintenanceStudioPropertyId ?? 'prop-demo-rms',
    shortCode: 'DRHP',
    displayName: 'Demo RMS Holiday Park',
    pmsProvider: 'RMS',
    timezone: 'Australia/Hobart',
    legacyAliases: Object.freeze([
      'DEMO-RMS',
      'demo-rms-park',
      'DRHP',
      ...(DEMO_RMS_CONTRACT_MAPPING ? [DEMO_RMS_CONTRACT_MAPPING.maintenanceStudioPropertyId] : []),
    ]),
    hasAuthoritativeMapCatalog: false,
    isDemonstration: true,
    status: 'active',
  }),
]);

export const CANONICAL_CORE_PROPERTY_IDS: readonly PropertyId[] = Object.freeze(['BSCP', 'DEMO-RMS']);

function normalizeToken(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

const STATIC_ALIAS_INDEX = new Map<string, PropertyIdentifierRecord>();
for (const record of BUILT_IN_PROPERTY_REGISTRY) {
  STATIC_ALIAS_INDEX.set(normalizeToken(record.canonicalId), record);
  STATIC_ALIAS_INDEX.set(normalizeToken(record.hubSlugId), record);
  STATIC_ALIAS_INDEX.set(normalizeToken(record.shortCode), record);
  for (const alias of record.legacyAliases) {
    STATIC_ALIAS_INDEX.set(normalizeToken(alias), record);
  }
}

/**
 * Resolves any known HBA Hub canonical ID or Hub slug alias (`BSCP`, `DEMO-RMS`,
 * `bridport-seaside`, `demo-rms-park`) into the canonical PropertyId.
 * Fails closed (returns null) for unknown or empty inputs.
 */
export function resolveCanonicalPropertyId(rawId: string | null | undefined): PropertyId | null {
  const key = normalizeToken(rawId);
  if (!key) return null;
  const match = STATIC_ALIAS_INDEX.get(key);
  return match ? match.canonicalId : null;
}

/**
 * Resolves any known canonical ID or alias to its embedded Hub slug ID
 * (`bridport-seaside` | `demo-rms-park`), preserving compatibility with `src/hub/domain/parks.js`.
 */
export function toHubSlugPropertyId(rawId: string | null | undefined): 'bridport-seaside' | 'demo-rms-park' | null {
  const key = normalizeToken(rawId);
  if (!key) return null;
  const match = STATIC_ALIAS_INDEX.get(key);
  return match ? match.hubSlugId : null;
}

/**
 * Looks up the full canonical PropertyIdentifierRecord for any known identifier or alias.
 */
export function getPropertyIdentifierRecord(rawId: string | null | undefined): PropertyIdentifierRecord | null {
  const key = normalizeToken(rawId);
  if (!key) return null;
  return STATIC_ALIAS_INDEX.get(key) ?? null;
}

/**
 * Returns true if two identifiers (whether canonical or slug) refer to the same known property.
 */
export function areEquivalentPropertyIds(
  idA: string | null | undefined,
  idB: string | null | undefined
): boolean {
  const canonA = resolveCanonicalPropertyId(idA);
  const canonB = resolveCanonicalPropertyId(idB);
  return canonA !== null && canonA === canonB;
}

/**
 * Validates that a requested property identifier resolves to a known canonical property
 * that is explicitly present in the caller's authorised property list.
 */
export function isPropertyAuthorized(
  requestedId: string | null | undefined,
  assignedProperties: readonly string[]
): boolean {
  const canonicalRequested = resolveCanonicalPropertyId(requestedId);
  if (!canonicalRequested) return false;
  return assignedProperties.some((assigned) => resolveCanonicalPropertyId(assigned) === canonicalRequested);
}

/**
 * Isolated registry factory for future dynamic multi-client properties.
 * Does NOT mutate the static core registry or existing production records.
 */
export function createPropertyIdentifierRegistry(
  additionalProperties: readonly DynamicPropertyRegistrationInput[] = []
) {
  const records: DynamicPropertyIdentifierRecord[] = BUILT_IN_PROPERTY_REGISTRY.map((item) => ({
    ...item,
    legacyAliases: [...item.legacyAliases],
  }));
  const index = new Map<string, DynamicPropertyIdentifierRecord>();

  const indexRecord = (rec: DynamicPropertyIdentifierRecord) => {
    const tokens = [rec.canonicalId, rec.hubSlugId, rec.shortCode, ...rec.legacyAliases]
      .map(normalizeToken)
      .filter(Boolean);
    for (const token of tokens) {
      if (index.has(token)) {
        const existing = index.get(token)!;
        if (existing.canonicalId !== rec.canonicalId) {
          throw new Error(
            `Property alias collision: "${token}" is already bound to "${existing.canonicalId}".`
          );
        }
      }
      index.set(token, rec);
    }
  };

  for (const rec of records) {
    indexRecord(rec);
  }

  for (const input of additionalProperties) {
    const canonicalId = input.canonicalId.trim();
    const clientId = input.clientId.trim();
    const organisationId = input.organisationId.trim();
    const hubSlugId = input.hubSlugId.trim();
    if (!canonicalId || !clientId || !organisationId || !hubSlugId) {
      throw new Error('Dynamic property registration requires canonicalId, clientId, organisationId, and hubSlugId.');
    }
    const created: DynamicPropertyIdentifierRecord = {
      canonicalId,
      clientId,
      organisationId,
      hubSlugId,
      shortCode: input.shortCode.trim() || canonicalId,
      displayName: input.displayName.trim() || canonicalId,
      pmsProvider: input.pmsProvider,
      timezone: input.timezone.trim() || 'Australia/Hobart',
      legacyAliases: Object.freeze([...(input.legacyAliases ?? [])]),
      hasAuthoritativeMapCatalog: Boolean(input.hasAuthoritativeMapCatalog),
      isDemonstration: Boolean(input.isDemonstration),
      status: 'active',
    };
    indexRecord(created);
    records.push(created);
  }

  return {
    listAll(): readonly DynamicPropertyIdentifierRecord[] {
      return records;
    },
    listByClient(clientId: string): readonly DynamicPropertyIdentifierRecord[] {
      const target = normalizeToken(clientId);
      return records.filter((rec) => normalizeToken(rec.clientId) === target);
    },
    resolve(rawId: string | null | undefined): DynamicPropertyIdentifierRecord | null {
      const key = normalizeToken(rawId);
      return key ? index.get(key) ?? null : null;
    },
  };
}
