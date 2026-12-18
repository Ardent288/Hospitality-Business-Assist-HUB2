import React, { useState } from 'react';
import {
  AlertCircle,
  Bot,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  ExternalLink,
  FileSpreadsheet,
  HardDrive,
  Inbox,
  Loader2,
  Lock,
  Mail,
  MessageSquarePlus,
  MessagesSquare,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  SearchCheck,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  TriangleAlert,
  Users,
  Wrench,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { dailyBriefingService } from '../services/dailyBriefingService';
import { dailyReportSyncService } from '../services/dailyReportSyncService';
import { WorkspaceAuthError } from '../services/googleWorkspaceService';
import { getConnectionStatusTone } from '../theme/hbaTheme';
import type {
  ActiveWorkspaceView,
  DailyBriefingArrivalItem,
  DailyBriefingAttentionItem,
  DailyBriefingDepartureItem,
  OperationalResolutionStatus,
} from '../types/hba';

interface HubDashboardViewProps {
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

function formatBriefingTime(iso: string | null | undefined): string {
  if (!iso) return 'Not generated yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getTimeOfDayGreeting(timezone = 'Australia/Hobart'): string {
  try {
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    })
      .formatToParts(new Date())
      .find((p) => p.type === 'hour')?.value;
    const hour = hourStr ? Number.parseInt(hourStr, 10) : new Date().getHours();
    if (hour >= 17 && hour < 24) return 'Good evening';
    if (hour >= 12 && hour < 17) return 'Good afternoon';
  } catch {
    const h = new Date().getHours();
    if (h >= 17) return 'Good evening';
    if (h >= 12) return 'Good afternoon';
  }
  return 'Good morning';
}

function getResolutionBadgeStyle(status: OperationalResolutionStatus): string {
  if (status === 'Done') {
    return 'bg-[#ECFDF5] text-[#15803D] border border-[#A7F3D0]';
  }
  if (status === 'Investigated') {
    return 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]';
  }
  return 'bg-[#F8F9FC] text-[#434E72] border border-[#D9DDEC]';
}

function sanitizeHttpsSharePointUrl(rawUrl: string | undefined | null): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const allowed =
      host.endsWith('.sharepoint.com') ||
      host === '1drv.ms' ||
      host.endsWith('.1drv.ms') ||
      host === 'onedrive.live.com' ||
      host.endsWith('.onedrive.live.com');
    return allowed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export const HubDashboardView: React.FC<HubDashboardViewProps> = ({
  onNavigateView,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    operationalContext,
    connectionState,
    workspaceAccessToken,
    workspaceConnected,
    signInWithGoogle,
    clearWorkspaceToken,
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
  } = useSecurityContext();

  const [busyAction, setBusyAction] = useState<'gmail' | 'drive' | 'brief' | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  // Automatic 07:00 / 12:00 / 16:00 (+15m) briefing schedule editor state
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [scheduleEmailTimesDraft, setScheduleEmailTimesDraft] = useState('07:00, 12:00, 16:00');
  const [scheduleOffsetDraft, setScheduleOffsetDraft] = useState('15');
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Full park site capacity editor state
  const [editingParkSites, setEditingParkSites] = useState(false);
  const [parkSitesInput, setParkSitesInput] = useState('');
  const [savingParkSites, setSavingParkSites] = useState(false);

  // Attention item inline note/status editor state
  const [editingAttentionId, setEditingAttentionId] = useState<string | null>(null);
  const [attentionNoteDraft, setAttentionNoteDraft] = useState('');
  const [attentionStatusDraft, setAttentionStatusDraft] =
    useState<OperationalResolutionStatus>('Open');
  const [savingAttentionId, setSavingAttentionId] = useState<string | null>(null);
  const [togglingMovementId, setTogglingMovementId] = useState<string | null>(null);

  const canDashboard = authorized && hasCapability('dashboard.view');

  if (!canDashboard || !activeProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
        <div className="max-w-2xl mx-auto bg-white border border-[#FECACA] rounded-md p-6">
          <div className="flex items-center gap-2 text-[#B91C1C] font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Dashboard Unavailable</span>
          </div>
          <p className="mt-2 text-sm text-[#434E72]">
            {denialReason ??
              `Account "${activeIdentity.name}" does not hold dashboard.view permission for the selected property.`}
          </p>
        </div>
      </div>
    );
  }

  const aiTone = getConnectionStatusTone(connectionState.aiService);
  const cloudTone = getConnectionStatusTone(connectionState.firestoreDb ?? 'Not configured');

  const handlePullGmailReports = async () => {
    let activeToken = workspaceAccessToken;
    if (!activeToken) {
      activeToken = await signInWithGoogle({ skipAutoPull: true });
      if (!activeToken) return;
    }
    const beforeSnap = operationalContext;
    setBusyAction('gmail');
    setNotice(null);
    try {
      const result = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
        accessToken: activeToken,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        timezone: operationalContext?.briefingSchedule?.timezone ?? activeProperty.timezone,
        daysBack: 3,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        importedFiles: result.importedFiles,
        beforeSnapshot: beforeSnap,
      });
      setNotice({
        tone: result.importedFiles.length > 0 ? 'success' : 'error',
        text: result.summaryMessage,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceToken();
      }
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to pull emailed reports from Gmail.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncDriveReports = async () => {
    let activeToken = workspaceAccessToken;
    if (!activeToken) {
      activeToken = await signInWithGoogle({ skipAutoPull: true });
      if (!activeToken) return;
    }
    const beforeSnap = operationalContext;
    setBusyAction('drive');
    setNotice(null);
    try {
      const result = await dailyReportSyncService.syncDriveReportsAndBrief({
        accessToken: activeToken,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        maxFiles: 8,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        importedFiles: result.importedFiles,
        beforeSnapshot: beforeSnap,
      });
      setNotice({
        tone: result.importedFiles.length > 0 ? 'success' : 'error',
        text: result.summaryMessage,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceToken();
      }
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync reports from Google Drive.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateBriefing = async () => {
    const beforeSnap = operationalContext;
    setBusyAction('brief');
    setNotice(null);
    try {
      const { briefing } = await dailyBriefingService.generateBriefing({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        beforeSnapshot: beforeSnap,
      });
      const excludedCount = briefing.excludedSupersededReportNames?.length ?? 0;
      const excludedNote =
        excludedCount > 0
          ? `; ${excludedCount} older superseded version${excludedCount === 1 ? '' : 's'} excluded`
          : '';
      setNotice({
        tone: 'success',
        text: `Generated Daily Report Briefing for ${briefing.briefingDate} from ${briefing.sourceReportNames.length} verified latest report(s)${excludedNote} (Ex-GST, full-park occupancy, In-House = Staying List total minus annual guests, Potential Total = all on Staying List).`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate Daily Report Briefing.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveParkSites = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(parkSitesInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setNotice({
        tone: 'error',
        text: 'Enter a valid full park site count (e.g. 180).',
      });
      return;
    }
    setSavingParkSites(true);
    setNotice(null);
    try {
      await dailyBriefingService.updateFullParkSites({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        totalParkSites: Math.round(parsed),
      });
      await refreshOperationalContext();
      setEditingParkSites(false);
      setNotice({
        tone: 'success',
        text: `Full park site count updated to ${Math.round(parsed)} sites. Booked % is now calculated on full park capacity (including blocked-out sites).`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save full park site count.',
      });
    } finally {
      setSavingParkSites(false);
    }
  };

  const handleToggleAutoSchedule = async () => {
    const currentEnabled = operationalContext?.briefingSchedule?.enabled ?? true;
    setSavingSchedule(true);
    setNotice(null);
    try {
      const { schedule } = await dailyBriefingService.updateSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        enabled: !currentEnabled,
      });
      await refreshOperationalContext();
      setNotice({
        tone: 'success',
        text: schedule.enabled
          ? `Automatic Briefing updates enabled (${schedule.briefingTimes.join(', ')} — ${schedule.offsetMinutes} min after ${schedule.emailTimes.join(', ')} email runs).`
          : 'Automatic Briefing schedule paused. You can still pull reports or rebuild manually anytime.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to toggle automatic briefing schedule.',
      });
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSaveScheduleConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTimes = scheduleEmailTimesDraft
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedOffset = Number.parseInt(scheduleOffsetDraft, 10);
    if (parsedTimes.length === 0 || !Number.isFinite(parsedOffset) || parsedOffset < 1 || parsedOffset > 120) {
      setNotice({
        tone: 'error',
        text: 'Enter valid HH:MM email times (e.g. 07:00, 12:00, 16:00) and an offset between 1 and 120 minutes.',
      });
      return;
    }
    setSavingSchedule(true);
    setNotice(null);
    try {
      const { schedule } = await dailyBriefingService.updateSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        enabled: true,
        emailTimes: parsedTimes,
        offsetMinutes: parsedOffset,
      });
      await refreshOperationalContext();
      setEditingSchedule(false);
      setNotice({
        tone: 'success',
        text: `Schedule saved: email runs at ${schedule.emailTimes.join(', ')} → automatic AI Briefing updates +${schedule.offsetMinutes}m at ${schedule.briefingTimes.join(', ')}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save schedule settings.',
      });
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleQuickAttentionStatus = async (
    item: DailyBriefingAttentionItem,
    nextStatus: OperationalResolutionStatus
  ) => {
    setSavingAttentionId(item.id);
    setNotice(null);
    try {
      await dailyBriefingService.updateAttentionItem({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        itemId: item.id,
        resolutionStatus: nextStatus,
      });
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update attention item status.',
      });
    } finally {
      setSavingAttentionId(null);
    }
  };

  const openAttentionNoteEditor = (item: DailyBriefingAttentionItem) => {
    setEditingAttentionId(item.id);
    setAttentionStatusDraft(item.resolutionStatus ?? 'Open');
    setAttentionNoteDraft(item.resolutionNotes ?? '');
  };

  const handleSaveAttentionDetails = async (itemId: string) => {
    setSavingAttentionId(itemId);
    setNotice(null);
    try {
      await dailyBriefingService.updateAttentionItem({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        itemId,
        resolutionStatus: attentionStatusDraft,
        resolutionNotes: attentionNoteDraft,
      });
      setEditingAttentionId(null);
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save attention item notes.',
      });
    } finally {
      setSavingAttentionId(null);
    }
  };

  const handleToggleArrivalCheckIn = async (item: DailyBriefingArrivalItem) => {
    const nextCheckedIn = !item.checkedIn;
    setTogglingMovementId(item.id);
    setNotice(null);
    try {
      await dailyBriefingService.updateArrivalCheckIn({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        arrivalId: item.id,
        checkedIn: nextCheckedIn,
      });
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update arrival check-in status.',
      });
    } finally {
      setTogglingMovementId(null);
    }
  };

  const handleToggleDepartureCheckOut = async (item: DailyBriefingDepartureItem) => {
    const nextCheckedOut = !item.checkedOut;
    setTogglingMovementId(item.id);
    setNotice(null);
    try {
      await dailyBriefingService.updateDepartureCheckOut({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        departureId: item.id,
        checkedOut: nextCheckedOut,
      });
      await refreshOperationalContext();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update departure check-out status.',
      });
    } finally {
      setTogglingMovementId(null);
    }
  };

  const hasBriefing = Boolean(operationalContext?.briefingGeneratedAt);
  const activeReportsCount = operationalContext?.activeReportsCount ?? 0;
  const attentionItems = operationalContext?.attentionItems ?? [];
  const arrivals = operationalContext?.arrivals ?? [];
  const departures = operationalContext?.departures ?? [];
  const sourceReportNames = operationalContext?.sourceReportNames ?? [];
  const excludedSupersededReportNames =
    operationalContext?.excludedSupersededReportNames ?? [];

  const arrivalsCount = operationalContext?.arrivalsCount ?? 0;
  const checkedInCount = operationalContext?.checkedInCount ?? 0;
  const pendingCheckIns = Math.max(0, arrivalsCount - checkedInCount);

  const departuresCount = operationalContext?.departuresCount ?? 0;
  const checkedOutCount = operationalContext?.checkedOutCount ?? 0;
  const pendingCheckOuts = Math.max(0, departuresCount - checkedOutCount);

  const potentialTotalGuests =
    operationalContext?.potentialTotalGuestsCount ?? operationalContext?.totalGuestsCount;
  const annualGuestsCount =
    operationalContext?.annualGuestsCount ?? operationalContext?.annualSitesCount;
  const inHouseBookingsCount = operationalContext?.inHouseBookingsCount;
  const stayingListBookingsCount = operationalContext?.stayingListBookingsCount;
  const inHouseExclAnnuals = operationalContext?.guestsCount ?? 0;

  const bookedSitesCount = operationalContext?.bookedSitesCount;
  const totalParkSites =
    operationalContext?.totalParkSites ?? operationalContext?.configuredFullParkSites ?? null;
  const occupancyPercent = operationalContext?.occupancyPercent ?? null;

  const poweredBookingsCount = operationalContext?.poweredUnpoweredBookingsCount ?? 0;
  const annualPhysicalSitesCount = operationalContext?.annualPhysicalSitesCount ?? operationalContext?.annualSitesCount ?? 45;
  const totalParkSitesVal = totalParkSites ?? 180;
  const totalShortStaySites = Math.max(1, totalParkSitesVal - annualPhysicalSitesCount);
  const shortStayOccupancyPercentVal = totalShortStaySites > 0 ? Math.round((poweredBookingsCount / totalShortStaySites) * 100) : 0;

  const inHouseDetail =
    typeof potentialTotalGuests === 'number' && typeof annualGuestsCount === 'number'
      ? `${potentialTotalGuests} list total − ${annualGuestsCount} annuals${
          typeof inHouseBookingsCount === 'number' ? ` · ${inHouseBookingsCount} bookings` : ''
        }`
      : hasBriefing
      ? 'Staying List total minus annual guests'
      : 'No Staying List loaded';

  const potentialTotalDetail =
    typeof potentialTotalGuests === 'number'
      ? `All on Staying List${
          typeof stayingListBookingsCount === 'number'
            ? ` · ${stayingListBookingsCount} bookings`
            : ''
        }`
      : hasBriefing
      ? 'All guests on Bookings_Staying_List.pdf'
      : 'No Staying List loaded';

  const bookedDisplayValue =
    occupancyPercent !== null
      ? `${occupancyPercent}%`
      : operationalContext?.occupancyLabel
      ? operationalContext.occupancyLabel.split(' ')[0]
      : '—';

  const bookedDetail =
    typeof bookedSitesCount === 'number' && typeof totalParkSites === 'number' && totalParkSites > 0
      ? `${bookedSitesCount} of ${totalParkSites} full park sites`
      : totalParkSites
      ? `Full park capacity: ${totalParkSites} sites`
      : 'Set full park sites (incl. blocked)';

  const openAttentionCount = attentionItems.filter((a) => a.resolutionStatus !== 'Done').length;
  const staffCommunications = operationalContext?.staffCommunications ?? [];
  const maintenanceLog = operationalContext?.maintenanceLog ?? [];
  const staffCommsCount = operationalContext?.staffCommsCount ?? staffCommunications.length;
  const staffCommsOpenCount =
    operationalContext?.staffCommsOpenCount ??
    staffCommunications.filter((e) => e.resolutionStatus !== 'Done').length;
  const maintenanceLogCount = operationalContext?.maintenanceLogCount ?? maintenanceLog.length;
  const maintenanceOpenCount =
    operationalContext?.maintenanceOpenCount ??
    maintenanceLog.filter((e) => e.resolutionStatus !== 'Done').length;
  const openStaffCommsList = staffCommunications.filter((e) => e.resolutionStatus !== 'Done');
  const openMaintenanceList = maintenanceLog.filter((e) => e.resolutionStatus !== 'Done');
  const safeCommsSharePointHref = sanitizeHttpsSharePointUrl(
    operationalContext?.staffCommsSharePointUrl
  );
  const safeMaintenanceSharePointHref = sanitizeHttpsSharePointUrl(
    operationalContext?.maintenanceSharePointUrl
  );
  const briefingSchedule = operationalContext?.briefingSchedule;
  const emailTimesDisplay = (briefingSchedule?.emailTimes ?? ['07:00', '12:00', '16:00']).join(
    ' · '
  );
  const briefingTimesDisplay = (
    briefingSchedule?.briefingTimes ?? ['07:15', '12:15', '16:15']
  ).join(' · ');
  const offsetDisplay = briefingSchedule?.offsetMinutes ?? 15;
  const greetingText = getTimeOfDayGreeting(
    briefingSchedule?.timezone ?? activeProperty.timezone ?? 'Australia/Hobart'
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Welcome & Live 07:00 / 12:00 / 16:00 Report Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#1B2340]">
              {greetingText}, {activeIdentity.name}
            </h1>
            <p className="text-xs text-[#434E72] mt-0.5 tabular-nums">
              Live daily operations for{' '}
              <span className="font-semibold text-[#1B2340]">{activeProperty.name}</span> ·{' '}
              <span className="font-medium text-[#15803D]">
                {operationalContext?.dataSourceLabel ?? 'Live Daily Reports Pipeline'}
              </span>{' '}
              · <span className="font-semibold text-[#2F3B69]">All financial data Ex-GST</span>
              {lastUpdatedAt ? ` · Updated ${formatBriefingTime(lastUpdatedAt)}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={Boolean(busyAction) || isUpdatingOperational || autoBriefingSyncing}
              onClick={() =>
                void (async () => {
                  let tokenOverride: string | null = null;
                  if (!workspaceConnected && hasCapability('reports.view')) {
                    tokenOverride = await signInWithGoogle({ skipAutoPull: true });
                  }
                  await triggerLiveUpdate({
                    trigger: 'manual',
                    pullGmail: true,
                    rescanDirectory: true,
                    accessTokenOverride: tokenOverride,
                  });
                })()
              }
              title="Pull latest Gmail reports (including Stay list.pdf), rescan Reports Directory, refresh live data, and list changes"
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#2F3B69] ${
                  isUpdatingOperational ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>{isUpdatingOperational ? 'Updating…' : 'Update'}</span>
            </button>

            <button
              type="button"
              aria-pressed={autoUpdateEnabled}
              onClick={() => setAutoUpdateEnabled(!autoUpdateEnabled)}
              title="Toggle automatic live & scheduled 07:00 / 12:00 / 16:00 updates"
              className={`h-9 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                autoUpdateEnabled
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#15803D]'
                  : 'border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-[#434E72]'
              }`}
            >
              <span>Auto-Update: {autoUpdateEnabled ? 'On' : 'Off'}</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction) || autoBriefingSyncing}
              onClick={() => void handlePullGmailReports()}
              className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-50 text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {busyAction === 'gmail' || autoBriefingSyncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {workspaceConnected
                  ? 'Pull Gmail Reports Now'
                  : 'Connect Gmail (07:00 · 12:00 · 16:00)'}
              </span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSyncDriveReports()}
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {busyAction === 'drive' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
              ) : (
                <HardDrive className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              )}
              <span>Sync Drive Reports</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction) || activeReportsCount === 0}
              onClick={() => void handleGenerateBriefing()}
              title={
                activeReportsCount === 0
                  ? 'Import or upload at least one report first'
                  : 'Rebuild today’s AI Daily Report Briefing from saved reports'
              }
              className="h-9 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] disabled:opacity-50 text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {busyAction === 'brief' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              )}
              <span>Rebuild AI Briefing</span>
            </button>
          </div>
        </div>

        {/* Update Completed — List of Changes */}
        {lastUpdateReport && lastUpdateReport.propertyId === activePropertyId && (
          <section
            role="status"
            aria-label="Latest update changes"
            className="bg-white border border-[#D9DDEC] rounded-md px-4 py-3 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
                <span className="font-bold text-[#1B2340]">{lastUpdateReport.headline}</span>
                <span className="text-[#5E698E] tabular-nums">
                  · {formatBriefingTime(lastUpdateReport.completedAt)}
                </span>
              </div>
              <button
                type="button"
                onClick={dismissUpdateReport}
                className="font-semibold text-[#434E72] hover:text-[#1B2340] hover:underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
            <div className="text-[11px] font-semibold text-[#5E698E]">List of Changes</div>
            <ul className="space-y-1 pl-5 list-disc text-[#1B2340] tabular-nums">
              {lastUpdateReport.changes.map((line, idx) => (
                <li key={`${lastUpdateReport.id}-chg-${idx}`} className="leading-snug">
                  {line}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Automatic Scheduled Sync Live Banner */}
        {(autoBriefingSyncing || lastAutoSyncNotice) && (
          <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E40AF] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {autoBriefingSyncing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>
                    Running scheduled +{offsetDisplay}m Gmail report check &amp; automatic AI
                    Briefing update…
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                  <span>{lastAutoSyncNotice}</span>
                </>
              )}
            </div>
            {!autoBriefingSyncing && lastAutoSyncNotice && (
              <button
                type="button"
                onClick={dismissAutoSyncNotice}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Sync Feedback Banner */}
        {notice && (
          <div
            className={`rounded-md border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
              notice.tone === 'success'
                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            <div className="flex items-start gap-2">
              {notice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* AI Daily Report Briefing Executive Card */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <CalendarClock className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[#1B2340]">
                  AI Daily Report Briefing
                </h2>
                <span className="text-[11px] font-mono text-[#5E698E]">
                  Emails: {emailTimesDisplay} · Auto-Briefing (+{offsetDisplay}m):{' '}
                  {briefingTimesDisplay} · Ex-GST
                </span>
              </div>
              <p className="text-[11px] text-[#5E698E]">
                {hasBriefing
                  ? `Briefing date: ${operationalContext?.briefingDate} · Updated ${formatBriefingTime(
                      operationalContext?.briefingGeneratedAt
                    )} · Derived strictly from ${sourceReportNames.length} real report file${
                      sourceReportNames.length === 1 ? '' : 's'
                    }.`
                  : 'No synthetic data is shown. Emailed reports arrive at 07:00, 12:00 & 16:00 and trigger an automatic AI Briefing 15 minutes later (07:15, 12:15 & 16:15), or pull/upload anytime.'}
              </p>
            </div>

            {hasCapability('assistant.view') && (
              <button
                type="button"
                onClick={() =>
                  onAskAssistant(
                    `Walk me through today's Daily Report Briefing for ${activeProperty.name}: arrivals, departures, in-house guests (excluding annual sites), booked % on full park sites, Ex-GST revenue, priority attention items, and recommended follow-ups based on our saved reports.`
                  )
                }
                className="h-8 px-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Discuss in HBA AI</span>
              </button>
            )}
          </div>

          {/* Automatic 07:15 / 12:15 / 16:15 Briefing Schedule Strip */}
          <div className="rounded border border-[#D9DDEC] bg-[#F8F9FC] px-3.5 py-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#434E72]">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-[11px] border ${
                    briefingSchedule?.enabled !== false
                      ? 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]'
                      : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                  }`}
                >
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {briefingSchedule?.enabled !== false
                      ? 'Auto-Briefing Active'
                      : 'Auto-Briefing Paused'}
                  </span>
                </span>
                <span>
                  Email runs:{' '}
                  <strong className="font-mono text-[#1B2340]">{emailTimesDisplay}</strong>
                </span>
                <span>→</span>
                <span>
                  Auto-update (+{offsetDisplay} min):{' '}
                  <strong className="font-mono text-[#2F3B69]">{briefingTimesDisplay}</strong>
                </span>
                {briefingSchedule?.nextBriefingAtLabel && (
                  <span className="text-[11px] text-[#5E698E]">
                    · Next: <strong className="text-[#1B2340]">{briefingSchedule.nextBriefingAtLabel}</strong>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={savingSchedule}
                  onClick={() => void handleToggleAutoSchedule()}
                  className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[11px] font-semibold text-[#1B2340] inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {briefingSchedule?.enabled !== false ? (
                    <>
                      <Pause className="w-3 h-3 text-[#434E72]" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 text-[#15803D]" aria-hidden="true" />
                      <span>Resume</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScheduleEmailTimesDraft(
                      (briefingSchedule?.emailTimes ?? ['07:00', '12:00', '16:00']).join(', ')
                    );
                    setScheduleOffsetDraft(String(briefingSchedule?.offsetMinutes ?? 15));
                    setEditingSchedule((prev) => !prev);
                  }}
                  className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[11px] font-semibold text-[#2F3B69] inline-flex items-center gap-1"
                >
                  <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                  <span>{editingSchedule ? 'Close' : 'Schedule'}</span>
                </button>
              </div>
            </div>

            {briefingSchedule?.lastAutoRunSummary && !editingSchedule && (
              <div className="text-[11px] text-[#5E698E]">
                Last scheduled check:{' '}
                <span className="text-[#434E72] font-medium">
                  {briefingSchedule.lastAutoRunSummary}
                </span>
                {briefingSchedule.lastAutoRunAt
                  ? ` (${formatBriefingTime(briefingSchedule.lastAutoRunAt)})`
                  : ''}
              </div>
            )}

            {editingSchedule && (
              <form
                onSubmit={handleSaveScheduleConfig}
                className="pt-2 border-t border-[#E5E8F3] flex flex-wrap items-end gap-3 text-xs"
              >
                <div className="min-w-[210px] flex-1">
                  <label
                    htmlFor="schedule-email-times"
                    className="block text-[11px] font-semibold text-[#1B2340] mb-1"
                  >
                    Daily Email Delivery Times (24h, local {briefingSchedule?.timezone ?? 'Australia/Hobart'})
                  </label>
                  <input
                    id="schedule-email-times"
                    type="text"
                    value={scheduleEmailTimesDraft}
                    onChange={(e) => setScheduleEmailTimesDraft(e.target.value)}
                    placeholder="07:00, 12:00, 16:00"
                    className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white font-mono text-xs text-[#1B2340]"
                  />
                </div>
                <div className="w-36">
                  <label
                    htmlFor="schedule-offset-mins"
                    className="block text-[11px] font-semibold text-[#1B2340] mb-1"
                  >
                    Briefing Delay (min)
                  </label>
                  <input
                    id="schedule-offset-mins"
                    type="number"
                    min={1}
                    max={120}
                    value={scheduleOffsetDraft}
                    onChange={(e) => setScheduleOffsetDraft(e.target.value)}
                    className="w-full h-8 px-2.5 rounded border border-[#C2C8DF] bg-white font-mono text-xs text-[#1B2340]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="submit"
                    disabled={savingSchedule}
                    className="h-8 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {savingSchedule ? 'Saving…' : 'Save Schedule'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSchedule(false)}
                    className="h-8 px-2.5 rounded border border-[#D9DDEC] bg-white text-[#434E72] text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>

          {hasBriefing && operationalContext?.executiveSummary ? (
            <div className="space-y-2.5">
              <p className="text-xs sm:text-sm text-[#1B2340] leading-relaxed bg-[#F8F9FC] border border-[#E5E8F3] rounded p-3.5">
                {operationalContext.executiveSummary}
              </p>
              {sourceReportNames.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#5E698E] flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[#434E72]">Source reports:</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#15803D] border border-[#A7F3D0]">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      <span>Latest versions verified</span>
                    </span>
                    {sourceReportNames.map((name) => (
                      <span
                        key={name}
                        className="font-mono px-2 py-0.5 rounded bg-[#EEF0F7] text-[#2F3B69]"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                  {excludedSupersededReportNames.length > 0 && (
                    <div className="text-[11px] text-[#92400E] flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">Excluded older version(s):</span>
                      {excludedSupersededReportNames.map((name) => (
                        <span
                          key={name}
                          className="font-mono px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]"
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-[#F8F9FC] border border-dashed border-[#C2C8DF] rounded p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#434E72] max-w-2xl leading-relaxed">
                {activeReportsCount > 0 ? (
                  <>
                    You have{' '}
                    <strong className="text-[#1B2340]">
                      {activeReportsCount} saved report{activeReportsCount === 1 ? '' : 's'}
                    </strong>{' '}
                    in {activeProperty.shortCode}&apos;s Reports Directory. Click{' '}
                    <strong className="text-[#1B2340]">Rebuild AI Briefing</strong> now, or let the
                    next automatic +{offsetDisplay}m slot ({briefingTimesDisplay}) update it.
                  </>
                ) : (
                  <>
                    Your daily reports arrive via email at{' '}
                    <strong className="text-[#1B2340]">07:00, 12:00 &amp; 16:00</strong> (with
                    automatic Briefing updates at{' '}
                    <strong className="text-[#1B2340]">07:15, 12:15 &amp; 16:15</strong>) or in{' '}
                    <strong className="text-[#1B2340]">Google Drive</strong>. Pull them above, or
                    drop NewBook CSV/PDF exports directly in{' '}
                    <button
                      type="button"
                      onClick={() => onNavigateView('reports')}
                      className="font-semibold text-[#2F3B69] underline"
                    >
                      Reports &amp; NewBook
                    </button>
                    .
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigateView('reports')}
                className="h-8 px-3 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open Reports Directory</span>
              </button>
            </div>
          )}

          {/* Daily Briefing Operational Logs Summary Strip (Staff Communication & Maintenance Log) */}
          <div className="pt-2.5 border-t border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#434E72] tabular-nums">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-semibold text-[#1B2340]">Briefing Operational Logs:</span>
              <button
                type="button"
                onClick={() => onNavigateView('communications')}
                className="hover:underline text-left"
              >
                Staff Communication:{' '}
                <strong
                  className={staffCommsOpenCount > 0 ? 'text-[#B45309]' : 'text-[#1B2340]'}
                >
                  {staffCommsOpenCount} open
                </strong>{' '}
                / {staffCommsCount} logged
              </button>
              <span className="text-[#5E698E]" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() => onNavigateView('maintenance')}
                className="hover:underline text-left"
              >
                Maintenance Log:{' '}
                <strong
                  className={maintenanceOpenCount > 0 ? 'text-[#B91C1C]' : 'text-[#1B2340]'}
                >
                  {maintenanceOpenCount} open
                </strong>{' '}
                / {maintenanceLogCount} logged
              </button>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateView('communications')}
                className="font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
              >
                Staff Communication →
              </button>
              <button
                type="button"
                onClick={() => onNavigateView('maintenance')}
                className="font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
              >
                Maintenance Log →
              </button>
            </div>
          </div>
        </section>

        {/* Live Report-Derived KPI Cards (5x2 balanced grid with In-House & Potential Total Guests) */}
        <section
          aria-label="Daily report operational summary"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3"
        >
          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Arrivals</div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {arrivalsCount}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {hasBriefing ? `From ${operationalContext?.briefingDate} reports` : 'Awaiting scheduled report'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Checked In</div>
            <div
              className={`mt-1.5 text-2xl font-bold tabular-nums ${
                checkedInCount > 0 ? 'text-[#15803D]' : 'text-[#1B2340]'
              }`}
            >
              {checkedInCount}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {hasBriefing
                ? `of ${arrivalsCount} · ${pendingCheckIns} remaining`
                : 'Updates with new reports'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Departures</div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {departuresCount}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {hasBriefing ? `From ${operationalContext?.briefingDate} reports` : 'Awaiting scheduled report'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Checked Out</div>
            <div
              className={`mt-1.5 text-2xl font-bold tabular-nums ${
                checkedOutCount > 0 ? 'text-[#2F3B69]' : 'text-[#1B2340]'
              }`}
            >
              {checkedOutCount}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {hasBriefing
                ? `of ${departuresCount} · ${pendingCheckOuts} remaining`
                : 'Updates with new reports'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              In-House Guests
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {inHouseExclAnnuals}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {inHouseDetail}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              Potential Total Guests
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#2F3B69] tabular-nums">
              {typeof potentialTotalGuests === 'number' ? potentialTotalGuests : '—'}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {potentialTotalDetail}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              Short Stay Sites Booked
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {operationalContext?.poweredUnpoweredBookingsCount ?? '—'}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {typeof operationalContext?.poweredUnpoweredBookingsCount === 'number'
                ? `${operationalContext.poweredUnpoweredBookingsCount} booked of ${totalShortStaySites} short stay sites (${shortStayOccupancyPercentVal}%)`
                : 'Powered & unpowered sites'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="flex items-center justify-between gap-1">
              <div className="text-[11px] font-semibold text-[#5E698E]">
                Booked % (Full Park)
              </div>
              <button
                type="button"
                onClick={() => {
                  setParkSitesInput(totalParkSites ? String(totalParkSites) : '');
                  setEditingParkSites((prev) => !prev);
                }}
                title="Set full number of sites in the park (including blocked-out sites)"
                className="text-[10px] font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap"
              >
                <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                <span>{totalParkSites ? 'Edit' : 'Set'}</span>
              </button>
            </div>
            {editingParkSites ? (
              <form onSubmit={handleSaveParkSites} className="mt-1.5 space-y-1.5">
                <input
                  type="number"
                  min={1}
                  max={10000}
                  required
                  value={parkSitesInput}
                  onChange={(e) => setParkSitesInput(e.target.value)}
                  placeholder="Full park sites"
                  className="w-full h-7 px-2 rounded border border-[#C2C8DF] text-xs text-[#1B2340] font-mono tabular-nums"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="submit"
                    disabled={savingParkSites}
                    className="h-6 px-2 rounded bg-[#2F3B69] text-white text-[10px] font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {savingParkSites ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingParkSites(false)}
                    className="h-6 px-2 rounded border border-[#D9DDEC] text-[#434E72] text-[10px] whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
                  {bookedDisplayValue}
                </div>
                <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
                  {bookedDetail}
                </div>
              </>
            )}
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">Attention &amp; Tasks</div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {openAttentionCount + (operationalContext?.tasks ?? []).filter((t) => t.resolutionStatus !== 'Done').length}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug tabular-nums">
              {operationalContext?.highUrgencyCount
                ? `${operationalContext.highUrgencyCount} open high-priority`
                : 'No open urgent flags'}
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              Revenue (Ex-GST)
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums truncate">
              {operationalContext?.revenueLabel
                ? operationalContext.revenueLabel.replace(/\s*\(Ex-GST\)/i, '')
                : '—'}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug">
              All financials Ex-GST
            </div>
          </article>

          <article className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3.5">
            <div className="text-[11px] font-semibold text-[#5E698E]">
              Active Reports
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#1B2340] tabular-nums">
              {activeReportsCount}
            </div>
            <div className="mt-1 text-[11px] text-[#5E698E] leading-snug">
              Latest AI-enabled series
            </div>
          </article>
        </section>

        {/* Attention Required + Quick Actions */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <section className="lg:col-span-2 bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E8F3] flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1B2340] inline-flex items-center gap-2">
                <TriangleAlert className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                <span>
                  Attention required ({openAttentionCount} open / {attentionItems.length} total)
                </span>
              </h2>
              {hasCapability('today.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('today')}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1"
                >
                  <span>Open Today</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {attentionItems.length > 0 ? (
              <div className="divide-y divide-[#E5E8F3]">
                {attentionItems.slice(0, 8).map((item) => {
                  const status = item.resolutionStatus ?? 'Open';
                  const isEditing = editingAttentionId === item.id;
                  const isSaving = savingAttentionId === item.id;

                  return (
                    <div
                      key={item.id}
                      className={`px-4 py-3 transition-colors space-y-2 ${
                        status === 'Done' ? 'bg-[#F8FAFC] opacity-85' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          aria-label={`Severity ${item.severity}`}
                          className={`w-7 h-7 rounded text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                            item.severity === 'High'
                              ? 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
                              : item.severity === 'Medium'
                              ? 'bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]'
                              : 'bg-[#EEF0F7] text-[#434E72] border border-[#D9DDEC]'
                          }`}
                        >
                          {item.severity[0]}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div
                              className={`text-xs font-semibold ${
                                status === 'Done'
                                  ? 'line-through text-[#5E698E]'
                                  : 'text-[#1B2340]'
                              }`}
                            >
                              {item.title}
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${getResolutionBadgeStyle(
                                status
                              )}`}
                            >
                              {status}
                            </span>
                          </div>

                          {item.detail && (
                            <div className="text-[11px] text-[#434E72] leading-snug">
                              {item.detail}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#5E698E]">
                            <span className="inline-flex items-center gap-1 font-medium text-[#2F3B69]">
                              <Calendar className="w-3 h-3" aria-hidden="true" />
                              <span>Received: {item.receivedDate || operationalContext?.briefingDate || '—'}</span>
                            </span>
                            <span>·</span>
                            <span>{item.category}</span>
                            {item.sourceReport && (
                              <>
                                <span>·</span>
                                <span>Source: {item.sourceReport}</span>
                              </>
                            )}
                          </div>

                          {item.resolutionNotes && !isEditing && (
                            <div className="mt-1 text-[11px] text-[#1B2340] bg-[#F8F9FC] border border-[#E5E8F3] rounded px-2.5 py-1.5">
                              <span className="font-semibold text-[#2F3B69]">Notes: </span>
                              {item.resolutionNotes}
                              {item.updatedBy && (
                                <span className="text-[#5E698E] ml-1.5">
                                  — {item.updatedBy}
                                  {item.updatedAt ? ` (${formatBriefingTime(item.updatedAt)})` : ''}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Action Bar */}
                          {!isEditing && (
                            <div className="pt-1 flex flex-wrap items-center gap-1.5">
                              {status !== 'Investigated' && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleQuickAttentionStatus(item, 'Investigated')}
                                  className="h-7 px-2.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <SearchCheck className="w-3 h-3" aria-hidden="true" />
                                  <span>Mark Investigated</span>
                                </button>
                              )}
                              {status !== 'Done' ? (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleQuickAttentionStatus(item, 'Done')}
                                  className="h-7 px-2.5 rounded border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#15803D] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                  <span>Mark Done</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleQuickAttentionStatus(item, 'Open')}
                                  className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#434E72] text-[11px] font-semibold disabled:opacity-50"
                                >
                                  Reopen
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => openAttentionNoteEditor(item)}
                                className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#2F3B69] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                <MessageSquarePlus className="w-3 h-3" aria-hidden="true" />
                                <span>{item.resolutionNotes ? 'Edit Notes' : 'Add Notes'}</span>
                              </button>
                            </div>
                          )}

                          {/* Inline Notes & Status Editor */}
                          {isEditing && (
                            <div className="mt-2 p-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] space-y-2">
                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                <span className="font-semibold text-[#1B2340]">Status:</span>
                                {(['Open', 'Investigated', 'Done'] as OperationalResolutionStatus[]).map(
                                  (opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => setAttentionStatusDraft(opt)}
                                      className={`px-2 py-0.5 rounded font-semibold border ${
                                        attentionStatusDraft === opt
                                          ? 'bg-[#2F3B69] text-white border-[#2F3B69]'
                                          : 'bg-white text-[#434E72] border-[#D9DDEC]'
                                      }`}
                                    >
                                      {opt}
                                    </button>
                                  )
                                )}
                              </div>
                              <textarea
                                rows={2}
                                value={attentionNoteDraft}
                                onChange={(e) => setAttentionNoteDraft(e.target.value)}
                                placeholder="Add investigation findings, resolution notes, or handover comments..."
                                className="w-full p-2 rounded border border-[#C2C8DF] bg-white text-xs text-[#1B2340]"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingAttentionId(null)}
                                  className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white text-[11px] font-medium text-[#434E72]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleSaveAttentionDetails(item.id)}
                                  className="h-7 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-[11px] font-semibold disabled:opacity-50"
                                >
                                  {isSaving ? 'Saving…' : 'Save Update'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-6 text-xs text-[#5E698E]">
                {hasBriefing
                  ? 'No urgent attention items were flagged in today’s reports.'
                  : 'No attention items yet — import today’s emailed reports (07:00, 12:00 & 16:00) to populate live operational flags.'}
              </div>
            )}
          </section>

          <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E8F3]">
              <h2 className="text-sm font-bold text-[#1B2340]">Quick actions</h2>
            </div>
            <div className="p-3 space-y-2">
              <button
                type="button"
                onClick={() => onNavigateView('workspace')}
                className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Mail className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                  <span>Open Gmail &amp; Google Drive</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
              </button>

              {hasCapability('today.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('communications')}
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <MessagesSquare className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>
                      Staff Communication Log ({staffCommsOpenCount} open)
                    </span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}

              {hasCapability('tasks.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('maintenance')}
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Wrench className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
                    <span>
                      Maintenance Log ({maintenanceOpenCount} open)
                    </span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}

              {hasCapability('reports.view') && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateView('surveys')}
                    className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <ThumbsUp className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                      <span>Survey Results List (Issues &amp; Praises)</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateView('reports')}
                    className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                      <span>Manage Saved Daily Reports</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                  </button>
                </>
              )}

              {hasCapability('knowledge.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('knowledge')}
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <HardDrive className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>Knowledge Library (Drive Source)</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}

              {hasCapability('guests.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('guests')}
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Users className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>In-House &amp; Potential Total Guests</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}

              {hasCapability('enquiries.view') && (
                <button
                  type="button"
                  onClick={() => onNavigateView('enquiries')}
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Inbox className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>Enquiries &amp; Follow-Ups</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}

              {hasCapability('assistant.view') && (
                <button
                  type="button"
                  onClick={() =>
                    onAskAssistant(
                      `Analyse our latest saved reports for ${activeProperty.name} (reporting all financial figures Ex-GST, booked % against full park sites, In-House Guests as Bookings_Staying_List.pdf total minus annual guests, and Potential Total Guests as all guests on that list) and highlight today's operational priorities.`
                    )
                  }
                  className="w-full text-left px-3 py-2.5 rounded border border-[#D9DDEC] hover:bg-[#ECEDF7] hover:border-[#C2C8DF] text-xs font-semibold text-[#1B2340] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Bot className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                    <span>Ask HBA AI about Today&apos;s Reports</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
                </button>
              )}
            </div>
          </section>
        </div>

        {/* Daily Briefing Notes: Staff Communication Log & Maintenance Log */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#1B2340] inline-flex items-center gap-2 tabular-nums">
                  <MessagesSquare className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
                  <span>
                    Staff Communication Log ({staffCommsOpenCount} open / {staffCommsCount} total)
                  </span>
                </h2>
                <p className="text-[11px] text-[#5E698E]">
                  Shift handover &amp; office communications noted in Daily Briefing
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {safeCommsSharePointHref && (
                  <a
                    href={safeCommsSharePointHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-[#434E72] hover:text-[#1B2340] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <span>SharePoint</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateView('communications')}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Open Log</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {openStaffCommsList.length > 0 ? (
              <div className="divide-y divide-[#E5E8F3]">
                {openStaffCommsList.slice(0, 6).map((item) => (
                  <div key={item.id} className="px-4 py-3 space-y-1 hover:bg-[#FAFBFD]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold text-[#1B2340]">{item.subject}</div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          item.priority === 'High'
                            ? 'text-[#B91C1C]'
                            : item.priority === 'Medium'
                            ? 'text-[#B45309]'
                            : 'text-[#5E698E]'
                        }`}
                      >
                        {item.priority} · {item.resolutionStatus}
                      </span>
                    </div>
                    {item.message && item.message !== item.subject && (
                      <p className="text-[11px] text-[#434E72] line-clamp-2 leading-snug">
                        {item.message}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5E698E] tabular-nums">
                      <span className="font-mono text-[#1B2340]">{item.date}</span>
                      <span aria-hidden="true">·</span>
                      <span>Staff: {item.staffMember}</span>
                      {item.guestOrSite && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#2F3B69]">{item.guestOrSite}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-4 py-5 text-xs text-[#5E698E] flex flex-wrap items-center justify-between gap-2">
                <span>
                  {staffCommsCount > 0
                    ? `All ${staffCommsCount} Staff Communication Log items are marked Done.`
                    : 'No open Staff Communication entries loaded yet — upload BSCP Office Communication Log 1.xlsx or log a handover note.'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateView('communications')}
                  className="font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
                >
                  Open Staff Communication →
                </button>
              </div>
            )}
          </section>

          <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#1B2340] inline-flex items-center gap-2 tabular-nums">
                  <Wrench className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                  <span>
                    Maintenance Log ({maintenanceOpenCount} open / {maintenanceLogCount} total)
                  </span>
                </h2>
                <p className="text-[11px] text-[#5E698E]">
                  Active park repairs &amp; work orders noted in Daily Briefing (Ex-GST)
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {safeMaintenanceSharePointHref && (
                  <a
                    href={safeMaintenanceSharePointHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-[#434E72] hover:text-[#1B2340] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <span>SharePoint</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateView('maintenance')}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Open Log</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {openMaintenanceList.length > 0 ? (
              <div className="divide-y divide-[#E5E8F3]">
                {openMaintenanceList.slice(0, 6).map((item) => (
                  <div key={item.id} className="px-4 py-3 space-y-1 hover:bg-[#FAFBFD]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold text-[#1B2340]">{item.issueTitle}</div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          item.priority === 'High'
                            ? 'text-[#B91C1C]'
                            : item.priority === 'Medium'
                            ? 'text-[#B45309]'
                            : 'text-[#5E698E]'
                        }`}
                      >
                        {item.priority} · {item.resolutionStatus}
                      </span>
                    </div>
                    {item.description && item.description !== item.issueTitle && (
                      <p className="text-[11px] text-[#434E72] line-clamp-2 leading-snug">
                        {item.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5E698E] tabular-nums">
                      <span className="font-mono text-[#1B2340]">{item.dateReported}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#2F3B69]">{item.locationOrSite}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                      {item.costExGst != null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-[#1B2340]">
                            ${item.costExGst.toFixed(2)} Ex-GST
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-4 py-5 text-xs text-[#5E698E] flex flex-wrap items-center justify-between gap-2">
                <span>
                  {maintenanceLogCount > 0
                    ? `All ${maintenanceLogCount} Maintenance Log items are marked Done.`
                    : 'No open Maintenance Log faults loaded yet — upload BSCP Maintenance Log.xlsx or log a fault.'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateView('maintenance')}
                  className="font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
                >
                  Open Maintenance Log →
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Today's Arrivals (Checked In) & Departures (Checked Out) Tables */}
        {hasCapability('today.view') && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#1B2340] tabular-nums">
                    Today&apos;s arrivals &amp; checked in ({checkedInCount}/{arrivalsCount})
                  </h2>
                  <p className="text-[11px] text-[#5E698E] tabular-nums">
                    {pendingCheckIns} remaining · Synced with 07:00, 12:00 &amp; 16:00 reports
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView('today')}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Open Today</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {arrivals.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8F9FC] border-b border-[#E5E8F3] text-[11px] text-[#5E698E]">
                        <th className="py-2.5 px-3 font-semibold w-24">Checked In</th>
                        <th className="py-2.5 px-3 font-semibold">Site / Cabin</th>
                        <th className="py-2.5 px-3 font-semibold">Guest</th>
                        <th className="py-2.5 px-3 font-semibold">ETA</th>
                        <th className="py-2.5 px-3 font-semibold">Status &amp; Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8F3]">
                      {arrivals.slice(0, 12).map((arrival) => {
                        const isBusy = togglingMovementId === arrival.id;
                        const isChecked = Boolean(arrival.checkedIn);
                        return (
                          <tr
                            key={arrival.id}
                            className={`hover:bg-[#F8F9FC] transition-colors ${
                              isChecked ? 'bg-[#F8FAFC]' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={isBusy}
                                  onChange={() => void handleToggleArrivalCheckIn(arrival)}
                                  aria-label={`Mark ${arrival.guestName} at ${arrival.site} checked in`}
                                  className="w-4 h-4 rounded border-[#C2C8DF] text-[#15803D] focus:ring-[#2F3B69] cursor-pointer disabled:opacity-50"
                                />
                                <span
                                  className={`text-[11px] font-semibold whitespace-nowrap ${
                                    isChecked ? 'text-[#15803D]' : 'text-[#5E698E]'
                                  }`}
                                >
                                  {isBusy ? 'Saving…' : isChecked ? 'Yes' : 'Pending'}
                                </span>
                              </label>
                            </td>
                            <td className="py-2.5 px-3 font-medium text-[#1B2340]">
                              {arrival.site}
                            </td>
                            <td className="py-2.5 px-3 text-[#1B2340]">{arrival.guestName}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#434E72]">
                              {arrival.arrivalTime}
                            </td>
                            <td className="py-2.5 px-3 text-[#434E72]">
                              <span
                                className={`font-medium ${
                                  isChecked ? 'text-[#15803D]' : 'text-[#2F3B69]'
                                }`}
                              >
                                {arrival.status}
                              </span>
                              {arrival.note ? ` · ${arrival.note}` : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-4 py-6 text-xs text-[#5E698E]">
                  {hasBriefing
                    ? 'No arrivals were listed in the latest uploaded daily reports.'
                    : 'No arrivals loaded yet. Pull your 07:00, 12:00 & 16:00 emailed reports or upload an Arrivals CSV/PDF in Reports & NewBook.'}
                </div>
              )}
            </section>

            <section className="bg-white border border-[#D9DDEC] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E5E8F3] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#1B2340] tabular-nums">
                    Today&apos;s departures &amp; checked out ({checkedOutCount}/{departuresCount})
                  </h2>
                  <p className="text-[11px] text-[#5E698E] tabular-nums">
                    {pendingCheckOuts} remaining · Synced with 07:00, 12:00 &amp; 16:00 reports
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView('today')}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Open Today</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {departures.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8F9FC] border-b border-[#E5E8F3] text-[11px] text-[#5E698E]">
                        <th className="py-2.5 px-3 font-semibold w-28">Checked Out</th>
                        <th className="py-2.5 px-3 font-semibold">Site / Cabin</th>
                        <th className="py-2.5 px-3 font-semibold">Guest</th>
                        <th className="py-2.5 px-3 font-semibold">ETD</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8F3]">
                      {departures.slice(0, 12).map((departure) => {
                        const isBusy = togglingMovementId === departure.id;
                        const isCheckedOut = Boolean(departure.checkedOut);
                        return (
                          <tr
                            key={departure.id}
                            className={`hover:bg-[#F8F9FC] transition-colors ${
                              isCheckedOut ? 'bg-[#F8FAFC]' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={isCheckedOut}
                                  disabled={isBusy}
                                  onChange={() => void handleToggleDepartureCheckOut(departure)}
                                  aria-label={`Mark ${departure.guestName} at ${departure.site} checked out`}
                                  className="w-4 h-4 rounded border-[#C2C8DF] text-[#2F3B69] focus:ring-[#2F3B69] cursor-pointer disabled:opacity-50"
                                />
                                <span
                                  className={`text-[11px] font-semibold whitespace-nowrap ${
                                    isCheckedOut ? 'text-[#2F3B69]' : 'text-[#5E698E]'
                                  }`}
                                >
                                  {isBusy ? 'Saving…' : isCheckedOut ? 'Yes' : 'Due Out'}
                                </span>
                              </label>
                            </td>
                            <td className="py-2.5 px-3 font-medium text-[#1B2340]">
                              {departure.site}
                            </td>
                            <td className="py-2.5 px-3 text-[#1B2340]">{departure.guestName}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#434E72]">
                              {departure.departureTime}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`font-medium ${
                                  isCheckedOut ? 'text-[#15803D]' : 'text-[#434E72]'
                                }`}
                              >
                                {departure.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-4 py-6 text-xs text-[#5E698E]">
                  {hasBriefing
                    ? 'No departures were listed in the latest uploaded daily reports.'
                    : 'No departures loaded yet. Pull your 07:00, 12:00 & 16:00 emailed reports or upload a Departures CSV/PDF in Reports & NewBook.'}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Truthful Platform Connection Footer */}
        <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 px-1 py-2 text-xs text-[#5E698E] border-t border-[#D9DDEC]">
          <span className="inline-flex items-center gap-1.5">
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Operational Data:</span>
            <strong className="text-[#15803D]">
              Live (07:00, 12:00 &amp; 16:00 Reports → +15m Auto-Briefing · Ex-GST)
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cloud Firestore:</span>
            <strong className={cloudTone.textClass}>{cloudTone.label}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Gmail &amp; Google Drive:</span>
            <strong className={workspaceConnected ? 'text-[#15803D]' : 'text-[#434E72]'}>
              {workspaceConnected ? 'Connected (Read-only)' : 'Not connected'}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span>HBA AI (Gemini Text + Live Voice):</span>
            <strong className={aiTone.textClass}>{aiTone.label}</strong>
          </span>
        </footer>
      </div>
    </div>
  );
};
