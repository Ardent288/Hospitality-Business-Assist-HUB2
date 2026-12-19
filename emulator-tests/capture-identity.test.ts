import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getApps as getAdminApps, initializeApp as initializeAdminApp, deleteApp as deleteAdminApp, type App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import type { ResolvedSecurityContext } from '../server/services/securityGate.ts';

vi.mock('../server/services/auditLogStore.ts', () => ({ recordAuditEvent: vi.fn() }));

const PROJECT = 'demo-hba-capture';
const UID = 'synthetic-mapped-user';
const ADMIN_UID = 'synthetic-administrator';
const EMAIL = 'capture-fixture@example.test';
const ADMIN_EMAIL = 'capture-admin-fixture@example.test';
const PASSWORD = 'synthetic-password-123';
const ORG = 'synthetic-org';
const adminContext: ResolvedSecurityContext = {
  authorized: true,
  propertyAccessGranted: true,
  property: null,
  denialReason: null,
  identity: {
    id: 'fb:synthetic-administrator',
    uid: 'synthetic-administrator',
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
let adminApp: AdminApp;
let clientApp: FirebaseApp;
let adminClientApp: FirebaseApp;
let environment: RulesTestEnvironment;
let directory: typeof import('../server/services/userDirectoryStore.ts');
let captureAdmin: typeof import('../server/services/captureFirebaseAdmin.ts');
let management: typeof import('../server/services/captureIdentityManagement.ts');

beforeAll(async () => {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099'
    || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187') {
    throw new Error('Tests require the isolated demo Auth and Firestore emulators.');
  }
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-capture-emulator-'));
  vi.stubEnv('HBA_CAPTURE_FIXTURE_DIR', fixture);
  vi.stubEnv('HBA_CAPTURE_ADMIN_MODE', 'emulator');
  vi.stubEnv('GCLOUD_PROJECT', PROJECT);
  directory = await import('../server/services/userDirectoryStore.ts');
  captureAdmin = await import('../server/services/captureFirebaseAdmin.ts');
  management = await import('../server/services/captureIdentityManagement.ts');
  environment = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host: '127.0.0.1', port: 8187, rules: fs.readFileSync('security/capture.firestore.rules', 'utf8') },
  });
  await environment.clearFirestore();
  adminApp = initializeAdminApp({ projectId: PROJECT }, 'identity-test-admin');
  await getAdminAuth(adminApp).createUser({ uid: UID, email: EMAIL, password: PASSWORD, emailVerified: true });
  await getAdminAuth(adminApp).createUser({ uid: ADMIN_UID, email: ADMIN_EMAIL, password: PASSWORD, emailVerified: true });
  clientApp = initializeApp({ projectId: PROJECT, apiKey: 'synthetic-key' }, 'identity-test-client');
  connectAuthEmulator(getAuth(clientApp), 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(getFirestore(clientApp), '127.0.0.1', 8187);
  adminClientApp = initializeApp({ projectId: PROJECT, apiKey: 'synthetic-key' }, 'identity-test-admin-client');
  connectAuthEmulator(getAuth(adminClientApp), 'http://127.0.0.1:9099', { disableWarnings: true });
});

afterAll(async () => {
  if (adminApp) {
    await getAdminAuth(adminApp).deleteUser(UID);
    await getAdminAuth(adminApp).deleteUser(ADMIN_UID);
    await deleteAdminApp(adminApp);
  }
  if (clientApp) await deleteApp(clientApp);
  if (adminClientApp) await deleteApp(adminClientApp);
  if (environment) await environment.cleanup();
  vi.unstubAllEnvs();
  if (fixture) fs.rmSync(fixture, { recursive: true, force: true });
});

describe('Firebase Admin Capture integration', () => {
  it('verifies a real emulator token and publishes and revokes an explicit directory grant', async () => {
    const user = await signInWithEmailAndPassword(getAuth(clientApp), EMAIL, PASSWORD);
    const token = await user.user.getIdToken();
    const administrator = await signInWithEmailAndPassword(getAuth(adminClientApp), ADMIN_EMAIL, PASSWORD);
    const adminToken = await administrator.user.getIdToken();
    expect(await captureAdmin.verifyCaptureFirebaseToken(token)).toEqual({ uid: UID, projectId: PROJECT });
    directory.addAuthorizedUser(adminContext, { email: ADMIN_EMAIL, role: 'admin' });
    const verifier = await import('../server/services/firebaseTokenVerifier.ts');
    const adminIdentity = await verifier.verifyFirebaseIdToken(adminToken);
    expect(adminIdentity?.uid).toBe(ADMIN_UID);
    if (!adminIdentity) throw new Error('Synthetic administrator token was rejected.');
    expect(verifier.buildVerifiedFirebaseIdentity(adminIdentity).role).toBe('admin');
    await expect(captureAdmin.verifyCaptureFirebaseToken('invalid')).rejects.toThrow();
    const tokenParts = token.split('.');
    const claims = JSON.parse(Buffer.from(tokenParts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const wrongProjectToken = `${tokenParts[0]}.${Buffer.from(JSON.stringify({ ...claims, aud: 'demo-other-project' })).toString('base64url')}.${tokenParts[2]}`;
    await expect(captureAdmin.verifyCaptureFirebaseToken(wrongProjectToken)).rejects.toThrow();
    await captureAdmin.verifyCaptureFirebaseAccount(UID);
    await expect(captureAdmin.verifyCaptureFirebaseAccount('unknown-user')).rejects.toThrow();

    const member = directory.addAuthorizedUser(adminContext, {
      email: EMAIL, role: 'viewer', assignedProperties: ['BSCP'],
    });
    directory.provisionCaptureOrganisation(adminContext, ORG);
    directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
      membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view'],
      organisationWideCaptureAccess: false,
    });
    const record = getAdminFirestore(adminApp).doc(`organisations/${ORG}/captures/fixture`);
    await record.set({ propertyId: 'BSCP' });
    const clientRecord = doc(getFirestore(clientApp), `organisations/${ORG}/captures/fixture`);
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await expect(management.approveCaptureMapping(adminContext, token, member.id, UID, ORG, true)).rejects.toThrow('match');
    await expect(management.approveCaptureMapping(adminContext, adminToken, member.id, UID, ORG, false)).rejects.toThrow('confirm');
    await management.approveCaptureMapping(adminContext, adminToken, member.id, UID, ORG, true);
    expect((await getDoc(clientRecord)).exists()).toBe(true);
    const grant = await getAdminFirestore(adminApp).doc(`captureAuthorization/${UID}`).get();
    expect(grant.get('hbaUserId')).toBe(member.id);
    expect(grant.get('captureView')).toBe(true);
    await captureAdmin.writeCaptureAuthorization(UID, ORG, ADMIN_UID, false, 'synthetic-idempotent-operation');
    const revision = (await getAdminFirestore(adminApp).doc(`captureAuthorization/${UID}`).get()).get('revision');
    await captureAdmin.writeCaptureAuthorization(UID, ORG, ADMIN_UID, false, 'synthetic-idempotent-operation');
    expect((await getAdminFirestore(adminApp).doc(`captureAuthorization/${UID}`).get()).get('revision')).toBe(revision);
    await expect(setDoc(doc(getFirestore(clientApp), `captureAuthorization/${UID}`), { active: true })).rejects.toThrow();

    const otherProperty = getAdminFirestore(adminApp).doc(`organisations/${ORG}/captures/other-property`);
    await otherProperty.set({ propertyId: 'DEMO-RMS' });
    await expect(getDoc(doc(getFirestore(clientApp), otherProperty.path))).rejects.toThrow();
    const otherOrg = getAdminFirestore(adminApp).doc('organisations/other-org/captures/fixture');
    await otherOrg.set({ propertyId: 'BSCP' });
    await expect(getDoc(doc(getFirestore(clientApp), otherOrg.path))).rejects.toThrow();

    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:1');
    await expect(management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.updateAuthorizedUser(adminContext, member.id, { active: false }, revoked)
    )).rejects.toThrow(/restricted|isolated/);
    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8187');
    expect(directory.resolveFirebaseCaptureAccess(UID, PROJECT, ORG)).not.toBeNull();
    expect((await getDoc(clientRecord)).exists()).toBe(true);

    const captureApp = getAdminApps().find((app) => app.name === 'hba-capture-emulator');
    if (!captureApp) throw new Error('Capture emulator Admin app was not initialized.');
    const failingWrite = vi.spyOn(getAdminFirestore(captureApp), 'runTransaction')
      .mockRejectedValue(new Error('Synthetic projection write failure'));
    try {
      await expect(management.changeMappedUser(adminContext, member.id, (revoked) =>
        directory.updateAuthorizedUser(adminContext, member.id, { active: false }, revoked)
      )).rejects.toThrow('Unable to update');
      expect(directory.resolveFirebaseCaptureAccess(UID, PROJECT, ORG)).not.toBeNull();
      const pending = directory.listCaptureProjectionJobs(member.id);
      expect(pending).toHaveLength(1);
      expect(pending[0].attempts).toBe(1);
      const disk = JSON.parse(fs.readFileSync(path.join(fixture, 'users-directory.json'), 'utf8'));
      expect(disk.captureProjectionJobs[0].id).toBe(pending[0].id);
    } finally {
      failingWrite.mockRestore();
    }
    await management.retryCaptureProjection(adminContext, adminToken, member.id);
    expect(directory.listCaptureProjectionJobs(member.id)).toHaveLength(0);
    expect((await getDoc(clientRecord)).exists()).toBe(true);

    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.updateAuthorizedUser(adminContext, member.id, { assignedProperties: ['DEMO-RMS'] }, revoked)
    );
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.updateAuthorizedUser(adminContext, member.id, { assignedProperties: ['BSCP'] }, revoked)
    );

    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: [],
        organisationWideCaptureAccess: false,
      }, revoked)
    );
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view'],
        organisationWideCaptureAccess: false,
      }, revoked)
    );
    expect((await getDoc(clientRecord)).exists()).toBe(true);

    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view', 'capture.manage'],
        organisationWideCaptureAccess: true,
      }, revoked)
    );
    const orgwide = getAdminFirestore(adminApp).doc(`organisations/${ORG}/captures/orgwide`);
    await orgwide.set({ propertyId: null });
    const clientOrgwide = doc(getFirestore(clientApp), orgwide.path);
    expect((await getDoc(clientOrgwide)).exists()).toBe(true);
    const created = doc(getFirestore(clientApp), `organisations/${ORG}/captures/managed`);
    await setDoc(created, {
      recordId: 'managed', organisationId: ORG, propertyId: 'BSCP', recordType: 'GENERAL_NOTE',
      title: 'Synthetic record', timestamp: '2026-01-01T00:00:00.000Z', media: [], tags: [],
      relatedEntities: [], collectionMethod: 'MANUAL', verificationStatus: 'DRAFT',
      coordinateReferenceSystem: 'EPSG:4326', captureMetadata: {}, schemaVersion: '1.0',
      createdBy: UID, updatedBy: UID, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), revision: 1,
    });
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view'],
        organisationWideCaptureAccess: false,
      }, revoked)
    );
    await expect(getDoc(clientOrgwide)).rejects.toThrow();
    await expect(updateDoc(created, { title: 'Denied', revision: 2, updatedBy: UID, updatedAt: serverTimestamp() }))
      .rejects.toThrow();
    expect((await getDoc(created)).exists()).toBe(true);
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'INACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view'],
        organisationWideCaptureAccess: false,
      }, revoked)
    );
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.upsertOrganisationMembership(adminContext, member.id, ORG, {
        membershipStatus: 'ACTIVE', propertyIds: ['BSCP'], captureCapabilities: ['capture.view'],
        organisationWideCaptureAccess: false,
      }, revoked)
    );

    await expect(() => directory.updateAuthorizedUser(adminContext, member.id, { active: false })).toThrow('projection');
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.updateAuthorizedUser(adminContext, member.id, { active: false }, revoked)
    );
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await management.changeMappedUser(adminContext, member.id, (revoked) =>
      directory.updateAuthorizedUser(adminContext, member.id, { active: true }, revoked)
    );
    expect((await getDoc(clientRecord)).exists()).toBe(true);

    await management.revokeCaptureMapping(adminContext, adminToken, member.id);
    await expect(getDoc(clientRecord)).rejects.toThrow();
    await expect(captureAdmin.writeCaptureAuthorization(UID, ORG, 'synthetic-administrator')).rejects.toThrow('membership');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await getAdminAuth(adminApp).revokeRefreshTokens(UID);
    await expect(captureAdmin.verifyCaptureFirebaseToken(token)).rejects.toThrow();
  });

  it('refuses projection writes outside the isolated demo configuration', async () => {
    vi.stubEnv('GCLOUD_PROJECT', 'not-the-demo-project');
    await expect(captureAdmin.writeCaptureAuthorization(UID, ORG, 'synthetic-administrator', true)).rejects.toThrow('restricted');
    vi.stubEnv('GCLOUD_PROJECT', PROJECT);
  });
});
