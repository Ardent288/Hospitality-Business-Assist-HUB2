/**
 * @hba/integration-contract — Canonical Identifiers & Explicit Alias Mappings.
 *
 * Rules:
 * 1. Defines stable canonical identifiers for all 12 shared HBA entities.
 * 2. Preserves existing identifiers in both applications via explicit mapping records.
 * 3. Supports verified HBA Hub property aliases:
 *      BSCP     <-> bridport-seaside
 *      DEMO-RMS <-> demo-rms-park
 * 4. NEVER joins records solely by display names.
 */

import {
  HBA_INTEGRATION_ERROR_CODES,
  type ValidationIssue,
  type ValidationResult,
} from './version';

export type CanonicalEntityKind =
  | 'organisation'
  | 'client'
  | 'property'
  | 'accommodation_site'
  | 'map_feature'
  | 'maintenance_area'
  | 'maintenance_zone'
  | 'asset'
  | 'maintenance_request'
  | 'work_order'
  | 'staff_member'
  | 'integration_event';

export const CANONICAL_ENTITY_KINDS: readonly CanonicalEntityKind[] = [
  'organisation',
  'client',
  'property',
  'accommodation_site',
  'map_feature',
  'maintenance_area',
  'maintenance_zone',
  'asset',
  'maintenance_request',
  'work_order',
  'staff_member',
  'integration_event',
] as const;

export type OrganisationId = string;
export type ClientId = string;
export type PropertyId = string;
export type AccommodationSiteId = string;
export type MapFeatureId = string;
export type MaintenanceAreaId = string;
export type MaintenanceZoneId = string;
export type AssetId = string;
export type MaintenanceRequestId = string;
export type WorkOrderId = string;
export type StaffMemberId = string;
export type IntegrationEventId = string;

export interface CanonicalIdentifierBundle {
  organisationId: OrganisationId;
  clientId: ClientId;
  propertyId: PropertyId;
  accommodationSiteId?: AccommodationSiteId;
  mapFeatureId?: MapFeatureId;
  maintenanceAreaId?: MaintenanceAreaId;
  maintenanceZoneId?: MaintenanceZoneId;
  assetId?: AssetId;
  maintenanceRequestId?: MaintenanceRequestId;
  workOrderId?: WorkOrderId;
  staffMemberId?: StaffMemberId;
  integrationEventId?: IntegrationEventId;
}

export interface CanonicalPropertyAliasMapping {
  mappingId: string;
  organisationId: OrganisationId;
  clientId: ClientId;
  /** Canonical cross-app property slug / key */
  canonicalPropertyId: PropertyId;
  /** Short alias code used inside HBA Hub */
  hbaHubPropertyCode: string;
  /** Full slug identifier used inside HBA Hub */
  hbaHubPropertySlug: string;
  /** Existing local property ID inside Maintenance Studio (preserved without replacement) */
  maintenanceStudioPropertyId: string;
  /** Display label for human reference ONLY — NEVER used for programmatic joins */
  displayLabelNonAuthoritative: string;
  joinByDisplayNameProhibited: true;
  status: 'Active' | 'Deprecated';
}

export interface CanonicalIdentifierMappingRecord {
  mappingId: string;
  entityKind: CanonicalEntityKind;
  organisationId: OrganisationId;
  clientId: ClientId;
  hbaHubId: string;
  hbaHubAliases: readonly string[];
  maintenanceStudioId: string;
  authoritativeSystem: 'HBA Hub' | 'HBA Maintenance Studio';
  joinByDisplayNameProhibited: true;
  createdAt: string;
}

/**
 * Verified HBA Hub <-> Maintenance Studio explicit property alias mappings.
 * Preserves existing identifiers in both applications without replacing them.
 */
export const HBA_PROPERTY_ALIAS_MAPPINGS: readonly CanonicalPropertyAliasMapping[] = [
  {
    mappingId: 'map-prop-bscp',
    organisationId: 'org-dorset-hospitality',
    clientId: 'client-dorset',
    canonicalPropertyId: 'bridport-seaside',
    hbaHubPropertyCode: 'BSCP',
    hbaHubPropertySlug: 'bridport-seaside',
    maintenanceStudioPropertyId: 'prop-bridport',
    displayLabelNonAuthoritative: 'Bridport Seaside Caravan Park',
    joinByDisplayNameProhibited: true,
    status: 'Active',
  },
  {
    mappingId: 'map-prop-demo-rms',
    organisationId: 'org-hba-demo',
    clientId: 'client-demo-rms',
    canonicalPropertyId: 'demo-rms-park',
    hbaHubPropertyCode: 'DEMO-RMS',
    hbaHubPropertySlug: 'demo-rms-park',
    maintenanceStudioPropertyId: 'prop-demo-rms',
    displayLabelNonAuthoritative: 'HBA Demo RMS Park',
    joinByDisplayNameProhibited: true,
    status: 'Active',
  },
] as const;

const SAFE_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function isValidCanonicalId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value.trim());
}

export function validateCanonicalIdentifierBundle(
  bundle: unknown,
): ValidationResult<CanonicalIdentifierBundle> {
  const issues: ValidationIssue[] = [];
  if (!bundle || typeof bundle !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'bundle',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Identifier bundle must be a non-null object.',
        },
      ],
    };
  }

  const record = bundle as Record<string, unknown>;
  const requiredFields: (keyof CanonicalIdentifierBundle)[] = [
    'organisationId',
    'clientId',
    'propertyId',
  ];
  const optionalFields: (keyof CanonicalIdentifierBundle)[] = [
    'accommodationSiteId',
    'mapFeatureId',
    'maintenanceAreaId',
    'maintenanceZoneId',
    'assetId',
    'maintenanceRequestId',
    'workOrderId',
    'staffMemberId',
    'integrationEventId',
  ];

  for (const field of requiredFields) {
    if (!isValidCanonicalId(record[field])) {
      issues.push({
        field,
        code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        message: `Required identifier "${field}" must be a valid non-empty canonical ID.`,
      });
    }
  }

  for (const field of optionalFields) {
    if (record[field] !== undefined && !isValidCanonicalId(record[field])) {
      issues.push({
        field,
        code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
        message: `Optional identifier "${field}" must be a valid canonical ID when provided.`,
      });
    }
  }

  return issues.length === 0
    ? { valid: true, value: record as unknown as CanonicalIdentifierBundle, issues: [] }
    : { valid: false, issues };
}

export type PropertyIdentifierTarget =
  | 'hbaHubPropertyCode'
  | 'hbaHubPropertySlug'
  | 'canonicalPropertyId'
  | 'maintenanceStudioPropertyId';

export interface PropertyTranslationResult {
  found: boolean;
  mapping?: CanonicalPropertyAliasMapping;
  resolvedId?: string;
  errorCode?: typeof HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING | typeof HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED;
  reason: string;
}

/**
 * Resolves a property identifier across HBA Hub aliases (`BSCP` <-> `bridport-seaside`,
 * `DEMO-RMS` <-> `demo-rms-park`) and Maintenance Studio local IDs using ONLY explicit
 * identifier mappings. Display names are explicitly rejected.
 */
export function resolvePropertyMapping(
  inputId: string,
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS,
): PropertyTranslationResult {
  const trimmed = inputId.trim();
  if (!trimmed) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      reason: 'Property identifier cannot be empty.',
    };
  }

  // Explicitly block display-name joins (e.g., matching "Bridport Seaside Caravan Park")
  const matchedByDisplayNameOnly = mappings.find(
    (m) => m.displayLabelNonAuthoritative.toLowerCase() === trimmed.toLowerCase(),
  );
  if (matchedByDisplayNameOnly) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED,
      reason: `Display-name join prohibited for "${trimmed}". Use explicit identifier mapping (e.g., "${matchedByDisplayNameOnly.hbaHubPropertyCode}" or "${matchedByDisplayNameOnly.hbaHubPropertySlug}").`,
    };
  }

  const found = mappings.find(
    (m) =>
      m.hbaHubPropertyCode === trimmed ||
      m.hbaHubPropertySlug === trimmed ||
      m.canonicalPropertyId === trimmed ||
      m.maintenanceStudioPropertyId === trimmed,
  );

  if (!found) {
    return {
      found: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      reason: `No explicit property identifier mapping exists for "${trimmed}".`,
    };
  }

  return {
    found: true,
    mapping: found,
    resolvedId: found.canonicalPropertyId,
    reason: `Resolved "${trimmed}" via explicit mapping "${found.mappingId}".`,
  };
}

export function translatePropertyId(
  inputId: string,
  target: PropertyIdentifierTarget,
  mappings: readonly CanonicalPropertyAliasMapping[] = HBA_PROPERTY_ALIAS_MAPPINGS,
): PropertyTranslationResult {
  const lookup = resolvePropertyMapping(inputId, mappings);
  if (!lookup.found || !lookup.mapping) return lookup;

  return {
    found: true,
    mapping: lookup.mapping,
    resolvedId: lookup.mapping[target],
    reason: `Translated "${inputId}" -> "${lookup.mapping[target]}" (${target}).`,
  };
}
