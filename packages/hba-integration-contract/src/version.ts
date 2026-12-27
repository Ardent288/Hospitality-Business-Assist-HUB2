/**
 * @hba/integration-contract — Contract Version, Compatibility Rules,
 * Firebase Project Boundaries, and Canonical Error Codes.
 *
 * Single source of truth shared between HBA Hub and HBA Maintenance Studio.
 */

export const HBA_CONTRACT_VERSION = '1.0.0' as const;
export const HBA_CONTRACT_MAJOR = 1 as const;
export const HBA_CONTRACT_MINOR = 0 as const;
export const HBA_CONTRACT_PATCH = 0 as const;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

export interface ContractCompatibilityResult {
  compatible: boolean;
  level: 'EXACT_MATCH' | 'MINOR_COMPATIBLE' | 'MAJOR_INCOMPATIBLE' | 'INVALID_VERSION';
  localVersion: string;
  remoteVersion: string;
  reason: string;
}

/**
 * Explicit separation of Firebase projects.
 * Projects MUST NOT be merged and Firebase ID tokens from one project
 * are NEVER assumed valid in the other.
 */
export const HBA_FIREBASE_PROJECTS = {
  hbaHub: {
    application: 'HBA Hub' as const,
    firebaseProjectId: 'ffjrthyf' as const,
    authoritativeDomains: [
      'Park Planning Map (Google Maps JS API / WGS84 EPSG:4326)',
      'Park & Venue Operations',
      'Field Display of Authorised Maintenance Work',
      'Maintenance Issue Reporting & Field Progress Events',
    ] as const,
  },
  maintenanceStudio: {
    application: 'HBA Maintenance Studio' as const,
    firebaseProjectId: 'gen-lang-client-0738554975' as const,
    firestoreDatabaseId: 'ai-studio-75a31601-29a6-453a-bc96-ddb4b75ab0e4' as const,
    authoritativeDomains: [
      'Formal Maintenance Work Orders (Sole Creator)',
      'Maintenance Schedules & Intelligent Scheduling',
      'Workforce & Resource Allocations',
      'Seasonal Responsibility Rules',
      'Maintenance Areas & Zone Overlays (Stored Separately from HBA Hub Base Map)',
      'Immutable Decision & Evidence History',
    ] as const,
  },
  projectsMerged: false as const,
  crossProjectFirebaseTokenForwardingProhibited: true as const,
  liveIntegrationEnabled: false as const,
} as const;

export const HBA_INTEGRATION_ERROR_CODES = {
  CONTRACT_VERSION_INCOMPATIBLE: 'HBA_INT_001_CONTRACT_VERSION_INCOMPATIBLE',
  INTEGRATION_DISABLED: 'HBA_INT_002_INTEGRATION_DISABLED',
  VALIDATION_FAILED: 'HBA_INT_003_VALIDATION_FAILED',
  AUTH_UNVERIFIED_CALLER: 'HBA_INT_004_AUTH_UNVERIFIED_CALLER',
  AUTH_TOKEN_FORWARDING_PROHIBITED: 'HBA_INT_005_AUTH_TOKEN_FORWARDING_PROHIBITED',
  AUTH_BROWSER_CREDENTIAL_EXPOSURE: 'HBA_INT_006_AUTH_BROWSER_CREDENTIAL_EXPOSURE',
  AUTH_TIMESTAMP_OUT_OF_WINDOW: 'HBA_INT_007_AUTH_TIMESTAMP_OUT_OF_WINDOW',
  AUTH_REPLAY_DETECTED: 'HBA_INT_008_AUTH_REPLAY_DETECTED',
  TENANT_CLIENT_ISOLATION_VIOLATION: 'HBA_INT_009_TENANT_CLIENT_ISOLATION_VIOLATION',
  PROPERTY_SCOPE_ISOLATION_VIOLATION: 'HBA_INT_010_PROPERTY_SCOPE_ISOLATION_VIOLATION',
  OPERATION_NOT_PERMITTED: 'HBA_INT_011_OPERATION_NOT_PERMITTED',
  UNKNOWN_IDENTIFIER_MAPPING: 'HBA_INT_012_UNKNOWN_IDENTIFIER_MAPPING',
  DISPLAY_NAME_JOIN_PROHIBITED: 'HBA_INT_013_DISPLAY_NAME_JOIN_PROHIBITED',
  WORK_ORDER_AUTHORITY_VIOLATION: 'HBA_INT_014_WORK_ORDER_AUTHORITY_VIOLATION',
  DECISION_HISTORY_MUTATION_PROHIBITED: 'HBA_INT_015_DECISION_HISTORY_MUTATION_PROHIBITED',
  DUPLICATE_EVENT_IDEMPOTENCY: 'HBA_INT_016_DUPLICATE_EVENT_IDEMPOTENCY',
  STALE_WORK_ORDER_VERSION: 'HBA_INT_017_STALE_WORK_ORDER_VERSION',
  TERMINAL_WORK_ORDER_CONFLICT: 'HBA_INT_018_TERMINAL_WORK_ORDER_CONFLICT',
  INVALID_WGS84_COORDINATE: 'HBA_INT_019_INVALID_WGS84_COORDINATE',
  READ_ONLY_MAP_MUTATION_PROHIBITED: 'HBA_INT_020_READ_ONLY_MAP_MUTATION_PROHIBITED',
  INVENTED_SITE_POLYGON_PROHIBITED: 'HBA_INT_021_INVENTED_SITE_POLYGON_PROHIBITED',
  EMBEDDED_BASE64_ATTACHMENT_PROHIBITED: 'HBA_INT_022_EMBEDDED_BASE64_ATTACHMENT_PROHIBITED',
  UNSAFE_STORAGE_URI: 'HBA_INT_023_UNSAFE_STORAGE_URI',
  BINARY_UPLOAD_DISABLED: 'HBA_INT_024_BINARY_UPLOAD_DISABLED',
  LEGACY_AUTO_MIGRATION_PROHIBITED: 'HBA_INT_025_LEGACY_AUTO_MIGRATION_PROHIBITED',
  WORK_ORDER_NOT_FOUND: 'HBA_INT_026_WORK_ORDER_NOT_FOUND',
} as const;

export type HbaIntegrationErrorCode =
  (typeof HBA_INTEGRATION_ERROR_CODES)[keyof typeof HBA_INTEGRATION_ERROR_CODES];

export interface ValidationIssue {
  field: string;
  code: HbaIntegrationErrorCode;
  message: string;
}

export interface ValidationResult<T> {
  valid: boolean;
  value?: T;
  issues: ValidationIssue[];
}

export function parseSemver(version: string): ParsedSemver | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Compatibility rules for @hba/integration-contract:
 * - Major version MUST match exactly (breaking changes increment major).
 * - Producer minor version may be >= consumer minor if additive & optional,
 *   or <= consumer minor within the same major; strict major mismatch always fails.
 */
export function checkContractCompatibility(
  remoteVersion: string,
  localVersion: string = HBA_CONTRACT_VERSION,
): ContractCompatibilityResult {
  const local = parseSemver(localVersion);
  const remote = parseSemver(remoteVersion);

  if (!local || !remote) {
    return {
      compatible: false,
      level: 'INVALID_VERSION',
      localVersion,
      remoteVersion,
      reason: 'Contract versions must follow strict MAJOR.MINOR.PATCH semantic versioning.',
    };
  }

  if (local.major !== remote.major) {
    return {
      compatible: false,
      level: 'MAJOR_INCOMPATIBLE',
      localVersion,
      remoteVersion,
      reason: `Major contract version mismatch (local v${localVersion} vs remote v${remoteVersion}). Breaking schema change requires coordinated upgrade.`,
    };
  }

  if (local.minor === remote.minor && local.patch === remote.patch) {
    return {
      compatible: true,
      level: 'EXACT_MATCH',
      localVersion,
      remoteVersion,
      reason: `Exact contract version match (v${localVersion}).`,
    };
  }

  return {
    compatible: true,
    level: 'MINOR_COMPATIBLE',
    localVersion,
    remoteVersion,
    reason: `Compatible within major v${local.major} (local v${localVersion}, remote v${remoteVersion}). Unknown additive optional fields must be ignored safely.`,
  };
}
