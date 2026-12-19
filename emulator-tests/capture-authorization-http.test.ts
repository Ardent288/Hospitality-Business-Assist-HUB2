import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { deleteApp as deleteClientApp, initializeApp as initializeClientApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';

vi.mock('../server/services/auditLogStore.ts', () => ({ recordAuditEvent: vi.fn() }));

const projectId = 'demo-hba-capture';
const organisationId = 'synthetic-http-org';
const password = 'synthetic-http-password';
const now = '2026-01-01T00:00:00.000Z';
const suffix = randomUUID();
const cases = ['valid', 'unknown', 'inactive', 'no-membership', 'no-capability'] as const;
type TestCase = typeof cases[number];
const uid = (item: TestCase) => `http-${item}-${suffix}`;
const email = (item: TestCase) => `http-${item}-${suffix}@example.test`;
const tokens = new Map<TestCase, string>();
let fixture = '';
let app: App;
let client: FirebaseApp;
let server: ChildProcess;
let baseUrl = '';
let serverOutput = '';

async function request(token?: string, organisation?: string) {
  const url = new URL('/api/capture/authorization', baseUrl);
  if (organisation !== undefined) url.searchParams.set('organisationId', organisation);
  return fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
}

beforeAll(async () => {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099'
    || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187') {
    throw new Error('Tests require the isolated demo Auth and Firestore emulators.');
  }
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hba-capture-http-'));
  const users = cases.filter((item) => item !== 'unknown').map((item) => ({
    id: `user-${item}`, email: email(item), displayName: `Synthetic ${item}`, role: 'viewer',
    assignedProperties: ['BSCP'], capabilities: ['dashboard.view'], active: item !== 'inactive',
    isPrimaryAdmin: false, createdAt: now, updatedAt: now,
  }));
  const memberships = cases.filter((item) => item !== 'unknown' && item !== 'no-membership').map((item) => ({
    userId: `user-${item}`, organisationId, membershipStatus: 'ACTIVE',
    propertyIds: ['BSCP', 'DEMO-RMS'],
    captureCapabilities: item === 'no-capability' ? [] : ['capture.view', 'capture.manage'],
    organisationWideCaptureAccess: false, revision: 1, updatedAt: now, updatedBy: 'synthetic-admin',
  }));
  const mappings = cases.filter((item) => item !== 'unknown').map((item) => ({
    hbaUserId: `user-${item}`, firebaseUid: uid(item), firebaseProjectId: projectId, organisationId,
    mappingStatus: 'ACTIVE', verifiedAt: now, verifiedBy: 'synthetic-admin', updatedAt: now,
  }));
  fs.writeFileSync(path.join(fixture, 'users-directory.json'), JSON.stringify({
    schemaVersion: 1, savedAt: now, users, organisationMemberships: memberships,
    firebaseIdentityMappings: mappings,
    captureOrganisations: [{ organisationId, createdAt: now, createdBy: 'synthetic-admin' }],
    captureProjectionJobs: [],
  }));
  vi.stubEnv('HBA_CAPTURE_FIXTURE_DIR', fixture);
  vi.stubEnv('HBA_CAPTURE_ADMIN_MODE', 'emulator');
  vi.stubEnv('GCLOUD_PROJECT', projectId);
  app = initializeApp({ projectId }, `http-admin-${suffix}`);
  client = initializeClientApp({ projectId, apiKey: 'synthetic-key' }, `http-client-${suffix}`);
  connectAuthEmulator(getAuth(client), 'http://127.0.0.1:9099', { disableWarnings: true });
  for (const item of cases) {
    await getAdminAuth(app).createUser({ uid: uid(item), email: email(item), password, emailVerified: true });
    const signedIn = await signInWithEmailAndPassword(getAuth(client), email(item), password);
    tokens.set(item, await signedIn.user.getIdToken());
  }
  await getFirestore(app).collection('captureAuthorization').doc(uid('valid')).set({
    uid: uid('valid'), firebaseUid: uid('valid'), hbaUserId: 'user-valid', organisationId, active: true,
    captureView: true, captureManage: true, capabilities: ['capture.view', 'capture.manage'],
    propertyIds: ['BSCP'], assignedProperties: ['BSCP'], organisationWideCaptureAccess: false,
    revision: 7, schemaVersion: 1, updatedAt: Timestamp.now(), updatedBy: 'synthetic-admin',
    validUntil: Timestamp.fromMillis(Date.now() + 300_000),
  });
  const port = await new Promise<number>((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address();
      if (!address || typeof address === 'string') return reject(new Error('No available test port.'));
      socket.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
  baseUrl = `http://127.0.0.1:${port}`;
  const tsxLoader = pathToFileURL(path.resolve('node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  server = spawn(process.execPath, ['--import', tsxLoader, path.resolve('server.ts')], {
    cwd: fixture,
    env: {
      PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: process.env.TEMP,
      TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME,
      NODE_ENV: 'test', PORT: String(port), HBA_CAPTURE_FIXTURE_DIR: fixture,
      HBA_CAPTURE_ADMIN_MODE: 'emulator', GCLOUD_PROJECT: projectId,
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8187',
      VITE_HBA_CAPTURE_EMULATOR: 'true', DISABLE_HMR: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (data: Buffer) => { serverOutput += data.toString(); });
  server.stderr?.on('data', (data: Buffer) => { serverOutput += data.toString(); });
  for (let attempt = 0; attempt < 160; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test application exited: ${serverOutput}`);
    try {
      if ((await request()).status === 401) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`Test application did not start: ${serverOutput}`);
}, 120_000);

afterAll(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise<void>((resolve) => server.once('exit', () => resolve()));
  }
  if (app) {
    await getFirestore(app).collection('captureAuthorization').doc(uid('valid')).delete();
    for (const item of cases) await getAdminAuth(app).deleteUser(uid(item));
    await deleteApp(app);
  }
  if (client) await deleteClientApp(client);
  const captureApp = getApps().find((item) => item.name === 'hba-capture-emulator');
  if (captureApp) await deleteApp(captureApp);
  vi.unstubAllEnvs();
  if (fixture) fs.rmSync(fixture, { recursive: true, force: true });
});

describe('Capture authorization HTTP endpoint', () => {
  it('serves the real application in isolated emulator mode', async () => {
    const response = await fetch(baseUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const module = await fetch(new URL('/src/firebase.ts', baseUrl));
    expect(await module.text()).toContain('"VITE_HBA_CAPTURE_EMULATOR": "true"');
  }, 30_000);

  it('returns verified, explicitly granted scope and revision', async () => {
    const response = await request(tokens.get('valid'), organisationId);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      firebaseUid: uid('valid'), organisationId, captureView: true, captureManage: true,
      propertyIds: ['BSCP'], organisationWideCaptureAccess: false, revision: 7,
    });
  });

  it('returns 401 for missing and invalid tokens', async () => {
    expect((await request()).status).toBe(401);
    expect((await request('not-a-firebase-token')).status).toBe(401);
  });

  it('rejects a token when the Firebase account becomes unverified or disabled', async () => {
    try {
      await getAdminAuth(app).updateUser(uid('valid'), { emailVerified: false });
      expect((await request(tokens.get('valid'), organisationId)).status).toBe(401);
      await getAdminAuth(app).updateUser(uid('valid'), { emailVerified: true, disabled: true });
      expect((await request(tokens.get('valid'), organisationId)).status).toBe(401);
    } finally {
      await getAdminAuth(app).updateUser(uid('valid'), { emailVerified: true, disabled: false });
    }
  });

  it.each(['unknown', 'inactive', 'no-membership', 'no-capability'] as const)(
    'returns 403 for %s users', async (item) => {
      expect((await request(tokens.get(item), organisationId)).status).toBe(403);
    }
  );

  it('denies access to another organisation', async () => {
    expect((await request(tokens.get('valid'), 'different-org')).status).toBe(403);
  });

  it('returns 503 when the trusted projection or current directory is unavailable', async () => {
    const ref = getFirestore(app).collection('captureAuthorization').doc(uid('valid'));
    const snapshot = await ref.get();
    await ref.delete();
    expect((await request(tokens.get('valid'), organisationId)).status).toBe(503);
    await ref.set(snapshot.data()!);
    await ref.update({ propertyIds: ['BSCP', 'DEMO-RMS'] });
    expect((await request(tokens.get('valid'), organisationId)).status).toBe(503);
    await ref.set(snapshot.data()!);
    const file = path.join(fixture, 'users-directory.json');
    const content = fs.readFileSync(file, 'utf8');
    try {
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(content), users: [] }));
      expect((await request(tokens.get('valid'), organisationId)).status).toBe(503);
    } finally {
      fs.writeFileSync(file, content);
    }
    expect((await request(tokens.get('valid'), organisationId)).status).toBe(200);
  });
});
