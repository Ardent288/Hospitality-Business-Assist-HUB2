import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthorizedUserRecord,
  HbaCapability,
  HbaUserRole,
  PropertyId,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import type { ResolvedSecurityContext } from './securityGate.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_FILE_PATH = path.join(DATA_DIR, 'users-directory.json');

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

function persistUsersDirectory(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload: PersistedUsersPayload = {
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      users: usersRegistry,
    };
    const tmp = `${USERS_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmp, USERS_FILE_PATH);
  } catch (err) {
    console.error('[UserDirectoryStore] Persist failed:', err instanceof Error ? err.message : err);
  }
}

persistUsersDirectory();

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
  patch: UpdateUserInput
): AuthorizedUserRecord {
  assertAdmin(ctx);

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
  persistUsersDirectory();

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
  userId: string
): { deletedId: string; email: string } {
  assertAdmin(ctx);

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

  usersRegistry.splice(idx, 1);
  persistUsersDirectory();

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
