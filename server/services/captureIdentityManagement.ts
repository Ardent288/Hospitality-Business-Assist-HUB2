import type { ResolvedSecurityContext } from './securityGate.ts';
import type { Express } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import {
  establishFirebaseIdentityMapping,
  findActiveFirebaseIdentityMapping,
  listFirebaseIdentityMappings,
  resolveFirebaseCaptureAccess,
  resolveCurrentFirebaseCaptureAccess,
  revokeFirebaseIdentityMapping,
  UserDirectoryForbiddenError,
  UserDirectoryValidationError,
  enqueueCaptureProjection,
  listCaptureProjectionJobs,
  updateCaptureProjectionJob,
  type CaptureProjectionJob,
} from './userDirectoryStore.ts';
import {
  verifyCaptureFirebaseAccount,
  verifyCaptureFirebaseToken,
  readCaptureAuthorizationProjection,
  CaptureInvalidIdentityError,
  writeCaptureAuthorization,
} from './captureFirebaseAdmin.ts';

export class CaptureAuthenticationError extends Error {}

export async function getCaptureAuthorization(token: string, organisationId?: string) {
  let identity: Awaited<ReturnType<typeof verifyCaptureFirebaseToken>>;
  try {
    identity = await verifyCaptureFirebaseToken(token);
  } catch (error) {
    if (error instanceof CaptureInvalidIdentityError ||
      (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        && ['auth/argument-error', 'auth/invalid-argument', 'auth/id-token-expired', 'auth/id-token-revoked',
          'auth/invalid-id-token', 'auth/user-disabled', 'auth/user-not-found'].includes(error.code))) {
      throw new CaptureAuthenticationError('Invalid Firebase authentication.');
    }
    throw error;
  }
  const access = resolveCurrentFirebaseCaptureAccess(identity.uid, identity.projectId, organisationId);
  if (!access || access.membership.captureCapabilities.length === 0) return null;
  const projection = await readCaptureAuthorizationProjection(identity.uid);
  const current = resolveCurrentFirebaseCaptureAccess(identity.uid, identity.projectId, organisationId);
  if (!current || JSON.stringify(current) !== JSON.stringify(access)) {
    throw new Error('Capture authorization changed during verification.');
  }
  const membership = access.membership;
  const capabilities = membership.captureCapabilities;
  if (!projection || projection.uid !== identity.uid || projection.firebaseUid !== identity.uid
    || projection.hbaUserId !== access.mapping.hbaUserId || projection.organisationId !== membership.organisationId
    || projection.active !== true || projection.schemaVersion !== 1
    || projection.captureView !== capabilities.includes('capture.view')
    || projection.captureManage !== capabilities.includes('capture.manage')
    || JSON.stringify(projection.capabilities) !== JSON.stringify(capabilities)
    || JSON.stringify(projection.propertyIds) !== JSON.stringify(membership.propertyIds)
    || JSON.stringify(projection.assignedProperties) !== JSON.stringify(membership.propertyIds)
    || projection.organisationWideCaptureAccess !== membership.organisationWideCaptureAccess
    || !Number.isSafeInteger(projection.revision) || projection.revision < 1
    || !(projection.updatedAt instanceof Timestamp) || typeof projection.updatedBy !== 'string'
    || !(projection.validUntil instanceof Timestamp) || projection.validUntil.toMillis() <= Date.now()) {
    throw new Error('The Capture authorization projection is unavailable or inconsistent.');
  }
  return {
    firebaseUid: identity.uid,
    organisationId: membership.organisationId,
    captureView: capabilities.includes('capture.view'),
    captureManage: capabilities.includes('capture.manage'),
    propertyIds: [...membership.propertyIds],
    organisationWideCaptureAccess: membership.organisationWideCaptureAccess,
    revision: projection.revision,
  };
}

export function registerCaptureAuthorizationEndpoint(app: Express): void {
  app.get('/api/capture/authorization', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const header = req.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Firebase authentication is required.' });
      return;
    }
    if (req.query.organisationId !== undefined &&
      (typeof req.query.organisationId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(req.query.organisationId))) {
      res.status(403).json({ error: 'Capture access denied.' });
      return;
    }
    try {
      const organisationId = typeof req.query.organisationId === 'string' ? req.query.organisationId : undefined;
      const access = await getCaptureAuthorization(token, organisationId);
      if (!access) {
        res.status(403).json({ error: 'Capture access denied.' });
        return;
      }
      res.json(access);
    } catch (error) {
      if (error instanceof CaptureAuthenticationError) {
        res.status(401).json({ error: 'Invalid Firebase authentication.' });
        return;
      }
      console.error('[CaptureAuthorization] Trusted authorization unavailable:', error instanceof Error ? error.message : error);
      res.status(503).json({ error: 'Trusted Capture authorization is unavailable.' });
    }
  });
}

let pendingMutation: Promise<void> = Promise.resolve();

async function exclusively<T>(action: () => Promise<T>): Promise<T> {
  const previous = pendingMutation;
  let release: () => void = () => {};
  pendingMutation = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await action();
  } finally {
    release();
  }
}

function recordProjectionFailure(job: CaptureProjectionJob, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  try {
    updateCaptureProjectionJob(job.id, message);
  } catch (recordError) {
    throw new Error('Capture projection failed and its failure could not be recorded.', { cause: recordError });
  }
}

async function reconcileJob(job: CaptureProjectionJob, actor: string): Promise<void> {
  try {
    await writeCaptureAuthorization(job.firebaseUid, job.organisationId, actor, true, `${job.id}-revoke`);
    const access = resolveFirebaseCaptureAccess(job.firebaseUid, 'demo-hba-capture', job.organisationId);
    if (access) {
      await writeCaptureAuthorization(job.firebaseUid, job.organisationId, actor, false, `${job.id}-grant`);
    }
    updateCaptureProjectionJob(job.id, null);
  } catch (error) {
    recordProjectionFailure(job, error);
    throw error;
  }
}

async function verifyAdministrator(ctx: ResolvedSecurityContext, token: string): Promise<string> {
  if (!ctx.authorized || ctx.identity.role !== 'admin'
    || ctx.identity.identityMode !== 'Firebase Auth' || !ctx.identity.uid) {
    throw new UserDirectoryForbiddenError('A verified administrator is required.');
  }
  let verified: Awaited<ReturnType<typeof verifyCaptureFirebaseToken>>;
  try {
    verified = await verifyCaptureFirebaseToken(token);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      && ['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked',
        'auth/invalid-id-token', 'auth/user-disabled', 'auth/user-not-found'].includes(error.code)) {
      throw new UserDirectoryForbiddenError('The Firebase administrator token is invalid or revoked.');
    }
    throw error;
  }
  if (verified.uid !== ctx.identity.uid) {
    throw new UserDirectoryForbiddenError('The Firebase identity does not match the administrator session.');
  }
  return verified.uid;
}

export async function listCaptureMappings(ctx: ResolvedSecurityContext, token: string) {
  await verifyAdministrator(ctx, token);
  return listFirebaseIdentityMappings(ctx);
}

export async function listPendingCaptureProjections(ctx: ResolvedSecurityContext, token: string, hbaUserId: string) {
  await verifyAdministrator(ctx, token);
  return listCaptureProjectionJobs(hbaUserId);
}

export async function approveCaptureMapping(
  ctx: ResolvedSecurityContext,
  token: string,
  hbaUserId: string,
  firebaseUid: string,
  organisationId: string,
  bindingConfirmed: boolean
) {
  return exclusively(async () => {
    const actor = await verifyAdministrator(ctx, token);
    if (!bindingConfirmed) {
      throw new UserDirectoryValidationError('An administrator must confirm the Firebase UID belongs to this HBA user.');
    }
    await verifyCaptureFirebaseAccount(firebaseUid);
    const mapping = establishFirebaseIdentityMapping(ctx, {
      hbaUserId, firebaseUid, firebaseProjectId: 'demo-hba-capture', organisationId,
    });
    const jobs = listCaptureProjectionJobs(hbaUserId);
    const job = jobs[jobs.length - 1];
    if (!job) throw new Error('Capture projection job was not persisted.');
    try {
      await reconcileJob(job, actor);
    } catch (error) {
      throw new Error('Mapping saved, but the projection update could not be confirmed; retry the projection.', { cause: error });
    }
    return mapping;
  });
}

export async function revokeCaptureMapping(ctx: ResolvedSecurityContext, token: string, hbaUserId: string) {
  return exclusively(async () => {
    const actor = await verifyAdministrator(ctx, token);
    const mapping = findActiveFirebaseIdentityMapping(hbaUserId);
    if (!mapping) throw new UserDirectoryValidationError('Active Firebase identity mapping not found.');
    const job = enqueueCaptureProjection(mapping);
    try {
      await writeCaptureAuthorization(mapping.firebaseUid, mapping.organisationId, actor, true, `${job.id}-revoke`);
      const result = revokeFirebaseIdentityMapping(ctx, hbaUserId);
      updateCaptureProjectionJob(job.id, null);
      return result;
    } catch (error) {
      recordProjectionFailure(job, error);
      throw error;
    }
  });
}

export async function retryCaptureProjection(ctx: ResolvedSecurityContext, token: string, hbaUserId: string) {
  return exclusively(async () => {
    const actor = await verifyAdministrator(ctx, token);
    let jobs = listCaptureProjectionJobs(hbaUserId);
    if (jobs.length === 0) {
      const mapping = findActiveFirebaseIdentityMapping(hbaUserId);
      if (!mapping) throw new UserDirectoryValidationError('Active Firebase identity mapping not found.');
      jobs = [enqueueCaptureProjection(mapping)];
    }
    for (const job of jobs) await reconcileJob(job, actor);
  });
}

export async function changeMappedUser<T>(
  ctx: ResolvedSecurityContext,
  hbaUserId: string,
  mutate: (projectionRevoked: boolean) => T
): Promise<T> {
  if (!ctx.authorized || (ctx.identity.role !== 'admin' && !ctx.identity.capabilities.includes('settings.view'))) {
    throw new UserDirectoryForbiddenError();
  }
  return exclusively(async () => {
    const mapping = findActiveFirebaseIdentityMapping(hbaUserId);
    const actor = ctx.identity.uid ?? ctx.identity.id;
    if (!mapping) return mutate(false);
    const job = enqueueCaptureProjection(mapping);
    let changed = false;
    try {
      await writeCaptureAuthorization(mapping.firebaseUid, mapping.organisationId, actor, true, `${job.id}-revoke`);
      const result = mutate(true);
      changed = true;
      if (resolveFirebaseCaptureAccess(mapping.firebaseUid, mapping.firebaseProjectId, mapping.organisationId)) {
        await writeCaptureAuthorization(mapping.firebaseUid, mapping.organisationId, actor, false, `${job.id}-grant`);
      }
      updateCaptureProjectionJob(job.id, null);
      return result;
    } catch (error) {
      recordProjectionFailure(job, error);
      if (changed) {
        throw new Error('User change saved, but the Capture projection update could not be confirmed; retry the projection.', { cause: error });
      }
      throw error;
    }
  });
}
