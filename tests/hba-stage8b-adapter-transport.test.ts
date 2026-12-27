/**
 * Stage 8B Phase 7 — Comprehensive Synthetic Integration Test Suite.
 *
 * Explicitly verifies all 15 Stage 8B verification dimensions against the canonical
 * `@hba/integration-contract@1.0.0` package, `HbaHubIntegrationAdapter`,
 * `DisabledIntegrationTransport`, error sanitization, and local synthetic diagnostics.
 *
 * Uses synthetic contract fixtures ONLY — zero live network or Firestore access.
 */

import { describe, it, expect } from 'vitest';
import {
  FIXTURE_BACKEND_AUTH_ENVELOPE,
  FIXTURE_FIELD_EVENT_STARTED,
  FIXTURE_MAINTENANCE_REQUEST_BSCP,
  FIXTURE_WORK_ORDER_SUMMARY_BSCP,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  STAGE8A_CONTRACT_METADATA,
} from '@hba/integration-contract';
import {
  DisabledIntegrationTransport,
  HbaHubIntegrationAdapter,
  getStage8bIntegrationStatusSnapshot,
  runSyntheticIntegrationDiagnostics,
  sanitizeIntegrationErrorMessage,
  translateHubContractPropertyId,
  type CallerTenantScope,
} from '../src/integration';

const BSCP_SCOPE: CallerTenantScope = {
  organisationId: 'org-dorset-hospitality',
  clientId: 'client-dorset',
  assignedProperties: ['BSCP'],
};

describe('Stage 8B Phase 7 — HbaHubIntegrationAdapter, Transport Boundary & Synthetic Diagnostics', () => {
  it('1. imports canonical @hba/integration-contract@1.0.0 metadata cleanly', () => {
    expect(STAGE8A_CONTRACT_METADATA.packageName).toBe('@hba/integration-contract');
    expect(HBA_CONTRACT_VERSION).toBe('1.0.0');
    expect(HBA_FIREBASE_PROJECTS.liveIntegrationEnabled).toBe(false);
  });

  it('2. validates contract versions and records errors for incompatible versions', () => {
    const adapter = new HbaHubIntegrationAdapter();

    expect(adapter.verifyContractVersion('1.0.0')).toMatchObject({
      compatible: true,
      level: 'EXACT_MATCH',
    });
    expect(adapter.verifyContractVersion('1.3.2')).toMatchObject({
      compatible: true,
      level: 'MINOR_COMPATIBLE',
    });

    const majorFail = adapter.verifyContractVersion('2.0.0', 'corr-major-2');
    expect(majorFail.compatible).toBe(false);
    expect(majorFail.level).toBe('MAJOR_INCOMPATIBLE');

    const invalidFail = adapter.verifyContractVersion('bad-version', 'corr-bad-ver');
    expect(invalidFail.compatible).toBe(false);
    expect(invalidFail.level).toBe('INVALID_VERSION');

    expect(adapter.getErrorLog().length).toBe(2);
    expect(adapter.getErrorLog()[0].errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE
    );
  });

  it('3. accepts valid outgoing MaintenanceRequest, outgoing FieldEvent, and incoming WorkOrderSummary', () => {
    const adapter = new HbaHubIntegrationAdapter();

    const reqRes = adapter.validateOutgoingMaintenanceRequest(
      FIXTURE_MAINTENANCE_REQUEST_BSCP,
      BSCP_SCOPE,
      'corr-valid-req'
    );
    expect(reqRes.valid).toBe(true);
    expect(reqRes.value?.requestId).toBe(FIXTURE_MAINTENANCE_REQUEST_BSCP.requestId);

    const evtRes = adapter.validateAndRegisterOutgoingFieldEvent(
      FIXTURE_FIELD_EVENT_STARTED,
      BSCP_SCOPE,
      'corr-valid-evt'
    );
    expect(evtRes.valid).toBe(true);
    expect(evtRes.duplicate).toBe(false);

    const woRes = adapter.validateIncomingWorkOrderSummary(
      FIXTURE_WORK_ORDER_SUMMARY_BSCP,
      BSCP_SCOPE,
      { callerCanSubmitFieldEvents: true, correlationId: 'corr-valid-wo' }
    );
    expect(woRes.valid).toBe(true);
    expect(woRes.value?.readOnlyForHbaHub).toBe(true);
    expect(woRes.value?.soleAuthority).toBe('HBA Maintenance Studio');
    expect(adapter.getAuditLog().length).toBe(3);
  });

  it('4 & 5. rejects invalid payloads and missing required fields cleanly', () => {
    const adapter = new HbaHubIntegrationAdapter();

    const nullReq = adapter.validateOutgoingMaintenanceRequest(null, BSCP_SCOPE, 'corr-null');
    expect(nullReq.valid).toBe(false);
    expect(nullReq.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED);

    const missingFieldsReq = adapter.validateOutgoingMaintenanceRequest(
      {
        ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
        description: '',
        locationDescription: '',
      },
      BSCP_SCOPE,
      'corr-missing-fields'
    );
    expect(missingFieldsReq.valid).toBe(false);
    expect(missingFieldsReq.issues.length).toBeGreaterThan(0);

    const missingWorkOrderFields = adapter.validateIncomingWorkOrderSummary(
      {
        contractVersion: HBA_CONTRACT_VERSION,
        workOrderId: '',
      },
      BSCP_SCOPE,
      { correlationId: 'corr-missing-wo' }
    );
    expect(missingWorkOrderFields.valid).toBe(false);
  });

  it('6, 7 & 8. rejects incorrect client IDs, incorrect property IDs, display-name joins, and cross-client access', () => {
    const adapter = new HbaHubIntegrationAdapter();

    // Incorrect clientId on BSCP property
    const wrongClient = adapter.validateOutgoingMaintenanceRequest(
      {
        ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
        clientId: 'client-wrong-999',
      },
      BSCP_SCOPE,
      'corr-wrong-client'
    );
    expect(wrongClient.valid).toBe(false);
    expect(wrongClient.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION
    );

    // Unknown property ID
    const unknownProperty = adapter.validateOutgoingMaintenanceRequest(
      {
        ...FIXTURE_MAINTENANCE_REQUEST_BSCP,
        propertyId: 'unknown-park-404',
      },
      BSCP_SCOPE,
      'corr-unknown-prop'
    );
    expect(unknownProperty.valid).toBe(false);
    expect(unknownProperty.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING
    );

    // Cross-client access attempt (DEMO-RMS payload accessed by BSCP/client-dorset caller)
    const crossClientIncoming = adapter.validateIncomingWorkOrderSummary(
      {
        ...FIXTURE_WORK_ORDER_SUMMARY_BSCP,
        organisationId: 'org-hba-demo',
        clientId: 'client-demo-rms',
        propertyId: 'demo-rms-park',
      },
      BSCP_SCOPE,
      { correlationId: 'corr-cross-client' }
    );
    expect(crossClientIncoming.valid).toBe(false);
    expect(crossClientIncoming.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION
    );

    // Same clientId but property not in caller's assignedProperties
    const unassignedProperty = adapter.validateIncomingWorkOrderSummary(
      FIXTURE_WORK_ORDER_SUMMARY_BSCP,
      {
        organisationId: 'org-dorset-hospitality',
        clientId: 'client-dorset',
        assignedProperties: ['DEMO-RMS'],
      },
      { correlationId: 'corr-unassigned-prop' }
    );
    expect(unassignedProperty.valid).toBe(false);
    expect(unassignedProperty.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION
    );
  });

  it('9. detects duplicate events by idempotencyKey and eventId idempotently', () => {
    const adapter = new HbaHubIntegrationAdapter();

    const first = adapter.validateAndRegisterOutgoingFieldEvent(
      FIXTURE_FIELD_EVENT_STARTED,
      BSCP_SCOPE,
      'corr-evt-first'
    );
    expect(first.valid).toBe(true);
    expect(first.duplicate).toBe(false);

    // Exact duplicate replay
    const dupSameKey = adapter.validateAndRegisterOutgoingFieldEvent(
      FIXTURE_FIELD_EVENT_STARTED,
      BSCP_SCOPE,
      'corr-evt-dup-key'
    );
    expect(dupSameKey.valid).toBe(false);
    expect(dupSameKey.duplicate).toBe(true);
    expect(dupSameKey.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY
    );

    // Different idempotencyKey but duplicate eventId
    const dupSameId = adapter.validateAndRegisterOutgoingFieldEvent(
      {
        ...FIXTURE_FIELD_EVENT_STARTED,
        idempotencyKey: 'idem-different-key-but-same-event-id',
      },
      BSCP_SCOPE,
      'corr-evt-dup-id'
    );
    expect(dupSameId.valid).toBe(false);
    expect(dupSameId.duplicate).toBe(true);
    expect(dupSameId.errorCode).toBe(
      HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY
    );
  });

  it('10. rejects unsupported field event types explicitly', () => {
    const adapter = new HbaHubIntegrationAdapter();

    for (const unsupportedType of [
      'DELETE_WORK_ORDER',
      'CANCEL_WORK_ORDER',
      'APPROVE_SCHEDULE',
      '',
    ]) {
      const res = adapter.validateAndRegisterOutgoingFieldEvent(
        {
          ...FIXTURE_FIELD_EVENT_STARTED,
          eventId: `evt-unsupported-${unsupportedType || 'empty'}`,
          idempotencyKey: `idem-unsupported-${unsupportedType || 'empty'}`,
          eventType: unsupportedType,
        },
        BSCP_SCOPE,
        'corr-unsupported-evt'
      );
      expect(res.valid).toBe(false);
      expect(res.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED);
    }
  });

  it('11 & 12. verifies adapter transformations and preserves source identifiers & ownership', () => {
    expect(translateHubContractPropertyId('BSCP', 'maintenanceStudioPropertyId').resolvedId).toBe(
      'prop-bridport'
    );
    expect(translateHubContractPropertyId('prop-demo-rms', 'hbaHubPropertyCode').resolvedId).toBe(
      'DEMO-RMS'
    );

    const adapter = new HbaHubIntegrationAdapter();
    const adaptedWo = adapter.validateIncomingWorkOrderSummary(
      FIXTURE_WORK_ORDER_SUMMARY_BSCP,
      BSCP_SCOPE
    );
    expect(adaptedWo.valid).toBe(true);
    expect(adaptedWo.value?.hbaHubPropertyCode).toBe('BSCP');
    expect(adaptedWo.value?.maintenanceStudioPropertyId).toBe('prop-bridport');
    expect(adaptedWo.value?.soleAuthority).toBe('HBA Maintenance Studio');
    expect(adaptedWo.value?.canCreateOrMutateWorkOrderInHub).toBe(false);

    const req = adapter.validateOutgoingMaintenanceRequest(
      FIXTURE_MAINTENANCE_REQUEST_BSCP,
      BSCP_SCOPE
    );
    expect(req.valid).toBe(true);
    expect(req.value?.reporterIdentity.sourceApplication).toBe('HBA Hub');
    expect(req.value?.autoCreatesWorkOrder).toBe(false);
  });

  it('13. enforces disabled integration behaviour and replay protection on transport boundary', async () => {
    const transport = new DisabledIntegrationTransport();
    expect(transport.isEnabled()).toBe(false);
    expect(transport.liveIntegrationEnabled).toBe(false);

    const adapter = new HbaHubIntegrationAdapter({ transport });
    expect(adapter.isLiveIntegrationEnabled()).toBe(false);

    // Valid envelope is validated, replay-recorded, and refused by disabled transport
    const receipt = await adapter.dispatchAuthenticatedEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
      nowIso: '2026-12-24T00:15:30Z',
      idempotencyKey: 'idem-transport-001',
    });
    expect(receipt.delivered).toBe(false);
    expect(receipt.acknowledged).toBe(false);
    expect(receipt.liveIntegrationEnabled).toBe(false);
    expect(receipt.status).toBe('DISABLED');
    expect(receipt.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED);

    // Replaying the exact same nonce is rejected before reaching transport
    const replayed = await adapter.dispatchAuthenticatedEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
      nowIso: '2026-12-24T00:15:31Z',
      idempotencyKey: 'idem-transport-001',
    });
    expect(replayed.status).toBe('REJECTED');
    expect(replayed.errorCode).toBe(HBA_INTEGRATION_ERROR_CODES.AUTH_REPLAY_DETECTED);
  });

  it('14. sanitizes recorded integration errors so tokens, keys, passwords, and private keys are never leaked', () => {
    const rawError = [
      'Transport rejected request with Authorization: Bearer ya29.superSecretAccessToken12345',
      'jwt=eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePayloadXYZ123',
      'api_key=AIzaSySecretApiKeyValue123456789012345',
      'github=ghp_SuperSecretGitHubToken1234567890abcd',
      'password=TopSecretPassword99!',
      '-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0\n-----END PRIVATE KEY-----',
    ].join(' | ');

    const sanitized = sanitizeIntegrationErrorMessage(rawError);
    expect(sanitized).not.toContain('ya29.superSecretAccessToken12345');
    expect(sanitized).not.toContain('eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(sanitized).not.toContain('AIzaSySecretApiKeyValue');
    expect(sanitized).not.toContain('ghp_SuperSecretGitHubToken');
    expect(sanitized).not.toContain('TopSecretPassword99!');
    expect(sanitized).not.toContain('MIIEvAIBADANBgkqhkiG9w0');
    expect(sanitized).toContain('[REDACTED]');
    expect(sanitized).toContain('[REDACTED_PRIVATE_KEY]');

    const adapter = new HbaHubIntegrationAdapter();
    const record = adapter.recordSanitizedError({
      correlationId: 'corr-secret-test',
      operation: 'FIELD_EVENT_SUBMIT',
      errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      rawMessage: 'Failed with Bearer secret-token-xyz and client_secret=shh-value',
    });
    expect(record.sanitizedMessage).not.toContain('secret-token-xyz');
    expect(record.sanitizedMessage).not.toContain('shh-value');
  });

  it('15. exposes truthful status snapshot and passes all local synthetic diagnostics without live calls', async () => {
    const snapshot = getStage8bIntegrationStatusSnapshot();
    expect(snapshot.packageName).toBe('@hba/integration-contract');
    expect(snapshot.contractVersion).toBe('1.0.0');
    expect(snapshot.liveIntegrationEnabled).toBe(false);
    expect(snapshot.localArchiveVerified).toBe(true);
    expect(snapshot.remoteGitHubCommitVerifiedInRuntime).toBe(false);
    expect(snapshot.verifiedFileCount).toBe(8);
    expect(snapshot.outstandingBlockers.length).toBeGreaterThanOrEqual(4);

    const diagnostics = await runSyntheticIntegrationDiagnostics();
    expect(diagnostics.syntheticOnly).toBe(true);
    expect(diagnostics.liveConnectionAttempted).toBe(false);
    expect(diagnostics.allPassed).toBe(true);
    expect(diagnostics.passedCount).toBe(diagnostics.totalCount);
    expect(diagnostics.totalCount).toBe(6);
  });
});
