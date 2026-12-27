/**
 * Stage 8B Phase 9 — Shared Maintenance Integration Contract Adoption Test Suite.
 *
 * Verifies all 12 contract compatibility areas using the canonical
 * `@hba/integration-contract@1.0.0` package, its shared fixtures, real HBA Hub
 * Park Planning Map authoritative data, and `fake-indexeddb`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  AUTHORITATIVE_MAP_CRS,
  FIELD_EVENT_TYPES,
  FIXTURE_ATTACHMENT_METADATA_BSCP,
  FIXTURE_BACKEND_AUTH_ENVELOPE,
  FIXTURE_FIELD_EVENT_STARTED,
  FIXTURE_LEGACY_RECORD_LINKS_BSCP,
  FIXTURE_MAINTENANCE_REQUEST_BSCP,
  FIXTURE_SPATIAL_CATALOGUE_BSCP,
  FIXTURE_SPATIAL_CATALOGUE_DEMO_RMS,
  FIXTURE_WORK_ORDER_SUMMARY_BSCP,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  HBA_PROPERTY_ALIAS_MAPPINGS,
  LEGACY_HBA_HUB_RECORD_SOURCES,
  STAGE8A_CONTRACT_METADATA,
  checkContractCompatibility,
  processStudioFieldEvent,
  validateBackendAuthEnvelope,
  validateFieldEvent,
  validateLegacyRecordLink,
  validateMaintenanceRequest,
  validateMediaAttachmentMetadata,
  validateSpatialCatalogueFeature,
  validateWorkOrderSummary,
  type CanonicalPropertyAliasMapping,
  type FieldEventPayload,
  type ReplayProtectionRegistry,
  type StudioFieldEventProcessorState,
} from '@hba/integration-contract';
import { BRIDPORT_PARK_FEATURES } from '../src/data/bridportParkGeoref';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
} from '../src/data/bridportPlumbingMains';
import {
  MAINTENANCE_OFFLINE_DB_NAME,
  adaptWorkOrderSummaryForHubDisplay,
  assertLegacyAutoMigrationDisabled,
  attemptLiveMaintenanceSyncDisabledGate,
  buildContractSpatialCatalogueResponse,
  buildLegacyLinksFromNormalizedCandidates,
  buildValidatedAttachmentMetadata,
  buildValidatedFieldEvent,
  buildValidatedLegacyMaintenanceRecordLink,
  buildValidatedMaintenanceRequest,
  clearMaintenanceOfflineQueueForTesting,
  enqueueMaintenanceEventOffline,
  fetchWorkOrderSummariesDisabledGate,
  filterAuthorizedWorkOrderSummaries,
  guardHubWorkOrderAction,
  guardSpatialCatalogueMapAction,
  isContractPropertyAuthorizedForHubUser,
  listMaintenanceConflictReviews,
  listMaintenanceEventQueue,
  mapHubRoleToContractRole,
  recordMaintenanceEventServerReceipt,
  resolveHubContractPropertyMapping,
  serveExternalSpatialCatalogueDisabledGate,
  submitFieldEventDisabledGate,
  submitMaintenanceRequestDisabledGate,
  toPreservedHbaHubPropertyCode,
  translateHubContractPropertyId,
} from '../src/integration';
import type { ParkWorksFeature } from '../src/services/parkPlanningService';
import type { NormalizedMaintenanceCandidate } from '../src/integration/maintenanceInventory';

describe('Stage 8B — Shared Maintenance Integration Contract Adoption (@hba/integration-contract@1.0.0)', () => {
  // =========================================================================
  // 1. Contract Version Compatibility & Project Boundary Invariants
  // =========================================================================
  describe('1. Contract version compatibility & Firebase project isolation', () => {
    it('matches canonical v1.0.0 metadata and keeps live integration disabled', () => {
      expect(STAGE8A_CONTRACT_METADATA.packageName).toBe('@hba/integration-contract');
      expect(HBA_CONTRACT_VERSION).toBe('1.0.0');
      expect(HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId).toBe('ffjrthyf');
      expect(HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId).toBe(
        'gen-lang-client-0738554975'
      );
      expect(HBA_FIREBASE_PROJECTS.projectsMerged).toBe(false);
      expect(HBA_FIREBASE_PROJECTS.crossProjectFirebaseTokenForwardingProhibited).toBe(true);
      expect(HBA_FIREBASE_PROJECTS.liveIntegrationEnabled).toBe(false);
      expect(STAGE8A_CONTRACT_METADATA.binaryUploadEnabled).toBe(false);
      expect(STAGE8A_CONTRACT_METADATA.legacyAutoMigrationEnabled).toBe(false);
    });

    it('enforces exact, minor-compatible, major-incompatible, and invalid semver rules', () => {
      expect(checkContractCompatibility('1.0.0')).toMatchObject({
        compatible: true,
        level: 'EXACT_MATCH',
      });
      expect(checkContractCompatibility('1.2.0')).toMatchObject({
        compatible: true,
        level: 'MINOR_COMPATIBLE',
      });
      expect(checkContractCompatibility('2.0.0')).toMatchObject({
        compatible: false,
        level: 'MAJOR_INCOMPATIBLE',
      });
      expect(checkContractCompatibility('not-a-semver')).toMatchObject({
        compatible: false,
        level: 'INVALID_VERSION',
      });
    });
  });

  // =========================================================================
  // 2. Bidirectional Property Identifier Mapping & Display-Name Rejection
  // =========================================================================
  describe('2. Property identifier alignment', () => {
    it('translates BSCP <-> bridport-seaside <-> prop-bridport bidirectionally', () => {
      expect(
        translateHubContractPropertyId('BSCP', 'canonicalPropertyId').resolvedId
      ).toBe('bridport-seaside');
      expect(
        translateHubContractPropertyId('BSCP', 'maintenanceStudioPropertyId').resolvedId
      ).toBe('prop-bridport');
      expect(
        translateHubContractPropertyId('prop-bridport', 'hbaHubPropertyCode').resolvedId
      ).toBe('BSCP');
      expect(
        translateHubContractPropertyId('bridport-seaside', 'hbaHubPropertyCode').resolvedId
      ).toBe('BSCP');
      expect(toPreservedHbaHubPropertyCode('prop-bridport')).toBe('BSCP');
    });

    it('translates DEMO-RMS <-> demo-rms-park <-> prop-demo-rms bidirectionally', () => {
      expect(
        translateHubContractPropertyId('DEMO-RMS', 'canonicalPropertyId').resolvedId
      ).toBe('demo-rms-park');
      expect(
        translateHubContractPropertyId('DEMO-RMS', 'maintenanceStudioPropertyId').resolvedId
      ).toBe('prop-demo-rms');
      expect(
        translateHubContractPropertyId('prop-demo-rms', 'hbaHubPropertyCode').resolvedId
      ).toBe('DEMO-RMS');
      expect(toPreservedHbaHubPropertyCode('demo-rms-park')).toBe('DEMO-RMS');
    });

    it('rejects display-name joins from BOTH Maintenance Studio and HBA Hub', () => {
      const studioBridport = resolveHubContractPropertyMapping(
        'Bridport Seaside Caravan Park'
      );
      expect(studioBridport.found).toBe(false);
      expect(studioBridport.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED
      );

      const studioDemo = resolveHubContractPropertyMapping('HBA Demo RMS Park');
      expect(studioDemo.found).toBe(false);
      expect(studioDemo.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED
      );

      // HBA Hub local display name differs from Maintenance Studio's display label
      const hubDemo = resolveHubContractPropertyMapping('Demo RMS Holiday Park');
      expect(hubDemo.found).toBe(false);
      expect(hubDemo.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED
      );
    });

    it('fails closed on empty, unknown, and ambiguous property mappings', () => {
      expect(resolveHubContractPropertyMapping('')).toMatchObject({
        found: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      });
      expect(resolveHubContractPropertyMapping('UNKNOWN-PARK-999')).toMatchObject({
        found: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      });

      const ambiguousMappings: CanonicalPropertyAliasMapping[] = [
        HBA_PROPERTY_ALIAS_MAPPINGS[0],
        {
          ...HBA_PROPERTY_ALIAS_MAPPINGS[1],
          mappingId: 'map-ambiguous-duplicate',
          hbaHubPropertyCode: 'BSCP',
        },
      ];
      expect(resolveHubContractPropertyMapping('BSCP', ambiguousMappings)).toMatchObject({
        found: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING,
      });
    });

    it('enforces caller property scope authorization across aliases', () => {
      expect(isContractPropertyAuthorizedForHubUser('prop-bridport', ['BSCP']).authorized).toBe(
        true
      );
      expect(
        isContractPropertyAuthorizedForHubUser('demo-rms-park', ['BSCP']).authorized
      ).toBe(false);
    });
  });

  // =========================================================================
  // 3. Client/Property Isolation & Cross-Project Backend Auth Envelope
  // =========================================================================
  describe('3. Client/property isolation & cross-project backend auth envelope', () => {
    it('accepts valid backend auth fixture once and blocks nonce replay', () => {
      const replayRegistry: ReplayProtectionRegistry = { seenNonces: {} };
      const first = validateBackendAuthEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
        nowIso: '2026-12-24T00:15:30Z',
        replayRegistry,
      });
      expect(first.valid).toBe(true);

      const replay = validateBackendAuthEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
        nowIso: '2026-12-24T00:15:31Z',
        replayRegistry,
      });
      expect(replay.valid).toBe(false);
      expect(replay.issues.some((i) => i.code === HBA_INTEGRATION_ERROR_CODES.AUTH_REPLAY_DETECTED)).toBe(true);
    });

    it('rejects forwarded Firebase tokens, browser credentials, cross-client, cross-property, and stale timestamps', () => {
      const forwardedToken = validateBackendAuthEnvelope(
        { ...FIXTURE_BACKEND_AUTH_ENVELOPE, containsForwardedFirebaseIdToken: true },
        { nowIso: '2026-12-24T00:15:10Z' }
      );
      expect(forwardedToken.valid).toBe(false);
      expect(
        forwardedToken.issues.some(
          (i) => i.code === HBA_INTEGRATION_ERROR_CODES.AUTH_TOKEN_FORWARDING_PROHIBITED
        )
      ).toBe(true);

      const browserRuntime = validateBackendAuthEnvelope(
        { ...FIXTURE_BACKEND_AUTH_ENVELOPE, executedInBrowserRuntime: true },
        { nowIso: '2026-12-24T00:15:10Z' }
      );
      expect(browserRuntime.valid).toBe(false);
      expect(
        browserRuntime.issues.some(
          (i) => i.code === HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE
        )
      ).toBe(true);

      const crossClient = validateBackendAuthEnvelope(
        {
          ...FIXTURE_BACKEND_AUTH_ENVELOPE,
          targetOrganisationId: 'org-hba-demo',
          targetClientId: 'client-demo-rms',
          targetPropertyId: 'demo-rms-park',
        },
        { nowIso: '2026-12-24T00:15:10Z' }
      );
      expect(crossClient.valid).toBe(false);
      expect(
        crossClient.issues.some(
          (i) => i.code === HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION
        )
      ).toBe(true);
      expect(
        crossClient.issues.some(
          (i) => i.code === HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
        )
      ).toBe(true);

      const staleTimestamp = validateBackendAuthEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
        nowIso: '2026-12-24T01:00:00Z',
      });
      expect(staleTimestamp.valid).toBe(false);
      expect(
        staleTimestamp.issues.some(
          (i) => i.code === HBA_INTEGRATION_ERROR_CODES.AUTH_TIMESTAMP_OUT_OF_WINDOW
        )
      ).toBe(true);
    });
  });

  // =========================================================================
  // 4. Read-Only Park Planning Map Spatial Catalogue Adapter
  // =========================================================================
  describe('4. Spatial Catalogue Adapter (Real Bridport Park Planning Map Data)', () => {
    it('validates canonical spatial catalogue fixtures from @hba/integration-contract', () => {
      for (const feat of FIXTURE_SPATIAL_CATALOGUE_BSCP.features) {
        expect(validateSpatialCatalogueFeature(feat).valid).toBe(true);
      }
      for (const feat of FIXTURE_SPATIAL_CATALOGUE_DEMO_RMS.features) {
        expect(validateSpatialCatalogueFeature(feat).valid).toBe(true);
      }
    });

    it('adapts ALL real Bridport features, valves, pipes, and custom geometries cleanly with zero validation errors', () => {
      const customPolygonFeature: ParkWorksFeature = {
        id: 'custom-works-area-01',
        propertyId: 'BSCP',
        code: 'WZ-01',
        label: 'Foreshore Drain Trench Works Area',
        featureType: 'Works Zone',
        precinct: 'Foreshore',
        lat: -41.0018,
        lng: 147.3925,
        dms: `41°00'06.48"S 147°23'33.00"E`,
        geometryType: 'area',
        polygon: [
          { lat: -41.0017, lng: 147.3924 },
          { lat: -41.0017, lng: 147.3926 },
          { lat: -41.0019, lng: 147.3926 },
          { lat: -41.0019, lng: 147.3924 },
        ],
        status: 'Planned',
        priority: 'Medium',
        startDate: '2026-12-24',
        endDate: '2026-12-30',
        notes: 'Drainage trench works area.',
        createdByUid: 'uid-admin-1',
        createdByName: 'Admin',
        updatedByUid: 'uid-admin-1',
        createdAt: '2026-12-24T00:00:00Z',
        updatedAt: '2026-12-24T00:00:00Z',
      };

      const result = buildContractSpatialCatalogueResponse({
        propertyId: 'prop-bridport',
        callerAssignedProperties: ['BSCP'],
        includePlumbing: true,
        customFeatures: [customPolygonFeature],
        snapshotGeneratedAt: '2026-12-24T00:00:00Z',
      });

      expect(result.valid).toBe(true);
      expect(result.issues).toEqual([]);
      expect(result.response).toBeDefined();
      const resp = result.response!;

      expect(resp.contractVersion).toBe(HBA_CONTRACT_VERSION);
      expect(resp.organisationId).toBe('org-dorset-hospitality');
      expect(resp.clientId).toBe('client-dorset');
      expect(resp.propertyId).toBe('bridport-seaside');
      expect(resp.hbaHubPropertyAlias).toBe('BSCP');
      expect(resp.coordinateReferenceSystem).toBe(AUTHORITATIVE_MAP_CRS);
      expect(resp.georeferencingTransformationsPreserved).toBe(true);
      expect(resp.authoritativeSiteBoundaryPolygonsAvailable).toBe(false);
      expect(resp.mapVersioningServiceAvailable).toBe(false);
      expect(resp.readOnlyAuthoritativeGeometry).toBe(true);

      const expectedCount =
        BRIDPORT_PARK_FEATURES.length +
        BRIDPORT_PLUMBING_VALVES.length +
        BRIDPORT_PLUMBING_PIPES.length +
        1;
      expect(resp.features.length).toBe(expectedCount);

      // Every built-in accommodation site must NEVER have an invented Polygon
      const builtInSites = resp.features.filter(
        (f) => f.featureCategory === 'BUILT_IN_SITE_POINT'
      );
      expect(builtInSites.length).toBeGreaterThan(200);
      for (const site of builtInSites) {
        expect(site.optionalGeometry).toBeUndefined();
        expect(site.readOnlyAuthoritativeGeometry).toBe(true);
        expect(validateSpatialCatalogueFeature(site).valid).toBe(true);
      }

      // Custom works polygon is preserved as CUSTOM_POLYGON with GeoJSON Polygon
      const customArea = resp.features.find((f) => f.featureId === 'custom-works-area-01');
      expect(customArea?.featureCategory).toBe('CUSTOM_POLYGON');
      expect(customArea?.optionalGeometry?.type).toBe('Polygon');

      // Plumbing pipes note documents the v1.0.0 INFRASTRUCTURE_LINE gap transparently
      expect(result.adapterNotes.length).toBeGreaterThan(0);
    });

    it('strictly isolates DEMO-RMS from Bridport features and enforces caller property scope', () => {
      const demoResult = buildContractSpatialCatalogueResponse({
        propertyId: 'prop-demo-rms',
        callerAssignedProperties: ['DEMO-RMS'],
        includePlumbing: true,
        snapshotGeneratedAt: '2026-12-24T00:00:00Z',
      });
      expect(demoResult.valid).toBe(true);
      expect(demoResult.response?.propertyId).toBe('demo-rms-park');
      expect(demoResult.response?.clientId).toBe('client-demo-rms');
      expect(demoResult.response?.features).toEqual([]);

      const unauthorized = buildContractSpatialCatalogueResponse({
        propertyId: 'BSCP',
        callerAssignedProperties: ['DEMO-RMS'],
      });
      expect(unauthorized.valid).toBe(false);
      expect(unauthorized.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
      );
    });

    it('enforces read-only map protection and keeps external serving disabled', () => {
      expect(guardSpatialCatalogueMapAction('READ_SPATIAL_CATALOGUE').allowed).toBe(true);
      expect(
        guardSpatialCatalogueMapAction('STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY').allowed
      ).toBe(true);
      expect(guardSpatialCatalogueMapAction('MODIFY_HBA_HUB_FEATURE_GEOMETRY')).toMatchObject({
        allowed: false,
        code: HBA_INTEGRATION_ERROR_CODES.READ_ONLY_MAP_MUTATION_PROHIBITED,
      });
      expect(guardSpatialCatalogueMapAction('ALTER_GEOREFERENCING_TRANSFORM')).toMatchObject({
        allowed: false,
        code: HBA_INTEGRATION_ERROR_CODES.READ_ONLY_MAP_MUTATION_PROHIBITED,
      });
      expect(guardSpatialCatalogueMapAction('INVENT_AUTHORITATIVE_SITE_POLYGON')).toMatchObject({
        allowed: false,
        code: HBA_INTEGRATION_ERROR_CODES.INVENTED_SITE_POLYGON_PROHIBITED,
      });

      const gate = serveExternalSpatialCatalogueDisabledGate({
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
      });
      expect(gate.served).toBe(false);
      expect(gate.liveIntegrationEnabled).toBe(false);
      expect(gate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
      expect(gate.localValidationPassed).toBe(true);
    });
  });

  // =========================================================================
  // 5. Maintenance Request Adapter & Disabled Submission Gate
  // =========================================================================
  describe('5. Maintenance Request Adapter', () => {
    it('validates canonical MaintenanceRequest fixture and builds valid Hub requests without creating a Work Order', () => {
      expect(validateMaintenanceRequest(FIXTURE_MAINTENANCE_REQUEST_BSCP).valid).toBe(true);

      const built = buildValidatedMaintenanceRequest({
        requestId: 'mreq-bscp-stage8b-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        mapFeatureId: 'site-1',
        siteReference: '1',
        accommodationSiteId: 'site-1',
        locationDescription: 'Powered Site 1 water tap leaking at standpipe',
        coordinate: { latitude: -41.00182, longitude: 147.39241 },
        description: 'Steady drip from brass tap spindle at Site 1.',
        prioritySuggestion: 'Medium',
        reporterIdentity: {
          uid: 'hub-uid-staff-01',
          staffMemberId: 'staff-bp-01',
          displayName: 'Park Caretaker',
        },
        reportTimestamp: '2026-12-24T01:00:00Z',
        attachments: [FIXTURE_ATTACHMENT_METADATA_BSCP],
      });

      expect(built.valid).toBe(true);
      expect(built.request?.propertyId).toBe('bridport-seaside');
      expect(built.request?.clientId).toBe('client-dorset');
      expect(built.request?.autoCreatesWorkOrder).toBe(false);
      expect(built.request?.promotedWorkOrderId).toBeNull();
      expect(built.request?.requestStatus).toBe('Submitted');
      expect(built.request?.supportingAttachmentIds).toContain(
        FIXTURE_ATTACHMENT_METADATA_BSCP.attachmentId
      );

      const gate = submitMaintenanceRequestDisabledGate(built.request);
      expect(gate.submitted).toBe(false);
      expect(gate.liveIntegrationEnabled).toBe(false);
      expect(gate.workOrderCreated).toBe(false);
      expect(gate.requestValid).toBe(true);
      expect(gate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
    });

    it('rejects cross-property requests and invalid WGS84 coordinates', () => {
      const crossProp = buildValidatedMaintenanceRequest({
        requestId: 'mreq-cross-001',
        propertyId: 'DEMO-RMS',
        callerAssignedProperties: ['BSCP'],
        locationDescription: 'Reception porch',
        description: 'Loose handrail.',
        prioritySuggestion: 'High',
        reporterIdentity: { uid: 'hub-uid-staff-01', displayName: 'Staff' },
      });
      expect(crossProp.valid).toBe(false);
      expect(crossProp.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
      );

      const badCoord = buildValidatedMaintenanceRequest({
        requestId: 'mreq-coord-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        locationDescription: 'Invalid GPS',
        coordinate: { latitude: 120, longitude: 147.39 },
        description: 'Out-of-bounds latitude.',
        prioritySuggestion: 'Low',
        reporterIdentity: { uid: 'hub-uid-staff-01', displayName: 'Staff' },
      });
      expect(badCoord.valid).toBe(false);
      expect(badCoord.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE);
    });
  });

  // =========================================================================
  // 6. Read-Only Work-Order Summary Display & Single-Authority Restrictions
  // =========================================================================
  describe('6. Read-Only Work-Order Summary Display & Authority Guard', () => {
    it('adapts authorised WorkOrderSummary for read-only Hub display and blocks unauthorised properties', () => {
      expect(validateWorkOrderSummary(FIXTURE_WORK_ORDER_SUMMARY_BSCP).valid).toBe(true);

      const adapted = adaptWorkOrderSummaryForHubDisplay(
        FIXTURE_WORK_ORDER_SUMMARY_BSCP,
        ['BSCP'],
        { callerCanSubmitFieldEvents: true }
      );
      expect(adapted.valid).toBe(true);
      expect(adapted.item?.hbaHubPropertyCode).toBe('BSCP');
      expect(adapted.item?.maintenanceStudioPropertyId).toBe('prop-bridport');
      expect(adapted.item?.readOnlyForHbaHub).toBe(true);
      expect(adapted.item?.soleAuthority).toBe('HBA Maintenance Studio');
      expect(adapted.item?.canCreateOrMutateWorkOrderInHub).toBe(false);
      expect(adapted.item?.canSubmitFieldEvents).toBe(true);

      const batch = filterAuthorizedWorkOrderSummaries(
        [
          FIXTURE_WORK_ORDER_SUMMARY_BSCP,
          {
            ...FIXTURE_WORK_ORDER_SUMMARY_BSCP,
            workOrderId: 'wo-demo-202',
            organisationId: 'org-hba-demo',
            clientId: 'client-demo-rms',
            propertyId: 'demo-rms-park',
          },
        ],
        ['BSCP']
      );
      expect(batch.authorizedItems.length).toBe(1);
      expect(batch.rejected.length).toBe(1);
      expect(batch.rejected[0].errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
      );
    });

    it('blocks all work-order creation/mutation actions from HBA Hub and keeps live fetch disabled', () => {
      expect(guardHubWorkOrderAction('READ_SUMMARY').allowed).toBe(true);
      expect(guardHubWorkOrderAction('SUBMIT_FIELD_EVENT').allowed).toBe(true);

      for (const forbidden of [
        'CREATE_WORK_ORDER',
        'DELETE_WORK_ORDER',
        'CANCEL_WORK_ORDER',
        'APPROVE_WORK_ORDER',
      ] as const) {
        const res = guardHubWorkOrderAction(forbidden);
        expect(res.allowed).toBe(false);
        expect(res.code).toBe(HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION);
      }

      const schedGuard = guardHubWorkOrderAction('MODIFY_SCHEDULE_OR_DECISION_HISTORY');
      expect(schedGuard.allowed).toBe(false);
      expect(schedGuard.code).toBe(
        HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED
      );

      const gate = fetchWorkOrderSummariesDisabledGate();
      expect(gate.fetched).toBe(false);
      expect(gate.liveIntegrationEnabled).toBe(false);
      expect(gate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
    });
  });

  // =========================================================================
  // 7. All 8 Field Event Types, Role Guards & Decision-History Protection
  // =========================================================================
  describe('7. Field Event Adapter (all 8 canonical event types)', () => {
    it('builds and validates all 8 FIELD_EVENT_TYPES cleanly', () => {
      expect(validateFieldEvent(FIXTURE_FIELD_EVENT_STARTED).valid).toBe(true);
      expect(FIELD_EVENT_TYPES.length).toBe(8);

      const payloadsByType: Record<(typeof FIELD_EVENT_TYPES)[number], FieldEventPayload> = {
        WORK_STARTED: { note: 'Arrived on site.' },
        WORK_PAUSED: { pauseReason: 'Awaiting electrical isolation sign-off.' },
        WORK_RESUMED: { note: 'Isolation confirmed; resuming test.' },
        PROGRESS_UPDATED: { progressPct: 50, note: 'Sites 1-7 tested.' },
        WORK_PARTIALLY_COMPLETED: {
          partialCompletionSummary: 'Sites 1-10 complete.',
          remainingWorkNote: 'Sites 11-14 scheduled tomorrow.',
        },
        WORK_COMPLETED: {
          completionSummary: 'All foreshore pedestals RCD tested and passed.',
          hoursSpent: 2.5,
        },
        ADDITIONAL_PROBLEM_REPORTED: {
          additionalProblemDescription: 'Site 08 neutral bar shows heat discolouration.',
          additionalProblemSeverity: 'Safety Critical',
        },
        SUPPORTING_EVIDENCE_ADDED: {
          note: 'Attached RCD test certificate photo.',
          attachmentIds: ['att-bscp-20261224-001'],
        },
      };

      FIELD_EVENT_TYPES.forEach((eventType, idx) => {
        const res = buildValidatedFieldEvent({
          eventId: `evt-stage8b-00${idx + 1}`,
          workOrderId: 'wo-bp-101',
          propertyId: 'BSCP',
          callerAssignedProperties: ['BSCP'],
          actor: {
            uid: 'hub-uid-staff-01',
            staffMemberId: 'staff-bp-grounds-01',
            displayName: 'Liam Jenkins',
            hubRole: 'viewer',
            hubCapabilities: ['capture.manage'],
          },
          eventType,
          clientTimestamp: `2026-12-24T01:0${idx}:00Z`,
          expectedWorkOrderVersion: 1,
          offlineSequenceNumber: idx + 1,
          payload: payloadsByType[eventType],
        });

        expect(res.valid).toBe(true);
        expect(res.event?.eventType).toBe(eventType);
        expect(res.event?.actorIdentity.role).toBe('authorised_staff');
        expect(res.event?.serverReceivedTimestamp).toBeNull();
      });
    });

    it('blocks contractor_viewer role and schedule/decision-history mutation attempts', () => {
      expect(mapHubRoleToContractRole('admin')).toBe('hba_admin');
      expect(mapHubRoleToContractRole('manager')).toBe('property_manager');
      expect(mapHubRoleToContractRole('viewer', ['capture.manage'])).toBe('authorised_staff');
      expect(mapHubRoleToContractRole('viewer', [])).toBe('contractor_viewer');

      const readOnlyViewer = buildValidatedFieldEvent({
        eventId: 'evt-readonly-001',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: {
          uid: 'hub-uid-viewer-01',
          displayName: 'Read-Only Contractor',
          hubRole: 'viewer',
          hubCapabilities: [],
        },
        eventType: 'WORK_STARTED',
        expectedWorkOrderVersion: 1,
        offlineSequenceNumber: 1,
      });
      expect(readOnlyViewer.valid).toBe(false);
      expect(readOnlyViewer.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED
      );

      const mutationAttempt = buildValidatedFieldEvent({
        eventId: 'evt-mutate-001',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: {
          uid: 'hub-uid-mgr-01',
          displayName: 'Park Manager',
          hubRole: 'manager',
        },
        eventType: 'PROGRESS_UPDATED',
        expectedWorkOrderVersion: 1,
        offlineSequenceNumber: 1,
        payload: {
          note: 'Attempt to rewrite schedule',
          attemptsScheduleOrDecisionMutation: true,
        },
      });
      expect(mutationAttempt.valid).toBe(false);
      expect(mutationAttempt.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED
      );

      const gate = submitFieldEventDisabledGate(FIXTURE_FIELD_EVENT_STARTED);
      expect(gate.submitted).toBe(false);
      expect(gate.liveIntegrationEnabled).toBe(false);
      expect(gate.eventValid).toBe(true);
      expect(gate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
    });
  });

  // =========================================================================
  // 8, 9 & 10. Duplicate Idempotency, Stale/Terminal Conflicts & Separate IndexedDB Queue
  // =========================================================================
  describe('8, 9 & 10. Separate IndexedDB Offline Maintenance Queue, Idempotency & Conflict Preservation', () => {
    let testIdb: IDBFactory;

    beforeEach(async () => {
      testIdb = new IDBFactory();
      await clearMaintenanceOfflineQueueForTesting({ idb: testIdb });
    });

    it('uses a strictly separate IndexedDB database and NEVER touches hba-capture-offline-v1', async () => {
      expect(MAINTENANCE_OFFLINE_DB_NAME).toBe('hba-maintenance-events-offline-v1');
      expect(MAINTENANCE_OFFLINE_DB_NAME).not.toBe('hba-capture-offline-v1');

      // Pre-populate a mock hba-capture-offline-v1 store to verify zero interference
      await new Promise<void>((resolve, reject) => {
        const req = testIdb.open('hba-capture-offline-v1', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('records', { keyPath: 'id' });
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['records'], 'readwrite');
          tx.objectStore('records').put({ id: 'cap-sentinel-1', title: 'Untouched Capture Item' });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });

      const enq = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, {
        idb: testIdb,
      });
      expect(enq.queued).toBe(true);

      // Clear maintenance offline queue — capture DB must remain 100% intact
      await clearMaintenanceOfflineQueueForTesting({ idb: testIdb });

      const captureRecord = await new Promise<{ id: string; title: string } | undefined>(
        (resolve, reject) => {
          const req = testIdb.open('hba-capture-offline-v1', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['records'], 'readonly');
            const getReq = tx.objectStore('records').get('cap-sentinel-1');
            getReq.onsuccess = () => {
              db.close();
              resolve(getReq.result);
            };
            getReq.onerror = () => reject(getReq.error);
          };
          req.onerror = () => reject(req.error);
        }
      );

      expect(captureRecord).toEqual({
        id: 'cap-sentinel-1',
        title: 'Untouched Capture Item',
      });
    });

    it('sorts queued events deterministically, deduplicates idempotency keys, and NEVER marks SYNCHRONISED without receipt', async () => {
      const evt2 = buildValidatedFieldEvent({
        eventId: 'evt-seq-002',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: { uid: 'hub-uid-staff-01', displayName: 'Liam', hubRole: 'manager' },
        eventType: 'PROGRESS_UPDATED',
        clientTimestamp: '2026-12-24T00:25:00Z',
        expectedWorkOrderVersion: 2,
        offlineSequenceNumber: 2,
        payload: { progressPct: 60 },
      }).event!;

      // Enqueue out of order (seq 2 before seq 1)
      await enqueueMaintenanceEventOffline(evt2, { idb: testIdb });
      const enq1 = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, {
        idb: testIdb,
      });
      // Duplicate idempotencyKey must be ignored
      const dup1 = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, {
        idb: testIdb,
      });

      expect(enq1.queued).toBe(true);
      expect(dup1.queued).toBe(false);
      expect(dup1.duplicate).toBe(true);

      const ordered = await listMaintenanceEventQueue({ idb: testIdb });
      expect(ordered.map((i) => i.event.offlineSequenceNumber)).toEqual([1, 2]);
      expect(ordered[0].syncStatus).toBe('QUEUED_LOCAL');

      // Disabled live sync gate keeps items pending
      const syncGate = await attemptLiveMaintenanceSyncDisabledGate({ idb: testIdb });
      expect(syncGate.synced).toBe(false);
      expect(syncGate.liveIntegrationEnabled).toBe(false);
      expect(syncGate.pendingCount).toBe(2);
      expect(syncGate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);

      // Missing server confirmation (receipt === null) transitions to RETRY_SCHEDULED, NEVER SYNCHRONISED
      const noReceipt = await recordMaintenanceEventServerReceipt(
        ordered[0].queueId,
        null,
        '2026-12-24T00:30:00Z',
        { idb: testIdb }
      );
      expect(noReceipt.updatedItem?.syncStatus).toBe('RETRY_SCHEDULED');
      expect(noReceipt.updatedItem?.serverConfirmedAt).toBeNull();
      expect(noReceipt.updatedItem?.nextRetryAt).not.toBeNull();
    });

    it('replays through processStudioFieldEvent for accepted, duplicate idempotency, stale version, and terminal conflicts', async () => {
      let studioState: StudioFieldEventProcessorState = {
        workOrders: {
          [FIXTURE_WORK_ORDER_SUMMARY_BSCP.workOrderId]: { ...FIXTURE_WORK_ORDER_SUMMARY_BSCP },
        },
        processedIdempotencyKeys: {},
        conflicts: [],
        additionalProblemsQueued: [],
        auditTrail: [],
      };

      // 1. Enqueue & accept first event (v1 -> v2)
      const enq1 = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, {
        idb: testIdb,
      });
      const step1 = processStudioFieldEvent(
        studioState,
        FIXTURE_FIELD_EVENT_STARTED,
        '2026-12-24T00:16:00Z'
      );
      studioState = step1.nextState;
      expect(step1.receipt.status).toBe('ACCEPTED');
      expect(step1.receipt.newWorkOrderVersion).toBe(2);

      const applied1 = await recordMaintenanceEventServerReceipt(
        enq1.item!.queueId,
        step1.receipt,
        '2026-12-24T00:16:01Z',
        { idb: testIdb }
      );
      expect(applied1.updatedItem?.syncStatus).toBe('SYNCHRONISED');
      expect(applied1.updatedItem?.serverConfirmedAt).toBe('2026-12-24T00:16:00Z');

      // 2. Replay same idempotencyKey -> DUPLICATE_ALREADY_PROCESSED without bumping version
      const dupStep = processStudioFieldEvent(
        studioState,
        FIXTURE_FIELD_EVENT_STARTED,
        '2026-12-24T00:16:05Z'
      );
      studioState = dupStep.nextState;
      expect(dupStep.receipt.status).toBe('DUPLICATE_ALREADY_PROCESSED');
      expect(dupStep.receipt.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY
      );
      expect(studioState.workOrders['wo-bp-101'].version).toBe(2);

      // 3. Stale expectedWorkOrderVersion (expects v1 when server is v2) -> CONFLICT_MANAGER_REVIEW_REQUIRED
      const staleEvent = buildValidatedFieldEvent({
        eventId: 'evt-stale-v1',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: { uid: 'hub-uid-staff-01', displayName: 'Liam', hubRole: 'manager' },
        eventType: 'WORK_PAUSED',
        clientTimestamp: '2026-12-24T00:17:00Z',
        expectedWorkOrderVersion: 1,
        offlineSequenceNumber: 2,
        payload: { pauseReason: 'Rain delay' },
      }).event!;
      const enqStale = await enqueueMaintenanceEventOffline(staleEvent, { idb: testIdb });
      const staleStep = processStudioFieldEvent(
        studioState,
        staleEvent,
        '2026-12-24T00:18:00Z'
      );
      studioState = staleStep.nextState;
      expect(staleStep.receipt.status).toBe('CONFLICT_MANAGER_REVIEW_REQUIRED');
      expect(staleStep.receipt.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.STALE_WORK_ORDER_VERSION
      );
      // Newer server status must NOT be overwritten
      expect(studioState.workOrders['wo-bp-101'].currentStatus).toBe('In Progress');

      const appliedStale = await recordMaintenanceEventServerReceipt(
        enqStale.item!.queueId,
        staleStep.receipt,
        '2026-12-24T00:18:01Z',
        { idb: testIdb, conflictDetail: studioState.conflicts[0] }
      );
      expect(appliedStale.updatedItem?.syncStatus).toBe('CONFLICT_PENDING_MANAGER_REVIEW');
      expect(appliedStale.conflictStored).toBe(true);

      // 4. Terminal work-order conflict (Completed -> late offline event preserved for manager review)
      const completeEvt = buildValidatedFieldEvent({
        eventId: 'evt-complete-v2',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: { uid: 'hub-uid-staff-01', displayName: 'Liam', hubRole: 'manager' },
        eventType: 'WORK_COMPLETED',
        clientTimestamp: '2026-12-24T00:20:00Z',
        expectedWorkOrderVersion: 2,
        offlineSequenceNumber: 3,
        payload: { completionSummary: 'Completed all RCD checks.' },
      }).event!;
      studioState = processStudioFieldEvent(
        studioState,
        completeEvt,
        '2026-12-24T00:21:00Z'
      ).nextState;
      expect(studioState.workOrders['wo-bp-101'].currentStatus).toBe('Completed');

      const lateAfterTerminal = buildValidatedFieldEvent({
        eventId: 'evt-late-terminal',
        workOrderId: 'wo-bp-101',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        actor: { uid: 'hub-uid-staff-01', displayName: 'Liam', hubRole: 'manager' },
        eventType: 'PROGRESS_UPDATED',
        clientTimestamp: '2026-12-24T00:22:00Z',
        expectedWorkOrderVersion: 3,
        offlineSequenceNumber: 4,
        payload: { progressPct: 80 },
      }).event!;
      const enqTerminal = await enqueueMaintenanceEventOffline(lateAfterTerminal, {
        idb: testIdb,
      });
      const termStep = processStudioFieldEvent(
        studioState,
        lateAfterTerminal,
        '2026-12-24T00:23:00Z'
      );
      studioState = termStep.nextState;
      expect(termStep.receipt.status).toBe('CONFLICT_MANAGER_REVIEW_REQUIRED');
      expect(termStep.receipt.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.TERMINAL_WORK_ORDER_CONFLICT
      );

      await recordMaintenanceEventServerReceipt(
        enqTerminal.item!.queueId,
        termStep.receipt,
        '2026-12-24T00:23:01Z',
        { idb: testIdb, conflictDetail: studioState.conflicts[1] }
      );

      const storedConflicts = await listMaintenanceConflictReviews({ idb: testIdb });
      expect(storedConflicts.length).toBe(2);
      expect(storedConflicts.map((c) => c.reviewStatus)).toEqual([
        'Pending Manager Review',
        'Pending Manager Review',
      ]);
    });
  });

  // =========================================================================
  // 11. Media Attachment Metadata Contract Validation
  // =========================================================================
  describe('11. Media Attachment Metadata Adapter', () => {
    it('validates canonical attachment metadata fixture and builds valid object-storage metadata', () => {
      expect(validateMediaAttachmentMetadata(FIXTURE_ATTACHMENT_METADATA_BSCP).valid).toBe(true);

      const built = buildValidatedAttachmentMetadata({
        attachmentId: 'att-stage8b-001',
        relatedEntityType: 'MAINTENANCE_REQUEST',
        relatedEntityId: 'mreq-bscp-stage8b-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        fileName: 'site01_tap.jpg',
        fileType: 'image/jpeg',
        sizeBytes: 245_000,
        sha256Checksum: 'a'.repeat(64),
        storageReference:
          'object-storage-pending://client-dorset/bridport-seaside/requests/mreq-bscp-stage8b-001/site01_tap.jpg',
        uploadedBy: { uid: 'hub-uid-staff-01', displayName: 'Liam Jenkins' },
        uploadTimestamp: '2026-12-24T01:05:00Z',
      });

      expect(built.valid).toBe(true);
      expect(built.attachment?.embeddedBase64Prohibited).toBe(true);
      expect(built.attachment?.binaryUploadEnabled).toBe(false);
      expect(built.attachment?.accessPermissions.clientScopedOnly).toBe(true);
      expect(built.attachment?.accessPermissions.publicReadProhibited).toBe(true);
    });

    it('rejects embedded base64/data URIs, unsafe storage URIs, unsupported MIME types, and binaryUploadEnabled=true', () => {
      const base64Attempt = buildValidatedAttachmentMetadata({
        attachmentId: 'att-b64-001',
        relatedEntityType: 'MAINTENANCE_REQUEST',
        relatedEntityId: 'mreq-bscp-stage8b-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        fileName: 'inline.jpg',
        fileType: 'image/jpeg',
        sizeBytes: 1024,
        sha256Checksum: 'b'.repeat(64),
        storageReference: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        uploadedBy: { uid: 'hub-uid-staff-01', displayName: 'Liam' },
      });
      expect(base64Attempt.valid).toBe(false);
      expect(base64Attempt.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.EMBEDDED_BASE64_ATTACHMENT_PROHIBITED
      );

      const unsafeUri = buildValidatedAttachmentMetadata({
        attachmentId: 'att-http-001',
        relatedEntityType: 'MAINTENANCE_REQUEST',
        relatedEntityId: 'mreq-bscp-stage8b-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        fileName: 'photo.jpg',
        fileType: 'image/jpeg',
        sizeBytes: 1024,
        sha256Checksum: 'c'.repeat(64),
        storageReference: 'http://insecure.example.com/photo.jpg',
        uploadedBy: { uid: 'hub-uid-staff-01', displayName: 'Liam' },
      });
      expect(unsafeUri.valid).toBe(false);
      expect(unsafeUri.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.UNSAFE_STORAGE_URI);

      // Audio/video types from HBA Capture are outside v1.0.0 ALLOWED_ATTACHMENT_MIME_TYPES
      const audioAttempt = buildValidatedAttachmentMetadata({
        attachmentId: 'att-audio-001',
        relatedEntityType: 'MAINTENANCE_REQUEST',
        relatedEntityId: 'mreq-bscp-stage8b-001',
        propertyId: 'BSCP',
        callerAssignedProperties: ['BSCP'],
        fileName: 'voice_note.webm',
        fileType: 'audio/webm',
        sizeBytes: 40_000,
        sha256Checksum: 'd'.repeat(64),
        storageReference:
          'object-storage-pending://client-dorset/bridport-seaside/voice_note.webm',
        uploadedBy: { uid: 'hub-uid-staff-01', displayName: 'Liam' },
      });
      expect(audioAttempt.valid).toBe(false);
      expect(audioAttempt.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED);

      const binaryEnabled = validateMediaAttachmentMetadata({
        ...FIXTURE_ATTACHMENT_METADATA_BSCP,
        binaryUploadEnabled: true,
      });
      expect(binaryEnabled.valid).toBe(false);
      expect(binaryEnabled.issues[0].code).toBe(
        HBA_INTEGRATION_ERROR_CODES.BINARY_UPLOAD_DISABLED
      );
    });
  });

  // =========================================================================
  // 12. Legacy Maintenance Record Links (all 5 HBA Hub sources)
  // =========================================================================
  describe('12. Legacy Maintenance Record Link Adapter (all 5 HBA Hub sources)', () => {
    it('validates canonical legacy link fixtures and adapts all 5 HBA Hub sources with strict safeguards', () => {
      for (const fixtureLink of FIXTURE_LEGACY_RECORD_LINKS_BSCP) {
        expect(validateLegacyRecordLink(fixtureLink).valid).toBe(true);
      }

      const candidates: NormalizedMaintenanceCandidate[] = [
        {
          source: 'maintenance_communication_log',
          recordId: 'MAINT-MANUAL-001',
          propertyId: 'BSCP',
          siteHint: 'Site 12',
          title: 'Broken power box latch',
          description: 'Logged from maintenance communication sheet.',
          dateIso: '2026-12-20',
          status: 'Open',
        },
        {
          source: 'park_planning_works_notes',
          recordId: 'pwn-2026-042',
          propertyId: 'BSCP',
          siteHint: 'Site 14',
          title: 'Trim low branches',
          description: 'Map works note on foreshore road.',
          dateIso: '2026-12-21',
          status: 'Planned',
        },
        {
          source: 'daily_briefing_tasks',
          recordId: 'dbt-20261222-03',
          propertyId: 'BSCP',
          siteHint: 'Cabin 4',
          title: 'Check hot water pilot',
          description: 'Synthesised daily briefing action.',
          dateIso: '2026-12-22',
          status: 'Open',
        },
        {
          source: 'notes_workspace_reminders',
          recordId: 'rem-note-88-1',
          propertyId: 'BSCP',
          siteHint: 'Amenities Block',
          title: 'Order soap dispenser brackets',
          description: 'Manager reminder in Notes Workspace.',
          dateIso: '2026-12-23',
          status: 'Open',
        },
        {
          source: 'bscp_navigator_maintenance',
          recordId: 'bscp-nav-2026-99',
          propertyId: 'BSCP',
          siteHint: 'Entrance 2',
          title: 'Pothole patching required',
          description: 'Mirrored from BSCP Navigator.',
          dateIso: '2026-12-23',
          status: 'Open',
        },
      ];

      const { links, rejected } = buildLegacyLinksFromNormalizedCandidates(
        candidates,
        ['BSCP'],
        'READ_ONLY_REFERENCE_LINK'
      );

      expect(rejected).toEqual([]);
      expect(links.length).toBe(5);
      expect(new Set(links.map((l) => l.sourceModule))).toEqual(
        new Set(LEGACY_HBA_HUB_RECORD_SOURCES)
      );

      for (const link of links) {
        expect(link.sourceSystem).toBe('HBA Hub');
        expect(link.propertyId).toBe('bridport-seaside');
        expect(link.autoMigrateProhibited).toBe(true);
        expect(link.deleteOriginalProhibited).toBe(true);
        expect(link.createDuplicateWorkOrderProhibited).toBe(true);
        expect(validateLegacyRecordLink(link).valid).toBe(true);
      }

      // Cross-property candidate is rejected fail-closed
      const crossProp = buildValidatedLegacyMaintenanceRecordLink({
        linkId: 'leglink-cross-001',
        propertyId: 'DEMO-RMS',
        callerAssignedProperties: ['BSCP'],
        sourceKey: 'daily_briefing_tasks',
        originalSourceRecordId: 'dbt-demo-1',
        originalCreatedAt: '2026-12-23T00:00:00Z',
        summary: 'Demo task',
      });
      expect(crossProp.valid).toBe(false);
      expect(crossProp.errorCode).toBe(
        HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
      );

      expect(assertLegacyAutoMigrationDisabled()).toMatchObject({
        allowed: false,
        errorCode: HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED,
      });
    });
  });
});
