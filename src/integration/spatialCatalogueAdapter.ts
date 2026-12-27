/**
 * Stage 8B Phase 3 — Read-Only Park Planning Map Spatial Catalogue Adapter.
 *
 * Adapts HBA Hub's authoritative Park Planning Map data (`bridportParkGeoref.ts`,
 * `bridportPlumbingMains.ts`, Firestore overrides & custom features) into the
 * canonical `@hba/integration-contract` `SpatialCatalogueResponse` schema.
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Strictly read-only: NEVER mutates Park Planning Map data, georeferencing,
 *   WGS84 transformations, or overlays.
 * - NEVER invents site boundary polygons (`BUILT_IN_SITE_POINT` features omit
 *   Polygon geometry and `authoritativeSiteBoundaryPolygonsAvailable` is always `false`).
 * - Strictly isolates by canonical property mapping (`DEMO-RMS` never receives
 *   Bridport features).
 * - External live serving remains DISABLED (`liveIntegrationEnabled: false`).
 *
 * KNOWN CONTRACT GAP (documented in Stage 8B report):
 * - `@hba/integration-contract@1.0.0` `SpatialFeatureCategory` defines
 *   `INFRASTRUCTURE_POINT` but has no `INFRASTRUCTURE_LINE` member. Built-in
 *   water main polylines (`BRIDPORT_PLUMBING_PIPES`) are mapped to `CUSTOM_LINE`
 *   with RFC 7946 `LineString` geometry so every emitted feature passes
 *   `validateSpatialCatalogueFeature` without modifying the canonical package.
 */

import {
  AUTHORITATIVE_MAP_CRS,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  assertReadOnlyMapProtection,
  validateSpatialCatalogueFeature,
  type HbaIntegrationErrorCode,
  type SpatialCatalogueFeature as ContractSpatialCatalogueFeature,
  type SpatialCatalogueResponse as ContractSpatialCatalogueResponse,
  type SpatialFeatureCategory as ContractSpatialFeatureCategory,
  type SpatialFeatureOptionalGeometry,
  type SpatialFeatureStatus as ContractSpatialFeatureStatus,
  type ValidationIssue,
} from '@hba/integration-contract';
import type {
  ParkFeatureOverride,
  ParkWorksFeature,
} from '../services/parkPlanningService';
import type { ParkPlumbingRecord } from '../services/parkPlumbingService';
import {
  isContractPropertyAuthorizedForHubUser,
  resolveHubContractPropertyMapping,
} from './contractIdentifiers';
import {
  buildReadOnlySpatialCatalogue,
  type SpatialCatalogueFeature as HubSpatialCatalogueFeature,
} from './spatialCatalogueContract';

export interface BuildContractSpatialCatalogueInput {
  /** Any valid HBA Hub code (`BSCP`), slug (`bridport-seaside`), or Studio ID (`prop-bridport`). */
  propertyId: string;
  /** Optional caller authorised property scope for fail-closed access enforcement. */
  callerAssignedProperties?: readonly string[];
  overrides?: readonly ParkFeatureOverride[];
  customFeatures?: readonly ParkWorksFeature[];
  plumbingOverrides?: readonly ParkPlumbingRecord[];
  includePlumbing?: boolean;
  includeDeleted?: boolean;
  snapshotGeneratedAt?: string;
}

export interface ContractSpatialCatalogueBuildResult {
  valid: boolean;
  response?: ContractSpatialCatalogueResponse;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
  /** Non-authoritative metadata documenting known semantic mappings (e.g. plumbing pipes -> CUSTOM_LINE). */
  adapterNotes: string[];
}

const ACCOMMODATION_SITE_CATEGORIES = new Set<string>([
  'Powered Site',
  'Camp Site',
  'Annual Site',
  'Cabin',
]);

function mapHubFeatureCategoryToContract(
  hubFeature: HubSpatialCatalogueFeature
): ContractSpatialFeatureCategory {
  if (hubFeature.sourceLayer === 'built_in_park_feature') {
    return ACCOMMODATION_SITE_CATEGORIES.has(hubFeature.featureCategory)
      ? 'BUILT_IN_SITE_POINT'
      : 'INFRASTRUCTURE_POINT';
  }
  if (hubFeature.sourceLayer === 'plumbing_valve') {
    return 'INFRASTRUCTURE_POINT';
  }
  if (hubFeature.sourceLayer === 'plumbing_pipe') {
    // Contract v1.0.0 has no INFRASTRUCTURE_LINE category; map polylines to CUSTOM_LINE.
    return 'CUSTOM_LINE';
  }
  // custom_works_feature
  if (hubFeature.geometry.type === 'Polygon') return 'CUSTOM_POLYGON';
  if (hubFeature.geometry.type === 'LineString') return 'CUSTOM_LINE';
  return 'CUSTOM_POINT';
}

function mapHubFeatureStatusToContract(
  hubFeature: HubSpatialCatalogueFeature
): ContractSpatialFeatureStatus {
  if (hubFeature.isDeleted || hubFeature.featureStatus === 'Deleted') {
    return 'Archived';
  }
  return 'Active';
}

function mapOptionalGeometry(
  hubFeature: HubSpatialCatalogueFeature,
  contractCategory: ContractSpatialFeatureCategory
): SpatialFeatureOptionalGeometry | undefined {
  // Built-in accommodation sites are strictly point features — never attach Polygon geometry.
  if (contractCategory === 'BUILT_IN_SITE_POINT') {
    return undefined;
  }
  if (contractCategory === 'INFRASTRUCTURE_POINT') {
    return undefined;
  }
  if (hubFeature.geometry.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: hubFeature.geometry.coordinates.map((ring) =>
        ring.map(([lng, lat]) => [lng, lat] as [number, number])
      ),
    };
  }
  if (hubFeature.geometry.type === 'LineString') {
    return {
      type: 'LineString',
      coordinates: hubFeature.geometry.coordinates.map(
        ([lng, lat]) => [lng, lat] as [number, number]
      ),
    };
  }
  return {
    type: 'Point',
    coordinates: [hubFeature.geometry.coordinates[0], hubFeature.geometry.coordinates[1]],
  };
}

/**
 * Builds a strictly read-only, contract-validated `SpatialCatalogueResponse`
 * from HBA Hub's authoritative Park Planning Map data.
 */
export function buildContractSpatialCatalogueResponse(
  input: BuildContractSpatialCatalogueInput
): ContractSpatialCatalogueBuildResult {
  const mappingLookup = resolveHubContractPropertyMapping(input.propertyId);
  if (!mappingLookup.found || !mappingLookup.mapping) {
    const code =
      mappingLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING;
    return {
      valid: false,
      errorCode: code,
      issues: [
        {
          field: 'propertyId',
          code,
          message: mappingLookup.reason,
        },
      ],
      adapterNotes: [],
    };
  }

  if (input.callerAssignedProperties !== undefined) {
    const authCheck = isContractPropertyAuthorizedForHubUser(
      input.propertyId,
      input.callerAssignedProperties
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
        adapterNotes: [],
      };
    }
  }

  const mapping = mappingLookup.mapping;
  const generatedAt = input.snapshotGeneratedAt ?? new Date().toISOString();

  const hubSnapshot = buildReadOnlySpatialCatalogue({
    propertyId: mapping.hbaHubPropertyCode,
    overrides: input.overrides,
    customFeatures: input.customFeatures,
    plumbingOverrides: input.plumbingOverrides,
    includePlumbing: input.includePlumbing,
    includeDeleted: input.includeDeleted,
    generatedAt,
  });

  const validatedFeatures: ContractSpatialCatalogueFeature[] = [];
  const issues: ValidationIssue[] = [];
  let plumbingPipeMappedCount = 0;

  for (const hubFeat of hubSnapshot.features) {
    const featureCategory = mapHubFeatureCategoryToContract(hubFeat);
    if (hubFeat.sourceLayer === 'plumbing_pipe') {
      plumbingPipeMappedCount += 1;
    }

    const optionalGeometry = mapOptionalGeometry(hubFeat, featureCategory);
    const candidate: ContractSpatialCatalogueFeature = {
      propertyId: mapping.canonicalPropertyId,
      featureId: hubFeat.featureId,
      featureCategory,
      ...(hubFeat.siteCode ? { siteCode: hubFeat.siteCode } : {}),
      ...(featureCategory === 'BUILT_IN_SITE_POINT'
        ? { accommodationSiteId: hubFeat.featureId }
        : {}),
      latitude: hubFeat.latitude,
      longitude: hubFeat.longitude,
      ...(optionalGeometry ? { optionalGeometry } : {}),
      coordinateReferenceSystem: AUTHORITATIVE_MAP_CRS,
      sourceVersion: null,
      featureStatus: mapHubFeatureStatusToContract(hubFeat),
      readOnlyAuthoritativeGeometry: true,
    };

    const validation = validateSpatialCatalogueFeature(candidate);
    if (!validation.valid || !validation.value) {
      for (const issue of validation.issues) {
        issues.push({
          field: `features[${hubFeat.featureId}].${issue.field}`,
          code: issue.code,
          message: issue.message,
        });
      }
    } else {
      validatedFeatures.push(Object.freeze(validation.value));
    }
  }

  if (issues.length > 0) {
    return {
      valid: false,
      errorCode: issues[0].code,
      issues,
      adapterNotes: [],
    };
  }

  const adapterNotes: string[] = [];
  if (plumbingPipeMappedCount > 0) {
    adapterNotes.push(
      `Mapped ${plumbingPipeMappedCount} built-in plumbing pipe polyline(s) to CUSTOM_LINE because @hba/integration-contract@${HBA_CONTRACT_VERSION} does not define INFRASTRUCTURE_LINE.`
    );
  }

  const response: ContractSpatialCatalogueResponse = Object.freeze({
    contractVersion: HBA_CONTRACT_VERSION,
    organisationId: mapping.organisationId,
    clientId: mapping.clientId,
    propertyId: mapping.canonicalPropertyId,
    hbaHubPropertyAlias: mapping.hbaHubPropertyCode,
    authoritativeOwner: 'HBA Hub',
    mapEngine: 'Google Maps JavaScript API',
    coordinateReferenceSystem: AUTHORITATIVE_MAP_CRS,
    georeferencingTransformationsPreserved: true,
    authoritativeSiteBoundaryPolygonsAvailable: false,
    mapVersioningServiceAvailable: false,
    snapshotGeneratedAt: generatedAt,
    sourceVersion: null,
    readOnlyAuthoritativeGeometry: true,
    features: validatedFeatures,
  });

  return {
    valid: true,
    response,
    issues: [],
    adapterNotes,
  };
}

/**
 * Enforces HBA Hub Park Planning Map read-only geometry protection using
 * `@hba/integration-contract`'s `assertReadOnlyMapProtection`.
 */
export function guardSpatialCatalogueMapAction(
  action:
    | 'READ_SPATIAL_CATALOGUE'
    | 'STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY'
    | 'MODIFY_HBA_HUB_FEATURE_GEOMETRY'
    | 'ALTER_GEOREFERENCING_TRANSFORM'
    | 'INVENT_AUTHORITATIVE_SITE_POLYGON'
) {
  return assertReadOnlyMapProtection(action);
}

/**
 * Disabled external-access gate for live spatial catalogue serving.
 * Live Maintenance Studio integration MUST remain disabled in Stage 8B.
 */
export function serveExternalSpatialCatalogueDisabledGate(
  input: BuildContractSpatialCatalogueInput
): {
  served: false;
  liveIntegrationEnabled: false;
  errorCode: typeof HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED;
  reason: string;
  localValidationPassed: boolean;
  featureCount: number;
} {
  const localCheck = buildContractSpatialCatalogueResponse(input);
  return {
    served: false,
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
    reason:
      'Live cross-application Spatial Catalogue external serving is disabled in Stage 8B. No network call or external exposure occurred.',
    localValidationPassed: localCheck.valid,
    featureCount: localCheck.response?.features.length ?? 0,
  };
}
