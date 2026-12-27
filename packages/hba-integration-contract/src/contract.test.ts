/**
 * Automated Contract Verification Suite for @hba/integration-contract v1.0.0 (Stage 8A).
 *
 * Covers every Stage 8A Section 12 test requirement:
 * - Identifier translation (BSCP <-> bridport-seaside, DEMO-RMS <-> demo-rms-park, no display-name joins)
 * - Client & property isolation
 * - Backend cross-project authentication, replay protection, and token-forwarding prohibition
 * - Valid and invalid maintenance requests (never auto-creating work orders)
 * - Work-order authority restrictions (HBA Hub create/delete/cancel/approve blocked)
 * - Field event validation (all 8 types + decision/evidence protection)
 * - Duplicate event idempotency
 * - Stale work-order version conflict review (no silent overwrite)
 * - Deterministic offline event ordering & confirmed-acceptance-only sync status
 * - WGS84 EPSG:4326 map coordinate validation & read-only map protection (no invented site polygons)
 * - Media attachment metadata validation (object storage only, base64 prohibited, binary upload disabled)
 * - Legacy HBA Hub record link safeguards
 * - Contract semantic version compatibility
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANONICAL_ENTITY_KINDS,
  FIELD_EVENT_TYPES,
  FIXTURE_ATTACHMENT_METADATA_BSCP,
  FIXTURE_BACKEND_AUTH_ENVELOPE,
  FIXTURE_FIELD_EVENT_STARTED,
  FIXTURE_LEGACY_RECORD_LINKS_BSCP,
  FIXTURE_MAINTENANCE_REQUEST_BSCP,
  FIXTURE_SPATIAL_CATALOGUE_BSCP,
  FIXTURE_WORK_ORDER_SUMMARY_BSCP,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  LEGACY_HBA_HUB_RECORD_SOURCES,
  applyServerReceiptToQueueItem,
  assertReadOnlyMapProtection,
  assertWorkOrderAuthority,
  checkContractCompatibility,
  enqueueOfflineFieldEvent,
  processStudioFieldEvent,
  resolvePropertyMapping,
  sortOfflineQueueDeterministically,
  translatePropertyId,
  validateBackendAuthEnvelope,
  validateCanonicalIdentifierBundle,
  validateFieldEvent,
  validateLegacyRecordLink,
  validateMaintenanceRequest,
  validateMediaAttachmentMetadata,
  validateSpatialCatalogueFeature,
  validateWorkOrderSummary,
  type CanonicalFieldEvent,
  type ReplayProtectionRegistry,
  type StudioFieldEventProcessorState,
} from './index';

function createProcessorState(): StudioFieldEventProcessorState {
  return {
    workOrders: {
      [FIXTURE_WORK_ORDER_SUMMARY_BSCP.workOrderId]: { ...FIXTURE_WORK_ORDER_SUMMARY_BSCP },
    },
    processedIdempotencyKeys: {},
    conflicts: [],
    additionalProblemsQueued: [],
    auditTrail: [],
  };
}

test('Stage 8A.1: Canonical identifiers cover all 12 entities and translate BSCP <-> bridport-seaside & DEMO-RMS <-> demo-rms-park without display-name joins', () => {
  assert.equal(CANONICAL_ENTITY_KINDS.length, 12);

  // Bidirectional property alias translations
  assert.equal(translatePropertyId('BSCP', 'hbaHubPropertySlug').resolvedId, 'bridport-seaside');
  assert.equal(translatePropertyId('bridport-seaside', 'hbaHubPropertyCode').resolvedId, 'BSCP');
  assert.equal(translatePropertyId('BSCP', 'maintenanceStudioPropertyId').resolvedId, 'prop-bridport');
  assert.equal(translatePropertyId('prop-bridport', 'hbaHubPropertyCode').resolvedId, 'BSCP');

  assert.equal(translatePropertyId('DEMO-RMS', 'hbaHubPropertySlug').resolvedId, 'demo-rms-park');
  assert.equal(translatePropertyId('demo-rms-park', 'hbaHubPropertyCode').resolvedId, 'DEMO-RMS');

  // Joining solely by display name is explicitly rejected
  const displayNameAttempt = resolvePropertyMapping('Bridport Seaside Caravan Park');
  assert.equal(displayNameAttempt.found, false);
  assert.equal(displayNameAttempt.errorCode, HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED);

  // Unknown property returns explicit UNKNOWN_IDENTIFIER_MAPPING error
  const unknown = resolvePropertyMapping('UNKNOWN-PARK-99');
  assert.equal(unknown.found, false);
  assert.equal(unknown.errorCode, HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING);

  // Identifier bundle validator accepts valid canonical IDs and rejects malformed ones
  assert.equal(
    validateCanonicalIdentifierBundle({
      organisationId: 'org-dorset-hospitality',
      clientId: 'client-dorset',
      propertyId: 'bridport-seaside',
      workOrderId: 'wo-bp-101',
    }).valid,
    true,
  );
  assert.equal(
    validateCanonicalIdentifierBundle({
      organisationId: 'org-dorset-hospitality',
      clientId: 'invalid id with spaces!',
      propertyId: 'bridport-seaside',
    }).valid,
    false,
  );
});

test('Stage 8A.2: Cross-project authentication contract enforces separate Firebase projects, replay protection, client/property isolation, and forbids token forwarding', () => {
  assert.equal(HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId, 'ffjrthyf');
  assert.equal(HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId, 'gen-lang-client-0738554975');
  assert.equal(HBA_FIREBASE_PROJECTS.projectsMerged, false);
  assert.equal(HBA_FIREBASE_PROJECTS.liveIntegrationEnabled, false);

  const replayRegistry: ReplayProtectionRegistry = { seenNonces: {} };
  const valid = validateBackendAuthEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
    nowIso: '2026-12-24T00:15:30Z',
    replayRegistry,
  });
  assert.equal(valid.valid, true);

  // Replaying same nonce is blocked
  const replay = validateBackendAuthEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
    nowIso: '2026-12-24T00:15:45Z',
    replayRegistry,
  });
  assert.equal(replay.valid, false);
  assert.equal(replay.issues[0].code, HBA_INTEGRATION_ERROR_CODES.AUTH_REPLAY_DETECTED);

  // Out-of-window timestamp is blocked
  const staleTs = validateBackendAuthEnvelope(
    { ...FIXTURE_BACKEND_AUTH_ENVELOPE, replayNonce: 'nonce-stale-1' },
    { nowIso: '2026-12-24T02:00:00Z' },
  );
  assert.equal(staleTs.valid, false);
  assert.equal(staleTs.issues[0].code, HBA_INTEGRATION_ERROR_CODES.AUTH_TIMESTAMP_OUT_OF_WINDOW);

  // Forwarded Firebase ID token or browser runtime execution is blocked
  const forwardedToken = validateBackendAuthEnvelope(
    {
      ...FIXTURE_BACKEND_AUTH_ENVELOPE,
      replayNonce: 'nonce-fwd-1',
      containsForwardedFirebaseIdToken: true,
    },
    { nowIso: '2026-12-24T00:15:30Z' },
  );
  assert.equal(forwardedToken.valid, false);
  assert.equal(forwardedToken.issues[0].code, HBA_INTEGRATION_ERROR_CODES.AUTH_TOKEN_FORWARDING_PROHIBITED);

  const browserCred = validateBackendAuthEnvelope(
    {
      ...FIXTURE_BACKEND_AUTH_ENVELOPE,
      replayNonce: 'nonce-browser-1',
      executedInBrowserRuntime: true,
    },
    { nowIso: '2026-12-24T00:15:30Z' },
  );
  assert.equal(browserCred.valid, false);
  assert.equal(browserCred.issues[0].code, HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE);

  // Cross-client & cross-property isolation
  const crossClient = validateBackendAuthEnvelope(
    {
      ...FIXTURE_BACKEND_AUTH_ENVELOPE,
      replayNonce: 'nonce-cross-client',
      targetClientId: 'client-other',
    },
    { nowIso: '2026-12-24T00:15:30Z' },
  );
  assert.equal(crossClient.valid, false);
  assert.equal(crossClient.issues[0].code, HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION);

  const crossProp = validateBackendAuthEnvelope(
    {
      ...FIXTURE_BACKEND_AUTH_ENVELOPE,
      replayNonce: 'nonce-cross-prop',
      targetPropertyId: 'demo-rms-park',
    },
    { nowIso: '2026-12-24T00:15:30Z' },
  );
  assert.equal(crossProp.valid, false);
  assert.equal(crossProp.issues[0].code, HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION);
});

test('Stage 8A.3: Spatial catalogue validates WGS84 EPSG:4326 coordinates, enforces read-only map protection, and blocks invented site polygons', () => {
  for (const feat of FIXTURE_SPATIAL_CATALOGUE_BSCP.features) {
    assert.equal(validateSpatialCatalogueFeature(feat).valid, true);
  }
  assert.equal(FIXTURE_SPATIAL_CATALOGUE_BSCP.authoritativeSiteBoundaryPolygonsAvailable, false);
  assert.equal(FIXTURE_SPATIAL_CATALOGUE_BSCP.mapVersioningServiceAvailable, false);

  // Invalid latitude/longitude outside WGS84 bounds rejected
  const badLat = validateSpatialCatalogueFeature({
    ...FIXTURE_SPATIAL_CATALOGUE_BSCP.features[0],
    latitude: -95.4,
  });
  assert.equal(badLat.valid, false);
  assert.equal(badLat.issues[0].code, HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE);

  const badLng = validateSpatialCatalogueFeature({
    ...FIXTURE_SPATIAL_CATALOGUE_BSCP.features[0],
    longitude: 185.2,
  });
  assert.equal(badLng.valid, false);
  assert.equal(badLng.issues[0].code, HBA_INTEGRATION_ERROR_CODES.INVALID_WGS84_COORDINATE);

  // Inventing a Polygon on BUILT_IN_SITE_POINT is explicitly prohibited
  const inventedPolygon = validateSpatialCatalogueFeature({
    ...FIXTURE_SPATIAL_CATALOGUE_BSCP.features[0],
    optionalGeometry: {
      type: 'Polygon',
      coordinates: [
        [
          [147.392, -41.001],
          [147.393, -41.001],
          [147.393, -41.002],
          [147.392, -41.001],
        ],
      ],
    },
  });
  assert.equal(inventedPolygon.valid, false);
  assert.equal(inventedPolygon.issues[0].code, HBA_INTEGRATION_ERROR_CODES.INVENTED_SITE_POLYGON_PROHIBITED);

  // Read-only map guards
  assert.equal(assertReadOnlyMapProtection('READ_SPATIAL_CATALOGUE').allowed, true);
  assert.equal(assertReadOnlyMapProtection('STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY').allowed, true);
  assert.equal(assertReadOnlyMapProtection('MODIFY_HBA_HUB_FEATURE_GEOMETRY').allowed, false);
  assert.equal(assertReadOnlyMapProtection('ALTER_GEOREFERENCING_TRANSFORM').allowed, false);
  assert.equal(assertReadOnlyMapProtection('INVENT_AUTHORITATIVE_SITE_POLYGON').allowed, false);
});

test('Stage 8A.4: Maintenance Request validation accepts valid triage requests and blocks auto-creating work orders', () => {
  assert.equal(validateMaintenanceRequest(FIXTURE_MAINTENANCE_REQUEST_BSCP).valid, true);

  // Missing description rejected
  const noDesc = validateMaintenanceRequest({
    ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
    description: '   ',
  });
  assert.equal(noDesc.valid, false);

  // Attempting autoCreatesWorkOrder: true is rejected as authority violation
  const autoWo = validateMaintenanceRequest({
    ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
    autoCreatesWorkOrder: true,
  });
  assert.equal(autoWo.valid, false);
  assert.equal(autoWo.issues[0].code, HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION);

  // Pre-assigned promotedWorkOrderId on a newly Submitted request is rejected
  const prePromoted = validateMaintenanceRequest({
    ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
    promotedWorkOrderId: 'wo-hub-forged',
  });
  assert.equal(prePromoted.valid, false);
});

test('Stage 8A.5: Work-Order summary validation and authority guard block HBA Hub from creating, deleting, cancelling, or approving work orders', () => {
  assert.equal(validateWorkOrderSummary(FIXTURE_WORK_ORDER_SUMMARY_BSCP).valid, true);

  assert.equal(assertWorkOrderAuthority('HBA Hub', 'READ_SUMMARY').allowed, true);
  assert.equal(assertWorkOrderAuthority('HBA Hub', 'SUBMIT_FIELD_EVENT').allowed, true);
  assert.equal(assertWorkOrderAuthority('HBA Hub', 'CREATE_WORK_ORDER').allowed, false);
  assert.equal(assertWorkOrderAuthority('HBA Hub', 'DELETE_WORK_ORDER').allowed, false);
  assert.equal(assertWorkOrderAuthority('HBA Hub', 'CANCEL_WORK_ORDER').allowed, false);
  assert.equal(assertWorkOrderAuthority('HBA Hub', 'APPROVE_WORK_ORDER').allowed, false);
  assert.equal(
    assertWorkOrderAuthority('HBA Hub', 'MODIFY_SCHEDULE_OR_DECISION_HISTORY').code,
    HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED,
  );
  assert.equal(assertWorkOrderAuthority('HBA Maintenance Studio', 'CREATE_WORK_ORDER').allowed, true);
});

test('Stage 8A.6: Field events support all 8 event types, enforce validation, reject decision/evidence mutation, prevent duplicates, and flag stale versions without silent overwrite', () => {
  assert.equal(FIELD_EVENT_TYPES.length, 8);
  assert.equal(validateFieldEvent(FIXTURE_FIELD_EVENT_STARTED).valid, true);

  // Field event attempting to mutate scheduling decisions / historical evidence is rejected
  const illegalDecisionEdit = validateFieldEvent({
    ...FIXTURE_FIELD_EVENT_STARTED,
    payload: { attemptsScheduleOrDecisionMutation: true },
  });
  assert.equal(illegalDecisionEdit.valid, false);
  assert.equal(
    illegalDecisionEdit.issues[0].code,
    HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED,
  );

  // Apply WORK_STARTED (v1 -> v2)
  const state1 = createProcessorState();
  const r1 = processStudioFieldEvent(state1, FIXTURE_FIELD_EVENT_STARTED, '2026-12-24T00:16:00Z');
  assert.equal(r1.receipt.status, 'ACCEPTED');
  assert.equal(r1.nextState.workOrders['wo-bp-101'].currentStatus, 'In Progress');
  assert.equal(r1.nextState.workOrders['wo-bp-101'].version, 2);

  // Duplicate event via same idempotencyKey is ignored cleanly without incrementing version
  const rDup = processStudioFieldEvent(r1.nextState, FIXTURE_FIELD_EVENT_STARTED, '2026-12-24T00:16:30Z');
  assert.equal(rDup.receipt.status, 'DUPLICATE_ALREADY_PROCESSED');
  assert.equal(rDup.nextState.workOrders['wo-bp-101'].version, 2);

  // Stale expectedWorkOrderVersion (expects v1 when server is at v2) -> CONFLICT_MANAGER_REVIEW_REQUIRED without overwrite
  const staleComplete: CanonicalFieldEvent = {
    ...FIXTURE_FIELD_EVENT_STARTED,
    eventId: 'evt-stale-complete',
    eventType: 'WORK_COMPLETED',
    expectedWorkOrderVersion: 1,
    idempotencyKey: 'client-dorset:bridport-seaside:wo-bp-101:WORK_COMPLETED:evt-stale-complete',
    offlineSequenceNumber: 2,
    payload: { completionSummary: 'Offline finish on stale version' },
  };
  const rStale = processStudioFieldEvent(rDup.nextState, staleComplete, '2026-12-24T00:20:00Z');
  assert.equal(rStale.receipt.status, 'CONFLICT_MANAGER_REVIEW_REQUIRED');
  assert.equal(rStale.receipt.errorCode, HBA_INTEGRATION_ERROR_CODES.STALE_WORK_ORDER_VERSION);
  assert.equal(rStale.nextState.workOrders['wo-bp-101'].currentStatus, 'In Progress'); // Not overwritten!
  assert.equal(rStale.nextState.conflicts.length, 1);

  // Cross-property event rejected
  const crossProp = processStudioFieldEvent(
    rDup.nextState,
    {
      ...FIXTURE_FIELD_EVENT_STARTED,
      eventId: 'evt-wrong-prop',
      propertyId: 'demo-rms-park',
      idempotencyKey: 'key-wrong-prop',
      expectedWorkOrderVersion: 2,
    },
    '2026-12-24T00:21:00Z',
  );
  assert.equal(crossProp.receipt.status, 'REJECTED');
  assert.equal(crossProp.receipt.errorCode, HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION);
});

test('Stage 8A.7: Offline queue orders deterministically and NEVER marks an event SYNCHRONISED until explicit server confirmation', () => {
  const evt2: CanonicalFieldEvent = {
    ...FIXTURE_FIELD_EVENT_STARTED,
    eventId: 'evt-seq-2',
    eventType: 'PROGRESS_UPDATED',
    clientTimestamp: '2026-12-24T00:20:00Z',
    expectedWorkOrderVersion: 2,
    idempotencyKey: 'key-seq-2',
    offlineSequenceNumber: 2,
    payload: { progressPct: 50, note: 'Half of pedestals tested' },
  };
  const evt3: CanonicalFieldEvent = {
    ...FIXTURE_FIELD_EVENT_STARTED,
    eventId: 'evt-seq-3',
    eventType: 'WORK_COMPLETED',
    clientTimestamp: '2026-12-24T00:35:00Z',
    expectedWorkOrderVersion: 3,
    idempotencyKey: 'key-seq-3',
    offlineSequenceNumber: 3,
    payload: { completionSummary: 'All 14 pedestals passed RCD trip test.', hoursSpent: 1.5 },
  };

  let queue = enqueueOfflineFieldEvent([], evt3);
  queue = enqueueOfflineFieldEvent(queue, FIXTURE_FIELD_EVENT_STARTED);
  queue = enqueueOfflineFieldEvent(queue, evt2);
  // Duplicate local enqueue ignored
  queue = enqueueOfflineFieldEvent(queue, evt2);
  assert.equal(queue.length, 3);

  const ordered = sortOfflineQueueDeterministically(queue);
  assert.deepEqual(
    ordered.map((q) => q.event.offlineSequenceNumber),
    [1, 2, 3],
  );

  // Without receiving-service confirmation (null receipt), status becomes RETRY_SCHEDULED, NEVER SYNCHRONISED
  const failedAttempt = applyServerReceiptToQueueItem(ordered[0], null, '2026-12-24T00:40:00Z');
  assert.equal(failedAttempt.syncStatus, 'RETRY_SCHEDULED');
  assert.equal(failedAttempt.serverConfirmedAt, null);
  assert.ok(failedAttempt.nextRetryAt !== null);

  // Replay against Maintenance Studio processor -> confirmed SYNCHRONISED in order
  let state = createProcessorState();
  const syncedStatuses: string[] = [];
  for (const item of ordered) {
    const res = processStudioFieldEvent(state, item.event, '2026-12-24T00:45:00Z');
    state = res.nextState;
    const updatedItem = applyServerReceiptToQueueItem(item, res.receipt, '2026-12-24T00:45:00Z');
    syncedStatuses.push(updatedItem.syncStatus);
  }
  assert.deepEqual(syncedStatuses, ['SYNCHRONISED', 'SYNCHRONISED', 'SYNCHRONISED']);
  assert.equal(state.workOrders['wo-bp-101'].currentStatus, 'Completed');
  assert.equal(state.workOrders['wo-bp-101'].version, 4);
});

test('Stage 8A.8: Attachment metadata validation blocks embedded base64/data URIs and keeps binary upload disabled', () => {
  assert.equal(validateMediaAttachmentMetadata(FIXTURE_ATTACHMENT_METADATA_BSCP).valid, true);

  const dataUriAttempt = validateMediaAttachmentMetadata({
    ...FIXTURE_ATTACHMENT_METADATA_BSCP,
    storageReference: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD...',
  });
  assert.equal(dataUriAttempt.valid, false);
  assert.equal(
    dataUriAttempt.issues[0].code,
    HBA_INTEGRATION_ERROR_CODES.EMBEDDED_BASE64_ATTACHMENT_PROHIBITED,
  );

  const rawBase64Field = validateMediaAttachmentMetadata({
    ...FIXTURE_ATTACHMENT_METADATA_BSCP,
    base64Data: 'SGVsbG8=',
  });
  assert.equal(rawBase64Field.valid, false);
  assert.equal(
    rawBase64Field.issues[0].code,
    HBA_INTEGRATION_ERROR_CODES.EMBEDDED_BASE64_ATTACHMENT_PROHIBITED,
  );

  const enabledUploadAttempt = validateMediaAttachmentMetadata({
    ...FIXTURE_ATTACHMENT_METADATA_BSCP,
    binaryUploadEnabled: true,
  });
  assert.equal(enabledUploadAttempt.valid, false);
  assert.equal(enabledUploadAttempt.issues[0].code, HBA_INTEGRATION_ERROR_CODES.BINARY_UPLOAD_DISABLED);
});

test('Stage 8A.9: Legacy HBA Hub maintenance records cover all 5 sources and prohibit auto-migration or deletion', () => {
  assert.equal(LEGACY_HBA_HUB_RECORD_SOURCES.length, 5);
  for (const link of FIXTURE_LEGACY_RECORD_LINKS_BSCP) {
    assert.equal(validateLegacyRecordLink(link).valid, true);
  }

  const autoMigrateAttempt = validateLegacyRecordLink({
    ...FIXTURE_LEGACY_RECORD_LINKS_BSCP[0],
    autoMigrateProhibited: false,
  });
  assert.equal(autoMigrateAttempt.valid, false);
  assert.equal(
    autoMigrateAttempt.issues[0].code,
    HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED,
  );
});

test('Stage 8A.10: Contract version compatibility enforces strict major match and additive minor compatibility', () => {
  assert.equal(checkContractCompatibility(HBA_CONTRACT_VERSION).level, 'EXACT_MATCH');
  assert.equal(checkContractCompatibility('1.3.0', '1.0.0').compatible, true);
  assert.equal(checkContractCompatibility('1.3.0', '1.0.0').level, 'MINOR_COMPATIBLE');
  assert.equal(checkContractCompatibility('2.0.0', '1.0.0').compatible, false);
  assert.equal(checkContractCompatibility('2.0.0', '1.0.0').level, 'MAJOR_INCOMPATIBLE');
  assert.equal(checkContractCompatibility('v1-beta', '1.0.0').compatible, false);
  assert.equal(checkContractCompatibility('v1-beta', '1.0.0').level, 'INVALID_VERSION');
});
