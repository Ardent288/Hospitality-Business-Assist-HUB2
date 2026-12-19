import type { User } from 'firebase/auth';
import { auth, captureEmulator, FIREBASE_PROJECT_ID } from '../firebase';

export interface CaptureEmulatorAuthorization {
  firebaseUid: string;
  organisationId: string;
  captureView: boolean;
  captureManage: boolean;
  propertyIds: string[];
  organisationWideCaptureAccess: boolean;
  revision: number;
}

function isOffline(): boolean {
  return globalThis.navigator?.onLine === false;
}

export async function getCaptureEmulatorAuthorization(
  user: User,
  propertyId: string
): Promise<CaptureEmulatorAuthorization> {
  if (!captureEmulator || FIREBASE_PROJECT_ID !== 'demo-hba-capture' ||
      !auth.emulatorConfig || auth.currentUser !== user || !user.emailVerified || user.isAnonymous ||
      isOffline()) {
    throw new Error('Verified Capture emulator identity is required.');
  }
  const token = await user.getIdToken();
  const response = await fetch('/api/capture/authorization', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Capture authorization failed (HTTP ${response.status}).`);
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object') throw new Error('Invalid Capture authorization response.');
  const data = value as Record<string, unknown>;
  if (data.firebaseUid !== user.uid || auth.currentUser !== user || isOffline() ||
      typeof data.organisationId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(data.organisationId) ||
      data.organisationId.toUpperCase() === 'DEV-ORG' ||
      typeof data.captureView !== 'boolean' || typeof data.captureManage !== 'boolean' ||
      !Array.isArray(data.propertyIds) || !data.propertyIds.every((id) => typeof id === 'string') ||
      typeof data.organisationWideCaptureAccess !== 'boolean' ||
      typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision) || data.revision < 1 ||
      !data.captureView || !data.propertyIds.includes(propertyId)) {
    throw new Error('Capture authorization does not grant this property.');
  }
  return {
    firebaseUid: user.uid,
    organisationId: data.organisationId,
    captureView: data.captureView,
    captureManage: data.captureManage,
    propertyIds: data.propertyIds,
    organisationWideCaptureAccess: data.organisationWideCaptureAccess,
    revision: data.revision,
  };
}
