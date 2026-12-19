import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  connectFirestoreEmulator,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};

export const captureEmulator = import.meta.env.VITE_HBA_CAPTURE_EMULATOR === 'true';
if (captureEmulator && (!import.meta.env.DEV ||
  (typeof window !== 'undefined' && !['127.0.0.1', 'localhost'].includes(window.location.hostname)))) {
  throw new Error('Capture emulator mode requires a local development server.');
}
const activeFirebaseConfig = captureEmulator
  ? { projectId: 'demo-hba-capture', apiKey: 'synthetic-key' }
  : firebaseConfig;
const app = initializeApp(activeFirebaseConfig);

function createFirestoreInstance(): Firestore {
  const dbId = captureEmulator ? undefined : typedFirebaseConfig.firestoreDatabaseId;
  try {
    return dbId
      ? initializeFirestore(app, { experimentalForceLongPolling: true }, dbId)
      : initializeFirestore(app, { experimentalForceLongPolling: true });
  } catch {
    return dbId ? getFirestore(app, dbId) : getFirestore(app);
  }
}

function createAuthInstance(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [
        browserLocalPersistence,
        indexedDBLocalPersistence,
        browserSessionPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    const fallbackAuth = getAuth(app);
    void setPersistence(fallbackAuth, browserLocalPersistence).catch(() => {
      // Fallback to default SDK persistence if localStorage is blocked
    });
    return fallbackAuth;
  }
}

export const db: Firestore = createFirestoreInstance();
export const auth: Auth = createAuthInstance();
if (captureEmulator) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8187);
}
export const googleProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Basic Google Sign-In provider (Firebase Auth + Firestore only, no restricted Gmail/Drive scopes)
export const basicGoogleProvider = new GoogleAuthProvider();
basicGoogleProvider.setCustomParameters({ prompt: 'select_account' });

// Short-lived Google Workspace OAuth access token cache (persisted in sessionStorage for 50 min across reloads, cleared on sign-out)
const WORKSPACE_TOKEN_STORAGE_KEY = 'hba_workspace_token_v1';
const WORKSPACE_TOKEN_TTL_MS = 50 * 60 * 1000;
let cachedWorkspaceAccessToken: string | null = null;

function restoreSessionWorkspaceToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(WORKSPACE_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (
      typeof parsed.token === 'string' &&
      parsed.token.trim() &&
      typeof parsed.expiresAt === 'number' &&
      Date.now() < parsed.expiresAt
    ) {
      return parsed.token.trim();
    }
    window.sessionStorage.removeItem(WORKSPACE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

cachedWorkspaceAccessToken = restoreSessionWorkspaceToken();

export function setWorkspaceAccessToken(token: string | null): void {
  const cleaned = token && token.trim() ? token.trim() : null;
  cachedWorkspaceAccessToken = cleaned;
  if (typeof window === 'undefined') return;
  try {
    if (cleaned) {
      window.sessionStorage.setItem(
        WORKSPACE_TOKEN_STORAGE_KEY,
        JSON.stringify({ token: cleaned, expiresAt: Date.now() + WORKSPACE_TOKEN_TTL_MS })
      );
    } else {
      window.sessionStorage.removeItem(WORKSPACE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access restrictions
  }
}

export function getWorkspaceAccessToken(): string | null {
  if (cachedWorkspaceAccessToken) return cachedWorkspaceAccessToken;
  cachedWorkspaceAccessToken = restoreSessionWorkspaceToken();
  return cachedWorkspaceAccessToken;
}

export const FIREBASE_PROJECT_ID = activeFirebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = captureEmulator ? '(default)' : typedFirebaseConfig.firestoreDatabaseId ?? '(default)';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'phils.it@gmail.com';
export const BOOTSTRAPPED_ADMIN_EMAILS = [
  'phils.it@gmail.com',
  'admin.hbahub@gmail.com',
] as const;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function getFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
