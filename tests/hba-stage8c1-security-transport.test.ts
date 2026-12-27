/**
 * Stage 8C.1 — Security Verification & Authenticated Integration Transport Preparation Test Suite.
 *
 * Covers:
 * - Section 4: Cross-Project Identity Mapping Design & Local Validation Registry
 * - Section 5: Authenticated Backend Transport Preparation & Config Validation
 * - Section 6: Synthetic In-Memory Mock Transport Verification (zero network calls)
 * - Section 7: Offline Queue Security & Isolation (`hba-maintenance-events-offline-v1`)
 * - Section 8: Data Ownership Boundaries (HBA Hub vs HBA Maintenance Studio)
 *
 * Uses synthetic test records only. Never contacts live Firebase or external endpoints.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  FIXTURE_BACKEND_AUTH_ENVELOPE,
  FIXTURE_FIELD_EVENT_STARTED,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  type CanonicalFieldEvent,
  type FieldEventReceipt,
} from '@hba/integration-contract';
import {
  CrossProjectIdentityRegistry,
  DisabledIntegrationTransport,
  HbaHubIntegrationAdapter,
  InMemoryMockIntegrationTransport,
  MAINTENANCE_OFFLINE_DB_NAME,
  STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
  assertLegacyAutoMigrationDisabled,
  attemptLiveMaintenanceSyncDisabledGate,
  clearMaintenanceOfflineQueueForTesting,
  containsSensitiveCredentialMaterial,
  enqueueMaintenanceEventOffline,
  fetchWorkOrderSummariesDisabledGate,
  guardHubWorkOrderAction,
  guardSpatialCatalogueMapAction,
  listMaintenanceConflictReviews,
  listMaintenanceEventQueue,
  recordMaintenanceEventServerReceipt,
  sanitizeIntegrationErrorMessage,
  serveExternalSpatialCatalogueDisabledGate,
  submitFieldEventDisabledGate,
  submitMaintenanceRequestDisabledGate,
  validateCrossProjectIdentityMapping,
  validateIntegrationTransportConfig,
  validateTransportResponseEnvelope,
  type AuthenticatedTransportResponseEnvelope,
  type CrossProjectIdentityMapping,
  type IntegrationTransportConfig,
} from '../src/integration';

function makeValidSyntheticMapping(
  overrides: Partial<CrossProjectIdentityMapping> = {}
): CrossProjectIdentityMapping {
  return {
    mappingId: 'map-bscp-pm-001',
    sourceApplication: 'HBA Hub',
    sourceFirebaseProject: HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId,
    sourceUid: 'hub-uid-pm-001',
    destinationApplication: 'HBA Maintenance Studio',
    destinationFirebaseProject: HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
    destinationUid: 'studio-uid-pm-001',
    clientId: 'client-dorset',
    propertyId: 'bridport-seaside',
    approvedRole: 'property_manager',
    approvalAuthority: {
      approverUid: 'hub-uid-admin-999',
      approverRole: 'hba_admin',
      explicitAdminApproval: true,
      independentUidBindingConfirmed: true,
    },
    approvalTimestamp: '2026-12-26T10:00:00Z',
    mappingStatus: 'ACTIVE',
    revocationStatus: {
      revoked: false,
      revokedAt: null,
      revokedByUid: null,
      reason: null,
    },
    accountStatus: 'ACTIVE',
    auditReference: 'aud-identity-001',
    emailMatchOnlyProhibited: true,
    liveIdentityMappingEnabled: false,
    ...overrides,
  };
}

describe('Stage 8C.1 Section 4 — Cross-Project Identity Mapping Model & Local Validation', () => {
  it('accepts a valid explicit admin-approved mapping across distinct Firebase projects and UIDs', () => {
    const registry = new CrossProjectIdentityRegistry();
    const mapping = makeValidSyntheticMapping();

    const reg = registry.registerApprovedMapping(mapping);
    expect(reg.valid).toBe(true);
    expect(reg.value?.liveIdentityMappingEnabled).toBe(false);
    expect(reg.value?.emailMatchOnlyProhibited).toBe(true);

    const resolved = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-pm-001',
      targetClientId: 'client-dorset',
      targetPropertyId: 'BSCP', // alias resolves to canonical bridport-seaside
      requiredOperation: 'FIELD_EVENT_SUBMIT',
    });

    expect(resolved.authorized).toBe(true);
    expect(resolved.mapping?.destinationFirebaseProject).toBe('gen-lang-client-0738554975');
    expect(resolved.mapping?.destinationUid).toBe('studio-uid-pm-001');
    expect(registry.getAuditTrail()).toHaveLength(1);
    expect(registry.getAuditTrail()[0].action).toBe('REGISTER');
  });

  it('prohibits email-only cross-project permission linking', () => {
    const registry = new CrossProjectIdentityRegistry();
    registry.registerApprovedMapping(makeValidSyntheticMapping());

    const emailAttempt = registry.resolveByEmailOnly('manager@example.com');
    expect(emailAttempt.authorized).toBe(false);
    expect(emailAttempt.denialCategory).toBe('EMAIL_MATCH_PROHIBITED');
    expect(emailAttempt.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER);

    const badFlag = validateCrossProjectIdentityMapping({
      ...makeValidSyntheticMapping(),
      emailMatchOnlyProhibited: false,
    });
    expect(badFlag.valid).toBe(false);
    expect(badFlag.issues.some((i) => i.field === 'emailMatchOnlyProhibited')).toBe(true);
  });

  it('rejects self-approval, non-admin approval, live activation, and mismatched Firebase projects', () => {
    const selfApproved = validateCrossProjectIdentityMapping(
      makeValidSyntheticMapping({
        approvalAuthority: {
          approverUid: 'hub-uid-pm-001',
          approverRole: 'hba_admin',
          explicitAdminApproval: true,
          independentUidBindingConfirmed: true,
        },
      })
    );
    expect(selfApproved.valid).toBe(false);
    expect(selfApproved.issues[0].code).toBe(HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED);

    const nonAdminApproved = validateCrossProjectIdentityMapping({
      ...makeValidSyntheticMapping(),
      approvalAuthority: {
        approverUid: 'hub-uid-other-mgr',
        approverRole: 'property_manager',
        explicitAdminApproval: true,
        independentUidBindingConfirmed: true,
      },
    });
    expect(nonAdminApproved.valid).toBe(false);

    const liveEnabled = validateCrossProjectIdentityMapping({
      ...makeValidSyntheticMapping(),
      liveIdentityMappingEnabled: true,
    });
    expect(liveEnabled.valid).toBe(false);
    expect(liveEnabled.issues.some((i) => i.code === HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED)).toBe(true);

    const wrongProject = validateCrossProjectIdentityMapping({
      ...makeValidSyntheticMapping(),
      destinationFirebaseProject: 'ffjrthyf',
    });
    expect(wrongProject.valid).toBe(false);
  });

  it('rejects conflicting source->destination or destination->source UID bindings on the same property', () => {
    const registry = new CrossProjectIdentityRegistry();
    expect(registry.registerApprovedMapping(makeValidSyntheticMapping()).valid).toBe(true);

    // Same sourceUid bound to a different destinationUid
    const conflictSource = registry.registerApprovedMapping(
      makeValidSyntheticMapping({
        mappingId: 'map-bscp-pm-002',
        destinationUid: 'studio-uid-pm-999',
      })
    );
    expect(conflictSource.valid).toBe(false);
    expect(conflictSource.issues[0].field).toBe('sourceUid');

    // Different sourceUid claiming the same destinationUid
    const conflictDest = registry.registerApprovedMapping(
      makeValidSyntheticMapping({
        mappingId: 'map-bscp-pm-003',
        sourceUid: 'hub-uid-impostor-002',
        destinationUid: 'studio-uid-pm-001',
      })
    );
    expect(conflictDest.valid).toBe(false);
    expect(conflictDest.issues[0].field).toBe('destinationUid');
  });

  it('fails closed on unmapped users, pending mappings, revocation, disabled/suspended accounts, role escalation, and cross-client/property access', () => {
    const registry = new CrossProjectIdentityRegistry();
    expect(registry.registerApprovedMapping(makeValidSyntheticMapping()).valid).toBe(true);
    expect(
      registry.registerApprovedMapping(
        makeValidSyntheticMapping({
          mappingId: 'map-bscp-pending',
          sourceUid: 'hub-uid-pending',
          destinationUid: 'studio-uid-pending',
          mappingStatus: 'PENDING_APPROVAL',
        })
      ).valid
    ).toBe(true);
    expect(
      registry.registerApprovedMapping(
        makeValidSyntheticMapping({
          mappingId: 'map-bscp-viewer',
          sourceUid: 'hub-uid-viewer',
          destinationUid: 'studio-uid-viewer',
          approvedRole: 'contractor_viewer',
        })
      ).valid
    ).toBe(true);

    // 1. Unmapped user
    const unmapped = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-unknown',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
    });
    expect(unmapped.authorized).toBe(false);
    expect(unmapped.denialCategory).toBe('UNMAPPED_USER');

    // 2. Pending mapping fails closed
    const pending = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-pending',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
    });
    expect(pending.authorized).toBe(false);
    expect(pending.denialCategory).toBe('MAPPING_NOT_ACTIVE');

    // 3. Cross-client / cross-property rejection
    const crossClient = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-pm-001',
      targetClientId: 'client-demo-rms',
      targetPropertyId: 'bridport-seaside',
    });
    expect(crossClient.authorized).toBe(false);
    expect(crossClient.denialCategory).toBe('TENANT_CLIENT_MISMATCH');

    const crossProperty = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-pm-001',
      targetClientId: 'client-demo-rms',
      targetPropertyId: 'demo-rms-park',
    });
    expect(crossProperty.authorized).toBe(false);
    expect(crossProperty.denialCategory).toBe('UNMAPPED_USER');

    // 4. Operation-level restriction for contractor_viewer
    const viewerRead = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-viewer',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
      requiredOperation: 'WORK_ORDER_SUMMARY_READ',
    });
    expect(viewerRead.authorized).toBe(true);

    const viewerWrite = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-viewer',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
      requiredOperation: 'FIELD_EVENT_SUBMIT',
    });
    expect(viewerWrite.authorized).toBe(false);
    expect(viewerWrite.denialCategory).toBe('OPERATION_NOT_PERMITTED');

    // 5. Role change: non-admin rejected; escalating to hba_admin rejected; valid admin change accepted
    const nonAdminRoleChange = registry.changeApprovedRole('map-bscp-viewer', {
      newRole: 'authorised_staff',
      approverUid: 'hub-uid-pm-001',
      approverRole: 'property_manager',
      timestamp: '2026-12-26T10:05:00Z',
      auditReference: 'aud-role-deny-1',
    });
    expect(nonAdminRoleChange.valid).toBe(false);

    const adminEscalation = registry.changeApprovedRole('map-bscp-viewer', {
      newRole: 'hba_admin',
      approverUid: 'hub-uid-admin-999',
      approverRole: 'hba_admin',
      timestamp: '2026-12-26T10:06:00Z',
      auditReference: 'aud-role-deny-2',
    });
    expect(adminEscalation.valid).toBe(false);
    expect(adminEscalation.issues[0].code).toBe(HBA_INTEGRATION_ERROR_CODES.OPERATION_NOT_PERMITTED);

    const validRoleChange = registry.changeApprovedRole('map-bscp-viewer', {
      newRole: 'authorised_staff',
      approverUid: 'hub-uid-admin-999',
      approverRole: 'hba_admin',
      timestamp: '2026-12-26T10:07:00Z',
      auditReference: 'aud-role-ok-1',
    });
    expect(validRoleChange.valid).toBe(true);
    expect(validRoleChange.value?.approvedRole).toBe('authorised_staff');

    // 6. Disabled/suspended account immediately denies access
    const disabled = registry.setAccountStatus('map-bscp-pm-001', {
      accountStatus: 'DISABLED',
      actorUid: 'hub-uid-admin-999',
      timestamp: '2026-12-26T10:10:00Z',
      auditReference: 'aud-disable-1',
    });
    expect(disabled.valid).toBe(true);

    const afterDisable = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-pm-001',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
    });
    expect(afterDisable.authorized).toBe(false);
    expect(afterDisable.denialCategory).toBe('ACCOUNT_DISABLED_OR_SUSPENDED');

    // 7. Revocation immediately denies access and blocks future role changes
    const revoked = registry.revokeMapping('map-bscp-viewer', {
      revokedByUid: 'hub-uid-admin-999',
      revokedAt: '2026-12-26T10:15:00Z',
      reason: 'Staff departed property.',
      auditReference: 'aud-revoke-1',
    });
    expect(revoked.valid).toBe(true);

    const afterRevoke = registry.resolveAuthorizedIdentity({
      sourceApplication: 'HBA Hub',
      sourceFirebaseProject: 'ffjrthyf',
      sourceUid: 'hub-uid-viewer',
      targetClientId: 'client-dorset',
      targetPropertyId: 'bridport-seaside',
    });
    expect(afterRevoke.authorized).toBe(false);
    expect(afterRevoke.denialCategory).toBe('MAPPING_REVOKED');
  });
});

describe('Stage 8C.1 Sections 5 & 6 — Authenticated Transport Preparation & In-Memory Mock Transport', () => {
  it('validates the default Stage 8C.1 prepared transport config template and enforces disabled-by-default', () => {
    const check = validateIntegrationTransportConfig(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE);
    expect(check.valid).toBe(true);
    expect(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE.liveIntegrationEnabled).toBe(false);
    expect(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE.authMechanism).toBe('GOOGLE_CLOUD_OIDC_ID_TOKEN');
    expect(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE.executedInBrowserRuntime).toBe(false);
    expect(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE.forbidBrowserFirebaseTokenForwarding).toBe(true);
    expect(STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE.forbidLongLivedSharedSecrets).toBe(true);
  });

  it('rejects unsafe transport configurations (live enabled, HTTP/loopback/metadata/wildcard origins, browser runtime, forwarded tokens, shared secrets, major version mismatch)', () => {
    const cases: Array<Record<string, unknown>> = [
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, liveIntegrationEnabled: true },
      {
        ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
        expectedAudience: 'http://integration-staging.hba-maintenance-studio.invalid',
        allowedDestinationOrigins: ['http://integration-staging.hba-maintenance-studio.invalid'],
      },
      {
        ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
        expectedAudience: 'https://169.254.169.254',
        allowedDestinationOrigins: ['https://169.254.169.254'],
      },
      {
        ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
        expectedAudience: 'https://localhost',
        allowedDestinationOrigins: ['https://localhost'],
      },
      {
        ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
        expectedAudience: 'https://*.hba-maintenance-studio.invalid',
        allowedDestinationOrigins: ['https://*.hba-maintenance-studio.invalid'],
      },
      {
        ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
        expectedAudience: 'https://evil.example.net',
      },
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, contractVersion: '2.0.0' },
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, executedInBrowserRuntime: true },
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, forbidBrowserFirebaseTokenForwarding: false },
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, forbidLongLivedSharedSecrets: false },
      { ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE, maxClockSkewSeconds: 900 },
    ];

    for (const badConfig of cases) {
      expect(validateIntegrationTransportConfig(badConfig).valid).toBe(false);
    }
  });

  it('validates response envelopes and rejects tampered requestId, correlationId, responder project, or contract version', () => {
    const validResponse: AuthenticatedTransportResponseEnvelope = {
      contractVersion: HBA_CONTRACT_VERSION,
      requestId: FIXTURE_BACKEND_AUTH_ENVELOPE.requestId,
      correlationId: FIXTURE_BACKEND_AUTH_ENVELOPE.auditContext.correlationId,
      responderApplication: 'HBA Maintenance Studio',
      responderFirebaseProject: HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
      status: 'ACKNOWLEDGED',
      acknowledgedAt: '2026-12-24T00:15:31Z',
      idempotencyKey: 'idem-resp-001',
      sanitizedMessage: 'Acknowledged cleanly.',
    };

    expect(
      validateTransportResponseEnvelope(validResponse, {
        requestId: FIXTURE_BACKEND_AUTH_ENVELOPE.requestId,
        correlationId: FIXTURE_BACKEND_AUTH_ENVELOPE.auditContext.correlationId,
        idempotencyKey: 'idem-resp-001',
      }).valid
    ).toBe(true);

    expect(
      validateTransportResponseEnvelope(
        { ...validResponse, requestId: 'tampered-req' },
        {
          requestId: FIXTURE_BACKEND_AUTH_ENVELOPE.requestId,
          correlationId: FIXTURE_BACKEND_AUTH_ENVELOPE.auditContext.correlationId,
        }
      ).valid
    ).toBe(false);

    expect(
      validateTransportResponseEnvelope(
        { ...validResponse, responderFirebaseProject: 'ffjrthyf' },
        {
          requestId: FIXTURE_BACKEND_AUTH_ENVELOPE.requestId,
          correlationId: FIXTURE_BACKEND_AUTH_ENVELOPE.auditContext.correlationId,
        }
      ).valid
    ).toBe(false);

    expect(
      validateTransportResponseEnvelope(
        { ...validResponse, contractVersion: '2.0.0' },
        {
          requestId: FIXTURE_BACKEND_AUTH_ENVELOPE.requestId,
          correlationId: FIXTURE_BACKEND_AUTH_ENVELOPE.auditContext.correlationId,
        }
      ).valid
    ).toBe(false);
  });

  it('runs end-to-end synthetic authenticated transport checks via InMemoryMockIntegrationTransport without live network calls', async () => {
    const stagingConfig: IntegrationTransportConfig = {
      ...STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
      environment: 'isolated_staging',
    };
    const mockTransport = new InMemoryMockIntegrationTransport({ config: stagingConfig });
    expect(mockTransport.liveIntegrationEnabled).toBe(false);
    expect(mockTransport.isEnabled()).toBe(false);

    const adapter = new HbaHubIntegrationAdapter({ transport: mockTransport });
    expect(adapter.isLiveIntegrationEnabled()).toBe(false);

    // 1. Valid request to allowlisted staging audience is acknowledged in memory
    const first = await adapter.dispatchAuthenticatedEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
      nowIso: '2026-12-24T00:15:30Z',
      idempotencyKey: 'idem-mock-001',
      destinationOrigin: stagingConfig.expectedAudience,
    });
    expect(first.delivered).toBe(true);
    expect(first.acknowledged).toBe(true);
    expect(first.liveIntegrationEnabled).toBe(false);
    expect(first.status).toBe('ACKNOWLEDGED');
    expect(first.auditEntry.outcome).toBe('ACCEPTED');

    // 2. Duplicate nonce on exact replay is blocked by replay protection before transport dispatch
    const nonceReplay = await adapter.dispatchAuthenticatedEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
      nowIso: '2026-12-24T00:15:35Z',
      idempotencyKey: 'idem-mock-001',
    });
    expect(nonceReplay.delivered).toBe(false);
    expect(nonceReplay.status).toBe('REJECTED');
    expect(nonceReplay.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.AUTH_REPLAY_DETECTED);

    // 3. New replayNonce with same idempotencyKey is deduplicated idempotently by mock receiver
    const idemDup = await adapter.dispatchAuthenticatedEnvelope(
      {
        ...FIXTURE_BACKEND_AUTH_ENVELOPE,
        requestId: 'req-mock-002',
        replayNonce: 'nonce-mock-unique-002',
      },
      {
        nowIso: '2026-12-24T00:15:40Z',
        idempotencyKey: 'idem-mock-001',
        destinationOrigin: stagingConfig.expectedAudience,
      }
    );
    expect(idemDup.status).toBe('DUPLICATE_IGNORED');
    expect(idemDup.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY);

    // 4. Non-allowlisted destination origin is rejected
    const badDestination = await adapter.dispatchAuthenticatedEnvelope(
      {
        ...FIXTURE_BACKEND_AUTH_ENVELOPE,
        requestId: 'req-mock-003',
        replayNonce: 'nonce-mock-unique-003',
      },
      {
        nowIso: '2026-12-24T00:15:45Z',
        idempotencyKey: 'idem-mock-003',
        destinationOrigin: 'https://untrusted-destination.example.org',
      }
    );
    expect(badDestination.delivered).toBe(false);
    expect(badDestination.status).toBe('REJECTED');
    expect(badDestination.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER);

    // 5. Tampered response envelope from handler is rejected
    const tamperedTransport = new InMemoryMockIntegrationTransport({
      config: stagingConfig,
      handler: (env) => ({
        contractVersion: HBA_CONTRACT_VERSION,
        requestId: 'wrong-request-id',
        correlationId: env.auditContext.correlationId,
        responderApplication: 'HBA Maintenance Studio',
        responderFirebaseProject: HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
        status: 'ACKNOWLEDGED',
        acknowledgedAt: '2026-12-24T00:15:50Z',
        sanitizedMessage: 'Tampered response with Bearer secret-token-xyz12345',
      }),
    });
    const tamperedAdapter = new HbaHubIntegrationAdapter({ transport: tamperedTransport });
    const badResp = await tamperedAdapter.dispatchAuthenticatedEnvelope(
      {
        ...FIXTURE_BACKEND_AUTH_ENVELOPE,
        requestId: 'req-mock-004',
        replayNonce: 'nonce-mock-unique-004',
      },
      { nowIso: '2026-12-24T00:15:50Z' }
    );
    expect(badResp.delivered).toBe(false);
    expect(badResp.status).toBe('REJECTED');
    expect(badResp.sanitizedMessage).not.toContain('secret-token-xyz12345');

    // 6. Default production adapter still binds DisabledIntegrationTransport and refuses live dispatch
    const defaultAdapter = new HbaHubIntegrationAdapter();
    expect(defaultAdapter.getTransportId()).toBe(new DisabledIntegrationTransport().transportId);
    const disabledReceipt = await defaultAdapter.dispatchAuthenticatedEnvelope(
      {
        ...FIXTURE_BACKEND_AUTH_ENVELOPE,
        requestId: 'req-default-disabled',
        replayNonce: 'nonce-default-disabled',
      },
      { nowIso: '2026-12-24T00:15:55Z' }
    );
    expect(disabledReceipt.status).toBe('DISABLED');
    expect(disabledReceipt.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
  });

  it('sanitizes Bearer tokens, JWTs, API keys, passwords, and PEM keys from error messages', () => {
    const cleaned = sanitizeIntegrationErrorMessage(
      'Failed with Bearer mySuperSecretToken999, jwt eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.c2lnbmF0dXJlMTIz, api_key=AIzaSyDummyKey1234567890123456, password=hunter2'
    );
    expect(cleaned).not.toContain('mySuperSecretToken999');
    expect(cleaned).not.toContain('eyJhbGciOiJSUzI1NiJ9');
    expect(cleaned).not.toContain('AIzaSyDummyKey1234567890123456');
    expect(cleaned).not.toContain('hunter2');
  });
});

describe('Stage 8C.1 Section 7 — Offline Maintenance Queue Security & Isolation', () => {
  let idb: IDBFactory;

  beforeEach(async () => {
    idb = new IDBFactory();
    await clearMaintenanceOfflineQueueForTesting({ idb });
  });

  it('uses an isolated IndexedDB database name separate from HBA Capture', () => {
    expect(MAINTENANCE_OFFLINE_DB_NAME).toBe('hba-maintenance-events-offline-v1');
    expect(MAINTENANCE_OFFLINE_DB_NAME).not.toBe('hba-capture-offline-v1');
  });

  it('rejects enqueueing events with mismatched client/organisation scope for their property', async () => {
    const tamperedScopeEvent: CanonicalFieldEvent = {
      ...FIXTURE_FIELD_EVENT_STARTED,
      eventId: 'evt-cross-tenant-001',
      idempotencyKey: 'idem-cross-tenant-001',
      clientId: 'client-demo-rms',
      organisationId: 'org-hba-demo',
      propertyId: 'bridport-seaside', // belongs to client-dorset
    };

    const res = await enqueueMaintenanceEventOffline(tamperedScopeEvent, { idb });
    expect(res.queued).toBe(false);
    expect(res.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION);
    expect(await listMaintenanceEventQueue({ idb })).toHaveLength(0);
  });

  it('refuses to persist sensitive credentials, JWTs, or tokens into IndexedDB', async () => {
    expect(containsSensitiveCredentialMaterial({ note: 'Bearer abcdefgh12345678' })).toBe(true);
    expect(containsSensitiveCredentialMaterial({ note: 'Normal field maintenance note' })).toBe(false);

    const secretEvent: CanonicalFieldEvent = {
      ...FIXTURE_FIELD_EVENT_STARTED,
      eventId: 'evt-secret-leak-001',
      idempotencyKey: 'idem-secret-leak-001',
      payload: {
        ...FIXTURE_FIELD_EVENT_STARTED.payload,
        note: 'Do not store Bearer eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiIxIn0.c2lnbmF0dXJlMTIz',
      },
    };

    const res = await enqueueMaintenanceEventOffline(secretEvent, { idb });
    expect(res.queued).toBe(false);
    expect(res.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE);
    expect(await listMaintenanceEventQueue({ idb })).toHaveLength(0);
  });

  it('preserves queue scope immutability on conflict receipts, never marks SYNCHRONISED on null receipt, and keeps live sync disabled', async () => {
    const enq = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, { idb });
    expect(enq.queued).toBe(true);
    expect(enq.item?.syncStatus).toBe('QUEUED_LOCAL');

    // Duplicate idempotencyKey does not double-queue
    const dup = await enqueueMaintenanceEventOffline(FIXTURE_FIELD_EVENT_STARTED, { idb });
    expect(dup.queued).toBe(false);
    expect(dup.duplicate).toBe(true);

    // Missing server receipt (null) must NEVER mark SYNCHRONISED
    const missingReceipt = await recordMaintenanceEventServerReceipt(
      enq.item!.queueId,
      null,
      '2026-12-26T11:00:00Z',
      { idb }
    );
    expect(missingReceipt.found).toBe(true);
    expect(missingReceipt.updatedItem?.syncStatus).not.toBe('SYNCHRONISED');

    // Attempted conflict receipt that alters clientId/propertyId/workOrderId throws
    const conflictReceipt: FieldEventReceipt = {
      eventId: FIXTURE_FIELD_EVENT_STARTED.eventId,
      idempotencyKey: FIXTURE_FIELD_EVENT_STARTED.idempotencyKey,
      accepted: false,
      status: 'CONFLICT_MANAGER_REVIEW_REQUIRED',
      serverReceivedTimestamp: '2026-12-26T11:05:00Z',
      newWorkOrderVersion: 4,
      message: 'Version conflict detected on Maintenance Studio.',
    };

    await expect(
      recordMaintenanceEventServerReceipt(
        enq.item!.queueId,
        conflictReceipt,
        '2026-12-26T11:05:00Z',
        {
          idb,
          conflictDetail: {
            conflictId: 'conf-tampered',
            eventId: FIXTURE_FIELD_EVENT_STARTED.eventId,
            workOrderId: FIXTURE_FIELD_EVENT_STARTED.workOrderId,
            clientId: 'client-demo-rms', // tampered!
            propertyId: 'bridport-seaside',
            expectedVersion: 1,
            actualServerVersion: 4,
            actualServerStatus: 'In Progress',
            preservedEvent: FIXTURE_FIELD_EVENT_STARTED,
            detectedAt: '2026-12-26T11:05:00Z',
            reviewStatus: 'Pending Manager Review',
          },
        }
      )
    ).rejects.toThrow(/cannot silently change originating clientId/i);

    // Valid conflict receipt preserves full event for manager review
    const validConflict = await recordMaintenanceEventServerReceipt(
      enq.item!.queueId,
      conflictReceipt,
      '2026-12-26T11:05:00Z',
      { idb }
    );
    expect(validConflict.conflictStored).toBe(true);
    expect(validConflict.updatedItem?.syncStatus).toBe('CONFLICT_PENDING_MANAGER_REVIEW');
    const conflicts = await listMaintenanceConflictReviews({ idb });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].clientId).toBe('client-dorset');

    // Live sync gate stays disabled
    const gate = await attemptLiveMaintenanceSyncDisabledGate({ idb });
    expect(gate.synced).toBe(false);
    expect(gate.liveIntegrationEnabled).toBe(false);
    expect(gate.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);
  });
});

describe('Stage 8C.1 Section 8 — Data Ownership Boundaries & Disabled Live Gates', () => {
  it('enforces Maintenance Studio sole authority over formal work-order lifecycle actions', () => {
    expect(guardHubWorkOrderAction('READ_SUMMARY').allowed).toBe(true);
    expect(guardHubWorkOrderAction('SUBMIT_FIELD_EVENT').allowed).toBe(true);

    for (const forbidden of [
      'CREATE_WORK_ORDER',
      'DELETE_WORK_ORDER',
      'CANCEL_WORK_ORDER',
      'APPROVE_WORK_ORDER',
    ] as const) {
      const check = guardHubWorkOrderAction(forbidden);
      expect(check.allowed).toBe(false);
      expect(check.code).toBe(HBA_INTEGRATION_ERROR_CODES.WORK_ORDER_AUTHORITY_VIOLATION);
    }

    const decisionCheck = guardHubWorkOrderAction('MODIFY_SCHEDULE_OR_DECISION_HISTORY');
    expect(decisionCheck.allowed).toBe(false);
    expect(decisionCheck.code).toBe(HBA_INTEGRATION_ERROR_CODES.DECISION_HISTORY_MUTATION_PROHIBITED);
  });

  it('enforces HBA Hub sole authority over Park Planning Map geometry & prohibits invented polygons', () => {
    expect(guardSpatialCatalogueMapAction('READ_SPATIAL_CATALOGUE').allowed).toBe(true);
    expect(
      guardSpatialCatalogueMapAction('STORE_SEPARATE_MAINTENANCE_ZONE_OVERLAY').allowed
    ).toBe(true);

    for (const forbidden of [
      'MODIFY_HBA_HUB_FEATURE_GEOMETRY',
      'ALTER_GEOREFERENCING_TRANSFORM',
    ] as const) {
      const check = guardSpatialCatalogueMapAction(forbidden);
      expect(check.allowed).toBe(false);
      expect(check.code).toBe(HBA_INTEGRATION_ERROR_CODES.READ_ONLY_MAP_MUTATION_PROHIBITED);
    }

    const polyCheck = guardSpatialCatalogueMapAction('INVENT_AUTHORITATIVE_SITE_POLYGON');
    expect(polyCheck.allowed).toBe(false);
    expect(polyCheck.code).toBe(HBA_INTEGRATION_ERROR_CODES.INVENTED_SITE_POLYGON_PROHIBITED);
  });

  it('keeps all live cross-application gates and automatic legacy migration strictly disabled', () => {
    expect(assertLegacyAutoMigrationDisabled().allowed).toBe(false);
    expect(assertLegacyAutoMigrationDisabled().errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.LEGACY_AUTO_MIGRATION_PROHIBITED
    );
    expect(fetchWorkOrderSummariesDisabledGate().liveIntegrationEnabled).toBe(false);
    expect(
      serveExternalSpatialCatalogueDisabledGate({ propertyId: 'BSCP' }).liveIntegrationEnabled
    ).toBe(false);
    expect(
      submitMaintenanceRequestDisabledGate({
        propertyId: 'BSCP',
        title: 'Synthetic check',
        description: 'Synthetic test description for disabled gate verification.',
        category: 'Plumbing',
        priority: 'Medium',
        reporterUid: 'hub-uid-1',
        reporterDisplayName: 'Test Staff',
        reporterRole: 'property_manager',
        createdAt: '2026-12-26T12:00:00Z',
      }).liveIntegrationEnabled
    ).toBe(false);
    expect(
      submitFieldEventDisabledGate(FIXTURE_FIELD_EVENT_STARTED).liveIntegrationEnabled
    ).toBe(false);
  });
});
