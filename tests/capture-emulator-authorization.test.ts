import { afterEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as User | null, emulatorConfig: { host: '127.0.0.1' } },
}));
vi.mock('../src/firebase', () => ({
  auth: mocks.auth, captureEmulator: true, FIREBASE_PROJECT_ID: 'demo-hba-capture',
}));

import { getCaptureEmulatorAuthorization } from '../src/capture/captureEmulatorAuthorization';

const user = {
  uid: 'synthetic-user', emailVerified: true, isAnonymous: false,
  getIdToken: vi.fn(async () => 'synthetic-token'),
} as unknown as User;
const grant = {
  firebaseUid: 'synthetic-user', organisationId: 'synthetic-org',
  captureView: true, captureManage: true, propertyIds: ['BSCP'],
  organisationWideCaptureAccess: false, revision: 1,
};

afterEach(() => {
  mocks.auth.currentUser = null;
  vi.unstubAllGlobals();
});

describe('Capture emulator authorization', () => {
  it('accepts a current scoped server grant', async () => {
    mocks.auth.currentUser = user;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(grant), { status: 200 })));
    await expect(getCaptureEmulatorAuthorization(user, 'BSCP')).resolves.toEqual(grant);
  });

  it.each([
    { ...grant, firebaseUid: 'different-user' },
    { ...grant, organisationId: 'DEV-ORG' },
    { ...grant, captureView: false },
    { ...grant, propertyIds: ['DEMO-RMS'] },
    { ...grant, revision: 0 },
  ])('rejects invalid or out-of-scope grants', async (invalid) => {
    mocks.auth.currentUser = user;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(invalid), { status: 200 })));
    await expect(getCaptureEmulatorAuthorization(user, 'BSCP')).rejects.toThrow();
  });

  it('rejects an unavailable service and a changed identity', async () => {
    mocks.auth.currentUser = user;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(getCaptureEmulatorAuthorization(user, 'BSCP')).rejects.toThrow('503');
    mocks.auth.currentUser = null;
    await expect(getCaptureEmulatorAuthorization(user, 'BSCP')).rejects.toThrow('identity');
  });

  it('rejects a grant if the browser goes offline during verification', async () => {
    mocks.auth.currentUser = user;
    const navigator = { onLine: true };
    vi.stubGlobal('navigator', navigator);
    vi.stubGlobal('fetch', vi.fn(async () => {
      navigator.onLine = false;
      return new Response(JSON.stringify(grant), { status: 200 });
    }));
    await expect(getCaptureEmulatorAuthorization(user, 'BSCP')).rejects.toThrow();
  });
});
