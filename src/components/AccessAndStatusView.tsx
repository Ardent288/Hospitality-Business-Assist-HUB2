import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Cloud,
  ExternalLink,
  Loader2,
  LogOut,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { firebaseCloudService } from '../services/firebaseCloudService';
import { governanceService } from '../services/governanceService';
import { userDirectoryService } from '../services/userDirectoryService';
import { getConnectionStatusTone } from '../theme/hbaTheme';
import type {
  AuditLogEntry,
  AuthorizedUserRecord,
  ConnectionStatus,
  HbaUserRole,
  HbaFirebaseIdentityMapping,
  PropertyId,
} from '../types/hba';
import { CHECK_UPDATES_EVENT } from './AppUpdateBanner';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ModelUsageGauge } from './ModelUsageGauge';

interface SecurityAuditResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface VersionStatus {
  version: string;
  buildId: string;
  persistence: {
    persistedOnDisk: boolean;
    lastSavedAt: string | null;
    totalRecords: number;
  };
}

function formatAuditTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const AccessAndStatusView: React.FC = () => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    properties,
    authorized,
    denialReason,
    connectionState,
    firebaseUser,
    workspaceConnected,
    authBusy,
    authError,
    cloudSyncState,
    cloudSyncedDocsCount,
    signInWithGoogle,
    signInBasicGoogle,
    signOutGoogle,
    refreshStatus,
  } = useSecurityContext();

  const isAdmin =
    authorized &&
    (activeIdentity.role === 'admin' || activeIdentity.capabilities.includes('settings.view'));

  const [runningAudit, setRunningAudit] = useState(false);
  const [auditResults, setAuditResults] = useState<SecurityAuditResult[]>([]);
  const [versionInfo, setVersionInfo] = useState<VersionStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckNote, setUpdateCheckNote] = useState<string | null>(null);

  // User Setup Management state (Admin)
  const [users, setUsers] = useState<AuthorizedUserRecord[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [usersSuccess, setUsersSuccess] = useState<string | null>(null);
  const [showAddUserForm, setShowAddUserForm] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<HbaUserRole>('manager');
  const [newUserProps, setNewUserProps] = useState<PropertyId[]>(['BSCP']);
  const [newUserNotes, setNewUserNotes] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappings, setMappings] = useState<HbaFirebaseIdentityMapping[] | null>(null);
  const [mappingUserId, setMappingUserId] = useState('');
  const [mappingUid, setMappingUid] = useState('');
  const [mappingOrganisation, setMappingOrganisation] = useState('');
  const [mappingConfirmed, setMappingConfirmed] = useState(false);
  const [mappingBusy, setMappingBusy] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [projectionJobs, setProjectionJobs] = useState<Array<{ id: string; attempts: number; lastError?: string }>>([]);
  const selectedMappingUser = useRef('');

  const selectMappingUser = async (userId: string) => {
    selectedMappingUser.current = userId;
    setMappingUserId(userId);
    setMappingConfirmed(false);
    setProjectionJobs([]);
    if (!userId) return;
    try {
      const jobs = await userDirectoryService.listCaptureProjectionJobs(userId, activePropertyId);
      if (selectedMappingUser.current === userId) setProjectionJobs(jobs);
    } catch (error) {
      if (selectedMappingUser.current === userId) {
        setMappingError(error instanceof Error ? error.message : 'Unable to load Capture projection jobs.');
      }
    }
  };

  const loadMappings = async () => {
    setMappingBusy(true);
    setMappingError(null);
    try {
      setMappings(await userDirectoryService.listFirebaseMappings(activePropertyId));
    } catch (error) {
      setMappings(null);
      setMappingError(error instanceof Error ? error.message : 'Unable to load Firebase mappings.');
    } finally {
      setMappingBusy(false);
    }
  };

  const manageMapping = async (action: 'approve' | 'revoke' | 'retry') => {
    if (!mappingUserId) {
      setMappingError('Select a user.');
      return;
    }
    setMappingBusy(true);
    setMappingError(null);
    try {
      if (action === 'approve') {
        await userDirectoryService.approveFirebaseMapping({
          userId: mappingUserId, propertyId: activePropertyId,
          firebaseUid: mappingUid.trim(), organisationId: mappingOrganisation.trim(),
          bindingConfirmed: mappingConfirmed,
        });
      } else if (action === 'revoke') {
        await userDirectoryService.revokeFirebaseMapping(mappingUserId, activePropertyId);
      } else {
        await userDirectoryService.retryFirebaseProjection(mappingUserId, activePropertyId);
      }
      setMappings(await userDirectoryService.listFirebaseMappings(activePropertyId));
      setProjectionJobs(await userDirectoryService.listCaptureProjectionJobs(mappingUserId, activePropertyId));
      setMappingConfirmed(false);
    } catch (error) {
      setMappings(null);
      setMappingError(error instanceof Error ? error.message : 'Unable to update Firebase mapping.');
    } finally {
      setMappingBusy(false);
    }
  };

  const provisionOrganisation = async () => {
    setMappingBusy(true);
    setMappingError(null);
    try {
      await userDirectoryService.provisionCaptureOrganisation(mappingOrganisation.trim());
      setUsersSuccess('Capture organisation provisioned for the emulator.');
    } catch (error) {
      setMappingError(error instanceof Error ? error.message : 'Unable to provision Capture organisation.');
    } finally {
      setMappingBusy(false);
    }
  };

  // Governance Audit Logs (server + live Firestore merged)
  const [serverLogs, setServerLogs] = useState<AuditLogEntry[]>([]);
  const [cloudLogs, setCloudLogs] = useState<AuditLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [actionFilter, setActionFilter] = useState('All');

  const loadVersionInfo = useCallback(async (manual = false) => {
    if (manual) {
      setCheckingUpdate(true);
      setUpdateCheckNote(null);
      window.dispatchEvent(new Event(CHECK_UPDATES_EVENT));
    }
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as VersionStatus;
        setVersionInfo(data);
        if (manual) {
          setUpdateCheckNote(
            `Checked at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} — running ${data.version}.`
          );
        }
      }
    } catch {
      if (manual) {
        setUpdateCheckNote('Unable to reach server version endpoint (check network connection).');
      }
    } finally {
      if (manual) setCheckingUpdate(false);
    }
  }, []);

  const loadAuthorizedUsers = useCallback(async () => {
    if (!isAdmin) {
      setUsers([]);
      return;
    }
    setUsersLoading(true);
    setUsersError(null);
    try {
      const list = await userDirectoryService.listUsers(activePropertyId);
      setUsers(list);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to load authorized users.');
    } finally {
      setUsersLoading(false);
    }
  }, [activePropertyId, isAdmin]);

  const loadGovernanceData = useCallback(async () => {
    if (!authorized) {
      setServerLogs([]);
      return;
    }
    setLogsLoading(true);
    try {
      const logs = await governanceService.listAuditLogs({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        limit: 60,
      });
      setServerLogs(logs);
    } catch {
      // Keep prior state if denied or offline
    } finally {
      setLogsLoading(false);
    }
  }, [activeIdentity.id, activePropertyId, authorized]);

  useEffect(() => {
    void loadVersionInfo(false);
  }, [loadVersionInfo]);

  useEffect(() => {
    void loadAuthorizedUsers();
  }, [loadAuthorizedUsers]);

  useEffect(() => {
    void loadGovernanceData();
  }, [loadGovernanceData]);

  // Subscribe to live Firestore audit logs when signed in
  useEffect(() => {
    if (!firebaseUser) {
      setCloudLogs([]);
      return;
    }
    const unsub = firebaseCloudService.subscribeAuditLogs(
      firebaseUser,
      (entries) => setCloudLogs(entries),
      () => {}
    );
    return () => unsub();
  }, [firebaseUser]);

  const toggleNewUserProperty = (propId: PropertyId) => {
    setNewUserProps((prev) => {
      if (prev.includes(propId)) {
        const next = prev.filter((p) => p !== propId);
        return next.length > 0 ? next : [propId];
      }
      return [...prev, propId];
    });
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    setUsersError(null);
    setUsersSuccess(null);
    try {
      const created = await userDirectoryService.addUser({
        propertyId: activePropertyId,
        email: newUserEmail,
        displayName: newUserName,
        role: newUserRole,
        assignedProperties: newUserRole === 'admin' ? ['BSCP', 'DEMO-RMS'] : newUserProps,
        notes: newUserNotes,
      });
      setUsers((prev) => [...prev, created]);
      setUsersSuccess(
        `Added ${created.displayName} (${created.email}) as ${created.role}. They can now sign in with Google.`
      );
      setNewUserEmail('');
      setNewUserName('');
      setNewUserRole('manager');
      setNewUserProps(['BSCP']);
      setNewUserNotes('');
      setShowAddUserForm(false);
      void loadGovernanceData();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to add user.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleRoleChange = async (user: AuthorizedUserRecord, nextRole: HbaUserRole) => {
    setBusyUserId(user.id);
    setUsersError(null);
    setUsersSuccess(null);
    try {
      const updated = await userDirectoryService.updateUser({
        userId: user.id,
        propertyId: activePropertyId,
        role: nextRole,
        assignedProperties: nextRole === 'admin' ? ['BSCP', 'DEMO-RMS'] : user.assignedProperties,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setUsersSuccess(`Updated ${updated.email} to role "${updated.role}".`);
      void loadGovernanceData();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to update user role.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleUserActive = async (user: AuthorizedUserRecord) => {
    setBusyUserId(user.id);
    setUsersError(null);
    setUsersSuccess(null);
    try {
      const updated = await userDirectoryService.updateUser({
        userId: user.id,
        propertyId: activePropertyId,
        active: !user.active,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setUsersSuccess(
        updated.active
          ? `Reactivated access for ${updated.email}.`
          : `Suspended access for ${updated.email}.`
      );
      void loadGovernanceData();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to update user status.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleUserProperty = async (user: AuthorizedUserRecord, propId: PropertyId) => {
    const hasProp = user.assignedProperties.includes(propId);
    const nextProps = hasProp
      ? user.assignedProperties.filter((p) => p !== propId)
      : [...user.assignedProperties, propId];
    if (nextProps.length === 0) return;

    setBusyUserId(user.id);
    setUsersError(null);
    setUsersSuccess(null);
    try {
      const updated = await userDirectoryService.updateUser({
        userId: user.id,
        propertyId: activePropertyId,
        assignedProperties: nextProps,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setUsersSuccess(`Updated assigned properties for ${updated.email}.`);
      void loadGovernanceData();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to update properties.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemoveUser = async (user: AuthorizedUserRecord) => {
    setBusyUserId(user.id);
    setUsersError(null);
    setUsersSuccess(null);
    try {
      await userDirectoryService.removeUser({
        userId: user.id,
        propertyId: activePropertyId,
      });
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setConfirmRemoveId(null);
      setUsersSuccess(`Removed ${user.email} from authorized users.`);
      void loadGovernanceData();
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to remove user.');
    } finally {
      setBusyUserId(null);
    }
  };

  const mergedAuditLogs = useMemo(() => {
    const byId = new Map<string, AuditLogEntry>();
    for (const entry of serverLogs) byId.set(entry.id, entry);
    for (const entry of cloudLogs) byId.set(entry.id, entry);
    return Array.from(byId.values())
      .filter((entry) => actionFilter === 'All' || entry.action === actionFilter)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50);
  }, [serverLogs, cloudLogs, actionFilter]);

  const statusRows: Array<{ label: string; value: ConnectionStatus; note: string }> = [
    { label: 'AI Text Service', value: connectionState.aiService, note: connectionState.details.aiModelText },
    { label: 'Gemini Live Voice Service', value: connectionState.voiceService, note: connectionState.details.aiModelVoice },
    {
      label: 'External Web Grounding (Google Search)',
      value: connectionState.webSearch,
      note: 'Live external web search & URL context alongside internal HBA data',
    },
    {
      label: 'Cloud Firestore Database',
      value: connectionState.firestoreDb ?? 'Not configured',
      note: firebaseUser
        ? `Long-polling cloud sync ${cloudSyncState} (${cloudSyncedDocsCount} live Knowledge docs)`
        : 'Provisioned & ready — sign in with Google to enable real-time multi-device sync',
    },
    {
      label: 'Firebase Authentication (Google Sign-In)',
      value: connectionState.firebaseAuth ?? 'Not configured',
      note: firebaseUser
        ? `Signed in as ${firebaseUser.email ?? firebaseUser.displayName}`
        : 'Ready — verified Bearer tokens enforced server-side against Authorized Users',
    },
    {
      label: 'Gmail & Google Drive (Read-only)',
      value: workspaceConnected ? 'Connected' : 'Not connected',
      note: workspaceConnected
        ? `Active in-memory session for ${firebaseUser?.email ?? 'Google account'} — pulls 07:00, 12:00 & 16:00 emailed reports (+15m auto-briefing) and Drive Knowledge docs`
        : 'Sign in with Google to pull 07:00, 12:00 & 16:00 emailed reports and sync Google Drive Knowledge Library',
    },
    {
      label: 'HBA Knowledge Base Registry',
      value: connectionState.knowledgeBase,
      note: versionInfo?.persistence.persistedOnDisk
        ? `Persisted to disk (${versionInfo.persistence.totalRecords} live documents; zero synthetic samples)`
        : 'Live governed catalogue (Google Drive & uploads)',
    },
    {
      label: 'Gemini File Search Store',
      value: connectionState.fileSearchStore,
      note: connectionState.details.fileSearchStoreName ?? 'Initialised on first document upload when GEMINI_API_KEY is set',
    },
    {
      label: 'Operational Data Mode',
      value: connectionState.operationalData,
      note: '100% live from 07:00, 12:00 & 16:00 emailed reports (auto-briefed at 07:15, 12:15 & 16:15), Google Drive, or uploaded NewBook exports',
    },
    {
      label: 'Direct PMS API (NewBook / RMS)',
      value: connectionState.pmsIntegration,
      note: 'No direct PMS API credentials — reports arrive via 07:00, 12:00 & 16:00 email runs, Google Drive, or Reports & NewBook uploads',
    },
    { label: 'Microsoft Authentication / M365', value: connectionState.microsoftAuth, note: 'Not configured' },
  ];

  const runFailClosedSuite = async () => {
    setRunningAudit(true);
    const results: SecurityAuditResult[] = [];

    // 1. Unauthenticated context request fails closed
    const unauthCtx = await fetch('/api/hba/context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: '', propertyId: 'BSCP' }),
    });
    results.push({
      name: 'Unauthenticated request fails closed (no Bearer token → 403)',
      passed: unauthCtx.status === 403,
      detail:
        unauthCtx.status === 403
          ? 'PASS: Returned 403 — unauthenticated caller received zero operational data.'
          : `FAIL: Expected 403, received HTTP ${unauthCtx.status}.`,
    });

    // 2. Legacy demo profile ID rejected without verified Google token
    const demoProbe = await fetch('/api/hba/context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'phil', propertyId: 'BSCP' }),
    });
    results.push({
      name: 'Demo persona bypass blocked (userId=phil without token → 403)',
      passed: demoProbe.status === 403,
      detail:
        demoProbe.status === 403
          ? 'PASS: Returned 403 — synthetic demo bypass is disabled in live mode.'
          : `FAIL: Expected 403, received HTTP ${demoProbe.status}.`,
    });

    // 3. Spoofed Firebase Bearer token rejected
    const fakeFbRes = await fetch('/api/hba/context', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.fake.token',
      },
      body: JSON.stringify({ userId: 'fb:spoofed-uid', propertyId: 'BSCP' }),
    });
    results.push({
      name: 'Spoofed Firebase ID token rejected server-side (→ 403)',
      passed: fakeFbRes.status === 403,
      detail:
        fakeFbRes.status === 403
          ? 'PASS: Returned 403 — server rejected unverified Bearer token.'
          : `FAIL: Expected 403, received HTTP ${fakeFbRes.status}.`,
    });

    // 4. Unauthenticated Reports Directory blocked
    const reportsProbe = await fetch('/api/reports?propertyId=BSCP');
    results.push({
      name: 'Reports Directory fails closed without auth (→ 403)',
      passed: reportsProbe.status === 403,
      detail:
        reportsProbe.status === 403
          ? 'PASS: Returned 403 — saved reports are inaccessible without verified sign-in.'
          : `FAIL: Expected 403, received HTTP ${reportsProbe.status}.`,
    });

    // 5. Unauthenticated User Directory admin endpoint blocked
    const usersProbe = await fetch('/api/users?propertyId=BSCP');
    results.push({
      name: 'User Setup API gated to verified Admins only (no token → 403)',
      passed: usersProbe.status === 403,
      detail:
        usersProbe.status === 403
          ? 'PASS: Returned 403 — /api/users requires verified Administrator token.'
          : `FAIL: Expected 403, received HTTP ${usersProbe.status}.`,
    });

    // 6. Unauthenticated Daily Briefing endpoint blocked
    const briefProbe = await fetch('/api/briefing/latest?propertyId=BSCP');
    results.push({
      name: 'Daily Report Briefing API requires verified auth (→ 403)',
      passed: briefProbe.status === 403,
      detail:
        briefProbe.status === 403
          ? 'PASS: Returned 403 — live daily briefings fail closed without auth.'
          : `FAIL: Expected 403, received HTTP ${briefProbe.status}.`,
    });

    setAuditResults(results);
    setRunningAudit(false);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1B2340]">
              Settings, User Setup &amp; System Status
            </h1>
            <p className="text-xs text-[#434E72] mt-0.5">
              Manage authorized staff accounts, Google Workspace authentication, Cloud Firestore sync, and live audit logs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void refreshStatus();
              void loadVersionInfo(false);
              void loadAuthorizedUsers();
              void loadGovernanceData();
            }}
            className="h-9 px-3.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] whitespace-nowrap shrink-0 transition-colors"
          >
            Refresh status
          </button>
        </div>

        {/* Live AI Model & Gmail Quota Usage Gauge + Reset Timers */}
        <ModelUsageGauge variant="panel" />

        {/* Active Identity, Google Sign-In & Cloud Persistence Contract */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                Current HBA Identity &amp; Google Sign-In
              </h2>
              <p className="text-xs text-[#5E698E] mt-0.5">
                Signed-in Google accounts are verified server-side against your Authorized Users list below.
              </p>
            </div>

            {firebaseUser ? (
              <div className="flex items-center gap-2 flex-wrap">
                {!workspaceConnected && (
                  <GoogleSignInButton
                    onClick={() => void signInWithGoogle()}
                    disabled={authBusy}
                    label="Connect Gmail & Drive"
                  />
                )}
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signOutGoogle()}
                  className="h-10 px-3.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign out ({firebaseUser.email ?? firebaseUser.displayName})</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <GoogleSignInButton
                  onClick={() => void signInWithGoogle()}
                  disabled={authBusy}
                  label={authBusy ? 'Signing in…' : 'Sign in with Google'}
                />
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signInBasicGoogle()}
                  className="h-10 px-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Basic Sign-In (No Gmail/Drive)
                </button>
              </div>
            )}
          </div>

          {authError && (
            <div className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#B91C1C] space-y-1.5">
              <div>{authError}</div>
              <a
                href="https://console.cloud.google.com/auth/audience?project=ffjrthyf"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline text-[#991B1B]"
              >
                <span>Open Google Cloud OAuth Test Users (project ffjrthyf)</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
            <div>
              <div className="text-[#5E698E]">Active Account</div>
              <div className="font-semibold text-[#1B2340] mt-0.5">
                {activeIdentity.name}
              </div>
              {activeIdentity.email && (
                <div className="text-[11px] font-mono text-[#5E698E] truncate">
                  {activeIdentity.email}
                </div>
              )}
            </div>
            <div>
              <div className="text-[#5E698E]">Role / Profile</div>
              <div className="font-medium text-[#1B2340] mt-0.5">
                {activeIdentity.profileTitle}
              </div>
            </div>
            <div>
              <div className="text-[#5E698E]">Assigned Properties</div>
              <div className="font-mono text-[#1B2340] mt-0.5">
                {activeIdentity.assignedProperties.length > 0
                  ? activeIdentity.assignedProperties.join(', ')
                  : 'None'}
              </div>
            </div>
            <div>
              <div className="text-[#5E698E]">Selected Property Context</div>
              <div
                className={`font-semibold mt-0.5 ${
                  authorized ? 'text-[#15803D]' : 'text-[#B91C1C]'
                }`}
              >
                {authorized && activeProperty
                  ? `${activeProperty.name} (${activeProperty.shortCode})`
                  : `Restricted (${activePropertyId})`}
              </div>
            </div>
          </div>

          {!authorized && denialReason && (
            <div className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#B91C1C] flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{denialReason}</span>
            </div>
          )}

          <div className="pt-2 border-t border-[#E5E8F3]">
            <div className="text-[11px] font-semibold text-[#5E698E] mb-1">
              Granted Capabilities
            </div>
            <div className="text-xs font-mono text-[#434E72]">
              {activeIdentity.capabilities.length > 0
                ? activeIdentity.capabilities.join(' · ')
                : 'None (sign in with an authorised account)'}
            </div>
          </div>
        </section>

        {/* USER SETUP & ACCESS MANAGEMENT (ADMIN SECTION) */}
        <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340] inline-flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
                <span>User Setup &amp; Authorized Staff Access</span>
              </h2>
              <p className="text-xs text-[#5E698E] mt-0.5">
                Add Google accounts allowed to sign in to HBA Admin Hub, assign properties, and control Admin / Manager / Viewer roles.
              </p>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setShowAddUserForm((prev) => !prev);
                  setUsersError(null);
                }}
                className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showAddUserForm ? 'Close Add User' : 'Add User'}</span>
              </button>
            )}
          </div>

          {!isAdmin ? (
            <div className="p-5 text-xs text-[#5E698E]">
              Sign in as an official HBA Administrator to view and manage authorized staff accounts.
            </div>
          ) : (
            <div className="p-5 space-y-4">
              {usersError && (
                <div className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#B91C1C]">
                  {usersError}
                </div>
              )}

              {usersSuccess && (
                <div className="p-3 rounded border border-[#A7F3D0] bg-[#ECFDF5] text-xs text-[#15803D] flex items-center justify-between gap-2">
                  <span>{usersSuccess}</span>
                  <button
                    type="button"
                    onClick={() => setUsersSuccess(null)}
                    className="font-semibold hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {activeIdentity.role === 'admin' && (
                <div className="rounded border border-[#D9DDEC] p-3 space-y-3">
                  <button type="button" className="text-xs font-semibold text-[#2F3B69]"
                    onClick={() => { setMappingOpen(!mappingOpen); if (!mappingOpen) void loadMappings(); }}>
                    {mappingOpen ? 'Hide' : 'Review'} Firebase UID mappings (emulator only)
                  </button>
                  {mappingOpen && (
                    <div className="space-y-2 text-xs">
                      <p>Mappings require an existing active organisation membership and do not grant Capture capabilities.</p>
                      {mappingError && <p role="alert" className="text-[#B91C1C]">{mappingError}</p>}
                      <label className="block">
                        User
                        <select value={mappingUserId} onChange={(event) => void selectMappingUser(event.target.value)}
                          className="ml-2 border border-[#C2C8DF] rounded p-1">
                          <option value="">Select a user</option>
                          {users.map((user) => {
                            const active = mappings?.find((mapping) => mapping.hbaUserId === user.id && mapping.mappingStatus === 'ACTIVE');
                            return <option key={user.id} value={user.id}>{user.displayName} — {mappings ? (active ? 'Mapped' : 'Unmapped') : 'Status unavailable'}</option>;
                          })}
                        </select>
                      </label>
                      {mappings?.filter((mapping) => mapping.hbaUserId === mappingUserId).map((mapping) => (
                        <p key={`${mapping.firebaseUid}-${mapping.verifiedAt}`}>
                          {mapping.mappingStatus}: {mapping.firebaseUid} / {mapping.organisationId} / {mapping.firebaseProjectId}
                        </p>
                      ))}
                      {projectionJobs.map((job) => (
                        <p key={job.id} role="alert">Pending projection ({job.attempts} failed attempts): {job.lastError ?? 'Waiting to reconcile'}</p>
                      ))}
                      <label className="block">Firebase UID
                        <input value={mappingUid} onChange={(event) => { setMappingUid(event.target.value); setMappingConfirmed(false); }}
                          className="ml-2 border border-[#C2C8DF] rounded p-1" />
                      </label>
                      <label className="block">Organisation ID
                        <input value={mappingOrganisation} onChange={(event) => { setMappingOrganisation(event.target.value); setMappingConfirmed(false); }}
                          className="ml-2 border border-[#C2C8DF] rounded p-1" />
                      </label>
                      <label className="block">
                        <input type="checkbox" checked={mappingConfirmed} onChange={(event) => setMappingConfirmed(event.target.checked)} />
                        {' '}I have independently verified that this UID belongs to the selected user.
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={mappingBusy} onClick={() => void loadMappings()} className="border rounded p-1">Refresh mappings</button>
                        <button type="button" disabled={mappingBusy || !mappings || !mappingOrganisation.trim()} onClick={() => void provisionOrganisation()} className="border rounded p-1">Provision organisation</button>
                        <button type="button" disabled={mappingBusy || !mappings || !mappingConfirmed} onClick={() => void manageMapping('approve')} className="border rounded p-1">Approve mapping</button>
                        <button type="button" disabled={mappingBusy || !mappings} onClick={() => void manageMapping('revoke')} className="border rounded p-1">Revoke mapping</button>
                        <button type="button" disabled={mappingBusy || !mappings} onClick={() => void manageMapping('retry')} className="border rounded p-1">Retry projection</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Add User Form */}
              {showAddUserForm && (
                <form
                  onSubmit={(e) => void handleAddUser(e)}
                  className="bg-[#F8F9FC] border border-[#C2C8DF] rounded-md p-4 space-y-3"
                >
                  <div className="text-xs font-bold text-[#1B2340]">
                    Add Authorized User to HBA Admin Hub
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="new-user-email" className="block text-[11px] font-semibold text-[#434E72] mb-1">
                        Google Email Address *
                      </label>
                      <input
                        id="new-user-email"
                        type="email"
                        required
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        placeholder="staff.member@gmail.com"
                        className="w-full h-9 px-3 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                      />
                    </div>

                    <div>
                      <label htmlFor="new-user-name" className="block text-[11px] font-semibold text-[#434E72] mb-1">
                        Display Name
                      </label>
                      <input
                        id="new-user-name"
                        type="text"
                        value={newUserName}
                        onChange={(e) => setNewUserName(e.target.value)}
                        placeholder="e.g., Sarah (Front Office)"
                        className="w-full h-9 px-3 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                      />
                    </div>

                    <div>
                      <label htmlFor="new-user-role" className="block text-[11px] font-semibold text-[#434E72] mb-1">
                        Access Role
                      </label>
                      <select
                        id="new-user-role"
                        value={newUserRole}
                        onChange={(e) => setNewUserRole(e.target.value as HbaUserRole)}
                        className="w-full h-9 px-2.5 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                      >
                        <option value="viewer">Staff Viewer (Read-only Ops + AI)</option>
                        <option value="manager">Property Manager (Ops + Reports + Knowledge)</option>
                        <option value="admin">Administrator (Full Access + User Setup)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] font-semibold text-[#434E72] mb-1.5">
                        Assigned Properties
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        {properties.map((prop) => {
                          const checked =
                            newUserRole === 'admin' || newUserProps.includes(prop.id);
                          return (
                            <label
                              key={prop.id}
                              className="inline-flex items-center gap-1.5 text-xs text-[#1B2340] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                disabled={newUserRole === 'admin'}
                                checked={checked}
                                onChange={() => toggleNewUserProperty(prop.id)}
                                className="rounded border-[#C2C8DF]"
                              />
                              <span>
                                {prop.name} ({prop.shortCode})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="new-user-notes" className="block text-[11px] font-semibold text-[#434E72] mb-1">
                        Notes (optional)
                      </label>
                      <input
                        id="new-user-notes"
                        type="text"
                        value={newUserNotes}
                        onChange={(e) => setNewUserNotes(e.target.value)}
                        placeholder="e.g., Weekend reception cover"
                        className="w-full h-9 px-3 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#D9DDEC]">
                    <span className="text-[11px] text-[#5E698E]">
                      If this user also needs Gmail/Drive report sync while OAuth is in Testing mode, add their email to GCP Test Users too.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddUserForm(false)}
                        className="h-8 px-3 rounded border border-[#C2C8DF] bg-white text-xs font-medium text-[#434E72]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingUser}
                        className="h-8 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-50 text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        {savingUser && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                        <span>Save Authorized User</span>
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Authorized Users Table */}
              {usersLoading ? (
                <div className="py-6 text-center text-xs text-[#5E698E] inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2F3B69]" aria-hidden="true" />
                  <span>Loading authorized users…</span>
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#E5E8F3] rounded">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8F9FC] border-b border-[#E5E8F3] text-[11px] text-[#5E698E]">
                        <th className="py-2.5 px-3.5 font-semibold">User</th>
                        <th className="py-2.5 px-3 font-semibold">Role</th>
                        <th className="py-2.5 px-3 font-semibold">Properties</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3.5 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8F3]">
                      {users.map((u) => {
                        const rowBusy = busyUserId === u.id;
                        return (
                          <tr key={u.id} className="hover:bg-[#F8F9FC]">
                            <td className="py-2.5 px-3.5">
                              <div className="font-semibold text-[#1B2340] flex items-center gap-1.5 flex-wrap">
                                <span>{u.displayName}</span>
                                {u.isPrimaryAdmin && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#ECEDF7] text-[#2F3B69]">
                                    Official Admin
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-[#5E698E]">{u.email}</div>
                              {u.notes && (
                                <div className="text-[11px] text-[#5E698E] mt-0.5">{u.notes}</div>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              {u.isPrimaryAdmin ? (
                                <span className="font-semibold text-[#2F3B69]">Administrator</span>
                              ) : (
                                <select
                                  aria-label={`Role for ${u.email}`}
                                  disabled={rowBusy}
                                  value={u.role}
                                  onChange={(e) =>
                                    void handleRoleChange(u, e.target.value as HbaUserRole)
                                  }
                                  className="h-8 px-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                                >
                                  <option value="viewer">Staff Viewer</option>
                                  <option value="manager">Property Manager</option>
                                  <option value="admin">Administrator</option>
                                </select>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {properties.map((prop) => {
                                  const assigned = u.assignedProperties.includes(prop.id);
                                  return (
                                    <button
                                      key={prop.id}
                                      type="button"
                                      disabled={u.isPrimaryAdmin || u.role === 'admin' || rowBusy}
                                      onClick={() => void handleToggleUserProperty(u, prop.id)}
                                      className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                                        assigned
                                          ? 'bg-[#ECEDF7] border-[#BFC6E3] text-[#2F3B69] font-semibold'
                                          : 'bg-white border-[#D9DDEC] text-[#5E698E] hover:bg-[#F4F5FA]'
                                      } disabled:opacity-70`}
                                    >
                                      {prop.shortCode}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  u.active
                                    ? 'bg-[#ECFDF5] text-[#15803D]'
                                    : 'bg-[#FEF2F2] text-[#B91C1C]'
                                }`}
                              >
                                {u.active ? 'Active' : 'Suspended'}
                              </span>
                            </td>

                            <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                              {u.isPrimaryAdmin ? (
                                <span className="text-[11px] text-[#5E698E]">Protected</span>
                              ) : (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => void handleToggleUserActive(u)}
                                    className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F4F5FA] text-[11px] font-semibold text-[#1B2340]"
                                  >
                                    {u.active ? 'Suspend' : 'Reactivate'}
                                  </button>

                                  {confirmRemoveId === u.id ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => void handleRemoveUser(u)}
                                        className="h-7 px-2.5 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-[11px] font-semibold"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemoveId(null)}
                                        className="h-7 px-2 rounded border border-[#C2C8DF] bg-white text-[11px] text-[#434E72]"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() => setConfirmRemoveId(u.id)}
                                      aria-label={`Remove ${u.email}`}
                                      className="h-7 px-2 rounded border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[#B91C1C] inline-flex items-center"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="text-[11px] text-[#5E698E] flex flex-wrap items-center justify-between gap-2 pt-1">
                <span>
                  Only accounts listed above as <strong>Active</strong> can access HBA Admin Hub after signing in with Google.
                </span>
                <a
                  href="https://console.cloud.google.com/auth/audience?project=ffjrthyf"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#2F3B69] hover:underline"
                >
                  <span>Manage Google OAuth Test Users</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}
        </section>

        {/* Software Version, Data Persistence & Desktop Updates */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                App Version, Persistence &amp; Daily Report Pipeline
              </h2>
              <p className="text-xs text-[#5E698E] mt-0.5">
                Authorized users, saved daily reports, AI Daily Report Briefings, and Knowledge Library documents are persisted across restarts.
              </p>
            </div>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void loadVersionInfo(true)}
              className="h-9 px-3.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{checkingUpdate ? 'Checking...' : 'Check for updates'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
            <div className="p-3 rounded border border-[#E5E8F3] bg-[#F8F9FC]">
              <div className="text-[#5E698E]">Installed Version</div>
              <div className="font-mono font-semibold text-[#1B2340] mt-0.5">
                {versionInfo?.version ?? 'v2.2.0-hba-live'}
              </div>
            </div>
            <div className="p-3 rounded border border-[#E5E8F3] bg-[#F8F9FC]">
              <div className="text-[#5E698E]">Knowledge Store Persistence</div>
              <div className="font-semibold text-[#15803D] mt-0.5">
                {versionInfo?.persistence.persistedOnDisk
                  ? `Disk (${versionInfo.persistence.totalRecords} live docs)${
                      firebaseUser ? ' + Firestore Cloud' : ''
                    }`
                  : 'Checking...'}
              </div>
            </div>
            <div className="p-3 rounded border border-[#E5E8F3] bg-[#F8F9FC]">
              <div className="text-[#5E698E]">Cloud Sync Status</div>
              <div className="font-semibold text-[#2F3B69] mt-0.5 inline-flex items-center gap-1">
                <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {firebaseUser
                    ? `${cloudSyncState} (${cloudSyncedDocsCount} docs)`
                    : 'Sign in with Google to sync'}
                </span>
              </div>
            </div>
          </div>

          {updateCheckNote && (
            <div className="text-xs text-[#434E72] pt-1">{updateCheckNote}</div>
          )}
        </section>

        {/* Governance Audit Log */}
        <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340] inline-flex items-center gap-1.5">
                <ClipboardList className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
                <span>Governance &amp; Activity Audit Log</span>
              </h2>
              <p className="text-xs text-[#5E698E]">
                Append-only trail of User Setup changes, Daily Briefing generations, Knowledge edits, and Saved Report activity.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="audit-action-filter" className="sr-only">
                Filter audit actions
              </label>
              <select
                id="audit-action-filter"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="h-8 px-2 rounded border border-[#C2C8DF] bg-[#F8F9FC] text-xs text-[#1B2340]"
              >
                <option value="All">All actions</option>
                <option value="briefing.generate">briefing.generate</option>
                <option value="user.create">user.create</option>
                <option value="user.update">user.update</option>
                <option value="user.delete">user.delete</option>
                <option value="report.upload">report.upload</option>
                <option value="report.toggle_ai">report.toggle_ai</option>
                <option value="report.delete">report.delete</option>
                <option value="knowledge.upload">knowledge.upload</option>
                <option value="knowledge.edit">knowledge.edit</option>
                <option value="knowledge.governance">knowledge.governance</option>
                <option value="knowledge.rollback">knowledge.rollback</option>
              </select>
              <button
                type="button"
                disabled={logsLoading}
                onClick={() => void loadGovernanceData()}
                className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-medium text-[#1B2340] whitespace-nowrap"
              >
                {logsLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {mergedAuditLogs.length === 0 ? (
            <div className="px-5 py-4 text-xs text-[#5E698E]">
              No audit events recorded yet for this property and filter.
            </div>
          ) : (
            <div className="divide-y divide-[#E5E8F3] max-h-80 overflow-y-auto">
              {mergedAuditLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="px-5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[#2F3B69]">
                        {entry.action}
                      </span>
                      <span className="font-semibold text-[#1B2340]">{entry.targetTitle}</span>
                      <span className="font-mono text-[11px] text-[#5E698E]">
                        ({entry.propertyId})
                      </span>
                    </div>
                    <div className="text-[#434E72] mt-0.5">{entry.detail}</div>
                  </div>
                  <div className="text-right text-[11px] text-[#5E698E] shrink-0">
                    <div className="font-medium text-[#1B2340]">{entry.actorName}</div>
                    <div className="font-mono tabular-nums">{formatAuditTime(entry.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Truthful Connection State Table */}
        <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E8F3]">
            <h2 className="text-sm font-bold text-[#1B2340]">Component Connection States</h2>
          </div>
          <div className="divide-y divide-[#E5E8F3]">
            {statusRows.map((row) => {
              const tone = getConnectionStatusTone(row.value);
              return (
                <div
                  key={row.label}
                  className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#1B2340]">{row.label}</div>
                    <div className="text-[#5E698E]">{row.note}</div>
                  </div>
                  <span className={`font-semibold ${tone.textClass}`}>{tone.label}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Live Server Fail-Closed Verification Suite */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                HBA Live Security Verification
              </h2>
              <p className="text-xs text-[#5E698E]">
                Runs live checks against the server security gate to verify fail-closed authentication, token verification, and Admin-only User Setup isolation.
              </p>
            </div>
            <button
              type="button"
              disabled={runningAudit}
              onClick={() => void runFailClosedSuite()}
              className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <PlayCircle className="w-4 h-4" aria-hidden="true" />
              <span>{runningAudit ? 'Running checks...' : 'Run security checks'}</span>
            </button>
          </div>

          {auditResults.length > 0 && (
            <div className="divide-y divide-[#E5E8F3] border border-[#D9DDEC] rounded">
              {auditResults.map((res) => (
                <div
                  key={res.name}
                  className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#1B2340]">{res.name}</div>
                    <div className="text-[#434E72] mt-0.5">{res.detail}</div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                      res.passed ? 'text-[#15803D]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {res.passed ? (
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{res.passed ? 'Verified' : 'Failed'}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
