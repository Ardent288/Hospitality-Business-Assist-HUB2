import fs from 'node:fs';
import path from 'node:path';
import type { HbaIdentity } from '../../src/types/hba.ts';
import {
  ALL_HBA_CAPABILITIES,
  findAuthorizedUserByEmail,
} from './userDirectoryStore.ts';
import { verifyCaptureEmulatorIdentity } from './captureFirebaseAdmin.ts';

const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'phils.it@gmail.com',
  'admin.hbahub@gmail.com',
]);

interface VerifiedTokenInfo {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  expiresAt: number;
}

const tokenCache = new Map<string, VerifiedTokenInfo>();

let cachedApiKey: string | null = null;
function getFirebaseWebApiKey(): string | null {
  if (cachedApiKey !== null) return cachedApiKey;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { apiKey?: string };
    cachedApiKey = typeof parsed.apiKey === 'string' && parsed.apiKey.trim() ? parsed.apiKey.trim() : '';
    return cachedApiKey || null;
  } catch {
    return null;
  }
}

export function isFirebaseConfiguredOnServer(): boolean {
  return Boolean(getFirebaseWebApiKey());
}

/**
 * Verifies a Firebase Auth ID token directly against Google Identity Toolkit (no Admin SDK IAM needed).
 * Returns null if invalid, expired, or unverified.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedTokenInfo | null> {
  const cleanToken = idToken.trim();
  if (!cleanToken || cleanToken.length < 40) return null;

  if (process.env.HBA_CAPTURE_ADMIN_MODE === 'emulator') {
    try {
      return await verifyCaptureEmulatorIdentity(cleanToken);
    } catch (error) {
      console.error('[FirebaseTokenVerifier] Capture emulator verification failed:', error instanceof Error ? error.message : error);
      return null;
    }
  }

  const cached = tokenCache.get(cleanToken);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: cleanToken }),
        signal: AbortSignal.timeout(6000),
      }
    );

    if (!res.ok) return null;

    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };

    const user = data.users?.[0];
    if (!user?.localId || !user.email || user.emailVerified !== true) {
      return null;
    }

    const info: VerifiedTokenInfo = {
      uid: user.localId,
      email: user.email.toLowerCase(),
      emailVerified: true,
      displayName: user.displayName?.trim() || user.email.split('@')[0],
      expiresAt: Date.now() + 60_000,
    };

    // Keep cache bounded
    if (tokenCache.size > 200) {
      tokenCache.clear();
    }
    tokenCache.set(cleanToken, info);
    return info;
  } catch {
    return null;
  }
}

export function buildVerifiedFirebaseIdentity(token: VerifiedTokenInfo): HbaIdentity {
  const emailLower = token.email.toLowerCase();
  const directoryEntry = findAuthorizedUserByEmail(emailLower);
  const isBootstrappedAdmin =
    BOOTSTRAPPED_ADMIN_EMAILS.has(emailLower) && token.emailVerified;

  if (directoryEntry) {
    if (!directoryEntry.active) {
      return {
        id: `fb:${token.uid}`,
        uid: token.uid,
        email: token.email,
        role: directoryEntry.role,
        name: directoryEntry.displayName || token.displayName,
        profileTitle: 'Deactivated HBA Account',
        note: `Account ${token.email} is currently deactivated. Contact your HBA Administrator.`,
        identityMode: 'Unauthenticated',
        assignedProperties: [],
        capabilities: [],
      };
    }

    const roleLabel =
      directoryEntry.role === 'admin'
        ? 'Official HBA Administrator'
        : directoryEntry.role === 'manager'
        ? 'Property Manager'
        : 'Staff Viewer';

    return {
      id: `fb:${token.uid}`,
      uid: token.uid,
      email: token.email,
      role: directoryEntry.role,
      name: directoryEntry.displayName || token.displayName,
      profileTitle: `${roleLabel} (Google Sign-In)`,
      note: `Authenticated via Google Sign-In (${token.email}).`,
      identityMode: 'Firebase Auth',
      assignedProperties: [...directoryEntry.assignedProperties],
      capabilities: [...directoryEntry.capabilities],
    };
  }

  if (isBootstrappedAdmin) {
    return {
      id: `fb:${token.uid}`,
      uid: token.uid,
      email: token.email,
      role: 'admin',
      name: token.displayName,
      profileTitle: 'Official HBA Administrator (Google Sign-In)',
      note: `Authenticated via Google Sign-In (${token.email}).`,
      identityMode: 'Firebase Auth',
      assignedProperties: ['BSCP', 'DEMO-RMS'],
      capabilities: [...ALL_HBA_CAPABILITIES],
    };
  }

  // Fail closed: email is not in Settings -> User Setup
  return {
    id: `fb:${token.uid}`,
    uid: token.uid,
    email: token.email,
    role: 'viewer',
    name: token.displayName,
    profileTitle: 'Unauthorised Account (Not Registered in User Setup)',
    note: `Signed in as ${token.email}, which has not been added under Settings → User Setup yet.`,
    identityMode: 'Unauthenticated',
    assignedProperties: [],
    capabilities: [],
  };
}
