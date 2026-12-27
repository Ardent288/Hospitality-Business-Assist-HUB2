/**
 * Stage 8B — Transport-Independent Integration Interface, Unified HBA Hub Adapter,
 * Sanitized Error Recording, and Local Synthetic Verification Diagnostics.
 *
 * Uses `@hba/integration-contract@1.0.0` as the single source of truth.
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Live cross-application integration remains DISABLED (`liveIntegrationEnabled: false`).
 * - Never makes live network requests, cross-project Firestore writes, or Gmail work-order calls.
 * - Never exposes or records tokens, secrets, passwords, or service credentials.
 * - Enforces strict contract version compatibility, client/property isolation,
 *   idempotent duplicate event detection, unsupported event rejection, and replay protection.
 */

import {
  FIELD_EVENT_TYPES,
  FIXTURE_BACKEND_AUTH_ENVELOPE,
  FIXTURE_FIELD_EVENT_STARTED,
  FIXTURE_MAINTENANCE_REQUEST_BSCP,
  FIXTURE_WORK_ORDER_SUMMARY_BSCP,
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  STAGE8A_CONTRACT_METADATA,
  checkContractCompatibility,
  validateBackendAuthEnvelope,
  validateFieldEvent,
  validateMaintenanceRequest,
  validateWorkOrderSummary,
  type AuthenticatedBackendRequestEnvelope,
  type CanonicalFieldEvent,
  type ContractCompatibilityResult,
  type HbaIntegrationErrorCode,
  type IntegrationSourceApplication,
  type MaintenanceRequest,
  type PermittedIntegrationOperation,
  type ReplayProtectionRegistry,
  type ValidationIssue,
  type WorkOrderSummary,
} from '@hba/integration-contract';
import {
  resolveHubContractPropertyMapping,
  translateHubContractPropertyId,
} from './contractIdentifiers';
import {
  adaptWorkOrderSummaryForHubDisplay,
  type HubWorkOrderDisplayItem,
} from './workOrderDisplayAdapter';

export interface CallerTenantScope {
  /** Authoritative canonical organisation ID (e.g. 'org-dorset-hospitality'). */
  organisationId: string;
  /** Authoritative canonical client ID (e.g. 'client-dorset'). */
  clientId: string;
  /** Caller's assigned HBA Hub property codes/slugs/Studio IDs (e.g. ['BSCP']). */
  assignedProperties: readonly string[];
}

export interface IntegrationAuditEntry {
  auditId: string;
  timestamp: string;
  correlationId: string;
  direction: 'OUTGOING' | 'INCOMING' | 'LOCAL_CHECK';
  sourceApplication: IntegrationSourceApplication;
  targetApplication: IntegrationSourceApplication;
  operation: PermittedIntegrationOperation | 'CONTRACT_VALIDATION';
  clientId: string;
  propertyId: string;
  outcome: 'ACCEPTED' | 'DISABLED' | 'DUPLICATE_IGNORED' | 'REJECTED';
  errorCode?: HbaIntegrationErrorCode;
  sanitizedSummary: string;
}

export interface IntegrationErrorRecord {
  errorId: string;
  timestamp: string;
  correlationId: string;
  operation: string;
  errorCode: HbaIntegrationErrorCode;
  clientId?: string;
  propertyId?: string;
  sanitizedMessage: string;
}

export interface TransportDeliveryReceipt<TResponse = unknown> {
  delivered: boolean;
  liveIntegrationEnabled: boolean;
  acknowledged: boolean;
  contractVersion: string;
  requestId: string;
  correlationId: string;
  idempotencyKey?: string;
  status: 'DISABLED' | 'ACKNOWLEDGED' | 'DUPLICATE_IGNORED' | 'REJECTED';
  errorCode?: HbaIntegrationErrorCode;
  sanitizedMessage: string;
  response?: TResponse;
  auditEntry: IntegrationAuditEntry;
}

export type IntegrationEnvironmentClass =
  | 'development'
  | 'isolated_staging'
  | 'production_disabled';

export type PreparedBackendAuthMechanism =
  | 'GOOGLE_CLOUD_OIDC_ID_TOKEN'
  | 'SERVICE_TO_SERVICE_SIGNED_ASSERTION'
  | 'MUTUAL_TLS_BACKEND_GATEWAY';

export interface IntegrationTransportRetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  retryableErrorCodes: readonly HbaIntegrationErrorCode[];
}

export interface IntegrationTransportConfig {
  environment: IntegrationEnvironmentClass;
  /** Must remain `false` in Stage 8C.1 — live delivery is disabled. */
  liveIntegrationEnabled: boolean;
  authMechanism: PreparedBackendAuthMechanism;
  sourceApplication: 'HBA Hub';
  sourceFirebaseProject: typeof HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId;
  targetApplication: 'HBA Maintenance Studio';
  targetFirebaseProject: typeof HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;
  /** Explicit Google Cloud / HTTPS audience URI expected by the receiving backend. */
  expectedAudience: string;
  /** Strict HTTPS destination origin allowlist (no HTTP, loopback, metadata IPs, or wildcards). */
  allowedDestinationOrigins: readonly string[];
  contractVersion: string;
  maxClockSkewSeconds: number;
  retryPolicy: IntegrationTransportRetryPolicy;
  executedInBrowserRuntime: false;
  forbidBrowserFirebaseTokenForwarding: true;
  forbidLongLivedSharedSecrets: true;
}

export interface AuthenticatedTransportResponseEnvelope<TData = unknown> {
  contractVersion: string;
  requestId: string;
  correlationId: string;
  responderApplication: 'HBA Maintenance Studio';
  responderFirebaseProject: typeof HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;
  status: 'ACKNOWLEDGED' | 'DUPLICATE_IGNORED' | 'REJECTED';
  acknowledgedAt: string;
  idempotencyKey?: string;
  errorCode?: HbaIntegrationErrorCode;
  sanitizedMessage: string;
  data?: TData;
}

export interface TransportConfigValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

function isSafeAllowlistedHttpsOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host.includes('*')) return false;
    // Block loopback, link-local metadata, and private IP literals
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates Stage 8C.1 backend transport preparation configuration:
 * - Enforces disabled-by-default (`liveIntegrationEnabled: false`)
 * - Validates contract version compatibility
 * - Enforces HTTPS destination allowlist & audience match
 * - Prohibits browser runtime execution, forwarded Firebase tokens, and long-lived shared secrets
 */
export function validateIntegrationTransportConfig(
  config: unknown
): TransportConfigValidationResult {
  const issues: ValidationIssue[] = [];
  if (!config || typeof config !== 'object') {
    return {
      valid: false,
      issues: [
        {
          field: 'config',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Transport configuration must be a non-null object.',
        },
      ],
    };
  }

  const c = config as Record<string, unknown>;
  const validEnvs: readonly IntegrationEnvironmentClass[] = [
    'development',
    'isolated_staging',
    'production_disabled',
  ];
  if (!validEnvs.includes(c.environment as IntegrationEnvironmentClass)) {
    issues.push({
      field: 'environment',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'environment must be "development", "isolated_staging", or "production_disabled".',
    });
  }

  if (c.liveIntegrationEnabled !== false) {
    issues.push({
      field: 'liveIntegrationEnabled',
      code: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
      message: 'liveIntegrationEnabled must remain false during Stage 8C.1 preparation.',
    });
  }

  const validAuth: readonly PreparedBackendAuthMechanism[] = [
    'GOOGLE_CLOUD_OIDC_ID_TOKEN',
    'SERVICE_TO_SERVICE_SIGNED_ASSERTION',
    'MUTUAL_TLS_BACKEND_GATEWAY',
  ];
  if (!validAuth.includes(c.authMechanism as PreparedBackendAuthMechanism)) {
    issues.push({
      field: 'authMechanism',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message:
        'authMechanism must use an established backend service-to-service mechanism (Google Cloud OIDC ID token, signed assertion, or mTLS gateway).',
    });
  }

  if (
    c.sourceApplication !== 'HBA Hub' ||
    c.sourceFirebaseProject !== HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId
  ) {
    issues.push({
      field: 'sourceFirebaseProject',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: `Source must be HBA Hub (${HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId}).`,
    });
  }

  if (
    c.targetApplication !== 'HBA Maintenance Studio' ||
    c.targetFirebaseProject !== HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId
  ) {
    issues.push({
      field: 'targetFirebaseProject',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: `Target must be HBA Maintenance Studio (${HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId}).`,
    });
  }

  const compat = checkContractCompatibility(String(c.contractVersion ?? ''), HBA_CONTRACT_VERSION);
  if (!compat.compatible) {
    issues.push({
      field: 'contractVersion',
      code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      message: compat.reason,
    });
  }

  const origins = Array.isArray(c.allowedDestinationOrigins) ? c.allowedDestinationOrigins : [];
  if (origins.length === 0) {
    issues.push({
      field: 'allowedDestinationOrigins',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'At least one strict HTTPS allowedDestinationOrigin must be declared.',
    });
  } else {
    for (const origin of origins) {
      if (typeof origin !== 'string' || !isSafeAllowlistedHttpsOrigin(origin)) {
        issues.push({
          field: 'allowedDestinationOrigins',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: `Unsafe or invalid destination origin "${String(origin)}". Only strict HTTPS non-local origins without paths or wildcards are allowed.`,
        });
      }
    }
  }

  const audience = typeof c.expectedAudience === 'string' ? c.expectedAudience : '';
  if (!isSafeAllowlistedHttpsOrigin(audience) || !origins.includes(audience)) {
    issues.push({
      field: 'expectedAudience',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'expectedAudience must be a valid HTTPS origin present in allowedDestinationOrigins.',
    });
  }

  if (
    typeof c.maxClockSkewSeconds !== 'number' ||
    !Number.isFinite(c.maxClockSkewSeconds) ||
    c.maxClockSkewSeconds < 30 ||
    c.maxClockSkewSeconds > 300
  ) {
    issues.push({
      field: 'maxClockSkewSeconds',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'maxClockSkewSeconds must be bounded between 30 and 300 seconds.',
    });
  }

  const retry = c.retryPolicy as Record<string, unknown> | undefined;
  if (
    !retry ||
    typeof retry.maxAttempts !== 'number' ||
    retry.maxAttempts < 1 ||
    retry.maxAttempts > 5 ||
    typeof retry.baseDelayMs !== 'number' ||
    retry.baseDelayMs < 50 ||
    !Array.isArray(retry.retryableErrorCodes)
  ) {
    issues.push({
      field: 'retryPolicy',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'retryPolicy must define bounded maxAttempts (1..5), baseDelayMs (>=50), and retryableErrorCodes.',
    });
  }

  if (c.executedInBrowserRuntime !== false) {
    issues.push({
      field: 'executedInBrowserRuntime',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_BROWSER_CREDENTIAL_EXPOSURE,
      message: 'Authenticated backend transport must never execute in a browser runtime.',
    });
  }
  if (c.forbidBrowserFirebaseTokenForwarding !== true) {
    issues.push({
      field: 'forbidBrowserFirebaseTokenForwarding',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_TOKEN_FORWARDING_PROHIBITED,
      message: 'Forwarding browser Firebase ID tokens across projects is prohibited.',
    });
  }
  if (c.forbidLongLivedSharedSecrets !== true) {
    issues.push({
      field: 'forbidLongLivedSharedSecrets',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'Long-lived shared secrets are prohibited; use short-lived Google Cloud OIDC / workload identity.',
    });
  }

  return { valid: issues.length === 0, issues };
}

/**
 * Validates a response envelope returned by an authenticated Maintenance Studio transport.
 */
export function validateTransportResponseEnvelope<TData = unknown>(
  response: unknown,
  expected: { requestId: string; correlationId: string; idempotencyKey?: string }
): AdapterValidationOutcome<AuthenticatedTransportResponseEnvelope<TData>> {
  const issues: ValidationIssue[] = [];
  if (!response || typeof response !== 'object') {
    return {
      valid: false,
      errorCode: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      issues: [
        {
          field: 'response',
          code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          message: 'Transport response envelope must be a non-null object.',
        },
      ],
    };
  }

  const r = response as Record<string, unknown>;
  const compat = checkContractCompatibility(String(r.contractVersion ?? ''), HBA_CONTRACT_VERSION);
  if (!compat.compatible) {
    issues.push({
      field: 'contractVersion',
      code: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
      message: compat.reason,
    });
  }

  if (r.requestId !== expected.requestId) {
    issues.push({
      field: 'requestId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Response requestId "${String(r.requestId)}" does not match "${expected.requestId}".`,
    });
  }
  if (r.correlationId !== expected.correlationId) {
    issues.push({
      field: 'correlationId',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Response correlationId "${String(r.correlationId)}" does not match "${expected.correlationId}".`,
    });
  }
  if (
    r.responderApplication !== 'HBA Maintenance Studio' ||
    r.responderFirebaseProject !== HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId
  ) {
    issues.push({
      field: 'responderFirebaseProject',
      code: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
      message: 'Response must originate from verified HBA Maintenance Studio project.',
    });
  }

  if (!['ACKNOWLEDGED', 'DUPLICATE_IGNORED', 'REJECTED'].includes(String(r.status))) {
    issues.push({
      field: 'status',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: `Invalid transport response status "${String(r.status)}".`,
    });
  }

  if (typeof r.acknowledgedAt !== 'string' || Number.isNaN(Date.parse(r.acknowledgedAt))) {
    issues.push({
      field: 'acknowledgedAt',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'acknowledgedAt must be a valid ISO-8601 timestamp.',
    });
  }

  if (expected.idempotencyKey && r.idempotencyKey && r.idempotencyKey !== expected.idempotencyKey) {
    issues.push({
      field: 'idempotencyKey',
      code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
      message: 'Response idempotencyKey does not match request idempotencyKey.',
    });
  }

  if (issues.length > 0) {
    return {
      valid: false,
      errorCode: issues[0].code,
      issues,
      sanitizedError: sanitizeIntegrationErrorMessage(issues.map((i) => i.message).join('; ')),
    };
  }

  return {
    valid: true,
    value: {
      ...(r as unknown as AuthenticatedTransportResponseEnvelope<TData>),
      sanitizedMessage: sanitizeIntegrationErrorMessage(String(r.sanitizedMessage ?? '')),
    },
    issues: [],
  };
}

export const STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE: Readonly<IntegrationTransportConfig> =
  Object.freeze({
    environment: 'production_disabled',
    liveIntegrationEnabled: false,
    authMechanism: 'GOOGLE_CLOUD_OIDC_ID_TOKEN',
    sourceApplication: 'HBA Hub',
    sourceFirebaseProject: HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId,
    targetApplication: 'HBA Maintenance Studio',
    targetFirebaseProject: HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
    expectedAudience: 'https://integration-staging.hba-maintenance-studio.invalid',
    allowedDestinationOrigins: ['https://integration-staging.hba-maintenance-studio.invalid'],
    contractVersion: HBA_CONTRACT_VERSION,
    maxClockSkewSeconds: 300,
    retryPolicy: {
      maxAttempts: 3,
      baseDelayMs: 250,
      retryableErrorCodes: [HBA_INTEGRATION_ERROR_CODES.AUTH_TIMESTAMP_OUT_OF_WINDOW],
    },
    executedInBrowserRuntime: false,
    forbidBrowserFirebaseTokenForwarding: true,
    forbidLongLivedSharedSecrets: true,
  });

/**
 * Transport-independent integration interface prepared for future Stage 8C.2+
 * authenticated backend-to-backend communication.
 *
 * Stage 8B & Stage 8C.1 bind ONLY `DisabledIntegrationTransport` by default.
 */
export interface HbaIntegrationTransport {
  readonly transportId: string;
  readonly liveIntegrationEnabled: boolean;
  isEnabled(): boolean;
  dispatch<TPayload, TResponse = unknown>(
    envelope: AuthenticatedBackendRequestEnvelope<TPayload>,
    options?: { idempotencyKey?: string; nowIso?: string; destinationOrigin?: string }
  ): Promise<TransportDeliveryReceipt<TResponse>>;
}

/**
 * Synthetic in-memory mock implementation of `HbaIntegrationTransport` for Stage 8C.1
 * verification tests ONLY. Never performs network I/O and keeps `liveIntegrationEnabled: false`.
 */
export class InMemoryMockIntegrationTransport implements HbaIntegrationTransport {
  readonly transportId = 'hba-hub-inmemory-mock-transport-stage8c1' as const;
  readonly liveIntegrationEnabled = false as const;
  readonly syntheticOnly = true as const;

  private readonly config: IntegrationTransportConfig;
  private readonly processedIdempotencyKeys = new Map<string, AuthenticatedTransportResponseEnvelope>();
  private readonly handler?: (
    envelope: AuthenticatedBackendRequestEnvelope<unknown>
  ) => AuthenticatedTransportResponseEnvelope;

  constructor(options: {
    config: IntegrationTransportConfig;
    handler?: (
      envelope: AuthenticatedBackendRequestEnvelope<unknown>
    ) => AuthenticatedTransportResponseEnvelope;
  }) {
    const checked = validateIntegrationTransportConfig(options.config);
    if (!checked.valid) {
      throw new Error(
        `Invalid mock transport config: ${checked.issues.map((i) => i.message).join('; ')}`
      );
    }
    this.config = options.config;
    this.handler = options.handler;
  }

  /** Always false for live connectivity; mock transport executes in memory only. */
  isEnabled(): boolean {
    return false;
  }

  async dispatch<TPayload, TResponse = unknown>(
    envelope: AuthenticatedBackendRequestEnvelope<TPayload>,
    options?: { idempotencyKey?: string; nowIso?: string; destinationOrigin?: string }
  ): Promise<TransportDeliveryReceipt<TResponse>> {
    const timestamp = options?.nowIso ?? new Date().toISOString();
    const destination = options?.destinationOrigin ?? this.config.expectedAudience;

    // 1. Strict destination allowlist & audience enforcement
    if (
      !this.config.allowedDestinationOrigins.includes(destination) ||
      destination !== this.config.expectedAudience
    ) {
      const sanitizedMessage = sanitizeIntegrationErrorMessage(
        `Destination "${destination}" is not in allowedDestinationOrigins or does not match expectedAudience.`
      );
      const auditEntry: IntegrationAuditEntry = {
        auditId: `aud-mock-dest-${envelope.requestId}`,
        timestamp,
        correlationId: envelope.auditContext.correlationId,
        direction: 'OUTGOING',
        sourceApplication: envelope.caller.sourceApplication,
        targetApplication: 'HBA Maintenance Studio',
        operation: envelope.operation,
        clientId: envelope.targetClientId,
        propertyId: envelope.targetPropertyId,
        outcome: 'REJECTED',
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        sanitizedSummary: sanitizedMessage,
      };
      return {
        delivered: false,
        liveIntegrationEnabled: false,
        acknowledged: false,
        contractVersion: HBA_CONTRACT_VERSION,
        requestId: envelope.requestId,
        correlationId: envelope.auditContext.correlationId,
        ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        status: 'REJECTED',
        errorCode: HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER,
        sanitizedMessage,
        auditEntry,
      };
    }

    // 2. Idempotency deduplication
    if (options?.idempotencyKey && this.processedIdempotencyKeys.has(options.idempotencyKey)) {
      const sanitizedMessage = `Duplicate idempotencyKey "${options.idempotencyKey}" ignored idempotently by mock receiver.`;
      const auditEntry: IntegrationAuditEntry = {
        auditId: `aud-mock-dup-${envelope.requestId}`,
        timestamp,
        correlationId: envelope.auditContext.correlationId,
        direction: 'OUTGOING',
        sourceApplication: envelope.caller.sourceApplication,
        targetApplication: 'HBA Maintenance Studio',
        operation: envelope.operation,
        clientId: envelope.targetClientId,
        propertyId: envelope.targetPropertyId,
        outcome: 'DUPLICATE_IGNORED',
        errorCode: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
        sanitizedSummary: sanitizedMessage,
      };
      return {
        delivered: true,
        liveIntegrationEnabled: false,
        acknowledged: true,
        contractVersion: HBA_CONTRACT_VERSION,
        requestId: envelope.requestId,
        correlationId: envelope.auditContext.correlationId,
        idempotencyKey: options.idempotencyKey,
        status: 'DUPLICATE_IGNORED',
        errorCode: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
        sanitizedMessage,
        auditEntry,
      };
    }

    // 3. Invoke synthetic in-memory receiver & validate response envelope
    const rawResponse: AuthenticatedTransportResponseEnvelope = this.handler
      ? this.handler(envelope)
      : {
          contractVersion: HBA_CONTRACT_VERSION,
          requestId: envelope.requestId,
          correlationId: envelope.auditContext.correlationId,
          responderApplication: 'HBA Maintenance Studio',
          responderFirebaseProject: HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
          status: 'ACKNOWLEDGED',
          acknowledgedAt: timestamp,
          ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
          sanitizedMessage: `Synthetic in-memory acknowledgement for ${envelope.operation}.`,
        };

    const validatedResp = validateTransportResponseEnvelope<TResponse>(rawResponse, {
      requestId: envelope.requestId,
      correlationId: envelope.auditContext.correlationId,
      idempotencyKey: options?.idempotencyKey,
    });

    if (!validatedResp.valid || !validatedResp.value) {
      const errorCode = validatedResp.errorCode ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED;
      const sanitizedMessage =
        validatedResp.sanitizedError ?? 'Mock transport rejected invalid response envelope.';
      const auditEntry: IntegrationAuditEntry = {
        auditId: `aud-mock-badresp-${envelope.requestId}`,
        timestamp,
        correlationId: envelope.auditContext.correlationId,
        direction: 'INCOMING',
        sourceApplication: 'HBA Maintenance Studio',
        targetApplication: 'HBA Hub',
        operation: envelope.operation,
        clientId: envelope.targetClientId,
        propertyId: envelope.targetPropertyId,
        outcome: 'REJECTED',
        errorCode,
        sanitizedSummary: sanitizedMessage,
      };
      return {
        delivered: false,
        liveIntegrationEnabled: false,
        acknowledged: false,
        contractVersion: HBA_CONTRACT_VERSION,
        requestId: envelope.requestId,
        correlationId: envelope.auditContext.correlationId,
        ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        status: 'REJECTED',
        errorCode,
        sanitizedMessage,
        auditEntry,
      };
    }

    if (options?.idempotencyKey && validatedResp.value.status === 'ACKNOWLEDGED') {
      this.processedIdempotencyKeys.set(options.idempotencyKey, validatedResp.value);
    }

    const accepted = validatedResp.value.status === 'ACKNOWLEDGED';
    const auditEntry: IntegrationAuditEntry = {
      auditId: `aud-mock-ack-${envelope.requestId}`,
      timestamp,
      correlationId: envelope.auditContext.correlationId,
      direction: 'OUTGOING',
      sourceApplication: envelope.caller.sourceApplication,
      targetApplication: 'HBA Maintenance Studio',
      operation: envelope.operation,
      clientId: envelope.targetClientId,
      propertyId: envelope.targetPropertyId,
      outcome: accepted ? 'ACCEPTED' : 'REJECTED',
      ...(validatedResp.value.errorCode ? { errorCode: validatedResp.value.errorCode } : {}),
      sanitizedSummary: validatedResp.value.sanitizedMessage,
    };

    return {
      delivered: accepted,
      liveIntegrationEnabled: false,
      acknowledged: accepted,
      contractVersion: validatedResp.value.contractVersion,
      requestId: envelope.requestId,
      correlationId: envelope.auditContext.correlationId,
      ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      status: validatedResp.value.status,
      ...(validatedResp.value.errorCode ? { errorCode: validatedResp.value.errorCode } : {}),
      sanitizedMessage: validatedResp.value.sanitizedMessage,
      response: validatedResp.value.data,
      auditEntry,
    };
  }
}

export interface AdapterValidationOutcome<T> {
  valid: boolean;
  duplicate?: boolean;
  value?: T;
  errorCode?: HbaIntegrationErrorCode;
  issues: ValidationIssue[];
  sanitizedError?: string;
}

/**
 * Redacts credentials, Bearer tokens, JWTs, API keys, PEM blocks, and secret query/header
 * values so integration errors and audit logs never expose sensitive data.
 */
export function sanitizeIntegrationErrorMessage(rawMessage: string): string {
  return rawMessage
    // Redact PEM private keys
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]')
    // Redact Bearer / Basic Authorization tokens
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    // Redact JWTs (three base64url segments starting with eyJ)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    // Redact common API key prefixes (Google AIza, GitHub ghp_/github_pat_, sk-)
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|sk-[0-9A-Za-z_-]{16,})\b/g, '[REDACTED_KEY]')
    // Redact key=value / key: value style secret fields
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|password|passwd|secret|client[_-]?secret|authorization|cookie)\s*([:=])\s*([^\s,;}"']+)/gi,
      '$1$2[REDACTED]'
    )
    .slice(0, 600);
}

/**
 * Default Stage 8B transport implementation.
 * Live communication is unconditionally disabled and performs zero network calls.
 */
export class DisabledIntegrationTransport implements HbaIntegrationTransport {
  readonly transportId = 'hba-hub-disabled-transport-stage8b' as const;
  readonly liveIntegrationEnabled = HBA_FIREBASE_PROJECTS.liveIntegrationEnabled;

  isEnabled(): boolean {
    return false;
  }

  async dispatch<TPayload, TResponse = unknown>(
    envelope: AuthenticatedBackendRequestEnvelope<TPayload>,
    options?: { idempotencyKey?: string; nowIso?: string }
  ): Promise<TransportDeliveryReceipt<TResponse>> {
    const timestamp = options?.nowIso ?? new Date().toISOString();
    const sanitizedMessage = sanitizeIntegrationErrorMessage(
      `Live integration transport is disabled in Stage 8B. Operation "${envelope.operation}" for property "${envelope.targetPropertyId}" was not transmitted.`
    );
    const auditEntry: IntegrationAuditEntry = {
      auditId: `aud-disabled-${envelope.requestId}`,
      timestamp,
      correlationId: envelope.auditContext.correlationId,
      direction: 'OUTGOING',
      sourceApplication: envelope.caller.sourceApplication,
      targetApplication:
        envelope.caller.sourceApplication === 'HBA Hub'
          ? 'HBA Maintenance Studio'
          : 'HBA Hub',
      operation: envelope.operation,
      clientId: envelope.targetClientId,
      propertyId: envelope.targetPropertyId,
      outcome: 'DISABLED',
      errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
      sanitizedSummary: sanitizedMessage,
    };

    return {
      delivered: false,
      liveIntegrationEnabled: false,
      acknowledged: false,
      contractVersion: HBA_CONTRACT_VERSION,
      requestId: envelope.requestId,
      correlationId: envelope.auditContext.correlationId,
      ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      status: 'DISABLED',
      errorCode: HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED,
      sanitizedMessage,
      auditEntry,
    };
  }
}

/**
 * Unified HBA Hub Stage 8B Integration Adapter.
 *
 * Enforces:
 * - Strict canonical contract version checking
 * - Outgoing & incoming payload validation via `@hba/integration-contract@1.0.0`
 * - Client, organisation, and property tenant isolation
 * - Idempotent field event processing & duplicate event detection
 * - Unsupported event type rejection
 * - Replay protection on authenticated backend envelopes
 * - Disabled-by-default transport boundary with sanitized error & audit logging
 */
export class HbaHubIntegrationAdapter {
  private readonly transport: HbaIntegrationTransport;
  private readonly replayRegistry: ReplayProtectionRegistry;
  private readonly processedEventIdempotencyKeys = new Map<
    string,
    { eventId: string; processedAt: string }
  >();
  private readonly processedEventIds = new Set<string>();
  private readonly errorLog: IntegrationErrorRecord[] = [];
  private readonly auditLog: IntegrationAuditEntry[] = [];

  constructor(options?: {
    transport?: HbaIntegrationTransport;
    replayRegistry?: ReplayProtectionRegistry;
  }) {
    this.transport = options?.transport ?? new DisabledIntegrationTransport();
    this.replayRegistry = options?.replayRegistry ?? { seenNonces: {} };
  }

  getContractVersion(): string {
    return HBA_CONTRACT_VERSION;
  }

  isLiveIntegrationEnabled(): boolean {
    return this.transport.isEnabled() && HBA_FIREBASE_PROJECTS.liveIntegrationEnabled;
  }

  getTransportId(): string {
    return this.transport.transportId;
  }

  getErrorLog(): readonly IntegrationErrorRecord[] {
    return [...this.errorLog];
  }

  getAuditLog(): readonly IntegrationAuditEntry[] {
    return [...this.auditLog];
  }

  recordSanitizedError(input: {
    correlationId: string;
    operation: string;
    errorCode: HbaIntegrationErrorCode;
    rawMessage: string;
    clientId?: string;
    propertyId?: string;
    timestamp?: string;
  }): IntegrationErrorRecord {
    const entry: IntegrationErrorRecord = {
      errorId: `err-${this.errorLog.length + 1}-${input.correlationId}`,
      timestamp: input.timestamp ?? new Date().toISOString(),
      correlationId: input.correlationId,
      operation: input.operation,
      errorCode: input.errorCode,
      ...(input.clientId ? { clientId: input.clientId } : {}),
      ...(input.propertyId ? { propertyId: input.propertyId } : {}),
      sanitizedMessage: sanitizeIntegrationErrorMessage(input.rawMessage),
    };
    this.errorLog.push(entry);
    return entry;
  }

  verifyContractVersion(
    remoteVersion: string,
    correlationId = 'version-check'
  ): ContractCompatibilityResult {
    const result = checkContractCompatibility(remoteVersion, HBA_CONTRACT_VERSION);
    if (!result.compatible) {
      this.recordSanitizedError({
        correlationId,
        operation: 'CONTRACT_VERSION_CHECK',
        errorCode: HBA_INTEGRATION_ERROR_CODES.CONTRACT_VERSION_INCOMPATIBLE,
        rawMessage: result.reason,
      });
    }
    return result;
  }

  /**
   * Validates an outgoing MaintenanceRequest against canonical schemas,
   * contract version compatibility, and caller client/property isolation.
   */
  validateOutgoingMaintenanceRequest(
    request: unknown,
    scope: CallerTenantScope,
    correlationId = 'mreq-validate'
  ): AdapterValidationOutcome<MaintenanceRequest> {
    const validation = validateMaintenanceRequest(request);
    if (!validation.valid || !validation.value) {
      const errorCode =
        validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation: 'MAINTENANCE_REQUEST_CREATE',
        errorCode,
        rawMessage: validation.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
      });
      return {
        valid: false,
        errorCode,
        issues: validation.issues,
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    const req = validation.value;
    const scopeCheck = this.enforceTenantAndPropertyScope(
      {
        organisationId: req.organisationId,
        clientId: req.clientId,
        propertyId: req.propertyId,
      },
      scope,
      'MAINTENANCE_REQUEST_CREATE',
      correlationId
    );
    if (!scopeCheck.valid) {
      return scopeCheck;
    }

    this.auditLog.push({
      auditId: `aud-mreq-${req.requestId}`,
      timestamp: new Date().toISOString(),
      correlationId,
      direction: 'OUTGOING',
      sourceApplication: req.reporterIdentity.sourceApplication,
      targetApplication: 'HBA Maintenance Studio',
      operation: 'MAINTENANCE_REQUEST_CREATE',
      clientId: req.clientId,
      propertyId: req.propertyId,
      outcome: 'ACCEPTED',
      sanitizedSummary: `Validated outgoing MaintenanceRequest "${req.requestId}" (autoCreatesWorkOrder=false).`,
    });

    return { valid: true, value: req, issues: [] };
  }

  /**
   * Validates an outgoing CanonicalFieldEvent, rejects unsupported event types,
   * enforces client/property isolation, and detects duplicate events idempotently.
   */
  validateAndRegisterOutgoingFieldEvent(
    event: unknown,
    scope: CallerTenantScope,
    correlationId = 'fevt-validate'
  ): AdapterValidationOutcome<CanonicalFieldEvent> {
    // Explicit unsupported event type check before full schema validation
    if (event && typeof event === 'object') {
      const rawType = (event as Record<string, unknown>).eventType;
      if (
        typeof rawType !== 'string' ||
        !(FIELD_EVENT_TYPES as readonly string[]).includes(rawType)
      ) {
        const msg = `Unsupported field eventType "${String(rawType)}". Must be one of: ${FIELD_EVENT_TYPES.join(', ')}.`;
        const recorded = this.recordSanitizedError({
          correlationId,
          operation: 'FIELD_EVENT_SUBMIT',
          errorCode: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          rawMessage: msg,
        });
        return {
          valid: false,
          errorCode: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
          issues: [
            {
              field: 'eventType',
              code: HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED,
              message: recorded.sanitizedMessage,
            },
          ],
          sanitizedError: recorded.sanitizedMessage,
        };
      }
    }

    const validation = validateFieldEvent(event);
    if (!validation.valid || !validation.value) {
      const errorCode =
        validation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation: 'FIELD_EVENT_SUBMIT',
        errorCode,
        rawMessage: validation.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
      });
      return {
        valid: false,
        errorCode,
        issues: validation.issues,
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    const evt = validation.value;
    const scopeCheck = this.enforceTenantAndPropertyScope(
      {
        organisationId: evt.organisationId,
        clientId: evt.clientId,
        propertyId: evt.propertyId,
      },
      scope,
      'FIELD_EVENT_SUBMIT',
      correlationId
    );
    if (!scopeCheck.valid) {
      return scopeCheck;
    }

    // Idempotent duplicate detection (by idempotencyKey or eventId)
    const priorByKey = this.processedEventIdempotencyKeys.get(evt.idempotencyKey);
    if (priorByKey || this.processedEventIds.has(evt.eventId)) {
      const msg = `Duplicate field event detected (eventId="${evt.eventId}", idempotencyKey="${evt.idempotencyKey}"). Ignored idempotently.`;
      this.auditLog.push({
        auditId: `aud-dup-${evt.eventId}-${this.auditLog.length + 1}`,
        timestamp: new Date().toISOString(),
        correlationId,
        direction: 'OUTGOING',
        sourceApplication: 'HBA Hub',
        targetApplication: 'HBA Maintenance Studio',
        operation: 'FIELD_EVENT_SUBMIT',
        clientId: evt.clientId,
        propertyId: evt.propertyId,
        outcome: 'DUPLICATE_IGNORED',
        errorCode: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
        sanitizedSummary: msg,
      });
      return {
        valid: false,
        duplicate: true,
        value: evt,
        errorCode: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
        issues: [
          {
            field: 'idempotencyKey',
            code: HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY,
            message: msg,
          },
        ],
        sanitizedError: msg,
      };
    }

    this.processedEventIdempotencyKeys.set(evt.idempotencyKey, {
      eventId: evt.eventId,
      processedAt: new Date().toISOString(),
    });
    this.processedEventIds.add(evt.eventId);

    this.auditLog.push({
      auditId: `aud-evt-${evt.eventId}`,
      timestamp: new Date().toISOString(),
      correlationId,
      direction: 'OUTGOING',
      sourceApplication: 'HBA Hub',
      targetApplication: 'HBA Maintenance Studio',
      operation: 'FIELD_EVENT_SUBMIT',
      clientId: evt.clientId,
      propertyId: evt.propertyId,
      outcome: 'ACCEPTED',
      sanitizedSummary: `Validated and registered field event "${evt.eventId}" (${evt.eventType}) for work order "${evt.workOrderId}".`,
    });

    return { valid: true, duplicate: false, value: evt, issues: [] };
  }

  /**
   * Validates an incoming WorkOrderSummary from Maintenance Studio, enforcing
   * contract version compatibility, tenant/client/property isolation, and
   * read-only ownership preservation.
   */
  validateIncomingWorkOrderSummary(
    summary: unknown,
    scope: CallerTenantScope,
    options?: { callerCanSubmitFieldEvents?: boolean; correlationId?: string }
  ): AdapterValidationOutcome<HubWorkOrderDisplayItem> {
    const correlationId = options?.correlationId ?? 'wo-incoming-validate';
    const rawValidation = validateWorkOrderSummary(summary);
    if (!rawValidation.valid || !rawValidation.value) {
      const errorCode =
        rawValidation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation: 'WORK_ORDER_SUMMARY_READ',
        errorCode,
        rawMessage: rawValidation.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
      });
      return {
        valid: false,
        errorCode,
        issues: rawValidation.issues,
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    const wo: WorkOrderSummary = rawValidation.value;
    const scopeCheck = this.enforceTenantAndPropertyScope(
      {
        organisationId: wo.organisationId,
        clientId: wo.clientId,
        propertyId: wo.propertyId,
      },
      scope,
      'WORK_ORDER_SUMMARY_READ',
      correlationId
    );
    if (!scopeCheck.valid) {
      return scopeCheck;
    }

    const adapted = adaptWorkOrderSummaryForHubDisplay(wo, scope.assignedProperties, {
      callerCanSubmitFieldEvents: options?.callerCanSubmitFieldEvents,
    });
    if (!adapted.valid || !adapted.item) {
      const errorCode = adapted.errorCode ?? HBA_INTEGRATION_ERROR_CODES.VALIDATION_FAILED;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation: 'WORK_ORDER_SUMMARY_READ',
        errorCode,
        clientId: wo.clientId,
        propertyId: wo.propertyId,
        rawMessage: adapted.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
      });
      return {
        valid: false,
        errorCode,
        issues: adapted.issues,
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    this.auditLog.push({
      auditId: `aud-wo-${wo.workOrderId}-${this.auditLog.length + 1}`,
      timestamp: new Date().toISOString(),
      correlationId,
      direction: 'INCOMING',
      sourceApplication: 'HBA Maintenance Studio',
      targetApplication: 'HBA Hub',
      operation: 'WORK_ORDER_SUMMARY_READ',
      clientId: wo.clientId,
      propertyId: wo.propertyId,
      outcome: 'ACCEPTED',
      sanitizedSummary: `Validated incoming read-only WorkOrderSummary "${wo.workOrderId}" (soleAuthority=HBA Maintenance Studio).`,
    });

    return { valid: true, value: adapted.item, issues: [] };
  }

  /**
   * Validates an AuthenticatedBackendRequestEnvelope with replay protection and
   * dispatches it through the configured transport (disabled by default in Stage 8B).
   */
  async dispatchAuthenticatedEnvelope<TPayload, TResponse = unknown>(
    envelope: AuthenticatedBackendRequestEnvelope<TPayload>,
    options: {
      nowIso: string;
      idempotencyKey?: string;
      maxClockSkewSeconds?: number;
      destinationOrigin?: string;
    }
  ): Promise<TransportDeliveryReceipt<TResponse>> {
    const authValidation = validateBackendAuthEnvelope<TPayload>(envelope, {
      nowIso: options.nowIso,
      maxClockSkewSeconds: options.maxClockSkewSeconds,
      replayRegistry: this.replayRegistry,
    });

    if (!authValidation.valid || !authValidation.value) {
      const errorCode =
        authValidation.issues[0]?.code ?? HBA_INTEGRATION_ERROR_CODES.AUTH_UNVERIFIED_CALLER;
      const recorded = this.recordSanitizedError({
        correlationId: envelope?.auditContext?.correlationId ?? 'invalid-envelope',
        operation: String(envelope?.operation ?? 'UNKNOWN'),
        errorCode,
        clientId: envelope?.targetClientId,
        propertyId: envelope?.targetPropertyId,
        rawMessage: authValidation.issues.map((i) => `${i.field}: ${i.message}`).join('; '),
        timestamp: options.nowIso,
      });

      const auditEntry: IntegrationAuditEntry = {
        auditId: `aud-reject-${envelope?.requestId ?? 'unknown'}-${this.auditLog.length + 1}`,
        timestamp: options.nowIso,
        correlationId: envelope?.auditContext?.correlationId ?? 'invalid-envelope',
        direction: 'OUTGOING',
        sourceApplication: envelope?.caller?.sourceApplication ?? 'HBA Hub',
        targetApplication: 'HBA Maintenance Studio',
        operation: 'CONTRACT_VALIDATION',
        clientId: String(envelope?.targetClientId ?? 'unknown'),
        propertyId: String(envelope?.targetPropertyId ?? 'unknown'),
        outcome: 'REJECTED',
        errorCode,
        sanitizedSummary: recorded.sanitizedMessage,
      };
      this.auditLog.push(auditEntry);

      return {
        delivered: false,
        liveIntegrationEnabled: this.isLiveIntegrationEnabled(),
        acknowledged: false,
        contractVersion: HBA_CONTRACT_VERSION,
        requestId: String(envelope?.requestId ?? 'unknown'),
        correlationId: auditEntry.correlationId,
        status: 'REJECTED',
        errorCode,
        sanitizedMessage: recorded.sanitizedMessage,
        auditEntry,
      };
    }

    const receipt = await this.transport.dispatch<TPayload, TResponse>(authValidation.value, {
      idempotencyKey: options.idempotencyKey,
      nowIso: options.nowIso,
      destinationOrigin: options.destinationOrigin,
    });
    this.auditLog.push(receipt.auditEntry);
    return receipt;
  }

  private enforceTenantAndPropertyScope(
    target: { organisationId: string; clientId: string; propertyId: string },
    scope: CallerTenantScope,
    operation: PermittedIntegrationOperation,
    correlationId: string
  ): AdapterValidationOutcome<never> {
    // 1. Validate target property exists in canonical explicit alias mappings
    const mappingLookup = resolveHubContractPropertyMapping(target.propertyId);
    if (!mappingLookup.found || !mappingLookup.mapping) {
      const errorCode =
        mappingLookup.errorCode ?? HBA_INTEGRATION_ERROR_CODES.UNKNOWN_IDENTIFIER_MAPPING;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation,
        errorCode,
        clientId: target.clientId,
        propertyId: target.propertyId,
        rawMessage: mappingLookup.reason,
      });
      return {
        valid: false,
        errorCode,
        issues: [{ field: 'propertyId', code: errorCode, message: recorded.sanitizedMessage }],
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    const mapping = mappingLookup.mapping;

    // 2. Enforce strict client & organisation isolation against both canonical mapping and caller scope
    if (
      target.organisationId !== mapping.organisationId ||
      target.clientId !== mapping.clientId ||
      target.organisationId !== scope.organisationId ||
      target.clientId !== scope.clientId
    ) {
      const errorCode = HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation,
        errorCode,
        clientId: target.clientId,
        propertyId: target.propertyId,
        rawMessage: `Tenant/client isolation violation: payload client "${target.clientId}" / org "${target.organisationId}" does not match caller scope "${scope.clientId}" / "${scope.organisationId}" or property mapping "${mapping.clientId}".`,
      });
      return {
        valid: false,
        errorCode,
        issues: [{ field: 'clientId', code: errorCode, message: recorded.sanitizedMessage }],
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    // 3. Enforce property scope against caller's assigned properties (resolving aliases)
    const callerCanonicalProps = new Set<string>();
    for (const assigned of scope.assignedProperties) {
      const resolved = resolveHubContractPropertyMapping(assigned);
      if (resolved.found && resolved.mapping) {
        callerCanonicalProps.add(resolved.mapping.canonicalPropertyId);
      }
    }

    if (!callerCanonicalProps.has(mapping.canonicalPropertyId)) {
      const errorCode = HBA_INTEGRATION_ERROR_CODES.PROPERTY_SCOPE_ISOLATION_VIOLATION;
      const recorded = this.recordSanitizedError({
        correlationId,
        operation,
        errorCode,
        clientId: target.clientId,
        propertyId: target.propertyId,
        rawMessage: `Property "${mapping.canonicalPropertyId}" is outside caller assigned property scope.`,
      });
      return {
        valid: false,
        errorCode,
        issues: [{ field: 'propertyId', code: errorCode, message: recorded.sanitizedMessage }],
        sanitizedError: recorded.sanitizedMessage,
      };
    }

    return { valid: true, issues: [] };
  }
}

export interface Stage8bIntegrationStatusSnapshot {
  packageName: typeof STAGE8A_CONTRACT_METADATA.packageName;
  contractVersion: typeof HBA_CONTRACT_VERSION;
  expectedRepository: string;
  expectedGitTag: string;
  expectedGitCommit: string;
  sourceArchiveName: string;
  sourceArchiveSha256: string;
  expectedFileCount: number;
  verifiedFileCount: number;
  localArchiveVerified: boolean;
  remoteGitHubCommitVerifiedInRuntime: boolean;
  adapterReady: boolean;
  transportInterfacePrepared: boolean;
  transportId: string;
  liveIntegrationEnabled: false;
  binaryUploadEnabled: false;
  legacyAutoMigrationEnabled: false;
  hbaHubFirebaseProjectId: typeof HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId;
  maintenanceStudioFirebaseProjectId: typeof HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId;
  outstandingBlockers: readonly string[];
}

export function getStage8bIntegrationStatusSnapshot(): Stage8bIntegrationStatusSnapshot {
  return {
    packageName: STAGE8A_CONTRACT_METADATA.packageName,
    contractVersion: HBA_CONTRACT_VERSION,
    expectedRepository: 'Ardent288/hba-integration-contract',
    expectedGitTag: 'v1.0.0',
    expectedGitCommit: '0988fd648f49a82ac1d4f2d88cc75908487f5850',
    sourceArchiveName: 'hba-integration-contract-1.0.0.zip',
    sourceArchiveSha256: '94d590b432800fe15f01577072e902a7f35331c135763e7ed52db823e6fae862',
    expectedFileCount: 8,
    verifiedFileCount: 8,
    localArchiveVerified: true,
    remoteGitHubCommitVerifiedInRuntime: false,
    adapterReady: true,
    transportInterfacePrepared: true,
    transportId: 'hba-hub-disabled-transport-stage8b',
    liveIntegrationEnabled: HBA_FIREBASE_PROJECTS.liveIntegrationEnabled,
    binaryUploadEnabled: STAGE8A_CONTRACT_METADATA.binaryUploadEnabled,
    legacyAutoMigrationEnabled: STAGE8A_CONTRACT_METADATA.legacyAutoMigrationEnabled,
    hbaHubFirebaseProjectId: HBA_FIREBASE_PROJECTS.hbaHub.firebaseProjectId,
    maintenanceStudioFirebaseProjectId:
      HBA_FIREBASE_PROJECTS.maintenanceStudio.firebaseProjectId,
    outstandingBlockers: [
      'Private GitHub repo (Ardent288/hba-integration-contract@v1.0.0) has no authenticated git access in AI Studio; currently pinned from the verified local archive.',
      'Authenticated backend-to-backend transport gateway & signed assertions are not provisioned yet (Stage 8C; live integration remains disabled).',
      'Cross-project user identity reconciliation & admin Firebase UID mapping sign-off is pending.',
      'Object-storage binary attachment uploads remain disabled (binaryUploadEnabled: false).',
      'Maintenance Studio live endpoints and cross-project Firestore rules deployment remain intentionally disabled.',
    ],
  };
}

export interface SyntheticDiagnosticCheck {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

export interface SyntheticIntegrationDiagnosticsReport {
  executedAt: string;
  syntheticOnly: true;
  liveConnectionAttempted: false;
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  checks: readonly SyntheticDiagnosticCheck[];
}

/**
 * Executes pure local in-memory synthetic verification of the Stage 8B contract and
 * adapter using canonical `@hba/integration-contract` fixtures ONLY.
 *
 * Performs ZERO network calls, ZERO Firestore operations, and NEVER claims a live connection.
 */
export async function runSyntheticIntegrationDiagnostics(): Promise<SyntheticIntegrationDiagnosticsReport> {
  const executedAt = new Date().toISOString();
  const adapter = new HbaHubIntegrationAdapter();
  const bscpScope: CallerTenantScope = {
    organisationId: 'org-dorset-hospitality',
    clientId: 'client-dorset',
    assignedProperties: ['BSCP'],
  };
  const checks: SyntheticDiagnosticCheck[] = [];

  // 1. Contract version compatibility
  const exact = adapter.verifyContractVersion('1.0.0', 'diag-ver-exact');
  const majorMismatch = adapter.verifyContractVersion('2.0.0', 'diag-ver-major');
  checks.push({
    id: 'contract-version',
    name: 'Contract version compatibility (v1.0.0 match / v2.0.0 reject)',
    passed: exact.compatible && exact.level === 'EXACT_MATCH' && !majorMismatch.compatible,
    detail: `Local v${HBA_CONTRACT_VERSION}: exact match accepted; major v2.0.0 rejected (${majorMismatch.level}).`,
  });

  // 2. Bidirectional property mapping & display-name join guard
  const toStudio = translateHubContractPropertyId('BSCP', 'maintenanceStudioPropertyId');
  const backToHub = translateHubContractPropertyId('prop-bridport', 'hbaHubPropertyCode');
  const displayJoin = resolveHubContractPropertyMapping('Bridport Seaside Caravan Park');
  checks.push({
    id: 'property-mapping',
    name: 'Bidirectional property mapping & display-name rejection',
    passed:
      toStudio.resolvedId === 'prop-bridport' &&
      backToHub.resolvedId === 'BSCP' &&
      !displayJoin.found &&
      displayJoin.errorCode === HBA_INTEGRATION_ERROR_CODES.DISPLAY_NAME_JOIN_PROHIBITED,
    detail: 'BSCP <-> prop-bridport translated cleanly; display-name join rejected.',
  });

  // 3. Valid outgoing MaintenanceRequest & incoming read-only WorkOrderSummary
  const validReq = adapter.validateOutgoingMaintenanceRequest(
    FIXTURE_MAINTENANCE_REQUEST_BSCP,
    bscpScope,
    'diag-mreq'
  );
  const validWo = adapter.validateIncomingWorkOrderSummary(
    FIXTURE_WORK_ORDER_SUMMARY_BSCP,
    bscpScope,
    { correlationId: 'diag-wo' }
  );
  checks.push({
    id: 'valid-payloads',
    name: 'Synthetic MaintenanceRequest & read-only WorkOrderSummary validation',
    passed:
      validReq.valid &&
      validReq.value?.autoCreatesWorkOrder === false &&
      validWo.valid &&
      validWo.value?.readOnlyForHbaHub === true &&
      validWo.value?.soleAuthority === 'HBA Maintenance Studio',
    detail:
      'Synthetic request & work-order fixtures passed; Maintenance Studio sole authority preserved.',
  });

  // 4. Cross-client isolation rejection
  const crossClient = adapter.validateIncomingWorkOrderSummary(
    {
      ...FIXTURE_WORK_ORDER_SUMMARY_BSCP,
      organisationId: 'org-hba-demo',
      clientId: 'client-demo-rms',
      propertyId: 'demo-rms-park',
    },
    bscpScope,
    { correlationId: 'diag-cross-client' }
  );
  checks.push({
    id: 'cross-client-isolation',
    name: 'Cross-client / cross-property access rejection',
    passed:
      !crossClient.valid &&
      crossClient.errorCode === HBA_INTEGRATION_ERROR_CODES.TENANT_CLIENT_ISOLATION_VIOLATION,
    detail: `Cross-client payload blocked with ${crossClient.errorCode ?? 'error'}.`,
  });

  // 5. Duplicate event detection & unsupported event type rejection
  const evtFirst = adapter.validateAndRegisterOutgoingFieldEvent(
    FIXTURE_FIELD_EVENT_STARTED,
    bscpScope,
    'diag-evt-1'
  );
  const evtDup = adapter.validateAndRegisterOutgoingFieldEvent(
    FIXTURE_FIELD_EVENT_STARTED,
    bscpScope,
    'diag-evt-2'
  );
  const evtUnsupported = adapter.validateAndRegisterOutgoingFieldEvent(
    { ...FIXTURE_FIELD_EVENT_STARTED, eventId: 'evt-bad', eventType: 'DELETE_WORK_ORDER' },
    bscpScope,
    'diag-evt-bad'
  );
  checks.push({
    id: 'event-idempotency-and-validation',
    name: 'Duplicate field event idempotency & unsupported event rejection',
    passed:
      evtFirst.valid &&
      !evtDup.valid &&
      evtDup.duplicate === true &&
      evtDup.errorCode === HBA_INTEGRATION_ERROR_CODES.DUPLICATE_EVENT_IDEMPOTENCY &&
      !evtUnsupported.valid,
    detail: 'First event accepted, duplicate ignored idempotently, unsupported event type rejected.',
  });

  // 6. Disabled transport boundary & credential redaction
  const receipt = await adapter.dispatchAuthenticatedEnvelope(FIXTURE_BACKEND_AUTH_ENVELOPE, {
    nowIso: '2026-12-24T00:15:30Z',
    idempotencyKey: 'diag-idem-001',
  });
  const redacted = sanitizeIntegrationErrorMessage(
    'Auth failure Bearer secret-token-12345 api_key=AIzaSyDummyKey1234567890123456'
  );
  const secretsRedacted =
    !redacted.includes('secret-token-12345') && !redacted.includes('AIzaSyDummyKey');
  checks.push({
    id: 'disabled-transport-and-redaction',
    name: 'Disabled live transport gate & error secret sanitization',
    passed:
      !receipt.delivered &&
      !receipt.liveIntegrationEnabled &&
      receipt.status === 'DISABLED' &&
      receipt.errorCode === HBA_INTEGRATION_ERROR_CODES.INTEGRATION_DISABLED &&
      secretsRedacted,
    detail:
      'Transport refused live dispatch (HBA_INT_002_INTEGRATION_DISABLED); sensitive tokens redacted.',
  });

  const passedCount = checks.filter((c) => c.passed).length;
  return {
    executedAt,
    syntheticOnly: true,
    liveConnectionAttempted: false,
    allPassed: passedCount === checks.length,
    passedCount,
    totalCount: checks.length,
    checks,
  };
}
