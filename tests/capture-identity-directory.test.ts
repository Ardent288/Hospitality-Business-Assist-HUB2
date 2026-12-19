import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ResolvedSecurityContext } from '../server/services/securityGate.ts';

vi.mock('../server/services/auditLogStore.ts', () => ({ recordAuditEvent: vi.fn() }));

const admin: ResolvedSecurityContext = {
  authorized: true,
  propertyAccessGranted: true,
  property: null,
  denialReason: null,
  identity: {
    id: 'fb:synthetic-admin',
    uid: 'synthetic-admin',
    role: 'admin',
    name: 'Synthetic administrator',
    profileTitle: 'Test',
    note: '',
    identityMode: 'Firebase Auth',
    assignedProperties: ['BSCP'],
    capabilities: [],
  },
};

let fixture: string;
let directory: typeof import('../server/services/userDirectoryStore.ts');

beforeAll(async () => {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-capture-directory-'));
  vi.stubEnv('HBA_CAPTURE_FIXTURE_DIR', fixture);
  vi.stubEnv('HBA_CAPTURE_ADMIN_MODE', 'emulator');
  vi.stubEnv('GCLOUD_PROJECT', 'demo-hba-capture');
  vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099');
  vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8187');
  directory = await import('../server/services/userDirectoryStore.ts');
});

afterAll(() => {
  vi.unstubAllEnvs();
  if (fixture) fs.rmSync(fixture, { recursive: true, force: true });
});

describe('trusted Capture identity mappings', () => {
  it('requires an active member, an administrator, and unique active mappings', async () => {
    const first = directory.addAuthorizedUser(admin, {
      email: 'first@example.test', role: 'viewer', assignedProperties: ['BSCP'],
    });
    const second = directory.addAuthorizedUser(admin, {
      email: 'second@example.test', role: 'viewer', assignedProperties: ['BSCP'],
    });
    const input = {
      hbaUserId: first.id,
      firebaseUid: 'synthetic-uid',
      firebaseProjectId: 'demo-hba-capture',
      organisationId: 'synthetic-org',
    };
    expect(() => directory.establishFirebaseIdentityMapping(admin, input)).toThrow('membership');
    expect(() => directory.upsertOrganisationMembership(admin, first.id, 'unknown-org', {
      membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: [],
      organisationWideCaptureAccess: false,
    })).toThrow('not provisioned');
    expect(() => directory.provisionCaptureOrganisation(admin, 'DEV-ORG')).toThrow('organisation');
    const viewer = { ...admin, identity: { ...admin.identity, role: 'viewer' as const, capabilities: ['settings.view' as const] } };
    expect(() => directory.provisionCaptureOrganisation(viewer, 'synthetic-org')).toThrow('administrator');
    directory.provisionCaptureOrganisation(admin, 'synthetic-org');
    expect(() => directory.provisionCaptureOrganisation(admin, 'synthetic-org')).toThrow('already exists');
    for (const user of [first, second]) {
      directory.upsertOrganisationMembership(admin, user.id, 'synthetic-org', {
        membershipStatus: 'ACTIVE',
        propertyIds: ['BSCP', 'DEMO-RMS'],
        captureCapabilities: ['capture.view'],
        organisationWideCaptureAccess: false,
      });
    }
    expect(() => directory.establishFirebaseIdentityMapping(viewer, input)).toThrow('administrator');
    directory.updateAuthorizedUser(admin, first.id, { active: false });
    expect(() => directory.establishFirebaseIdentityMapping(admin, input)).toThrow('active user');
    directory.updateAuthorizedUser(admin, first.id, { active: true });
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('synthetic disk failure'); });
    expect(() => directory.establishFirebaseIdentityMapping(admin, input)).toThrow('synthetic disk failure');
    expect(directory.listFirebaseIdentityMappings(admin)).toEqual([]);
    rename.mockRestore();
    const mapping = directory.establishFirebaseIdentityMapping(admin, input);
    expect(mapping.verifiedBy).toBe('synthetic-admin');
    expect(directory.resolveFirebaseCaptureAccess('synthetic-uid', 'demo-hba-capture', 'synthetic-org')
      ?.membership.propertyIds).toEqual(['BSCP']);
    expect(directory.resolveFirebaseCaptureAccess('synthetic-uid', 'demo-hba-capture', 'other-org')).toBeNull();
    expect(() => directory.establishFirebaseIdentityMapping(admin, { ...input, hbaUserId: second.id })).toThrow('already');
    expect(() => directory.establishFirebaseIdentityMapping(admin, { ...input, firebaseUid: 'another-uid' })).toThrow('already');
    directory.revokeFirebaseIdentityMapping(admin, first.id);
    expect(directory.resolveFirebaseCaptureAccess('synthetic-uid', 'demo-hba-capture', 'synthetic-org')).toBeNull();
    expect(() => directory.establishFirebaseIdentityMapping(admin, { ...input, hbaUserId: second.id })).toThrow('already');
    expect(directory.listFirebaseIdentityMappings(admin)[0].mappingStatus).toBe('REVOKED');
    expect(JSON.parse(fs.readFileSync(path.join(fixture, 'users-directory.json'), 'utf8'))
      .firebaseIdentityMappings[0].mappingStatus).toBe('REVOKED');
    const queued = directory.listCaptureProjectionJobs(first.id);
    expect(queued).toHaveLength(1);
    vi.resetModules();
    const reloaded = await import('../server/services/userDirectoryStore.ts');
    expect(reloaded.listCaptureProjectionJobs(first.id)).toEqual(queued);
  });

  it('does not overwrite a directory containing invalid mappings', async () => {
    const invalidFixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-capture-invalid-'));
    try {
      const file = path.join(invalidFixture, 'users-directory.json');
      const invalid = JSON.stringify({ users: [], firebaseIdentityMappings: 'invalid' });
      fs.writeFileSync(file, invalid);
      vi.stubEnv('HBA_CAPTURE_FIXTURE_DIR', invalidFixture);
      vi.resetModules();
      const store = await import('../server/services/userDirectoryStore.ts');
      expect(() => store.addAuthorizedUser(admin, { email: 'new@example.test', role: 'viewer' }))
        .toThrow('user directory changes are disabled');
      expect(fs.readFileSync(file, 'utf8')).toBe(invalid);
    } finally {
      fs.rmSync(invalidFixture, { recursive: true, force: true });
    }
  });
});
