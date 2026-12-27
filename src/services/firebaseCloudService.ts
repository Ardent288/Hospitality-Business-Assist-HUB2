import {
  browserLocalPersistence,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  basicGoogleProvider,
  BOOTSTRAPPED_ADMIN_EMAILS,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  setWorkspaceAccessToken,
} from '../firebase';
import type {
  AuditLogAction,
  AuditLogEntry,
  HbaCapability,
  HbaIdentity,
  HbaUserRole,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
  PropertyPmsConfig,
} from '../types/hba';

const ADMIN_CAPABILITIES: HbaCapability[] = [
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
];

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  return cleaned && SAFE_ID_REGEX.test(cleaned)
    ? cleaned
    : `${fallbackPrefix}-${Date.now()}`;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export function isBootstrappedAdminUser(user: User | null): boolean {
  const email = user?.email?.toLowerCase() ?? '';
  return Boolean(
    user &&
      user.emailVerified &&
      email &&
      (BOOTSTRAPPED_ADMIN_EMAILS as readonly string[]).includes(email)
  );
}

export const firebaseCloudService = {
  async signInWithGoogle(): Promise<{ user: User; accessToken: string | null }> {
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;
    setWorkspaceAccessToken(accessToken);
    return { user: result.user, accessToken };
  },

  async signInWithBasicGoogle(): Promise<{ user: User }> {
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const result = await signInWithPopup(auth, basicGoogleProvider);
    setWorkspaceAccessToken(null);
    return { user: result.user };
  },

  async signOut(): Promise<void> {
    setWorkspaceAccessToken(null);
    await signOut(auth);
  },

  async ensureUserProfile(user: User): Promise<HbaIdentity> {
    const userPath = `users/${user.uid}`;
    const userRef = doc(db, 'users', user.uid);
    const isAdminEmail = isBootstrappedAdminUser(user);
    const fallbackRole: HbaUserRole = isAdminEmail ? 'admin' : 'viewer';
    const fallbackProperties: PropertyId[] = isAdminEmail ? ['BSCP', 'DEMO-RMS'] : [];
    const fallbackCapabilities: HbaCapability[] = isAdminEmail ? [...ADMIN_CAPABILITIES] : [];
    const displayName = (user.displayName || user.email?.split('@')[0] || 'HBA User').slice(0, 120);
    const email = (user.email || 'user@hba.local').slice(0, 160);

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data() as {
          displayName?: string;
          email?: string;
          role?: HbaUserRole;
          assignedProperties?: PropertyId[];
          capabilities?: HbaCapability[];
          active?: boolean;
        };

        const isProfileActive = data.active !== false;
        const role: HbaUserRole = isAdminEmail
          ? 'admin'
          : data.role === 'admin' || data.role === 'manager' || data.role === 'viewer'
          ? data.role
          : 'viewer';
        const assignedProperties: PropertyId[] = isAdminEmail
          ? ['BSCP', 'DEMO-RMS']
          : isProfileActive && Array.isArray(data.assignedProperties)
          ? data.assignedProperties
          : [];
        const capabilities: HbaCapability[] = isAdminEmail
          ? [...ADMIN_CAPABILITIES]
          : isProfileActive && Array.isArray(data.capabilities)
          ? data.capabilities
          : [];

        return {
          id: `fb:${user.uid}`,
          uid: user.uid,
          email: user.email ?? data.email ?? '',
          role,
          name: (user.displayName || data.displayName || user.email?.split('@')[0] || 'Staff User').slice(0, 120),
          profileTitle:
            role === 'admin'
              ? 'Verified Administrator (Google Sign-In)'
              : role === 'manager'
              ? 'Verified Property Manager (Google Sign-In)'
              : isProfileActive
              ? 'Verified Staff Viewer (Google Sign-In)'
              : 'Pending Approval (Google Sign-In)',
          note: isProfileActive
            ? `Authenticated via Google Sign-In (${user.email ?? 'verified account'}).`
            : `Account awaiting administrator activation (${user.email ?? 'verified account'}).`,
          identityMode: 'Firebase Auth',
          assignedProperties,
          capabilities,
        };
      }

      // Create initial user profile matching firebase-blueprint.json & Stage 8C.1A firestore.rules
      // Non-admin self-created profiles remain inactive with zero property assignments until approved by an admin.
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email,
        role: fallbackRole,
        assignedProperties: fallbackProperties,
        capabilities: fallbackCapabilities,
        active: isAdminEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn(`Firestore profile sync unavailable at ${userPath}; continuing with verified Firebase Auth identity.`, err);
    }

    return {
      id: `fb:${user.uid}`,
      uid: user.uid,
      email,
      role: fallbackRole,
      name: displayName,
      profileTitle:
        fallbackRole === 'admin'
          ? 'Verified Administrator (Google Sign-In)'
          : 'Pending Approval (Google Sign-In)',
      note:
        fallbackRole === 'admin'
          ? `Authenticated via Google Sign-In (${email}).`
          : `Authenticated via Google Sign-In (${email}); awaiting administrator property assignment.`,
      identityMode: 'Firebase Auth',
      assignedProperties: fallbackProperties,
      capabilities: fallbackCapabilities,
    };
  },

  async upsertKnowledgeDocument(source: KnowledgeSource, user: User): Promise<void> {
    const safeId = sanitizeId(source.id, 'KB');
    const docPath = `knowledgeSources/${safeId}`;
    const docRef = doc(db, 'knowledgeSources', safeId);

    const safeGrounding =
      source.approvalStatus === 'Approved' &&
      source.reviewStatus === 'Current' &&
      Boolean(source.groundingEligible);

    const propertyScope =
      source.propertyScope === 'BSCP' || source.propertyScope === 'DEMO-RMS'
        ? source.propertyScope
        : 'Organisation-wide';

    const title = source.title.trim().slice(0, 200) || 'Untitled Document';
    const version = source.version.trim().slice(0, 40) || 'v1.0';
    const accessScope = Array.from(
      new Set<HbaCapability>(['knowledge.view', ...(source.accessScope || [])])
    ).slice(0, 12);

    try {
      const existingSnap = await getDoc(docRef);
      if (existingSnap.exists()) {
        await updateDoc(docRef, {
          title,
          category: (source.category || 'Operations').trim().slice(0, 80),
          authority: (source.authority || 'HBA Administration').trim().slice(0, 140),
          version,
          owner: (source.owner || user.displayName || 'HBA Admin').trim().slice(0, 120),
          summary: (source.summary || title).trim().slice(0, 1000),
          contentText: (source.contentText ?? source.summary ?? '').slice(0, 120000),
          approvalStatus: source.approvalStatus,
          groundingEligible: safeGrounding,
          reviewStatus: source.reviewStatus,
          retrievalStatus: (source.retrievalStatus || 'Indexed (Local text)').slice(0, 80),
          citationLabel: `${title}, ${version}`.slice(0, 260),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, {
          id: safeId,
          title,
          category: (source.category || 'Operations').trim().slice(0, 80),
          authority: (source.authority || 'HBA Administration').trim().slice(0, 140),
          sourceType: (source.sourceType || 'Uploaded Reference').trim().slice(0, 80),
          propertyScope,
          accessScope,
          approvalStatus: source.approvalStatus,
          groundingEligible: safeGrounding,
          reviewStatus: source.reviewStatus,
          version,
          owner: (source.owner || user.displayName || 'HBA Admin').trim().slice(0, 120),
          ownerUid: user.uid,
          retrievalStatus: (source.retrievalStatus || 'Indexed (Local text)').slice(0, 80),
          citationId: sanitizeId(source.citationId || `CIT-${safeId}`, 'CIT'),
          citationLabel: `${title}, ${version}`.slice(0, 260),
          summary: (source.summary || title).trim().slice(0, 1000),
          contentText: (source.contentText ?? source.summary ?? '').slice(0, 120000),
          isDemonstrationSample: Boolean(source.isDemonstrationSample),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  },

  async writeKnowledgeRevision(revision: KnowledgeRevision, user: User): Promise<void> {
    const safeSourceId = sanitizeId(revision.sourceId, 'KB');
    const safeRevId = sanitizeId(revision.revisionId, 'REV');
    const revPath = `knowledgeSources/${safeSourceId}/revisions/${safeRevId}`;
    const revRef = doc(db, 'knowledgeSources', safeSourceId, 'revisions', safeRevId);

    try {
      await setDoc(revRef, {
        revisionId: safeRevId,
        sourceId: safeSourceId,
        version: (revision.version || 'v1.0').trim().slice(0, 40),
        title: (revision.title || 'Untitled').trim().slice(0, 200),
        category: (revision.category || 'Operations').trim().slice(0, 80),
        authority: (revision.authority || 'HBA Administration').trim().slice(0, 140),
        owner: (revision.owner || user.displayName || 'HBA Admin').trim().slice(0, 120),
        summary: (revision.summary || '').trim().slice(0, 1000),
        contentText: (revision.contentText || '').slice(0, 120000),
        approvalStatus: revision.approvalStatus,
        reviewStatus: revision.reviewStatus,
        groundingEligible: Boolean(revision.groundingEligible),
        changeSummary: (revision.changeSummary || 'Updated document').trim().slice(0, 300),
        editedByUid: user.uid,
        editedByName: (user.displayName || user.email || revision.editedByName || 'HBA Staff').slice(0, 120),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, revPath);
    }
  },

  async writeAuditLog(
    params: {
      action: AuditLogAction;
      propertyId: string;
      targetId: string;
      targetTitle: string;
      detail: string;
    },
    user: User
  ): Promise<void> {
    const logId = sanitizeId(
      `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      'AUD'
    );
    const logPath = `auditLogs/${logId}`;
    const logRef = doc(db, 'auditLogs', logId);

    try {
      await setDoc(logRef, {
        id: logId,
        action: params.action,
        actorUid: user.uid,
        actorName: (user.displayName || user.email || 'HBA Staff').slice(0, 120),
        propertyId: sanitizeId(params.propertyId || 'ORG', 'ORG').slice(0, 40),
        targetId: (params.targetId || 'SYSTEM').slice(0, 80),
        targetTitle: (params.targetTitle || 'HBA Action').slice(0, 200),
        detail: (params.detail || 'Action recorded').slice(0, 500),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, logPath);
    }
  },

  async upsertPropertyPmsConfig(config: PropertyPmsConfig, user: User): Promise<void> {
    if (config.propertyId !== 'BSCP' && config.propertyId !== 'DEMO-RMS') return;
    const cfgPath = `propertyIntegrations/${config.propertyId}`;
    const cfgRef = doc(db, 'propertyIntegrations', config.propertyId);

    const siteCode = sanitizeId(config.siteCode, config.propertyId);
    const refreshIntervalMinutes = Math.max(1, Math.min(1440, Math.round(config.refreshIntervalMinutes || 15)));

    try {
      const existingSnap = await getDoc(cfgRef);
      if (existingSnap.exists()) {
        await updateDoc(cfgRef, {
          pmsProvider: config.pmsProvider,
          siteCode,
          syncMode: config.syncMode,
          refreshIntervalMinutes,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(cfgRef, {
          propertyId: config.propertyId,
          pmsProvider: config.pmsProvider,
          siteCode,
          syncMode: config.syncMode,
          refreshIntervalMinutes,
          updatedByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, cfgPath);
    }
  },

  subscribeKnowledgeSources(
    user: User,
    onData: (sources: KnowledgeSource[], meta: { fromCache: boolean }) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const colPath = 'knowledgeSources';
    const colRef = collection(db, colPath);
    const q = isBootstrappedAdminUser(user)
      ? query(colRef)
      : query(colRef, where('propertyScope', '==', 'Organisation-wide'));

    return onSnapshot(
      q,
      (snapshot) => {
        const docs: KnowledgeSource[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            title: String(data.title ?? ''),
            category: String(data.category ?? 'Operations'),
            authority: String(data.authority ?? ''),
            sourceType: String(data.sourceType ?? 'Cloud Document'),
            propertyScope: (data.propertyScope ?? 'Organisation-wide') as 'Organisation-wide' | PropertyId,
            accessScope: Array.isArray(data.accessScope)
              ? (data.accessScope as HbaCapability[])
              : ['knowledge.view'],
            approvalStatus: data.approvalStatus ?? 'Draft',
            groundingEligible: Boolean(data.groundingEligible),
            reviewStatus: data.reviewStatus ?? 'Draft',
            version: String(data.version ?? 'v1.0'),
            owner: String(data.owner ?? ''),
            ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
            retrievalStatus: data.retrievalStatus ?? 'Indexed (Local text)',
            citationId: String(data.citationId ?? `CIT-${d.id}`),
            citationLabel: String(data.citationLabel ?? data.title ?? d.id),
            summary: String(data.summary ?? ''),
            contentText: typeof data.contentText === 'string' ? data.contentText : undefined,
            isDemonstrationSample: Boolean(data.isDemonstrationSample),
            updatedAt: toIsoString(data.updatedAt),
          };
        });
        onData(docs, { fromCache: snapshot.metadata.fromCache });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, colPath);
        } catch (wrapped) {
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },

  subscribeAuditLogs(
    user: User,
    onData: (entries: AuditLogEntry[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const colPath = 'auditLogs';
    const colRef = collection(db, colPath);
    const q = isBootstrappedAdminUser(user)
      ? query(colRef)
      : query(colRef, where('actorUid', '==', user.uid));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: AuditLogEntry[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id ?? d.id),
              action: data.action as AuditLogAction,
              actorUid: String(data.actorUid ?? ''),
              actorName: String(data.actorName ?? ''),
              propertyId: String(data.propertyId ?? 'ORG'),
              targetId: String(data.targetId ?? ''),
              targetTitle: String(data.targetTitle ?? ''),
              detail: String(data.detail ?? ''),
              createdAt: toIsoString(data.createdAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, colPath);
        } catch (wrapped) {
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },
};
