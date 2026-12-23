import { assertCaptureFixtureDirectory, resolveFirebaseCaptureAccess } from './userDirectoryStore.ts';

const PROJECT_ID = 'demo-hba-capture';
const APP_NAME = 'hba-capture-emulator';

export class CaptureInvalidIdentityError extends Error {}

type FirebaseAdminModules = {
  appMod: typeof import('firebase-admin/app');
  authMod: typeof import('firebase-admin/auth');
  firestoreMod: typeof import('firebase-admin/firestore');
};

let cachedAdminModules: Promise<FirebaseAdminModules> | null = null;
let cachedTimestampCtor: (typeof import('firebase-admin/firestore'))['Timestamp'] | null = null;

async function loadFirebaseAdmin(): Promise<FirebaseAdminModules> {
  if (!cachedAdminModules) {
    cachedAdminModules = Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
      import('firebase-admin/firestore'),
    ]).then(([appMod, authMod, firestoreMod]) => {
      cachedTimestampCtor = firestoreMod.Timestamp;
      return { appMod, authMod, firestoreMod };
    });
  }
  return cachedAdminModules;
}

export function isFirestoreTimestamp(value: unknown): value is { toMillis(): number } {
  return cachedTimestampCtor !== null && value instanceof cachedTimestampCtor;
}

async function emulatorApp() {
  if (process.env.HBA_CAPTURE_ADMIN_MODE !== 'emulator'
    || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099'
    || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187'
    || process.env.GCLOUD_PROJECT !== PROJECT_ID) {
    throw new Error('Capture Firebase Admin is restricted to the configured demo emulators.');
  }
  assertCaptureFixtureDirectory();
  const mods = await loadFirebaseAdmin();
  const app = mods.appMod.getApps().find((a) => a.name === APP_NAME)
    ?? mods.appMod.initializeApp({ projectId: PROJECT_ID }, APP_NAME);
  return { app, ...mods };
}

export async function verifyCaptureFirebaseToken(idToken: string): Promise<{ uid: string; projectId: string }> {
  const token = idToken.trim();
  if (!token) throw new Error('A Firebase ID token is required.');
  const { app, authMod } = await emulatorApp();
  const decoded = await authMod.getAuth(app).verifyIdToken(token, true);
  if (decoded.aud !== PROJECT_ID || decoded.iss !== `https://securetoken.google.com/${PROJECT_ID}`
    || decoded.email_verified !== true || !decoded.firebase || decoded.firebase.sign_in_provider === 'anonymous') {
    throw new CaptureInvalidIdentityError('Firebase identity is not eligible for Capture.');
  }
  const account = await authMod.getAuth(app).getUser(decoded.uid);
  if (account.disabled || !account.emailVerified) {
    throw new CaptureInvalidIdentityError('Firebase identity is not eligible for Capture.');
  }
  return { uid: decoded.uid, projectId: PROJECT_ID };
}

export async function readCaptureAuthorizationProjection(firebaseUid: string) {
  const { app, firestoreMod } = await emulatorApp();
  const snapshot = await firestoreMod.getFirestore(app).collection('captureAuthorization').doc(firebaseUid).get();
  return snapshot.exists ? snapshot.data() : undefined;
}

export async function verifyCaptureFirebaseAccount(uid: string): Promise<void> {
  const { app, authMod } = await emulatorApp();
  const account = await authMod.getAuth(app).getUser(uid);
  if (account.disabled || !account.emailVerified) {
    throw new Error('The Firebase account is disabled or its email is unverified.');
  }
}

export async function verifyCaptureEmulatorIdentity(idToken: string) {
  const verified = await verifyCaptureFirebaseToken(idToken);
  const { app, authMod } = await emulatorApp();
  const account = await authMod.getAuth(app).getUser(verified.uid);
  if (!account.email || !account.emailVerified || account.disabled) {
    throw new Error('The Firebase account is not eligible for Capture.');
  }
  return {
    uid: verified.uid,
    email: account.email.toLowerCase(),
    emailVerified: true,
    displayName: account.displayName || account.email.split('@')[0],
    expiresAt: 0,
  };
}

export async function writeCaptureAuthorization(
  firebaseUid: string,
  organisationId: string,
  updatedBy: string,
  revoke = false,
  operationId?: string
): Promise<void> {
  const { app, firestoreMod } = await emulatorApp();
  const access = revoke ? null : resolveFirebaseCaptureAccess(firebaseUid, PROJECT_ID, organisationId);
  if (!revoke && !access) throw new Error('No active mapped Capture membership was found.');
  const db = firestoreMod.getFirestore(app);
  const ref = db.collection('captureAuthorization').doc(firebaseUid);
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await db.runTransaction(async (transaction) => {
        const existing = await transaction.get(ref);
        if (operationId && existing.get('projectionOperationId') === operationId) return;
        const existingRevision = existing.get('revision');
        const revision = Number.isSafeInteger(existingRevision) && existingRevision > 0
          ? existingRevision + 1
          : 1;
        const capabilities = access?.membership.captureCapabilities ?? [];
        const properties = access?.membership.propertyIds ?? [];
        transaction.set(ref, {
          uid: firebaseUid,
          firebaseUid,
          hbaUserId: access?.mapping.hbaUserId ?? '',
          organisationId,
          active: Boolean(access),
          captureView: capabilities.includes('capture.view'),
          captureManage: capabilities.includes('capture.manage'),
          propertyIds: properties,
          capabilities,
          assignedProperties: properties,
          organisationWideCaptureAccess: access?.membership.organisationWideCaptureAccess ?? false,
          revision,
          updatedAt: firestoreMod.Timestamp.now(),
          updatedBy,
          validUntil: firestoreMod.Timestamp.fromMillis(Date.now() + 5 * 60 * 1000),
          schemaVersion: 1,
          ...(operationId ? { projectionOperationId: operationId } : {}),
        });
      });
      return;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
  throw new Error('Unable to update the Capture authorization projection.', { cause: lastError });
}
