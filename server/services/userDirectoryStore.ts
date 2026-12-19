import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  AuthorizedUserRecord,
  HbaCapability,
  HbaUserRole,
  PropertyId,
  HbaOrganisationMembership,
  HbaFirebaseIdentityMapping,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import type { ResolvedSecurityContext } from './securityGate.ts';

function getDataDirectory(): string {
  const fixture = process.env.HBA_CAPTURE_FIXTURE_DIR;
  if (!fixture) {
    if (process.env.HBA_CAPTURE_ADMIN_MODE === 'emulator') {
      throw new Error('Capture emulator mode requires an isolated fixture directory.');
    }
    return path.resolve(process.cwd(), 'data');
  }
  if (process.env.NODE_ENV !== 'test'
    || process.env.HBA_CAPTURE_ADMIN_MODE !== 'emulator'
    || process.env.GCLOUD_PROJECT !== 'demo-hba-capture'
    || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099'
    || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187'
    || !path.isAbsolute(fixture)) {
    throw new Error('Capture fixture directory requires isolated demo emulator tests.');
  }
  const resolved = fs.realpathSync(fixture);
  const relative = path.relative(fs.realpathSync(os.tmpdir()), resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Capture fixture directory must be inside the system temporary directory.');
  }
  return resolved;
}

const DATA_DIR = getDataDirectory();
const USERS_FILE_PATH = path.join(DATA_DIR, 'users-directory.json');

export function assertCaptureFixtureDirectory(): void {
  const fixture = process.env.HBA_CAPTURE_FIXTURE_DIR;
  if (!fixture || getDataDirectory() !== DATA_DIR) {
    throw new Error('Capture authorization requires the isolated test directory.');
  }
}

export const ALL_HBA_CAPABILITIES: HbaCapability[] = [
  'dashboard.view',
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'assistant.view',
  'automations.view',
  'settings.view',
  'knowledge.view',
  'knowledge.manage',
  'mapping.view',
  'marketing.view',
  'capture.view',
  'capture.manage',
];

export const MANAGER_CAPABILITIES: HbaCapability[] = [
  'dashboard.view',
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'assistant.view',
  'automations.view',
  'knowledge.view',
  'knowledge.manage',
];

export const VIEWER_CAPABILITIES: HbaCapability[] = [
  'dashboard.view',
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'assistant.view',
  'knowledge.view',
];

export const VALID_PROPERTY_IDS: PropertyId[] = ['BSCP', 'DEMO-RMS'];

export function getDefaultCapabilitiesForRole(role: HbaUserRole): HbaCapability[] {
  if (role === 'admin') return [...ALL_HBA_CAPABILITIES];
  if (role === 'manager') return [...MANAGER_CAPABILITIES];
  return [...VIEWER_CAPABILITIES];
}

export class UserDirectoryForbiddenError extends Error {
  constructor(message = 'Administrator permission is required to manage users.') {
    super(message);
    this.name = 'UserDirectoryForbiddenError';
  }
}

export class UserDirectoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserDirectoryValidationError';
  }
}

interface PersistedUsersPayload {
  schemaVersion: 1;
  savedAt: string;
  users: AuthorizedUserRecord[];
  organisationMemberships?: HbaOrganisationMembership[];
  firebaseIdentityMappings?: HbaFirebaseIdentityMapping[];
  captureOrganisations?: CaptureOrganisation[];
  captureProjectionJobs?: CaptureProjectionJob[];
}

export interface CaptureOrganisation {
  organisationId: string;
  createdAt: string;
  createdBy: string;
}

export interface CaptureProjectionJob {
  id: string;
  hbaUserId: string;
  firebaseUid: string;
  organisationId: string;
  attempts: number;
  createdAt: string;
  lastError?: string;
}

const BOOTSTRAPPED_ADMINS: Array<{
  id: string;
  email: string;
  displayName: string;
  notes: string;
}> = [
  {
    id: 'USR-ADMIN-HBAHUB',
    email: 'admin.hbahub@gmail.com',
    displayName: 'HBA Hub Administrator',
    notes: 'Primary official HBA Hub administrator account.',
  },
  {
    id: 'USR-ADMIN-PHIL',
    email: 'phils.it@gmail.com',
    displayName: 'Phil Coleman',
    notes: 'Owner administrator account.',
  },
];

function createBootstrappedUsers(): AuthorizedUserRecord[] {
  const now = new Date().toISOString();
  return BOOTSTRAPPED_ADMINS.map((admin) => ({
    id: admin.id,
    email: admin.email,
    displayName: admin.displayName,
    role: 'admin',
    assignedProperties: ['BSCP', 'DEMO-RMS'],
    capabilities: [...ALL_HBA_CAPABILITIES],
    active: true,
    isPrimaryAdmin: true,
    notes: admin.notes,
    createdAt: now,
    updatedAt: now,
  }));
}

function sanitizeCapabilities(caps: unknown, role: HbaUserRole): HbaCapability[] {
  const allowed = new Set<string>(ALL_HBA_CAPABILITIES);
  if (!Array.isArray(caps) || caps.length === 0) {
    return getDefaultCapabilitiesForRole(role);
  }
  const filtered = caps.filter(
    (c): c is HbaCapability => typeof c === 'string' && allowed.has(c)
  );
  return filtered.length > 0 ? Array.from(new Set(filtered)) : getDefaultCapabilitiesForRole(role);
}

function sanitizeProperties(props: unknown): PropertyId[] {
  const allowed = new Set<string>(VALID_PROPERTY_IDS);
  if (!Array.isArray(props)) return ['BSCP'];
  const filtered = props.filter(
    (p): p is PropertyId => typeof p === 'string' && allowed.has(p)
  );
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['BSCP'];
}

function loadUsersDirectory(): AuthorizedUserRecord[] {
  const bootstrap = createBootstrappedUsers();
  try {
    if (!fs.existsSync(USERS_FILE_PATH)) {
      return bootstrap;
    }
    const raw = fs.readFileSync(USERS_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedUsersPayload>;
    if (!Array.isArray(parsed.users)) {
      return bootstrap;
    }

    const loaded = parsed.users
      .filter(
        (u): u is AuthorizedUserRecord =>
          Boolean(u && typeof u.id === 'string' && typeof u.email === 'string' && u.email.includes('@'))
      )
      .map((u) => {
        const role: HbaUserRole =
          u.role === 'admin' || u.role === 'manager' || u.role === 'viewer' ? u.role : 'viewer';
        return {
          ...u,
          email: u.email.trim().toLowerCase(),
          displayName: (u.displayName || u.email.split('@')[0]).trim().slice(0, 120),
          role,
          assignedProperties: sanitizeProperties(u.assignedProperties),
          capabilities: sanitizeCapabilities(u.capabilities, role),
          active: u.active !== false,
        };
      });

    // Always guarantee bootstrapped primary admins are present & active
    for (const admin of bootstrap) {
      const idx = loaded.findIndex((u) => u.email === admin.email);
      if (idx === -1) {
        loaded.unshift(admin);
      } else {
        loaded[idx] = {
          ...loaded[idx],
          role: 'admin',
          active: true,
          isPrimaryAdmin: true,
          assignedProperties: ['BSCP', 'DEMO-RMS'],
          capabilities: [...ALL_HBA_CAPABILITIES],
        };
      }
    }

    return loaded;
  } catch {
    return bootstrap;
  }
}

let usersRegistry: AuthorizedUserRecord[] = loadUsersDirectory();
let organisationMembershipsRegistry: HbaOrganisationMembership[] = (() => {
  try {
    if (!fs.existsSync(USERS_FILE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE_PATH, 'utf-8')) as Partial<PersistedUsersPayload>;
    return Array.isArray(parsed.organisationMemberships)
      ? parsed.organisationMemberships.filter((membership) =>
          membership &&
          typeof membership.userId === 'string' &&
          typeof membership.organisationId === 'string'
        )
      : [];
  } catch {
    return [];
  }
})();
let firebaseIdentityMappingsError: unknown = null;
let firebaseIdentityMappingsRegistry: HbaFirebaseIdentityMapping[] = (() => {
  try {
    if (!fs.existsSync(USERS_FILE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE_PATH, 'utf-8')) as Partial<PersistedUsersPayload>;
    if (parsed.firebaseIdentityMappings === undefined) return [];
    if (!Array.isArray(parsed.firebaseIdentityMappings)) {
      throw new Error('Invalid Firebase identity mappings in the user directory.');
    }
    for (const mapping of parsed.firebaseIdentityMappings) {
      if (!mapping || typeof mapping.hbaUserId !== 'string' || typeof mapping.firebaseUid !== 'string'
        || typeof mapping.firebaseProjectId !== 'string' || typeof mapping.organisationId !== 'string'
        || !['ACTIVE', 'REVOKED'].includes(mapping.mappingStatus)
        || typeof mapping.verifiedAt !== 'string' || typeof mapping.verifiedBy !== 'string'
        || typeof mapping.updatedAt !== 'string') {
        throw new Error('Invalid Firebase identity mapping in the user directory.');
      }
    }
    const active = parsed.firebaseIdentityMappings.filter((mapping) => mapping.mappingStatus === 'ACTIVE');
    if (new Set(active.map((mapping) => mapping.firebaseUid)).size !== active.length
      || new Set(active.map((mapping) => mapping.hbaUserId)).size !== active.length) {
      throw new Error('Conflicting Firebase identity mappings in the user directory.');
    }
    const mappedUsers = new Map<string, string>();
    for (const mapping of parsed.firebaseIdentityMappings) {
      const existingUser = mappedUsers.get(mapping.firebaseUid);
      if (existingUser && existingUser !== mapping.hbaUserId) {
        throw new Error('A Firebase UID is mapped to multiple HBA users.');
      }
      mappedUsers.set(mapping.firebaseUid, mapping.hbaUserId);
    }
    return parsed.firebaseIdentityMappings;
  } catch (error) {
    firebaseIdentityMappingsError = error;
    console.error('[UserDirectoryStore] Unable to load Firebase identity mappings:', error instanceof Error ? error.message : error);
    return [];
  }
})();

let captureOrganisationsRegistry: CaptureOrganisation[] = (() => {
  try {
    if (!fs.existsSync(USERS_FILE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE_PATH, 'utf-8')) as Partial<PersistedUsersPayload>;
    if (parsed.captureOrganisations === undefined) return [];
    if (!Array.isArray(parsed.captureOrganisations)) throw new Error('Invalid Capture organisation registry.');
    const ids = new Set<string>();
    for (const organisation of parsed.captureOrganisations) {
      if (!organisation || typeof organisation.organisationId !== 'string'
        || !/^[a-zA-Z0-9_-]{1,128}$/.test(organisation.organisationId)
        || organisation.organisationId.toUpperCase() === 'DEV-ORG'
        || typeof organisation.createdAt !== 'string' || typeof organisation.createdBy !== 'string'
        || ids.has(organisation.organisationId)) {
        throw new Error('Invalid Capture organisation registry.');
      }
      ids.add(organisation.organisationId);
    }
    return parsed.captureOrganisations;
  } catch (error) {
    firebaseIdentityMappingsError = error;
    console.error('[UserDirectoryStore] Unable to load Capture organisations:', error instanceof Error ? error.message : error);
    return [];
  }
})();

let captureProjectionJobs: CaptureProjectionJob[] = (() => {
  try {
    if (!fs.existsSync(USERS_FILE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE_PATH, 'utf-8')) as Partial<PersistedUsersPayload>;
    if (parsed.captureProjectionJobs === undefined) return [];
    if (!Array.isArray(parsed.captureProjectionJobs)) throw new Error('Invalid Capture projection queue.');
    const ids = new Set<string>();
    for (const job of parsed.captureProjectionJobs) {
      if (!job || typeof job.id !== 'string' || typeof job.hbaUserId !== 'string'
        || typeof job.firebaseUid !== 'string' || typeof job.organisationId !== 'string'
        || !Number.isSafeInteger(job.attempts) || job.attempts < 0
        || typeof job.createdAt !== 'string' || (job.lastError !== undefined && typeof job.lastError !== 'string')
        || ids.has(job.id)) throw new Error('Invalid Capture projection queue.');
      ids.add(job.id);
    }
    return parsed.captureProjectionJobs;
  } catch (error) {
    firebaseIdentityMappingsError = error;
    console.error('[UserDirectoryStore] Unable to load Capture projection queue:', error instanceof Error ? error.message : error);
    return [];
  }
})();

function assertFirebaseMappingsLoaded(): void {
  if (firebaseIdentityMappingsError) {
    throw new Error('Firebase identity mappings could not be loaded; user directory changes are disabled.', {
      cause: firebaseIdentityMappingsError,
    });
  }
}

function persistUsersDirectory(strict = false): void {
  assertFirebaseMappingsLoaded();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload: PersistedUsersPayload = {
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      users: usersRegistry,
      organisationMemberships: organisationMembershipsRegistry,
      ...(firebaseIdentityMappingsRegistry.length > 0
        ? { firebaseIdentityMappings: firebaseIdentityMappingsRegistry }
        : {}),
      ...(captureOrganisationsRegistry.length > 0
        ? { captureOrganisations: captureOrganisationsRegistry }
        : {}),
      ...(captureProjectionJobs.length > 0 ? { captureProjectionJobs } : {}),
    };
    const tmp = `${USERS_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmp, USERS_FILE_PATH);
  } catch (err) {
    console.error('[UserDirectoryStore] Persist failed:', err instanceof Error ? err.message : err);
    if (strict) throw err;
  }
}

if (!firebaseIdentityMappingsError) persistUsersDirectory();

function assertAdmin(ctx: ResolvedSecurityContext): void {
  if (
    !ctx.authorized ||
    (ctx.identity.role !== 'admin' && !ctx.identity.capabilities.includes('settings.view'))
  ) {
    throw new UserDirectoryForbiddenError(
      'Administrator privileges are required to view or manage authorized users.'
    );
  }
}

export function findAuthorizedUserByEmail(email: string): AuthorizedUserRecord | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  return usersRegistry.find((u) => u.email === clean) ?? null;
}

export function listAuthorizedUsers(ctx: ResolvedSecurityContext): AuthorizedUserRecord[] {
  assertAdmin(ctx);
  return usersRegistry.map((u) => ({
    ...u,
    assignedProperties: [...u.assignedProperties],
    capabilities: [...u.capabilities],
  }));
}

export interface AddUserInput {
  email: string;
  displayName?: string;
  role: HbaUserRole;
  assignedProperties?: PropertyId[];
  capabilities?: HbaCapability[];
  notes?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function addAuthorizedUser(
  ctx: ResolvedSecurityContext,
  input: AddUserInput
): AuthorizedUserRecord {
  assertAdmin(ctx);
  assertFirebaseMappingsLoaded();

  const email = (input.email ?? '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(email) || email.length > 160) {
    throw new UserDirectoryValidationError('Enter a valid Google/email address for the user.');
  }

  if (usersRegistry.some((u) => u.email === email)) {
    throw new UserDirectoryValidationError(`A user with email "${email}" already exists.`);
  }

  const role: HbaUserRole =
    input.role === 'admin' || input.role === 'manager' || input.role === 'viewer'
      ? input.role
      : 'viewer';

  const displayName =
    (input.displayName ?? '').trim().slice(0, 120) || email.split('@')[0];

  const assignedProperties =
    role === 'admin'
      ? ['BSCP', 'DEMO-RMS']
      : sanitizeProperties(input.assignedProperties);

  const capabilities = sanitizeCapabilities(input.capabilities, role);
  const now = new Date().toISOString();

  const record: AuthorizedUserRecord = {
    id: `USR-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    email,
    displayName,
    role,
    assignedProperties,
    capabilities,
    active: true,
    isPrimaryAdmin: false,
    notes: input.notes?.trim().slice(0, 300) || undefined,
    createdAt: now,
    updatedAt: now,
  };

  usersRegistry.push(record);
  persistUsersDirectory();

  recordAuditEvent({
    action: 'user.create',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: record.id,
    targetTitle: `${record.displayName} (${record.email})`,
    detail: `Added authorized user with role "${record.role}" for properties: ${record.assignedProperties.join(', ')}.`,
  });

  return record;
}

export interface UpdateUserInput {
  displayName?: string;
  role?: HbaUserRole;
  assignedProperties?: PropertyId[];
  capabilities?: HbaCapability[];
  active?: boolean;
  notes?: string;
}

export function updateAuthorizedUser(
  ctx: ResolvedSecurityContext,
  userId: string,
  patch: UpdateUserInput,
  projectionRevoked = false
): AuthorizedUserRecord {
  assertAdmin(ctx);
  const mapped = Boolean(findActiveFirebaseIdentityMapping(userId));
  if (mapped && !projectionRevoked) {
    throw new UserDirectoryValidationError('Revoke the Capture projection before changing this user.');
  }

  const idx = usersRegistry.findIndex((u) => u.id === userId);
  if (idx === -1) {
    throw new UserDirectoryValidationError('Authorized user not found.');
  }

  const current = usersRegistry[idx];
  const nextRole: HbaUserRole =
    current.isPrimaryAdmin
      ? 'admin'
      : patch.role === 'admin' || patch.role === 'manager' || patch.role === 'viewer'
      ? patch.role
      : current.role;

  const nextActive = current.isPrimaryAdmin
    ? true
    : typeof patch.active === 'boolean'
    ? patch.active
    : current.active;

  const nextProperties = current.isPrimaryAdmin
    ? ['BSCP', 'DEMO-RMS']
    : patch.assignedProperties !== undefined
    ? sanitizeProperties(patch.assignedProperties)
    : current.assignedProperties;

  const nextCapabilities = current.isPrimaryAdmin
    ? [...ALL_HBA_CAPABILITIES]
    : patch.capabilities !== undefined
    ? sanitizeCapabilities(patch.capabilities, nextRole)
    : patch.role !== undefined && patch.role !== current.role
    ? getDefaultCapabilitiesForRole(nextRole)
    : current.capabilities;

  const updated: AuthorizedUserRecord = {
    ...current,
    displayName:
      patch.displayName !== undefined && patch.displayName.trim()
        ? patch.displayName.trim().slice(0, 120)
        : current.displayName,
    role: nextRole,
    assignedProperties: nextProperties,
    capabilities: nextCapabilities,
    active: nextActive,
    notes: patch.notes !== undefined ? patch.notes.trim().slice(0, 300) || undefined : current.notes,
    updatedAt: new Date().toISOString(),
  };

  usersRegistry[idx] = updated;
  try {
    persistUsersDirectory(mapped);
  } catch (error) {
    usersRegistry[idx] = current;
    throw error;
  }

  recordAuditEvent({
    action: 'user.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: updated.id,
    targetTitle: `${updated.displayName} (${updated.email})`,
    detail: `Updated user access: role=${updated.role}, active=${updated.active ? 'Yes' : 'No'}, properties=${updated.assignedProperties.join(', ')}.`,
  });

  return updated;
}

export function removeAuthorizedUser(
  ctx: ResolvedSecurityContext,
  userId: string,
  projectionRevoked = false
): { deletedId: string; email: string } {
  assertAdmin(ctx);
  const mapped = Boolean(findActiveFirebaseIdentityMapping(userId));
  if (mapped && !projectionRevoked) {
    throw new UserDirectoryValidationError('Revoke the Capture projection before removing this user.');
  }

  const idx = usersRegistry.findIndex((u) => u.id === userId);
  if (idx === -1) {
    throw new UserDirectoryValidationError('Authorized user not found.');
  }

  const target = usersRegistry[idx];
  if (target.isPrimaryAdmin) {
    throw new UserDirectoryValidationError(
      'Primary official administrator accounts cannot be deleted.'
    );
  }

  const mappingIndex = firebaseIdentityMappingsRegistry.findIndex((entry) =>
    entry.hbaUserId === userId && entry.mappingStatus === 'ACTIVE'
  );
  const previousMapping = mappingIndex >= 0 ? firebaseIdentityMappingsRegistry[mappingIndex] : null;
  if (previousMapping) {
    firebaseIdentityMappingsRegistry[mappingIndex] = {
      ...previousMapping, mappingStatus: 'REVOKED', updatedAt: new Date().toISOString(),
    };
  }
  usersRegistry.splice(idx, 1);
  try {
    persistUsersDirectory(mapped);
  } catch (error) {
    usersRegistry.splice(idx, 0, target);
    if (previousMapping) firebaseIdentityMappingsRegistry[mappingIndex] = previousMapping;
    throw error;
  }

  recordAuditEvent({
    action: 'user.delete',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: target.id,
    targetTitle: `${target.displayName} (${target.email})`,
    detail: `Removed authorized user ${target.email} from HBA Admin Hub.`,
  });

  return { deletedId: target.id, email: target.email };
}

export interface UpdateOrganisationMembershipInput {
  membershipStatus: 'ACTIVE' | 'INACTIVE';
  propertyIds: PropertyId[];
  captureCapabilities: Array<'capture.view' | 'capture.manage'>;
  organisationWideCaptureAccess: boolean;
}

export function provisionCaptureOrganisation(ctx: ResolvedSecurityContext, organisationId: string): CaptureOrganisation {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  const actor = assertCaptureMappingAdmin(ctx);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(organisationId) || organisationId.toUpperCase() === 'DEV-ORG') {
    throw new UserDirectoryValidationError('A valid non-fixture organisation ID is required.');
  }
  if (captureOrganisationsRegistry.some((organisation) => organisation.organisationId === organisationId)) {
    throw new UserDirectoryValidationError('Capture organisation already exists.');
  }
  const organisation = { organisationId, createdAt: new Date().toISOString(), createdBy: actor };
  captureOrganisationsRegistry.push(organisation);
  try {
    persistUsersDirectory(true);
  } catch (error) {
    captureOrganisationsRegistry.pop();
    throw error;
  }
  recordAuditEvent({
    action: 'user.update', actorUid: actor, actorName: ctx.identity.name, propertyId: 'ORG',
    targetId: organisationId, targetTitle: 'Capture organisation',
    detail: `Provisioned Capture organisation ${organisationId}.`,
  });
  return { ...organisation };
}

export function listCaptureOrganisations(ctx: ResolvedSecurityContext): CaptureOrganisation[] {
  assertCaptureMappingAdmin(ctx);
  assertFirebaseMappingsLoaded();
  return captureOrganisationsRegistry.map((organisation) => ({ ...organisation }));
}

export function listOrganisationMemberships(
  ctx: ResolvedSecurityContext
): HbaOrganisationMembership[] {
  assertCaptureMappingAdmin(ctx);
  return organisationMembershipsRegistry.map((membership) => ({
    ...membership,
    propertyIds: [...membership.propertyIds],
    captureCapabilities: [...membership.captureCapabilities],
  }));
}

export function upsertOrganisationMembership(
  ctx: ResolvedSecurityContext,
  userId: string,
  organisationId: string,
  input: UpdateOrganisationMembershipInput,
  projectionRevoked = false
): HbaOrganisationMembership {
  assertCaptureMappingAdmin(ctx);
  const mapped = Boolean(findActiveFirebaseIdentityMapping(userId));
  if (mapped && !projectionRevoked) {
    throw new UserDirectoryValidationError('Revoke the Capture projection before changing this membership.');
  }
  if (!organisationId.trim() || !/^[a-zA-Z0-9_-]{1,128}$/.test(organisationId)) {
    throw new UserDirectoryValidationError('A valid authoritative organisationId is required.');
  }
  if (!captureOrganisationsRegistry.some((organisation) => organisation.organisationId === organisationId)) {
    throw new UserDirectoryValidationError('Capture organisation is not provisioned.');
  }
  if (!usersRegistry.some((user) => user.id === userId)) {
    throw new UserDirectoryValidationError('Authorized user not found.');
  }
  if ((input.membershipStatus !== 'ACTIVE' && input.membershipStatus !== 'INACTIVE')
    || !Array.isArray(input.propertyIds)
    || input.propertyIds.some((id) => !VALID_PROPERTY_IDS.includes(id))
    || !Array.isArray(input.captureCapabilities)
    || input.captureCapabilities.some((capability) => capability !== 'capture.view' && capability !== 'capture.manage')
    || typeof input.organisationWideCaptureAccess !== 'boolean') {
    throw new UserDirectoryValidationError('Invalid Capture organisation membership.');
  }
  const propertyIds = Array.from(new Set(input.propertyIds.filter((id) =>
    typeof id === 'string' && VALID_PROPERTY_IDS.includes(id)
  )));
  const captureCapabilities = Array.from(new Set(input.captureCapabilities.filter((capability) =>
    capability === 'capture.view' || capability === 'capture.manage'
  )));
  const now = new Date().toISOString();
  const existing = organisationMembershipsRegistry.find((membership) =>
    membership.userId === userId && membership.organisationId === organisationId
  );
  const membership: HbaOrganisationMembership = {
    userId,
    organisationId,
    membershipStatus: input.membershipStatus,
    propertyIds,
    captureCapabilities,
    organisationWideCaptureAccess: input.organisationWideCaptureAccess,
    revision: existing ? existing.revision + 1 : 1,
    updatedAt: now,
    updatedBy: ctx.identity.uid ?? ctx.identity.id,
  };
  if (existing) {
    organisationMembershipsRegistry[
      organisationMembershipsRegistry.indexOf(existing)
    ] = membership;
  } else {
    organisationMembershipsRegistry.push(membership);
  }
  try {
    persistUsersDirectory(true);
  } catch (error) {
    if (existing) {
      organisationMembershipsRegistry[organisationMembershipsRegistry.indexOf(membership)] = existing;
    } else {
      organisationMembershipsRegistry.splice(organisationMembershipsRegistry.indexOf(membership), 1);
    }
    throw error;
  }
  recordAuditEvent({
    action: 'user.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: 'ORG',
    targetId: userId,
    targetTitle: `Capture membership ${organisationId}`,
    detail: `Updated organisation membership: active=${membership.membershipStatus}, properties=${propertyIds.join(', ') || 'none'}, organisationWide=${membership.organisationWideCaptureAccess}.`,
  });
  return membership;
}

export function resolveCaptureMembership(
  userId: string,
  organisationId: string
): HbaOrganisationMembership | null {
  const user = usersRegistry.find((entry) => entry.id === userId);
  if (!user || !user.active
    || !captureOrganisationsRegistry.some((organisation) => organisation.organisationId === organisationId)) return null;
  const membership = organisationMembershipsRegistry.find((entry) =>
    entry.userId === userId &&
    entry.organisationId === organisationId &&
    entry.membershipStatus === 'ACTIVE'
  );
  return membership ?? null;
}

function assertCaptureMappingAdmin(ctx: ResolvedSecurityContext): string {
  if (!ctx.authorized || ctx.identity.identityMode !== 'Firebase Auth'
    || ctx.identity.role !== 'admin' || !ctx.identity.uid) {
    throw new UserDirectoryForbiddenError('A verified administrator is required to manage Firebase mappings.');
  }
  return ctx.identity.uid;
}

export function listFirebaseIdentityMappings(ctx: ResolvedSecurityContext): HbaFirebaseIdentityMapping[] {
  assertCaptureMappingAdmin(ctx);
  assertFirebaseMappingsLoaded();
  return firebaseIdentityMappingsRegistry.map((mapping) => ({ ...mapping }));
}

export function findActiveFirebaseIdentityMapping(hbaUserId: string): HbaFirebaseIdentityMapping | null {
  assertFirebaseMappingsLoaded();
  const mapping = firebaseIdentityMappingsRegistry.find((entry) =>
    entry.hbaUserId === hbaUserId && entry.mappingStatus === 'ACTIVE'
  );
  return mapping ? { ...mapping } : null;
}

function makeCaptureProjectionJob(mapping: HbaFirebaseIdentityMapping): CaptureProjectionJob {
  return {
    id: randomUUID(), hbaUserId: mapping.hbaUserId, firebaseUid: mapping.firebaseUid,
    organisationId: mapping.organisationId, attempts: 0, createdAt: new Date().toISOString(),
  };
}

export function enqueueCaptureProjection(mapping: HbaFirebaseIdentityMapping): CaptureProjectionJob {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  const job = makeCaptureProjectionJob(mapping);
  captureProjectionJobs.push(job);
  try {
    persistUsersDirectory(true);
  } catch (error) {
    captureProjectionJobs.pop();
    throw error;
  }
  return { ...job };
}

export function listCaptureProjectionJobs(hbaUserId: string): CaptureProjectionJob[] {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  return captureProjectionJobs.filter((job) => job.hbaUserId === hbaUserId).map((job) => ({ ...job }));
}

export function updateCaptureProjectionJob(id: string, lastError: string | null): void {
  assertCaptureFixtureDirectory();
  const index = captureProjectionJobs.findIndex((job) => job.id === id);
  if (index < 0) throw new UserDirectoryValidationError('Capture projection job not found.');
  const previous = captureProjectionJobs[index];
  if (lastError === null) {
    captureProjectionJobs.splice(index, 1);
  } else {
    captureProjectionJobs[index] = { ...previous, attempts: previous.attempts + 1, lastError: lastError.slice(0, 500) };
  }
  try {
    persistUsersDirectory(true);
  } catch (error) {
    if (lastError === null) captureProjectionJobs.splice(index, 0, previous);
    else captureProjectionJobs[index] = previous;
    throw error;
  }
}

export function establishFirebaseIdentityMapping(
  ctx: ResolvedSecurityContext,
  input: Pick<HbaFirebaseIdentityMapping, 'hbaUserId' | 'firebaseUid' | 'firebaseProjectId' | 'organisationId'>
): HbaFirebaseIdentityMapping {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  const verifiedBy = assertCaptureMappingAdmin(ctx);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(input.firebaseUid)
    || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.firebaseProjectId)
    || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.organisationId)) {
    throw new UserDirectoryValidationError('Invalid Firebase identity or organisation identifier.');
  }
  const user = usersRegistry.find((entry) => entry.id === input.hbaUserId);
  if (!user?.active || !resolveCaptureMembership(input.hbaUserId, input.organisationId)) {
    throw new UserDirectoryValidationError('An active user and organisation membership are required.');
  }
  if (firebaseIdentityMappingsRegistry.some((mapping) =>
    (mapping.firebaseUid === input.firebaseUid && mapping.hbaUserId !== input.hbaUserId)
    || (mapping.mappingStatus === 'ACTIVE'
      && (mapping.firebaseUid === input.firebaseUid || mapping.hbaUserId === input.hbaUserId)))) {
    throw new UserDirectoryValidationError('Firebase UID or HBA user already has an active mapping.');
  }
  const now = new Date().toISOString();
  const mapping: HbaFirebaseIdentityMapping = {
    ...input, mappingStatus: 'ACTIVE', verifiedAt: now, verifiedBy, updatedAt: now,
  };
  const job = makeCaptureProjectionJob(mapping);
  firebaseIdentityMappingsRegistry.push(mapping);
  captureProjectionJobs.push(job);
  try {
    persistUsersDirectory(true);
  } catch (error) {
    firebaseIdentityMappingsRegistry.pop();
    captureProjectionJobs.pop();
    throw error;
  }
  recordAuditEvent({
    action: 'user.update',
    actorUid: verifiedBy,
    actorName: ctx.identity.name,
    propertyId: 'ORG',
    targetId: input.hbaUserId,
    targetTitle: 'Firebase identity mapping',
    detail: `Approved Firebase UID ${input.firebaseUid} for organisation ${input.organisationId}.`,
  });
  return { ...mapping };
}

export function revokeFirebaseIdentityMapping(ctx: ResolvedSecurityContext, hbaUserId: string): HbaFirebaseIdentityMapping {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  const actor = assertCaptureMappingAdmin(ctx);
  const index = firebaseIdentityMappingsRegistry.findIndex((mapping) =>
    mapping.hbaUserId === hbaUserId && mapping.mappingStatus === 'ACTIVE'
  );
  if (index < 0) throw new UserDirectoryValidationError('Active Firebase identity mapping not found.');
  const previous = firebaseIdentityMappingsRegistry[index];
  const mapping: HbaFirebaseIdentityMapping = {
    ...previous, mappingStatus: 'REVOKED', updatedAt: new Date().toISOString(),
  };
  firebaseIdentityMappingsRegistry[index] = mapping;
  try {
    persistUsersDirectory(true);
  } catch (error) {
    firebaseIdentityMappingsRegistry[index] = previous;
    throw error;
  }
  recordAuditEvent({
    action: 'user.update',
    actorUid: actor,
    actorName: ctx.identity.name,
    propertyId: 'ORG',
    targetId: hbaUserId,
    targetTitle: 'Firebase identity mapping',
    detail: `Revoked Firebase UID ${mapping.firebaseUid} for organisation ${mapping.organisationId}.`,
  });
  return { ...mapping };
}

export function resolveFirebaseCaptureAccess(firebaseUid: string, projectId: string, organisationId: string) {
  assertFirebaseMappingsLoaded();
  const mapping = firebaseIdentityMappingsRegistry.find((entry) =>
    entry.mappingStatus === 'ACTIVE' && entry.firebaseUid === firebaseUid
    && entry.firebaseProjectId === projectId && entry.organisationId === organisationId
  );
  if (!mapping) return null;
  const user = usersRegistry.find((entry) => entry.id === mapping.hbaUserId && entry.active);
  const membership = resolveCaptureMembership(mapping.hbaUserId, organisationId);
  if (!user || !membership) return null;
  return {
    mapping: { ...mapping },
    membership: {
      ...membership,
      propertyIds: membership.propertyIds.filter((property) => user.assignedProperties.includes(property)),
      captureCapabilities: [...membership.captureCapabilities],
    },
  };
}

export function resolveCurrentFirebaseCaptureAccess(firebaseUid: string, projectId: string, requestedOrganisationId?: string) {
  assertCaptureFixtureDirectory();
  assertFirebaseMappingsLoaded();
  const persisted = JSON.parse(fs.readFileSync(USERS_FILE_PATH, 'utf8')) as Partial<PersistedUsersPayload>;
  if (JSON.stringify(persisted.users) !== JSON.stringify(usersRegistry)
    || JSON.stringify(persisted.organisationMemberships ?? []) !== JSON.stringify(organisationMembershipsRegistry)
    || JSON.stringify(persisted.firebaseIdentityMappings ?? []) !== JSON.stringify(firebaseIdentityMappingsRegistry)
    || JSON.stringify(persisted.captureOrganisations ?? []) !== JSON.stringify(captureOrganisationsRegistry)
    || JSON.stringify(persisted.captureProjectionJobs ?? []) !== JSON.stringify(captureProjectionJobs)) {
    throw new Error('The Capture directory changed outside this server; authorization is unavailable.');
  }
  const mapping = firebaseIdentityMappingsRegistry.find((entry) =>
    entry.mappingStatus === 'ACTIVE' && entry.firebaseUid === firebaseUid && entry.firebaseProjectId === projectId
  );
  if (!mapping || (requestedOrganisationId !== undefined && requestedOrganisationId !== mapping.organisationId)) return null;
  if (captureProjectionJobs.some((job) => job.firebaseUid === firebaseUid)) {
    throw new Error('Capture authorization is awaiting projection reconciliation.');
  }
  const access = resolveFirebaseCaptureAccess(firebaseUid, projectId, mapping.organisationId);
  if (!access) return null;
  const membership = access.membership;
  if (!Array.isArray(membership.propertyIds) || !Array.isArray(membership.captureCapabilities)
    || membership.propertyIds.some((id) => !VALID_PROPERTY_IDS.includes(id))
    || membership.captureCapabilities.some((capability) => capability !== 'capture.view' && capability !== 'capture.manage')
    || typeof membership.organisationWideCaptureAccess !== 'boolean'
    || !Number.isSafeInteger(membership.revision) || membership.revision < 1) {
    throw new Error('Invalid Capture membership in the trusted directory.');
  }
  return access;
}
