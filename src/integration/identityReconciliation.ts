/**
 * Identity Reconciliation & Authoritative Permissions Model (Phase B).
 *
 * Inspects and reconciles conflicts between:
 *  1. Server JSON user directory (`data/users-directory.json` -> AuthorizedUserRecord)
 *  2. Firestore user profiles (`users/{uid}` -> FirestoreUserProfileSnapshot)
 *  3. Trusted admin grants (`admins/{uid}`)
 *
 * STRICTLY READ-ONLY / DRY-RUN:
 * Never migrates, modifies, or deletes live user records or administrator privileges.
 */

import type { AuthorizedUserRecord, HbaCapability, HbaUserRole, PropertyId } from '../types/hba';
import { DEFAULT_HBA_CLIENT, resolveCanonicalPropertyId } from './propertyIdentifierRegistry';

/**
 * Single authoritative list of all 15 capabilities defined in `src/types/hba.ts`
 * and synchronized with hardened `firestore.rules`.
 */
export const AUTHORITATIVE_HBA_CAPABILITIES: readonly HbaCapability[] = Object.freeze([
  'dashboard.view',
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'assistant.view',
  'automations.view',
  'settings.view',
  'knowledge.view',
  'knowledge.manage',
  'marketing.view',
  'mapping.view',
  'capture.view',
  'capture.manage',
]);

/**
 * Legacy 11 capabilities previously accepted by pre-hardening `firestore.rules`
 * and `firebaseCloudService.ts`. Retained for drift detection.
 */
export const LEGACY_FIRESTORE_CAPABILITIES: readonly HbaCapability[] = Object.freeze([
  'dashboard.view',
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'assistant.view',
  'automations.view',
  'settings.view',
  'knowledge.view',
  'knowledge.manage',
]);

export const BOOTSTRAPPED_PRIMARY_ADMIN_EMAILS: readonly string[] = Object.freeze([
  'phils.it@gmail.com',
  'admin.hbahub@gmail.com',
]);

export interface FirestoreUserProfileSnapshot {
  uid: string;
  email: string;
  displayName: string;
  role: HbaUserRole;
  assignedProperties: string[];
  capabilities: string[];
  active?: boolean;
  hasAdminGrantDoc?: boolean;
}

export interface CanonicalIdentityRecord {
  /** Stable Firebase Auth UID when mapped; null if directory user has not signed in / been mapped yet. */
  firebaseUid: string | null;
  /** Legacy server directory ID (e.g., USR-ADMIN-HBAHUB) preserved for backwards compatibility. */
  legacyDirectoryId: string | null;
  email: string;
  displayName: string;
  clientId: string;
  organisationId: string;
  role: HbaUserRole;
  assignedProperties: PropertyId[];
  capabilities: HbaCapability[];
  active: boolean;
  isPrimaryAdmin: boolean;
  identityStatus: 'MATCHED' | 'DIRECTORY_ONLY' | 'FIRESTORE_ONLY' | 'CONFLICT';
}

export type IdentityConflictKind =
  | 'MISSING_FIREBASE_UID'
  | 'UNLINKED_FIRESTORE_PROFILE'
  | 'ROLE_MISMATCH'
  | 'PROPERTY_ASSIGNMENT_MISMATCH'
  | 'CAPABILITY_MISMATCH'
  | 'ACTIVE_STATUS_MISMATCH'
  | 'ADMIN_GRANT_MISMATCH'
  | 'UNKNOWN_CAPABILITY'
  | 'UNKNOWN_PROPERTY';

export interface IdentityConflict {
  kind: IdentityConflictKind;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  email: string;
  firebaseUid: string | null;
  legacyDirectoryId: string | null;
  detail: string;
  recommendedAction: string;
  requiresManualApproval: boolean;
}

export interface IdentityMigrationStep {
  order: number;
  email: string;
  firebaseUid: string | null;
  legacyDirectoryId: string | null;
  action: 'VERIFY_UID_LINK' | 'RECONCILE_PROFILE_FIELDS' | 'REVIEW_ORPHAN_FIRESTORE_PROFILE' | 'NO_OP';
  description: string;
  mutatesAdminPrivilege: boolean;
  requiresManualApproval: boolean;
}

export interface IdentityReconciliationReport {
  generatedAt: string;
  dryRunOnly: true;
  totalDirectoryUsers: number;
  totalFirestoreProfiles: number;
  canonicalRecords: CanonicalIdentityRecord[];
  conflicts: IdentityConflict[];
  migrationPlan: IdentityMigrationStep[];
  summary: {
    matchedCount: number;
    directoryOnlyCount: number;
    firestoreOnlyCount: number;
    conflictUserCount: number;
    highSeverityConflicts: number;
  };
}

const VALID_CAP_SET = new Set<string>(AUTHORITATIVE_HBA_CAPABILITIES);

function normalizeEmail(email: string): string {
  return (email || '').trim().toLowerCase();
}

function sortedUnique<T extends string>(items: readonly T[]): T[] {
  return Array.from(new Set(items)).sort();
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

/**
 * Pure dry-run reconciliation comparing server `data/users-directory.json` records
 * against Firestore `users/{uid}` profiles. Never mutates either source.
 */
export function reconcileIdentitySources(input: {
  directoryUsers: readonly AuthorizedUserRecord[];
  firestoreProfiles: readonly FirestoreUserProfileSnapshot[];
  explicitUidMappings?: Readonly<Record<string, string>>; // legacyDirectoryId -> firebaseUid
}): IdentityReconciliationReport {
  const dirByEmail = new Map<string, AuthorizedUserRecord>();
  for (const user of input.directoryUsers) {
    const email = normalizeEmail(user.email);
    if (email) dirByEmail.set(email, user);
  }

  const fsByEmail = new Map<string, FirestoreUserProfileSnapshot>();
  const fsByUid = new Map<string, FirestoreUserProfileSnapshot>();
  for (const profile of input.firestoreProfiles) {
    const email = normalizeEmail(profile.email);
    if (email) fsByEmail.set(email, profile);
    if (profile.uid) fsByUid.set(profile.uid, profile);
  }

  const allEmails = sortedUnique([...dirByEmail.keys(), ...fsByEmail.keys()]);
  const canonicalRecords: CanonicalIdentityRecord[] = [];
  const conflicts: IdentityConflict[] = [];
  const migrationPlan: IdentityMigrationStep[] = [];
  let stepOrder = 1;

  for (const email of allEmails) {
    const dir = dirByEmail.get(email) ?? null;
    const mappedUid = dir && input.explicitUidMappings ? input.explicitUidMappings[dir.id] : undefined;
    const fsProfile = (mappedUid ? fsByUid.get(mappedUid) : undefined) ?? fsByEmail.get(email) ?? null;
    const isPrimaryAdmin =
      Boolean(dir?.isPrimaryAdmin) || BOOTSTRAPPED_PRIMARY_ADMIN_EMAILS.includes(email);

    const userConflicts: IdentityConflict[] = [];

    if (dir && !fsProfile) {
      userConflicts.push({
        kind: 'MISSING_FIREBASE_UID',
        severity: 'MEDIUM',
        email,
        firebaseUid: mappedUid ?? null,
        legacyDirectoryId: dir.id,
        detail: `Server directory user ${dir.id} has no matching Firestore users/{uid} profile.`,
        recommendedAction: 'Await user Google Sign-In or link verified Firebase Auth UID before enforcing UID-only rules.',
        requiresManualApproval: false,
      });

      canonicalRecords.push({
        firebaseUid: mappedUid ?? null,
        legacyDirectoryId: dir.id,
        email,
        displayName: dir.displayName,
        clientId: DEFAULT_HBA_CLIENT.clientId,
        organisationId: DEFAULT_HBA_CLIENT.organisationId,
        role: dir.role,
        assignedProperties: [...dir.assignedProperties],
        capabilities: [...dir.capabilities],
        active: dir.active,
        isPrimaryAdmin,
        identityStatus: 'DIRECTORY_ONLY',
      });

      migrationPlan.push({
        order: stepOrder++,
        email,
        firebaseUid: mappedUid ?? null,
        legacyDirectoryId: dir.id,
        action: 'VERIFY_UID_LINK',
        description: `Record Firebase Auth UID for ${email} (${dir.id}) and verify initial Firestore profile on next sign-in.`,
        mutatesAdminPrivilege: false,
        requiresManualApproval: isPrimaryAdmin,
      });
    } else if (!dir && fsProfile) {
      userConflicts.push({
        kind: 'UNLINKED_FIRESTORE_PROFILE',
        severity: 'HIGH',
        email,
        firebaseUid: fsProfile.uid,
        legacyDirectoryId: null,
        detail: `Firestore profile users/${fsProfile.uid} exists with no active entry in server data/users-directory.json.`,
        recommendedAction: 'Review whether this user self-signed-in and should be provisioned in the authoritative directory or deactivated.',
        requiresManualApproval: true,
      });

      const validProps = fsProfile.assignedProperties
        .map((p) => resolveCanonicalPropertyId(p))
        .filter((p): p is PropertyId => p !== null);
      const validCaps = fsProfile.capabilities.filter((c): c is HbaCapability => VALID_CAP_SET.has(c));

      canonicalRecords.push({
        firebaseUid: fsProfile.uid,
        legacyDirectoryId: null,
        email,
        displayName: fsProfile.displayName,
        clientId: DEFAULT_HBA_CLIENT.clientId,
        organisationId: DEFAULT_HBA_CLIENT.organisationId,
        role: fsProfile.role,
        assignedProperties: sortedUnique(validProps),
        capabilities: sortedUnique(validCaps),
        active: fsProfile.active !== false,
        isPrimaryAdmin,
        identityStatus: 'FIRESTORE_ONLY',
      });

      migrationPlan.push({
        order: stepOrder++,
        email,
        firebaseUid: fsProfile.uid,
        legacyDirectoryId: null,
        action: 'REVIEW_ORPHAN_FIRESTORE_PROFILE',
        description: `Manually review unlinked Firestore profile users/${fsProfile.uid} (${email}) before approving or deactivating.`,
        mutatesAdminPrivilege: fsProfile.role === 'admin' || Boolean(fsProfile.hasAdminGrantDoc),
        requiresManualApproval: true,
      });
    } else if (dir && fsProfile) {
      const dirProps = sortedUnique(dir.assignedProperties);
      const fsRawProps = sortedUnique(fsProfile.assignedProperties);
      const unknownProps = fsRawProps.filter((p) => resolveCanonicalPropertyId(p) === null);
      const fsCanonProps = sortedUnique(
        fsRawProps
          .map((p) => resolveCanonicalPropertyId(p))
          .filter((p): p is PropertyId => p !== null)
      );

      const dirCaps = sortedUnique(dir.capabilities);
      const fsRawCaps = sortedUnique(fsProfile.capabilities);
      const unknownCaps = fsRawCaps.filter((c) => !VALID_CAP_SET.has(c));
      const fsValidCaps = sortedUnique(
        fsRawCaps.filter((c): c is HbaCapability => VALID_CAP_SET.has(c))
      );

      if (dir.role !== fsProfile.role) {
        userConflicts.push({
          kind: 'ROLE_MISMATCH',
          severity: 'HIGH',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Directory role "${dir.role}" differs from Firestore role "${fsProfile.role}".`,
          recommendedAction: 'Confirm intended role with administrator and synchronize Firestore profile after rule review.',
          requiresManualApproval: true,
        });
      }

      if (unknownProps.length > 0) {
        userConflicts.push({
          kind: 'UNKNOWN_PROPERTY',
          severity: 'MEDIUM',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Firestore profile contains unrecognised property IDs: ${unknownProps.join(', ')}.`,
          recommendedAction: 'Map or remove unrecognised property identifiers before enabling cross-app access.',
          requiresManualApproval: true,
        });
      }

      if (!arraysEqual(dirProps, fsCanonProps)) {
        userConflicts.push({
          kind: 'PROPERTY_ASSIGNMENT_MISMATCH',
          severity: 'HIGH',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Directory properties [${dirProps.join(', ')}] differ from Firestore properties [${fsCanonProps.join(', ')}].`,
          recommendedAction: 'Reconcile property assignments so Express securityGate and Firestore rules enforce identical boundaries.',
          requiresManualApproval: true,
        });
      }

      if (unknownCaps.length > 0) {
        userConflicts.push({
          kind: 'UNKNOWN_CAPABILITY',
          severity: 'LOW',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Firestore profile contains unrecognised capability keys: ${unknownCaps.join(', ')}.`,
          recommendedAction: 'Strip deprecated or typoed capabilities during approved synchronization.',
          requiresManualApproval: false,
        });
      }

      if (!arraysEqual(dirCaps, fsValidCaps)) {
        userConflicts.push({
          kind: 'CAPABILITY_MISMATCH',
          severity: 'MEDIUM',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Directory capabilities (${dirCaps.length}) differ from Firestore capabilities (${fsValidCaps.length}).`,
          recommendedAction: 'Deploy hardened 15-capability firestore.rules first, then synchronize capability sets.',
          requiresManualApproval: dir.role === 'admin' || fsProfile.role === 'admin',
        });
      }

      const fsActive = fsProfile.active !== false;
      if (dir.active !== fsActive) {
        userConflicts.push({
          kind: 'ACTIVE_STATUS_MISMATCH',
          severity: 'HIGH',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Directory active=${String(dir.active)} differs from Firestore active=${String(fsActive)}.`,
          recommendedAction: 'Propagate active=false to Firestore users/{uid} so deactivated accounts lose Firestore access immediately.',
          requiresManualApproval: true,
        });
      }

      if ((dir.role === 'admin' && !isPrimaryAdmin && fsProfile.hasAdminGrantDoc === false) ||
          (dir.role !== 'admin' && fsProfile.hasAdminGrantDoc === true)) {
        userConflicts.push({
          kind: 'ADMIN_GRANT_MISMATCH',
          severity: 'HIGH',
          email,
          firebaseUid: fsProfile.uid,
          legacyDirectoryId: dir.id,
          detail: `Directory role "${dir.role}" is inconsistent with /admins/${fsProfile.uid} grant status (${String(fsProfile.hasAdminGrantDoc)}).`,
          recommendedAction: 'Require explicit primary administrator approval before adding or removing /admins/{uid} grants.',
          requiresManualApproval: true,
        });
      }

      canonicalRecords.push({
        firebaseUid: fsProfile.uid,
        legacyDirectoryId: dir.id,
        email,
        displayName: dir.displayName || fsProfile.displayName,
        clientId: DEFAULT_HBA_CLIENT.clientId,
        organisationId: DEFAULT_HBA_CLIENT.organisationId,
        // Preserve conservative least-privilege view in dry-run output; never auto-elevate
        role: dir.role,
        assignedProperties: dirProps,
        capabilities: dirCaps,
        active: dir.active,
        isPrimaryAdmin,
        identityStatus: userConflicts.length > 0 ? 'CONFLICT' : 'MATCHED',
      });

      migrationPlan.push({
        order: stepOrder++,
        email,
        firebaseUid: fsProfile.uid,
        legacyDirectoryId: dir.id,
        action: userConflicts.length > 0 ? 'RECONCILE_PROFILE_FIELDS' : 'NO_OP',
        description:
          userConflicts.length > 0
            ? `Reconcile ${userConflicts.length} conflict(s) for ${email} (${userConflicts.map((c) => c.kind).join(', ')}) under admin sign-off.`
            : `Identity ${email} (${fsProfile.uid}) is consistent across directory and Firestore.`,
        mutatesAdminPrivilege: userConflicts.some(
          (c) => c.kind === 'ROLE_MISMATCH' || c.kind === 'ADMIN_GRANT_MISMATCH'
        ),
        requiresManualApproval: userConflicts.some((c) => c.requiresManualApproval),
      });
    }

    conflicts.push(...userConflicts);
  }

  return {
    generatedAt: new Date().toISOString(),
    dryRunOnly: true,
    totalDirectoryUsers: input.directoryUsers.length,
    totalFirestoreProfiles: input.firestoreProfiles.length,
    canonicalRecords,
    conflicts,
    migrationPlan,
    summary: {
      matchedCount: canonicalRecords.filter((r) => r.identityStatus === 'MATCHED').length,
      directoryOnlyCount: canonicalRecords.filter((r) => r.identityStatus === 'DIRECTORY_ONLY').length,
      firestoreOnlyCount: canonicalRecords.filter((r) => r.identityStatus === 'FIRESTORE_ONLY').length,
      conflictUserCount: canonicalRecords.filter((r) => r.identityStatus === 'CONFLICT').length,
      highSeverityConflicts: conflicts.filter((c) => c.severity === 'HIGH').length,
    },
  };
}
