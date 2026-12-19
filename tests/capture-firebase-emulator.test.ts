import { afterEach, describe, expect, it, vi } from 'vitest';

const firebase = vi.hoisted(() => ({
  initializeApp: vi.fn(() => ({})),
  initializeAuth: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  connectAuthEmulator: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  getDocFromServer: vi.fn(() => Promise.resolve({})),
}));

vi.mock('firebase/app', () => ({ initializeApp: firebase.initializeApp }));
vi.mock('firebase/auth', () => ({
  browserLocalPersistence: {}, browserPopupRedirectResolver: {}, browserSessionPersistence: {},
  indexedDBLocalPersistence: {}, initializeAuth: firebase.initializeAuth,
  connectAuthEmulator: firebase.connectAuthEmulator, getAuth: vi.fn(), setPersistence: vi.fn(),
  GoogleAuthProvider: class {
    addScope() {}
    setCustomParameters() {}
  },
}));
vi.mock('firebase/firestore', () => ({
  initializeFirestore: firebase.initializeFirestore, getFirestore: vi.fn(),
  connectFirestoreEmulator: firebase.connectFirestoreEmulator,
  getDocFromServer: firebase.getDocFromServer, doc: vi.fn(() => ({})),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.clearAllMocks();
});

describe('isolated Capture Firebase configuration', () => {
  it('initializes the demo project and emulator connections before any Firestore request', async () => {
    vi.stubEnv('VITE_HBA_CAPTURE_EMULATOR', 'true');
    const config = await import('../src/firebase');
    expect(config.FIREBASE_PROJECT_ID).toBe('demo-hba-capture');
    expect(firebase.initializeApp).toHaveBeenCalledWith({ projectId: 'demo-hba-capture', apiKey: 'synthetic-key' });
    expect(firebase.connectAuthEmulator).toHaveBeenCalledWith(expect.anything(), 'http://127.0.0.1:9099', expect.anything());
    expect(firebase.connectFirestoreEmulator).toHaveBeenCalledWith(expect.anything(), '127.0.0.1', 8187);
    expect(firebase.connectFirestoreEmulator.mock.invocationCallOrder[0])
      .toBeLessThan(firebase.getDocFromServer.mock.invocationCallOrder[0]);
  });

  it('rejects emulator mode on non-loopback hosts before initializing Firebase', async () => {
    vi.stubEnv('VITE_HBA_CAPTURE_EMULATOR', 'true');
    vi.stubGlobal('window', { location: { hostname: 'example.test' } });
    await expect(import('../src/firebase')).rejects.toThrow('local development server');
    expect(firebase.initializeApp).not.toHaveBeenCalled();
  });
});
