import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, getWorkspaceAccessToken, setWorkspaceAccessToken } from '../firebase';
import { dailyReportSyncService } from '../services/dailyReportSyncService';
import { dashboardHistoryService } from '../services/dashboardHistoryService';
import { firebaseCloudService } from '../services/firebaseCloudService';
import { WorkspaceAuthError, WorkspaceQuotaError } from '../services/googleWorkspaceService';
import { hbaContextService } from '../services/hbaContextService';
import { knowledgeService } from '../services/knowledgeService';
import { localPersistence } from '../services/localPersistence';
import {
  hasPersistableOperationalStays,
  loadFirestoreOperationalSnapshot,
  mergeFirestoreSnapshotIntoOperational,
  saveFirestoreOperationalSnapshot,
} from '../services/operationalSnapshotFirestore';
import { reportDirectoryService } from '../services/reportDirectoryService';
import { securityContextService } from '../services/securityContextService';
import {
  computeOperationalUpdateReport,
  type OperationalUpdateReport,
} from '../utils/operationalDiff';
import type {
  HbaCapability,
  HbaIdentity,
  HbaProperty,
  OperationalSummary,
  PropertyId,
  SystemConnectionState,
} from '../types/hba';

export interface TriggerLiveUpdateOptions {
  trigger?: 'manual' | 'auto';
  pullGmail?: boolean;
  rescanDirectory?: boolean;
  uploadedFileName?: string;
  importedFiles?: string[];
  beforeSnapshot?: OperationalSummary | null;
  accessTokenOverride?: string | null;
}

export interface SignInWithGoogleOptions {
  skipAutoPull?: boolean;
}

interface SecurityContextValue {
  loading: boolean;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  firebaseUser: User | null;
  firebaseIdentity: HbaIdentity | null;
  workspaceAccessToken: string | null;
  workspaceConnected: boolean;
  cloudSyncState: 'idle' | 'syncing' | 'synced' | 'error';
  cloudSyncedDocsCount: number;
  cloudSyncRevision: number;
  properties: HbaProperty[];
  identities: HbaIdentity[];
  categories: string[];
  activeIdentity: HbaIdentity;
  activePropertyId: PropertyId;
  activeProperty: HbaProperty | null;
  authorized: boolean;
  denialReason: string | null;
  operationalContext: OperationalSummary | null;
  connectionState: SystemConnectionState;
  contextRevision: number;
  selectIdentity: (userId: string) => void;
  selectProperty: (propertyId: string) => void;
  signInWithGoogle: (options?: SignInWithGoogleOptions) => Promise<string | null>;
  signInBasicGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  clearWorkspaceToken: () => void;
  refreshStatus: () => Promise<void>;
  refreshOperationalContext: () => Promise<void>;
  hasCapability: (cap: HbaCapability) => boolean;
  autoBriefingSyncing: boolean;
  lastAutoSyncNotice: string | null;
  dismissAutoSyncNotice: () => void;
  autoUpdateEnabled: boolean;
  setAutoUpdateEnabled: (enabled: boolean) => void;
  isUpdatingOperational: boolean;
  lastUpdatedAt: string | null;
  lastUpdateReport: OperationalUpdateReport | null;
  dismissUpdateReport: () => void;
  triggerLiveUpdate: (
    options?: TriggerLiveUpdateOptions
  ) => Promise<OperationalUpdateReport | null>;
}

const UNAUTHENTICATED_IDENTITY: HbaIdentity = {
  id: 'unauthenticated',
  name: 'Not Signed In',
  profileTitle: 'Sign in with an authorised Google account',
  note: 'Sign in with Google to access live daily reports, Google Drive Knowledge Library, and HBA AI.',
  identityMode: 'Unauthenticated',
  assignedProperties: [],
  capabilities: [],
};

const DEFAULT_CONNECTION_STATE: SystemConnectionState = {
  aiService: 'Connecting',
  voiceService: 'Connecting',
  webSearch: 'Connecting',
  knowledgeBase: 'Connecting',
  fileSearchStore: 'Not configured',
  firestoreDb: 'Connecting',
  firebaseAuth: 'Connecting',
  hbaBackend: 'Connecting',
  operationalData: 'Live (Daily Reports)',
  microsoftAuth: 'Not connected',
  pmsIntegration: 'Not connected',
  details: {
    aiModelText: 'gemini-4-hydrogen',
    aiModelVoice: 'gemini-3.8-live',
    fileSearchStoreName: null,
  },
};

function getCurrentEmailArrivalWindowKey(
  emailTimes: string[],
  timezone = 'Australia/Hobart'
): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());

    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const h = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '', 10);
    const min = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '', 10);
    if (!y || !m || !d || !Number.isFinite(h) || !Number.isFinite(min)) return null;

    const dateIso = `${y}-${m}-${d}`;
    const nowTotalMins = h * 60 + min;

    for (const rawSlot of emailTimes) {
      const match = rawSlot.trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!match) continue;
      const slotMins = Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
      const diff = nowTotalMins - slotMins;
      if (diff >= 1 && diff <= 14) {
        return `${dateIso}@${rawSlot.trim()}-email`;
      }
    }
  } catch {
    // Ignore invalid timezone environments
  }
  return null;
}

const SecurityContext = createContext<SecurityContextValue | null>(null);

export const SecurityContextProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const savedPrefs = localPersistence.loadPrefs();
  const [loading, setLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firebaseIdentity, setFirebaseIdentity] = useState<HbaIdentity | null>(null);
  const [workspaceAccessToken, setWorkspaceAccessTokenState] = useState<string | null>(() =>
    getWorkspaceAccessToken()
  );
  const [cloudSyncState, setCloudSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [cloudSyncedDocsCount, setCloudSyncedDocsCount] = useState(0);
  const [cloudSyncRevision, setCloudSyncRevision] = useState(0);

  const [properties, setProperties] = useState<HbaProperty[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [activePropertyId, setActivePropertyId] = useState<PropertyId>(
    savedPrefs.activePropertyId && savedPrefs.activePropertyId !== 'NONE'
      ? savedPrefs.activePropertyId
      : 'BSCP'
  );
  const [authorized, setAuthorized] = useState<boolean>(false);
  const [denialReason, setDenialReason] = useState<string | null>(null);
  const [operationalContext, setOperationalContext] = useState<OperationalSummary | null>(null);
  const [connectionState, setConnectionState] =
    useState<SystemConnectionState>(DEFAULT_CONNECTION_STATE);
  const [contextRevision, setContextRevision] = useState(0);
  const [autoBriefingSyncing, setAutoBriefingSyncing] = useState(false);
  const [lastAutoSyncNotice, setLastAutoSyncNotice] = useState<string | null>(null);

  const [autoUpdateEnabled, setAutoUpdateEnabledState] = useState<boolean>(
    savedPrefs.autoUpdateEnabled ?? true
  );
  const [isUpdatingOperational, setIsUpdatingOperational] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [lastUpdateReport, setLastUpdateReport] = useState<OperationalUpdateReport | null>(null);

  const activePropertyRef = useRef<PropertyId>(activePropertyId);
  activePropertyRef.current = activePropertyId;
  const autoUpdateEnabledRef = useRef<boolean>(autoUpdateEnabled);
  autoUpdateEnabledRef.current = autoUpdateEnabled;
  const operationalSnapshotRef = useRef<OperationalSummary | null>(null);
  operationalSnapshotRef.current = operationalContext;
  const lastUpdatedAtMsRef = useRef<number>(0);
  const attemptedAutoSlotsRef = useRef<Set<string>>(new Set());
  const initialSessionGmailCheckedRef = useRef<Set<string>>(new Set());
  const autoSyncLockRef = useRef(false);

  const identities = useMemo(() => {
    return firebaseIdentity ? [firebaseIdentity] : [];
  }, [firebaseIdentity]);

  const setAutoUpdateEnabled = useCallback((enabled: boolean) => {
    setAutoUpdateEnabledState(enabled);
    localPersistence.savePrefs({ autoUpdateEnabled: enabled });
  }, []);

  const dismissUpdateReport = useCallback(() => {
    setLastUpdateReport(null);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await securityContextService.fetchSystemStatus();
      setConnectionState(status);
    } catch {
      setConnectionState((prev) => ({
        ...prev,
        aiService: 'Unavailable',
        voiceService: 'Unavailable',
        webSearch: 'Unavailable',
        knowledgeBase: 'Unavailable',
      }));
    }
  }, []);

  const cloudRestoreHydratedRef = useRef<Set<string>>(new Set());

  const loadOperationalFor = useCallback(async (userId: string, propertyId: string) => {
    try {
      const res = await hbaContextService.fetchOperationalContext(userId, propertyId);
      if (res.identity && res.identity.identityMode === 'Firebase Auth') {
        setFirebaseIdentity(res.identity);
      } else if (res.identity && auth.currentUser) {
        setFirebaseIdentity(res.identity);
      }

      let resolvedOperational = res.operational;

      // If the server has no active stays/arrivals/departures on ephemeral disk (e.g. after a restart),
      // automatically restore the latest cloud-persisted snapshot from Firestore and re-hydrate the server.
      const serverIsEmpty = Boolean(
        res.authorized &&
          resolvedOperational &&
          !resolvedOperational.isSynthetic &&
          (resolvedOperational.guests?.length ?? 0) === 0 &&
          (resolvedOperational.arrivals?.length ?? 0) === 0 &&
          (resolvedOperational.departures?.length ?? 0) === 0
      );

      if (serverIsEmpty && resolvedOperational && auth.currentUser?.emailVerified) {
        try {
          const cloudSnap = await loadFirestoreOperationalSnapshot(propertyId);
          if (
            cloudSnap &&
            (cloudSnap.guests.length > 0 ||
              cloudSnap.arrivals.length > 0 ||
              cloudSnap.departures.length > 0)
          ) {
            resolvedOperational = mergeFirestoreSnapshotIntoOperational(
              resolvedOperational,
              cloudSnap
            );
            const hydrateKey = `${propertyId}:${cloudSnap.contentSignature || cloudSnap.updatedAt}`;
            if (!cloudRestoreHydratedRef.current.has(hydrateKey)) {
              cloudRestoreHydratedRef.current.add(hydrateKey);
              void hbaContextService
                .restoreOperationalSnapshot(
                  userId,
                  propertyId,
                  cloudSnap as unknown as Record<string, unknown>
                )
                .catch(() => {
                  // Allow retry on next cycle if transient network failure
                  cloudRestoreHydratedRef.current.delete(hydrateKey);
                });
            }
          }
        } catch {
          // Non-fatal: continue with server operational summary
        }
      }

      setAuthorized(res.authorized);
      setDenialReason(res.denialReason);
      setOperationalContext(resolvedOperational);
      operationalSnapshotRef.current = resolvedOperational;
      const nowIso = new Date().toISOString();
      setLastUpdatedAt(nowIso);
      lastUpdatedAtMsRef.current = Date.now();
      return { ...res, operational: resolvedOperational };
    } catch {
      setAuthorized(false);
      setDenialReason('HBA context verification failed.');
      setOperationalContext(null);
      operationalSnapshotRef.current = null;
      return null;
    }
  }, []);

  // Bootstrap property catalogue, categories, and live system status (zero synthetic personas)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [boot, status] = await Promise.all([
          securityContextService.fetchBootstrap(),
          securityContextService.fetchSystemStatus(),
        ]);
        if (!active) return;
        setProperties(boot.properties);
        setCategories(boot.categories);
        setConnectionState(status);

        const prefs = localPersistence.loadPrefs();
        const validPropIds = new Set(boot.properties.map((p) => p.id));
        const resolvedPropertyId =
          prefs.activePropertyId && validPropIds.has(prefs.activePropertyId)
            ? prefs.activePropertyId
            : boot.properties[0]?.id ?? 'BSCP';
        setActivePropertyId(resolvedPropertyId);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Listen to live Firebase Auth state changes & wire Firestore Knowledge Cloud Sync
  useEffect(() => {
    let unsubscribeCloud: (() => void) | null = null;
    let cancelled = false;
    let hasCompletedInitialCloudSync = false;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubscribeCloud) {
        unsubscribeCloud();
        unsubscribeCloud = null;
      }
      hasCompletedInitialCloudSync = false;

      if (cancelled) return;

      if (!user) {
        setWorkspaceAccessToken(null);
        setWorkspaceAccessTokenState(null);
        setFirebaseUser(null);
        setFirebaseIdentity(null);
        setAuthorized(false);
        setDenialReason('Sign in with an authorised Google account to access HBA Admin Hub.');
        setOperationalContext(null);
        operationalSnapshotRef.current = null;
        setLastUpdateReport(null);
        setCloudSyncState('idle');
        setCloudSyncedDocsCount(0);
        setAuthReady(true);
        setContextRevision((r) => r + 1);
        return;
      }

      setFirebaseUser(user);
      setAuthError(null);
      setCloudSyncState('syncing');

      try {
        const localProfile = await firebaseCloudService.ensureUserProfile(user);
        if (cancelled) return;

        // Authoritative server check against live Authorized User Directory
        const initialProp = activePropertyRef.current || 'BSCP';
        const serverCtx = await loadOperationalFor(`fb:${user.uid}`, initialProp);
        if (cancelled) return;

        const resolvedIdentity =
          serverCtx?.identity && serverCtx.identity.id.startsWith('fb:')
            ? serverCtx.identity
            : localProfile;

        setFirebaseIdentity(resolvedIdentity);

        const preferredProp =
          resolvedIdentity.assignedProperties.length > 0
            ? resolvedIdentity.assignedProperties.includes(initialProp)
              ? initialProp
              : resolvedIdentity.assignedProperties[0]
            : initialProp;

        if (preferredProp !== initialProp) {
          setActivePropertyId(preferredProp);
          localPersistence.savePrefs({
            activeUserId: resolvedIdentity.id,
            activePropertyId: preferredProp,
          });
          await loadOperationalFor(resolvedIdentity.id, preferredProp);
        } else {
          localPersistence.savePrefs({
            activeUserId: resolvedIdentity.id,
            activePropertyId: preferredProp,
          });
        }

        setContextRevision((r) => r + 1);
        setAuthReady(true);

        // Subscribe to real-time Firestore Knowledge Sources (never auto-seeding synthetic docs,
        // and never treating offline cache snapshots as empty cloud collections)
        unsubscribeCloud = firebaseCloudService.subscribeKnowledgeSources(
          user,
          (cloudDocs, meta) => {
            if (cancelled) return;

            const liveDocs = cloudDocs.filter((d) => !d.isDemonstrationSample);
            if (meta.fromCache && liveDocs.length === 0) {
              // Still connecting to Firestore backend; wait for live server snapshot
              return;
            }

            setCloudSyncedDocsCount(liveDocs.length);
            setCloudSyncState('synced');

            if (liveDocs.length > 0 && resolvedIdentity.identityMode === 'Firebase Auth') {
              const targetProp = activePropertyRef.current || preferredProp;
              void knowledgeService
                .syncCloudSources({
                  userId: resolvedIdentity.id,
                  propertyId: targetProp,
                  sources: liveDocs,
                })
                .then(async () => {
                  if (cancelled) return;
                  setCloudSyncRevision((r) => r + 1);
                  const isSubsequentCloudUpdate = hasCompletedInitialCloudSync;
                  hasCompletedInitialCloudSync = true;

                  if (autoUpdateEnabledRef.current) {
                    const prevSnap = operationalSnapshotRef.current;
                    const refreshed = await loadOperationalFor(resolvedIdentity.id, targetProp);
                    if (!cancelled && isSubsequentCloudUpdate && refreshed?.operational) {
                      const diffReport = computeOperationalUpdateReport({
                        prev: prevSnap,
                        next: refreshed.operational,
                        propertyId: targetProp,
                        trigger: 'auto',
                      });
                      if (diffReport.hasDataChanges) {
                        setLastUpdateReport(diffReport);
                      }
                    }
                  }
                })
                .catch(() => {
                  // Server mirror is best-effort
                });
            }
          },
          () => {
            if (!cancelled) {
              setCloudSyncState('error');
            }
          }
        );
      } catch (err) {
        if (!cancelled) {
          setAuthError(
            err instanceof Error ? err.message : 'Unable to initialise verified HBA profile.'
          );
          setCloudSyncState('error');
          setAuthReady(true);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribeAuth();
      if (unsubscribeCloud) unsubscribeCloud();
    };
  }, [loadOperationalFor]);

  const activeIdentity = firebaseIdentity ?? UNAUTHENTICATED_IDENTITY;
  const activeProperty =
    properties.find((p) => p.id === activePropertyId) ?? null;

  const selectIdentity = useCallback(() => {
    // Live mode uses the authenticated Google account only
  }, []);

  const selectProperty = useCallback(
    (propertyId: string) => {
      setActivePropertyId(propertyId);
      setLastUpdateReport(null);
      localPersistence.savePrefs({ activePropertyId: propertyId });
      setContextRevision((r) => r + 1);
      if (firebaseUser) {
        void loadOperationalFor(`fb:${firebaseUser.uid}`, propertyId);
      }
    },
    [firebaseUser, loadOperationalFor]
  );

  const triggerLiveUpdate = useCallback(
    async (options?: TriggerLiveUpdateOptions): Promise<OperationalUpdateReport | null> => {
      const currentUser = firebaseUser ?? auth.currentUser;
      if (!currentUser) return null;
      if (autoSyncLockRef.current) return null;

      const trigger = options?.trigger ?? 'manual';
      const userId = `fb:${currentUser.uid}`;
      const propId = activePropertyRef.current;
      const canViewReports =
        activeIdentity.capabilities.includes('reports.view') || Boolean(options?.accessTokenOverride);
      const effectiveToken = options?.accessTokenOverride ?? workspaceAccessToken;
      const prevSnap =
        options?.beforeSnapshot !== undefined
          ? options.beforeSnapshot
          : operationalSnapshotRef.current;

      autoSyncLockRef.current = true;
      setIsUpdatingOperational(true);

      let discoveredFilesCount = 0;
      let checkedDirectory = false;
      let checkedGmail = false;
      let syncWarning: string | undefined;
      const importedFiles: string[] = [...(options?.importedFiles ?? [])];

      try {
        if (options?.rescanDirectory !== false && canViewReports) {
          try {
            const scanRes = await reportDirectoryService.scanDirectory({
              userId,
              propertyId: propId,
            });
            discoveredFilesCount = scanRes.discovered ?? 0;
            checkedDirectory = true;
          } catch {
            // Best-effort directory scan
          }
        }

        if (options?.pullGmail && effectiveToken && canViewReports) {
          try {
            const tz =
              operationalSnapshotRef.current?.briefingSchedule?.timezone ??
              activeProperty?.timezone ??
              'Australia/Hobart';
            const syncRes = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
              accessToken: effectiveToken,
              userId,
              propertyId: propId,
              timezone: tz,
              daysBack: trigger === 'manual' ? 7 : 3,
              onlyNewerThanSaved: trigger !== 'manual',
            });
            importedFiles.push(...syncRes.importedFiles);
            checkedGmail = true;
            initialSessionGmailCheckedRef.current.add(propId);
          } catch (err) {
            if (err instanceof WorkspaceAuthError) {
              setWorkspaceAccessToken(null);
              setWorkspaceAccessTokenState(null);
              syncWarning = err.message;
            } else if (err instanceof WorkspaceQuotaError) {
              // Keep workspaceAccessToken intact — Google permissions are valid
              syncWarning = err.message;
            } else if (err instanceof Error) {
              syncWarning = err.message;
            }
          }
        }

        const latestCtx = await loadOperationalFor(userId, propId);
        const report = computeOperationalUpdateReport({
          prev: prevSnap,
          next: latestCtx?.operational ?? null,
          propertyId: propId,
          trigger,
          importedFiles,
          discoveredFilesCount,
          uploadedFileName: options?.uploadedFileName,
          checkedGmail,
          checkedDirectory,
          syncWarning,
        });

        if (trigger === 'manual' || report.hasDataChanges) {
          setLastUpdateReport(report);
        }

        return report;
      } finally {
        setIsUpdatingOperational(false);
        autoSyncLockRef.current = false;
      }
    },
    [
      activeIdentity.capabilities,
      activeProperty?.timezone,
      firebaseUser,
      loadOperationalFor,
      workspaceAccessToken,
    ]
  );

  const signInWithGoogle = useCallback(
    async (options?: SignInWithGoogleOptions): Promise<string | null> => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const { accessToken } = await firebaseCloudService.signInWithGoogle();
        setWorkspaceAccessTokenState(accessToken);
        if (accessToken && !options?.skipAutoPull && autoUpdateEnabledRef.current) {
          // Mark initial session check immediately so the 3s auto-update timer does not fire a second Gmail pull
          initialSessionGmailCheckedRef.current.add(activePropertyRef.current);
          window.setTimeout(() => {
            void triggerLiveUpdate({
              trigger: 'auto',
              pullGmail: true,
              rescanDirectory: true,
              accessTokenOverride: accessToken,
            });
          }, 250);
        }
        return accessToken;
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.';
        if (/access_denied|403|popup-closed-by-user/i.test(raw)) {
          setAuthError(
            'Google blocked or closed the Gmail & Drive sign-in popup. If you saw "Error 403: access_denied", add your Gmail address under Test users in Google Cloud Console (project ffjrthyf → Google Auth Platform → Audience), then retry.'
          );
        } else {
          setAuthError(raw);
        }
        return null;
      } finally {
        setAuthBusy(false);
      }
    },
    [triggerLiveUpdate]
  );

  const signInBasicGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await firebaseCloudService.signInWithBasicGoogle();
      setWorkspaceAccessTokenState(null);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Basic Google Sign-In was cancelled or blocked.';
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      setWorkspaceAccessTokenState(null);
      await firebaseCloudService.signOut();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const clearWorkspaceToken = useCallback(() => {
    setWorkspaceAccessToken(null);
    setWorkspaceAccessTokenState(null);
  }, []);

  const refreshOperationalContext = useCallback(async () => {
    if (!firebaseUser) return;
    await loadOperationalFor(`fb:${firebaseUser.uid}`, activePropertyId);
  }, [activePropertyId, firebaseUser, loadOperationalFor]);

  const dismissAutoSyncNotice = useCallback(() => {
    setLastAutoSyncNotice(null);
  }, []);

  // Automatic Live Auto-Update & Scheduled 07:00 / 12:00 / 16:00 (+ 07:15 / 12:15 / 16:15) Watcher:
  // 1) Polls operational context & rescans Reports Directory every 45s (and on tab visibility focus) when Auto-Update is enabled.
  // 2) Checks Gmail right after 07:00, 12:00, 16:00 email runs (so 07:00+ Stay Lists with Mobile Phone & Phone fields import promptly)
  //    AND at the +15m AI Briefing slots (07:15, 12:15, 16:15).
  // 3) Records an itemized List of Changes whenever an automatic update brings in changed guest/operational data.
  useEffect(() => {
    if (
      !autoUpdateEnabled ||
      !authorized ||
      !firebaseUser ||
      !activeIdentity.id ||
      activeIdentity.id === 'unauthenticated'
    ) {
      return;
    }

    const canViewReports = activeIdentity.capabilities.includes('reports.view');

    const runAutoUpdateCycle = async () => {
      if (autoSyncLockRef.current) return;

      const userId = `fb:${firebaseUser.uid}`;
      const propId = activePropertyId;
      const prevSnap = operationalSnapshotRef.current;

      autoSyncLockRef.current = true;
      let discoveredFilesCount = 0;

      try {
        if (canViewReports) {
          try {
            const scanRes = await reportDirectoryService.scanDirectory({
              userId,
              propertyId: propId,
            });
            discoveredFilesCount = scanRes.discovered ?? 0;
          } catch {
            // Ignore directory scan transient failure
          }
        }

        const latestCtx = await loadOperationalFor(userId, propId);
        const sched = latestCtx?.operational?.briefingSchedule;
        const propTz = sched?.timezone ?? activeProperty?.timezone ?? 'Australia/Hobart';

        let importedFiles: string[] = [];
        let checkedGmail = false;

        if (workspaceAccessToken && canViewReports) {
          // 0) Initial session check: ensure the latest emailed Stay list.pdf / daily reports are pulled once per property session
          if (!initialSessionGmailCheckedRef.current.has(propId)) {
            initialSessionGmailCheckedRef.current.add(propId);
            setAutoBriefingSyncing(true);
            try {
              const syncRes = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
                accessToken: workspaceAccessToken,
                userId,
                propertyId: propId,
                timezone: propTz,
                daysBack: 3,
                onlyNewerThanSaved: true,
              });
              importedFiles.push(...syncRes.importedFiles);
              checkedGmail = true;
            } catch (err) {
              if (err instanceof WorkspaceAuthError) {
                setWorkspaceAccessToken(null);
                setWorkspaceAccessTokenState(null);
              }
            } finally {
              setAutoBriefingSyncing(false);
            }
          }

          // A) Check immediately after 07:00 / 12:00 / 16:00 email arrival window
          const emailWindowKey = getCurrentEmailArrivalWindowKey(
            sched?.emailTimes ?? ['07:00', '12:00', '16:00'],
            propTz
          );
          if (emailWindowKey) {
            const emailMemKey = `${propId}:${emailWindowKey}:gmail`;
            const emailStorageKey = `hba.autoEmailSlot.${propId}`;
            let lastEmailSlot: string | null = null;
            try {
              lastEmailSlot = window.localStorage.getItem(emailStorageKey);
            } catch {
              lastEmailSlot = null;
            }
            if (
              lastEmailSlot !== emailWindowKey &&
              !attemptedAutoSlotsRef.current.has(emailMemKey)
            ) {
              attemptedAutoSlotsRef.current.add(emailMemKey);
              setAutoBriefingSyncing(true);
              try {
                const syncRes = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
                  accessToken: workspaceAccessToken,
                  userId,
                  propertyId: propId,
                  timezone: propTz,
                  daysBack: 1,
                  onlyNewerThanSaved: true,
                });
                importedFiles.push(...syncRes.importedFiles);
                checkedGmail = true;
                if (syncRes.importedFiles.length > 0) {
                  try {
                    window.localStorage.setItem(emailStorageKey, emailWindowKey);
                  } catch {
                    // Ignore storage quota errors
                  }
                }
              } catch (err) {
                if (err instanceof WorkspaceAuthError) {
                  setWorkspaceAccessToken(null);
                  setWorkspaceAccessTokenState(null);
                }
              } finally {
                setAutoBriefingSyncing(false);
              }
            }
          }

          // B) Check scheduled +15m AI Briefing slot (07:15, 12:15, 16:15)
          if (sched && sched.enabled && sched.currentSlotKey) {
            const slotKey = sched.currentSlotKey;
            const slotTimeLabel = slotKey.split('@')[1] ?? slotKey;
            const storageKey = `hba.autoGmailSlot.${propId}`;
            let lastGmailSlot: string | null = null;
            try {
              lastGmailSlot = window.localStorage.getItem(storageKey);
            } catch {
              lastGmailSlot = null;
            }
            const memKey = `${propId}:${slotKey}:gmail`;

            if (lastGmailSlot !== slotKey && !attemptedAutoSlotsRef.current.has(memKey)) {
              attemptedAutoSlotsRef.current.add(memKey);
              setAutoBriefingSyncing(true);
              try {
                const serverSlotNeedsBriefing =
                  sched.lastAutoRunSlot !== slotKey &&
                  (latestCtx?.operational?.activeReportsCount ?? 0) > 0;
                const syncRes = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
                  accessToken: workspaceAccessToken,
                  userId,
                  propertyId: propId,
                  timezone: propTz,
                  daysBack: 1,
                  triggerSlot: slotKey,
                  forceBriefingIfActiveReports: serverSlotNeedsBriefing,
                  onlyNewerThanSaved: true,
                });
                importedFiles.push(...syncRes.importedFiles);
                checkedGmail = true;
                try {
                  window.localStorage.setItem(storageKey, slotKey);
                } catch {
                  // Ignore storage quota errors
                }
                if (syncRes.importedFiles.length > 0 || syncRes.briefing) {
                  setLastAutoSyncNotice(
                    `Scheduled ${slotTimeLabel} Auto-Briefing: ${syncRes.summaryMessage}`
                  );
                }
              } catch (err) {
                if (err instanceof WorkspaceAuthError) {
                  setWorkspaceAccessToken(null);
                  setWorkspaceAccessTokenState(null);
                }
              } finally {
                setAutoBriefingSyncing(false);
              }
            }
          }
        }

        const finalCtx =
          importedFiles.length > 0 ? await loadOperationalFor(userId, propId) : latestCtx;

        const diffReport = computeOperationalUpdateReport({
          prev: prevSnap,
          next: finalCtx?.operational ?? null,
          propertyId: propId,
          trigger: 'auto',
          importedFiles,
          discoveredFilesCount,
          checkedGmail,
          checkedDirectory: canViewReports,
        });

        if (diffReport.hasDataChanges) {
          setLastUpdateReport(diffReport);
        }
      } finally {
        autoSyncLockRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runAutoUpdateCycle();
    }, 3_000);

    const intervalId = window.setInterval(() => {
      void runAutoUpdateCycle();
    }, 45_000);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastUpdatedAtMsRef.current > 20_000
      ) {
        void runAutoUpdateCycle();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    activeIdentity.capabilities,
    activeIdentity.id,
    activeProperty?.timezone,
    activePropertyId,
    autoUpdateEnabled,
    authorized,
    firebaseUser,
    loadOperationalFor,
    workspaceAccessToken,
  ]);

  // Automatically archive real 07:00 / 12:00 / 16:00 daily dashboard reports into Firestore
  const mirroredBriefingStampRef = useRef<string>('');
  useEffect(() => {
    if (
      !authorized ||
      !firebaseUser ||
      !firebaseUser.emailVerified ||
      !activeIdentity.capabilities.includes('dashboard.view') ||
      !operationalContext?.briefingGeneratedAt
    ) {
      return;
    }
    const stampKey = `${activePropertyId}:${operationalContext.briefingGeneratedAt}`;
    if (mirroredBriefingStampRef.current === stampKey) return;
    mirroredBriefingStampRef.current = stampKey;

    const userId = `fb:${firebaseUser.uid}`;
    let cancelled = false;
    void (async () => {
      try {
        const serverReports = await dashboardHistoryService.fetchServerDailyReports({
          userId,
          propertyId: activePropertyId,
        });
        if (cancelled || serverReports.length === 0) return;
        // Mirror the most recent 7 daily reports to Firestore (idempotent slot merge)
        for (const rep of serverReports.slice(0, 7)) {
          if (cancelled) break;
          await dashboardHistoryService.upsertFirestoreDailyReport(
            rep,
            firebaseUser,
            activeIdentity.name
          );
        }
      } catch {
        // Non-blocking background persistence; user can still capture manually from History tab
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeIdentity.capabilities,
    activeIdentity.name,
    activePropertyId,
    authorized,
    firebaseUser,
    operationalContext?.briefingGeneratedAt,
  ]);

  // Automatically persist the latest Stay List, arrivals, and departures snapshot into Cloud Firestore
  // so Park Planning Map Live Stays, Guests, and Today survive server restarts.
  useEffect(() => {
    if (
      !authorized ||
      !firebaseUser ||
      !firebaseUser.emailVerified ||
      !operationalContext ||
      !hasPersistableOperationalStays(operationalContext)
    ) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        if (cancelled) return;
        await saveFirestoreOperationalSnapshot(
          operationalContext,
          firebaseUser,
          activeIdentity.name
        );
      } catch {
        // Non-blocking background cloud backup
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeIdentity.name, authorized, firebaseUser, operationalContext]);

  const hasCapability = useCallback(
    (cap: HbaCapability) => {
      if (!authorized) return false;
      return activeIdentity.capabilities.includes(cap);
    },
    [activeIdentity, authorized]
  );

  return (
    <SecurityContext.Provider
      value={{
        loading,
        authReady,
        authBusy,
        authError,
        firebaseUser,
        firebaseIdentity,
        workspaceAccessToken,
        workspaceConnected: Boolean(firebaseUser && workspaceAccessToken),
        cloudSyncState,
        cloudSyncedDocsCount,
        cloudSyncRevision,
        properties,
        identities,
        categories,
        activeIdentity,
        activePropertyId,
        activeProperty,
        authorized,
        denialReason,
        operationalContext,
        connectionState,
        contextRevision,
        selectIdentity,
        selectProperty,
        signInWithGoogle,
        signInBasicGoogle,
        signOutGoogle,
        clearWorkspaceToken,
        refreshStatus,
        refreshOperationalContext,
        hasCapability,
        autoBriefingSyncing,
        lastAutoSyncNotice,
        dismissAutoSyncNotice,
        autoUpdateEnabled,
        setAutoUpdateEnabled,
        isUpdatingOperational,
        lastUpdatedAt,
        lastUpdateReport,
        dismissUpdateReport,
        triggerLiveUpdate,
      }}
    >
      {children}
    </SecurityContext.Provider>
  );
};

export function useSecurityContext(): SecurityContextValue {
  const ctx = useContext(SecurityContext);
  if (!ctx) {
    throw new Error('useSecurityContext must be used inside SecurityContextProvider');
  }
  return ctx;
}
