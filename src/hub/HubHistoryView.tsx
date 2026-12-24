import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChartBar,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FolderCheck,
  History,
  Lock,
  RefreshCw,
  Save,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import {
  buildSlotSnapshotFromOperational,
  countSavedSlots,
  DASHBOARD_SLOTS,
  dashboardHistoryService,
  formatCompleteDailyReportDocument,
  formatSlotLabel,
  getLatestSlotSnapshot,
  getPropertyLocalDateAndTimeClient,
  getSlotFromReport,
  inferSlotFromLocalHHMM,
  mergeDailyDashboardReports,
  shiftIsoDateDays,
} from '../services/dashboardHistoryService';
import { reportDirectoryService } from '../services/reportDirectoryService';
import type {
  ActiveWorkspaceView,
  DailyDashboardReport,
  DashboardSlotSnapshot,
  DashboardSnapshotSlotKey,
} from '../types/hba';

interface HubHistoryViewProps {
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

type SlotSelectionValue = DashboardSnapshotSlotKey | 'latest';

function formatDisplayDate(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return dt.toLocaleDateString('en-AU', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateHeading(isoDate: string, todayIso: string): string {
  if (isoDate === todayIso) return `Today (${formatDisplayDate(isoDate)})`;
  if (isoDate === shiftIsoDateDays(todayIso, -1)) {
    return `Yesterday (${formatDisplayDate(isoDate)})`;
  }
  return formatDisplayDate(isoDate);
}

function formatCurrency(val: number | null | undefined, fallbackLabel?: string): string {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `$${val.toLocaleString('en-AU', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (fallbackLabel && fallbackLabel.trim()) {
    return fallbackLabel.replace(/\s*\(Ex-GST\)/i, '').trim();
  }
  return '—';
}

function formatSignedNumber(delta: number | null, suffix = ''): string {
  if (delta === null || !Number.isFinite(delta)) return '—';
  const rounded = Math.round(delta * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('en-AU')}${suffix}`;
}

function formatSignedCurrency(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return '—';
  const absFormatted = Math.abs(delta).toLocaleString('en-AU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return delta >= 0 ? `+$${absFormatted}` : `-$${absFormatted}`;
}

function resolveSnapshotForSelection(
  report: DailyDashboardReport | undefined,
  slotSelection: SlotSelectionValue
): DashboardSlotSnapshot | null {
  if (!report) return null;
  if (slotSelection === 'latest') {
    return getLatestSlotSnapshot(report);
  }
  return getSlotFromReport(report, slotSelection);
}

export const HubHistoryView: React.FC<HubHistoryViewProps> = ({
  onNavigateView,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    firebaseUser,
    operationalContext,
    hasCapability,
  } = useSecurityContext();

  const canHistory = authorized && hasCapability('dashboard.view');
  const canSaveToDirectory = authorized && hasCapability('reports.view');

  const propertyTimezone =
    operationalContext?.briefingSchedule?.timezone ??
    activeProperty?.timezone ??
    'Australia/Hobart';

  const { localDateIso: todayLocalIso, localHHMM: nowLocalHHMM } = useMemo(
    () => getPropertyLocalDateAndTimeClient(propertyTimezone),
    [propertyTimezone]
  );

  const defaultCaptureSlot = useMemo(
    () => inferSlotFromLocalHHMM(nowLocalHHMM),
    [nowLocalHHMM]
  );

  const [serverReports, setServerReports] = useState<DailyDashboardReport[]>([]);
  const [firestoreReports, setFirestoreReports] = useState<DailyDashboardReport[]>([]);
  const [loadingReports, setLoadingReports] = useState<boolean>(false);
  const [capturingSlot, setCapturingSlot] = useState<DashboardSnapshotSlotKey | null>(null);
  const [archivingReport, setArchivingReport] = useState<boolean>(false);
  const [selectedCaptureSlot, setSelectedCaptureSlot] =
    useState<DashboardSnapshotSlotKey>(defaultCaptureSlot);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );

  // Primary & Comparison selectors (by real YYYY-MM-DD local date + slot)
  const [primaryDate, setPrimaryDate] = useState<string>(todayLocalIso);
  const [primarySlotChoice, setPrimarySlotChoice] = useState<SlotSelectionValue>('latest');
  const [compareEnabled, setCompareEnabled] = useState<boolean>(true);
  const [compareDate, setCompareDate] = useState<string>(() =>
    shiftIsoDateDays(todayLocalIso, -1)
  );
  const [compareSlotChoice, setCompareSlotChoice] = useState<SlotSelectionValue>('latest');
  const [hasInitializedDates, setHasInitializedDates] = useState<boolean>(false);

  // Merge server disk reports + persistent Firestore reports
  const allReports = useMemo(
    () => mergeDailyDashboardReports(serverReports, firestoreReports),
    [serverReports, firestoreReports]
  );

  const reportsByDate = useMemo(() => {
    const map = new Map<string, DailyDashboardReport>();
    for (const rep of allReports) {
      map.set(rep.reportDate, rep);
    }
    return map;
  }, [allReports]);

  const loadServerReports = useCallback(async () => {
    if (!canHistory || !activeIdentity?.id || !activePropertyId) return;
    setLoadingReports(true);
    try {
      const list = await dashboardHistoryService.fetchServerDailyReports({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      setServerReports(list);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to load saved daily dashboard reports.',
      });
    } finally {
      setLoadingReports(false);
    }
  }, [canHistory, activeIdentity?.id, activePropertyId]);

  useEffect(() => {
    setHasInitializedDates(false);
    setServerReports([]);
    setFirestoreReports([]);
    void loadServerReports();
  }, [loadServerReports, activePropertyId]);

  // Real-time Firestore subscription for durable multi-day history
  useEffect(() => {
    if (!canHistory || !firebaseUser?.emailVerified) return;
    const unsub = dashboardHistoryService.subscribeFirestoreDailyReports(
      activePropertyId,
      (reps) => setFirestoreReports(reps),
      () => {
        // Server archive remains active even if Firestore listener hits offline state
      }
    );
    return () => unsub();
  }, [canHistory, firebaseUser?.emailVerified, activePropertyId]);

  // Select the most recent real saved date automatically when reports first load
  useEffect(() => {
    if (hasInitializedDates || allReports.length === 0) return;
    const newest = allReports[0];
    setPrimaryDate(newest.reportDate);
    setPrimarySlotChoice(newest.latestSlot);
    if (allReports.length >= 2) {
      setCompareDate(allReports[1].reportDate);
      setCompareSlotChoice(allReports[1].latestSlot);
    } else {
      setCompareDate(shiftIsoDateDays(newest.reportDate, -1));
      setCompareSlotChoice(newest.latestSlot);
    }
    setHasInitializedDates(true);
  }, [allReports, hasInitializedDates]);

  if (!canHistory || !activeProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>History &amp; Comparison Unavailable</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ??
              `Account "${activeIdentity.name}" does not hold dashboard.view capability for the selected property.`}
          </p>
        </div>
      </div>
    );
  }

  const primaryReport = reportsByDate.get(primaryDate);
  const compareReport = reportsByDate.get(compareDate);

  const primarySnapshot = resolveSnapshotForSelection(primaryReport, primarySlotChoice);
  const compareSnapshot = resolveSnapshotForSelection(compareReport, compareSlotChoice);

  const liveBriefingDate =
    operationalContext?.briefingDate && /^\d{4}-\d{2}-\d{2}$/.test(operationalContext.briefingDate)
      ? operationalContext.briefingDate
      : todayLocalIso;

  const hasLiveDashboardData = Boolean(
    operationalContext &&
      (operationalContext.briefingGeneratedAt ||
        operationalContext.stayingListSourceName ||
        (operationalContext.activeReportsCount ?? 0) > 0)
  );

  // Capture live Dashboard state into a chosen slot (07:00, 12:00, or 16:00) and persist to server + Firestore
  const handleCaptureSlot = async (
    slotToCapture: DashboardSnapshotSlotKey,
    targetDateOverride?: string
  ) => {
    if (!activeIdentity?.id || !activePropertyId) return;
    setCapturingSlot(slotToCapture);
    setNotice(null);
    const targetDate = targetDateOverride ?? liveBriefingDate;

    try {
      let savedReport: DailyDashboardReport | null = null;

      // 1) Try server-side authoritative capture from latest DailyReportBriefing
      try {
        const res = await dashboardHistoryService.captureServerDailySnapshot({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          slot: slotToCapture,
          reportDate: targetDate,
        });
        savedReport = res.report;
        setServerReports(res.reports);
      } catch (serverErr) {
        // Fallback: if no server briefing exists yet but live operationalContext has data, capture directly from operationalContext
        if (operationalContext && hasLiveDashboardData) {
          const built = buildSlotSnapshotFromOperational(operationalContext, {
            slot: slotToCapture,
            capturedBy: activeIdentity.name,
            captureSource: 'manual',
            timezone: propertyTimezone,
          });
          const existing = reportsByDate.get(built.reportDate);
          const nowIso = new Date().toISOString();
          savedReport = {
            id: `${activePropertyId}_${built.reportDate}`,
            propertyId: activePropertyId,
            propertyName: activeProperty.name,
            reportDate: built.reportDate,
            timezone: propertyTimezone,
            latestSlot: slotToCapture,
            slot0700: slotToCapture === '07:00' ? built.snapshot : existing?.slot0700,
            slot1200: slotToCapture === '12:00' ? built.snapshot : existing?.slot1200,
            slot1600: slotToCapture === '16:00' ? built.snapshot : existing?.slot1600,
            updatedByUid: firebaseUser?.uid ?? activeIdentity.id,
            updatedByName: activeIdentity.name,
            createdAt: existing?.createdAt ?? nowIso,
            updatedAt: nowIso,
          };
          setServerReports((prev) => mergeDailyDashboardReports(prev, [savedReport!]));
        } else {
          throw serverErr;
        }
      }

      // 2) Persist permanently to Firestore /dailyDashboardReports
      if (savedReport && firebaseUser?.emailVerified) {
        await dashboardHistoryService.upsertFirestoreDailyReport(
          savedReport,
          firebaseUser,
          activeIdentity.name
        );
      }

      if (savedReport) {
        const capturedSnap = getSlotFromReport(savedReport, slotToCapture);
        setPrimaryDate(savedReport.reportDate);
        setPrimarySlotChoice(slotToCapture);
        setNotice({
          tone: 'success',
          text: `Saved ${formatSlotLabel(slotToCapture)} dashboard snapshot for ${formatDisplayDate(
            savedReport.reportDate
          )} at ${capturedSnap?.capturedTimeLocal ?? nowLocalHHMM} (${propertyTimezone}).`,
        });
      }
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save dashboard snapshot.',
      });
    } finally {
      setCapturingSlot(null);
    }
  };

  // Save the complete daily report (combining 7am, 12pm & 4pm snapshots with timestamps) to Reports Directory
  const handleSaveCompleteReportToDirectory = async (reportToSave: DailyDashboardReport) => {
    if (!activeIdentity?.id || !activePropertyId) return;
    setArchivingReport(true);
    setNotice(null);
    try {
      const contentText = formatCompleteDailyReportDocument(reportToSave);
      const nowIso = new Date().toISOString();
      const { localHHMM } = getPropertyLocalDateAndTimeClient(propertyTimezone);
      const timeTag = localHHMM.replace(':', '');
      const fileName = `Complete_Daily_Dashboard_Report_${reportToSave.reportDate}_${timeTag}.txt`;
      const slotsCount = countSavedSlots(reportToSave);

      await reportDirectoryService.uploadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        fileName,
        title: `Complete Daily Dashboard Report — ${formatDisplayDate(
          reportToSave.reportDate
        )} (${slotsCount}/3 slots: 07:00 / 12:00 / 16:00)`,
        category: 'Occupancy & Revenue',
        reportDate: reportToSave.reportDate,
        sourceTimestamp: nowIso,
        notes: `Combined 07:00 Morning, 12:00 Midday, and 16:00 Afternoon dashboard snapshot archive saved at ${localHHMM} (${propertyTimezone}).`,
        mimeType: 'text/plain',
        contentText,
        aiEnabled: true,
        sourceSystem: 'Manual Upload',
      });

      setNotice({
        tone: 'success',
        text: `Archived complete daily report (${fileName}) with ${slotsCount}/3 time slots to the Reports Directory.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to save complete daily report to Reports Directory.',
      });
    } finally {
      setArchivingReport(false);
    }
  };

  const handleDownloadCompleteReport = (report: DailyDashboardReport) => {
    const content = formatCompleteDailyReportDocument(report);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Complete_Daily_Dashboard_Report_${report.reportDate}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Compute real deltas ONLY when both primary and comparison snapshots exist
  const hasBothSnapshots = Boolean(compareEnabled && primarySnapshot && compareSnapshot);
  const shortStayDelta = hasBothSnapshots
    ? primarySnapshot!.shortStayBooked - compareSnapshot!.shortStayBooked
    : null;
  const shortStayOccDelta =
    hasBothSnapshots &&
    primarySnapshot!.shortStayOccupancyPercent !== null &&
    compareSnapshot!.shortStayOccupancyPercent !== null
      ? Math.round(
          (primarySnapshot!.shortStayOccupancyPercent -
            compareSnapshot!.shortStayOccupancyPercent) *
            10
        ) / 10
      : null;
  const fullParkOccDelta =
    hasBothSnapshots &&
    primarySnapshot!.fullParkOccupancyPercent !== null &&
    compareSnapshot!.fullParkOccupancyPercent !== null
      ? Math.round(
          (primarySnapshot!.fullParkOccupancyPercent -
            compareSnapshot!.fullParkOccupancyPercent) *
            10
        ) / 10
      : null;
  const inHouseDelta = hasBothSnapshots
    ? primarySnapshot!.inHouseGuests - compareSnapshot!.inHouseGuests
    : null;
  const potentialGuestsDelta = hasBothSnapshots
    ? primarySnapshot!.potentialTotalGuests - compareSnapshot!.potentialTotalGuests
    : null;
  const arrivalsDelta = hasBothSnapshots
    ? primarySnapshot!.arrivalsCount - compareSnapshot!.arrivalsCount
    : null;
  const departuresDelta = hasBothSnapshots
    ? primarySnapshot!.departuresCount - compareSnapshot!.departuresCount
    : null;
  const revenueDelta =
    hasBothSnapshots &&
    primarySnapshot!.revenueExGst !== null &&
    compareSnapshot!.revenueExGst !== null
      ? Math.round((primarySnapshot!.revenueExGst - compareSnapshot!.revenueExGst) * 100) / 100
      : null;

  // Quick date options: all saved dates plus Today & Yesterday so user can always jump cleanly
  const dateOptions = useMemo(() => {
    const set = new Set<string>([todayLocalIso, shiftIsoDateDays(todayLocalIso, -1)]);
    for (const rep of allReports) set.add(rep.reportDate);
    set.add(primaryDate);
    set.add(compareDate);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allReports, todayLocalIso, primaryDate, compareDate]);

  const primarySlotDisplay = primarySnapshot
    ? primarySnapshot.slotLabel
    : primarySlotChoice === 'latest'
    ? 'Latest Slot'
    : formatSlotLabel(primarySlotChoice);
  const compareSlotDisplay = compareSnapshot
    ? compareSnapshot.slotLabel
    : compareSlotChoice === 'latest'
    ? 'Latest Slot'
    : formatSlotLabel(compareSlotChoice);

  const canCaptureForPrimaryDate = primaryDate === liveBriefingDate || primaryDate === todayLocalIso;

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header & Primary Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-studio-accent-ink" aria-hidden="true" />
              <h1 className="text-xl font-bold text-studio-ink">
                History &amp; Comparison Explorer
              </h1>
            </div>
            <p className="text-xs text-studio-ink-secondary mt-0.5 tabular-nums">
              Real saved Dashboard reports (07:00 Morning · 12:00 Midday · 16:00 Afternoon) for{' '}
              <span className="font-semibold text-studio-ink">{activeProperty.name}</span> · Local
              time {nowLocalHHMM} ({propertyTimezone}) · All financial figures Ex-GST
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadServerReports()}
              disabled={loadingReports}
              className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-studio-accent-ink ${loadingReports ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            {primaryReport && canSaveToDirectory && (
              <button
                type="button"
                disabled={archivingReport}
                onClick={() => void handleSaveCompleteReportToDirectory(primaryReport)}
                className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5"
              >
                <FolderCheck className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>
                  {archivingReport ? 'Archiving…' : 'Save Complete Report to Directory'}
                </span>
              </button>
            )}

            {hasCapability('assistant.view') && primarySnapshot && (
              <button
                type="button"
                onClick={() => {
                  const summaryPrompt = hasBothSnapshots
                    ? `Analyse the verified saved Dashboard reports for ${activeProperty.name} comparing ${primaryDate} (${primarySnapshot.slotLabel}, captured ${primarySnapshot.capturedTimeLocal}) against ${compareDate} (${compareSnapshot!.slotLabel}, captured ${compareSnapshot!.capturedTimeLocal}): Short Stay Sites Booked (${primarySnapshot.shortStayBooked}/${primarySnapshot.totalShortStaySites} vs ${compareSnapshot!.shortStayBooked}/${compareSnapshot!.totalShortStaySites}), Full Park Booked (${primarySnapshot.fullParkOccupancyPercent ?? '—'}% vs ${compareSnapshot!.fullParkOccupancyPercent ?? '—'}%), In-House Guests (${primarySnapshot.inHouseGuests} vs ${compareSnapshot!.inHouseGuests}), Arrivals (${primarySnapshot.checkedInCount}/${primarySnapshot.arrivalsCount} vs ${compareSnapshot!.checkedInCount}/${compareSnapshot!.arrivalsCount}), Departures (${primarySnapshot.checkedOutCount}/${primarySnapshot.departuresCount} vs ${compareSnapshot!.checkedOutCount}/${compareSnapshot!.departuresCount}), and Revenue Ex-GST (${formatCurrency(primarySnapshot.revenueExGst, primarySnapshot.revenueLabel)} vs ${formatCurrency(compareSnapshot!.revenueExGst, compareSnapshot!.revenueLabel)}).`
                    : `Review the saved Dashboard report for ${activeProperty.name} on ${primaryDate} (${primarySnapshot.slotLabel}, captured ${primarySnapshot.capturedTimeLocal}): Short Stay Sites Booked ${primarySnapshot.shortStayBooked}/${primarySnapshot.totalShortStaySites}, Full Park Booked ${primarySnapshot.fullParkOccupancyPercent ?? '—'}%, In-House Guests ${primarySnapshot.inHouseGuests}, Potential Total Guests ${primarySnapshot.potentialTotalGuests}, Arrivals ${primarySnapshot.checkedInCount}/${primarySnapshot.arrivalsCount}, Departures ${primarySnapshot.checkedOutCount}/${primarySnapshot.departuresCount}, Revenue Ex-GST ${formatCurrency(primarySnapshot.revenueExGst, primarySnapshot.revenueLabel)}.`;
                  onAskAssistant(summaryPrompt);
                }}
                className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Discuss in AI</span>
              </button>
            )}
          </div>
        </div>

        {/* Feedback Notice */}
        {notice && (
          <div
            className={`px-4 py-3 rounded-md border text-xs font-medium flex items-center justify-between gap-3 ${
              notice.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/70'
                : notice.tone === 'info'
                ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800/70'
                : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border-red-200 dark:border-red-800/70'
            }`}
          >
            <div className="flex items-center gap-2">
              {notice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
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

        {/* Capture Live Dashboard Snapshot Bar (Saves real Dashboard data for 7am / 12pm / 4pm) */}
        <section className="bg-studio-surface border border-studio-border rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-studio-ink flex items-center gap-1.5">
              <Save className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
              <span>Save Live Dashboard Snapshot into Daily Report ({formatDisplayDate(liveBriefingDate)})</span>
            </div>
            <p className="text-[11px] text-studio-ink-muted tabular-nums">
              {hasLiveDashboardData
                ? `Live Dashboard ready: ${operationalContext?.poweredUnpoweredBookingsCount ?? 0} short-stay sites · ${operationalContext?.guestsCount ?? 0} in-house guests · ${operationalContext?.arrivalsCount ?? 0} arrivals · ${operationalContext?.departuresCount ?? 0} departures · ${operationalContext?.revenueLabel || 'No revenue loaded'}. Automatic 07:15, 12:15 & 16:15 briefings are archived automatically.`
                : 'No live Dashboard briefing loaded yet. Open Dashboard and run Update or Rebuild AI Briefing first.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Snapshot time slot to capture"
              value={selectedCaptureSlot}
              onChange={(e) => setSelectedCaptureSlot(e.target.value as DashboardSnapshotSlotKey)}
              className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs font-medium text-studio-ink"
            >
              <option value="07:00">07:00 Morning (7am)</option>
              <option value="12:00">12:00 Midday (12pm)</option>
              <option value="16:00">16:00 Afternoon (4pm)</option>
            </select>

            <button
              type="button"
              disabled={!hasLiveDashboardData || capturingSlot !== null}
              onClick={() => void handleCaptureSlot(selectedCaptureSlot, liveBriefingDate)}
              className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {capturingSlot === selectedCaptureSlot
                  ? 'Saving…'
                  : `Capture ${formatSlotLabel(selectedCaptureSlot)} Now`}
              </span>
            </button>
          </div>
        </section>

        {/* Primary & Comparison Date / Slot Controls */}
        <section className="bg-studio-surface border border-studio-border rounded-md p-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Primary Target */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-studio-ink">Primary Saved Report</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="Primary report date"
                  value={primaryDate}
                  onChange={(e) => setPrimaryDate(e.target.value)}
                  className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink font-medium tabular-nums"
                >
                  {dateOptions.map((d) => {
                    const rep = reportsByDate.get(d);
                    const count = countSavedSlots(rep);
                    return (
                      <option key={d} value={d}>
                        {formatDateHeading(d, todayLocalIso)} —{' '}
                        {count > 0 ? `${count}/3 slots saved` : 'No saved report'}
                      </option>
                    );
                  })}
                </select>
                <select
                  aria-label="Primary report slot"
                  value={primarySlotChoice}
                  onChange={(e) => setPrimarySlotChoice(e.target.value as SlotSelectionValue)}
                  className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink font-medium"
                >
                  <option value="latest">Latest Saved Slot</option>
                  <option value="07:00">07:00 Morning (7am)</option>
                  <option value="12:00">12:00 Midday (12pm)</option>
                  <option value="16:00">16:00 Afternoon (4pm)</option>
                </select>
              </div>
            </div>

            {/* Comparison Target */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-studio-ink">Compare Against</div>
                <button
                  type="button"
                  onClick={() => setCompareEnabled((prev) => !prev)}
                  className="text-[11px] font-semibold text-studio-accent-ink hover:underline"
                >
                  {compareEnabled ? 'Hide Comparison' : 'Enable Comparison'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="Comparison report date"
                  disabled={!compareEnabled}
                  value={compareDate}
                  onChange={(e) => setCompareDate(e.target.value)}
                  className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink font-medium tabular-nums disabled:opacity-50"
                >
                  {dateOptions.map((d) => {
                    const rep = reportsByDate.get(d);
                    const count = countSavedSlots(rep);
                    return (
                      <option key={d} value={d}>
                        {formatDateHeading(d, todayLocalIso)} —{' '}
                        {count > 0 ? `${count}/3 slots saved` : 'No saved report'}
                      </option>
                    );
                  })}
                </select>
                <select
                  aria-label="Comparison report slot"
                  disabled={!compareEnabled}
                  value={compareSlotChoice}
                  onChange={(e) => setCompareSlotChoice(e.target.value as SlotSelectionValue)}
                  className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink font-medium disabled:opacity-50"
                >
                  <option value="latest">Latest Saved Slot</option>
                  <option value="07:00">07:00 Morning (7am)</option>
                  <option value="12:00">12:00 Midday (12pm)</option>
                  <option value="16:00">16:00 Afternoon (4pm)</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        {/* Complete Daily Report 7am · 12pm · 4pm Progression Strip for Primary Date */}
        <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
          <div className="px-4 py-3 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
              <h2 className="text-sm font-bold text-studio-ink">
                Complete Daily Report — {formatDateHeading(primaryDate, todayLocalIso)} (7am · 12pm
                · 4pm)
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-studio-ink-muted tabular-nums">
                {countSavedSlots(primaryReport)} of 3 slots captured
              </span>
              {primaryReport && (
                <button
                  type="button"
                  onClick={() => handleDownloadCompleteReport(primaryReport)}
                  className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                >
                  <Download className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                  <span>Download .txt</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-studio-border">
            {DASHBOARD_SLOTS.map((slotDef) => {
              const snap = getSlotFromReport(primaryReport, slotDef.key);
              const isSelectedSlot = primarySnapshot?.slot === slotDef.key;
              return (
                <div
                  key={slotDef.key}
                  className={`p-4 space-y-2.5 transition-colors ${
                    isSelectedSlot ? 'bg-studio-accent-tint' : 'bg-studio-surface'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPrimarySlotChoice(slotDef.key)}
                      className="text-left group"
                    >
                      <div className="text-xs font-bold text-studio-ink group-hover:text-studio-accent-ink">
                        {slotDef.label}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted tabular-nums">
                        {snap
                          ? `Saved ${formatDisplayDate(snap.capturedDateLocal)} at ${snap.capturedTimeLocal}`
                          : 'Not captured yet'}
                      </div>
                    </button>
                    {snap ? (
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Saved</span>
                      </span>
                    ) : canCaptureForPrimaryDate && hasLiveDashboardData ? (
                      <button
                        type="button"
                        disabled={capturingSlot !== null}
                        onClick={() => void handleCaptureSlot(slotDef.key, primaryDate)}
                        className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-50 text-[11px] font-semibold text-studio-accent-ink shrink-0"
                      >
                        {capturingSlot === slotDef.key ? 'Saving…' : `Capture ${slotDef.shortLabel}`}
                      </button>
                    ) : (
                      <span className="text-[11px] text-studio-ink-muted">Pending</span>
                    )}
                  </div>

                  {snap ? (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] tabular-nums pt-1 border-t border-studio-border">
                      <div>
                        <dt className="text-studio-ink-muted">Short Stay Booked</dt>
                        <dd className="font-bold text-studio-ink">
                          {snap.shortStayBooked} / {snap.totalShortStaySites}
                          {snap.shortStayOccupancyPercent !== null
                            ? ` (${snap.shortStayOccupancyPercent}%)`
                            : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-studio-ink-muted">Full Park Booked</dt>
                        <dd className="font-bold text-studio-ink">
                          {snap.bookedSitesCount !== null && snap.totalParkSites !== null
                            ? `${snap.bookedSitesCount}/${snap.totalParkSites} (${
                                snap.fullParkOccupancyPercent ?? '—'
                              }%)`
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-studio-ink-muted">In-House / Total</dt>
                        <dd className="font-bold text-studio-ink">
                          {snap.inHouseGuests} / {snap.potentialTotalGuests} guests
                        </dd>
                      </div>
                      <div>
                        <dt className="text-studio-ink-muted">Arr / Dep</dt>
                        <dd className="font-bold text-studio-ink">
                          {snap.checkedInCount}/{snap.arrivalsCount} · {snap.checkedOutCount}/
                          {snap.departuresCount}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-studio-ink-muted">Revenue (Ex-GST)</dt>
                        <dd className="font-bold text-studio-ink">
                          {formatCurrency(snap.revenueExGst, snap.revenueLabel)}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-[11px] text-studio-ink-muted pt-1 border-t border-studio-border">
                      No saved Dashboard snapshot recorded for this time slot on{' '}
                      {formatDisplayDate(primaryDate)}.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Active Snapshot Banner */}
        <div className="bg-studio-accent text-white rounded-md px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-studio-border-strong">
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Report Date: <strong className="text-white">{primaryDate}</strong> (
                {formatDateHeading(primaryDate, todayLocalIso)})
              </span>
              <span>·</span>
              <span>
                Slot: <strong className="text-white">{primarySlotDisplay}</strong>
              </span>
            </div>
            <div className="text-sm font-bold">
              {primarySnapshot ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Verified Saved Dashboard Report · Captured{' '}
                    {formatDisplayDate(primarySnapshot.capturedDateLocal)} at{' '}
                    {primarySnapshot.capturedTimeLocal} ({propertyTimezone}) from{' '}
                    {primarySnapshot.sourceReportNames.length} PMS report
                    {primarySnapshot.sourceReportNames.length === 1 ? '' : 's'}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-200">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    No saved Dashboard report exists for {primaryDate} ({primarySlotDisplay}). No
                    estimated or fabricated figures are displayed.
                  </span>
                </span>
              )}
            </div>
          </div>

          {primarySnapshot && (
            <div className="text-xs bg-studio-surface/10 px-3 py-1.5 rounded font-mono text-white tabular-nums">
              Short Stay:{' '}
              <strong className="text-emerald-300">
                {primarySnapshot.shortStayBooked}/{primarySnapshot.totalShortStaySites} (
                {primarySnapshot.shortStayOccupancyPercent ?? '—'}%)
              </strong>{' '}
              · Full Park:{' '}
              <strong className="text-white">
                {primarySnapshot.fullParkOccupancyPercent ?? '—'}%
              </strong>
            </div>
          )}
        </div>

        {/* Verified Real Metrics Grid */}
        <section
          aria-label="Verified Historical Dashboard Metrics"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {/* Short Stay Sites Booked */}
          <article className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-studio-ink-muted">Short Stay Sites Booked</div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl font-bold text-studio-ink tabular-nums">
                {primarySnapshot ? primarySnapshot.shortStayBooked : '—'}
              </div>
              {shortStayDelta !== null && (
                <div
                  className={`text-xs font-bold px-2 py-0.5 rounded inline-flex items-center gap-0.5 tabular-nums ${
                    shortStayDelta >= 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                  }`}
                >
                  {shortStayDelta >= 0 ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{formatSignedNumber(shortStayDelta)}</span>
                </div>
              )}
            </div>
            <div className="text-xs text-studio-ink-muted tabular-nums">
              {primarySnapshot
                ? `${primarySnapshot.shortStayBooked} of ${primarySnapshot.totalShortStaySites} short stay sites (${
                    primarySnapshot.shortStayOccupancyPercent ?? '—'
                  }%)`
                : 'Awaiting saved report'}
            </div>
          </article>

          {/* Full Park Booked % */}
          <article className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-studio-ink-muted">Booked % (Full Park)</div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl font-bold text-studio-ink tabular-nums">
                {primarySnapshot?.fullParkOccupancyPercent !== null &&
                primarySnapshot?.fullParkOccupancyPercent !== undefined
                  ? `${primarySnapshot.fullParkOccupancyPercent}%`
                  : '—'}
              </div>
              {fullParkOccDelta !== null && (
                <div
                  className={`text-xs font-bold px-2 py-0.5 rounded inline-flex items-center gap-0.5 tabular-nums ${
                    fullParkOccDelta >= 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                  }`}
                >
                  {fullParkOccDelta >= 0 ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{formatSignedNumber(fullParkOccDelta, '%')}</span>
                </div>
              )}
            </div>
            <div className="text-xs text-studio-ink-muted tabular-nums">
              {primarySnapshot &&
              primarySnapshot.bookedSitesCount !== null &&
              primarySnapshot.totalParkSites !== null
                ? `${primarySnapshot.bookedSitesCount} of ${primarySnapshot.totalParkSites} full park sites`
                : 'Awaiting saved report'}
            </div>
          </article>

          {/* In-House Guests (Excl. Annuals) */}
          <article className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-studio-ink-muted">
              In-House Guests (Excl. Annuals)
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl font-bold text-studio-ink tabular-nums">
                {primarySnapshot ? primarySnapshot.inHouseGuests : '—'}
              </div>
              {inHouseDelta !== null && (
                <div
                  className={`text-xs font-bold px-2 py-0.5 rounded inline-flex items-center gap-0.5 tabular-nums ${
                    inHouseDelta >= 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                  }`}
                >
                  {inHouseDelta >= 0 ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{formatSignedNumber(inHouseDelta)}</span>
                </div>
              )}
            </div>
            <div className="text-xs text-studio-ink-muted tabular-nums">
              {primarySnapshot
                ? `${primarySnapshot.inHouseBookingsCount} bookings · Potential total: ${primarySnapshot.potentialTotalGuests} guests`
                : 'Awaiting saved report'}
            </div>
          </article>

          {/* Revenue (Ex-GST) */}
          <article className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-studio-ink-muted">Revenue (Ex-GST)</div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-2xl sm:text-3xl font-bold text-studio-ink tabular-nums truncate">
                {primarySnapshot
                  ? formatCurrency(primarySnapshot.revenueExGst, primarySnapshot.revenueLabel)
                  : '—'}
              </div>
              {revenueDelta !== null && (
                <div
                  className={`text-xs font-bold px-2 py-0.5 rounded inline-flex items-center gap-0.5 tabular-nums shrink-0 ${
                    revenueDelta >= 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                  }`}
                >
                  {revenueDelta >= 0 ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{formatSignedCurrency(revenueDelta)}</span>
                </div>
              )}
            </div>
            <div className="text-xs text-studio-ink-muted tabular-nums">
              {primarySnapshot
                ? `Tax basis: Ex-GST · Saved ${primarySnapshot.capturedTimeLocal}`
                : 'Awaiting saved report'}
            </div>
          </article>
        </section>

        {/* Detailed Side-by-Side Comparison Table */}
        {compareEnabled && (
          <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-studio-border flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-studio-ink inline-flex items-center gap-2">
                <ChartBar className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                <span>
                  Side-by-Side Comparison: {formatDateHeading(primaryDate, todayLocalIso)} (
                  {primarySlotDisplay}) vs {formatDateHeading(compareDate, todayLocalIso)} (
                  {compareSlotDisplay})
                </span>
              </h2>
              {!compareSnapshot && (
                <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                  No saved report yet for {compareDate} ({compareSlotDisplay})
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-studio-muted/60 text-studio-ink-muted border-b border-studio-border">
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      Dashboard Operational Metric
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold tabular-nums">
                      {primaryDate} · {primarySlotDisplay}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold tabular-nums">
                      {compareDate} · {compareSlotDisplay}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      Variance / Delta
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-studio-border text-studio-ink">
                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Saved Date &amp; Local Time</td>
                    <td className="px-4 py-2.5 tabular-nums font-mono text-[11px]">
                      {primarySnapshot
                        ? `${primarySnapshot.capturedDateLocal} ${primarySnapshot.capturedTimeLocal} (${primarySnapshot.captureSource})`
                        : '— (Not saved)'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums font-mono text-[11px] text-studio-ink-secondary">
                      {compareSnapshot
                        ? `${compareSnapshot.capturedDateLocal} ${compareSnapshot.capturedTimeLocal} (${compareSnapshot.captureSource})`
                        : '— (Not saved)'}
                    </td>
                    <td className="px-4 py-2.5 text-studio-ink-muted">
                      {hasBothSnapshots ? 'Verified' : 'Incomplete'}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Short Stay Sites Booked</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? `${primarySnapshot.shortStayBooked} / ${primarySnapshot.totalShortStaySites}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.shortStayBooked} / ${compareSnapshot.totalShortStaySites}`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        shortStayDelta === null
                          ? 'text-studio-ink-muted'
                          : shortStayDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedNumber(shortStayDelta, ' sites')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Short Stay Occupancy %</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot?.shortStayOccupancyPercent !== null &&
                      primarySnapshot?.shortStayOccupancyPercent !== undefined
                        ? `${primarySnapshot.shortStayOccupancyPercent}%`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot?.shortStayOccupancyPercent !== null &&
                      compareSnapshot?.shortStayOccupancyPercent !== undefined
                        ? `${compareSnapshot.shortStayOccupancyPercent}%`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        shortStayOccDelta === null
                          ? 'text-studio-ink-muted'
                          : shortStayOccDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedNumber(shortStayOccDelta, '%')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Booked % (Full Park Sites)</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot &&
                      primarySnapshot.bookedSitesCount !== null &&
                      primarySnapshot.totalParkSites !== null
                        ? `${primarySnapshot.bookedSitesCount} / ${primarySnapshot.totalParkSites} (${
                            primarySnapshot.fullParkOccupancyPercent ?? '—'
                          }%)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot &&
                      compareSnapshot.bookedSitesCount !== null &&
                      compareSnapshot.totalParkSites !== null
                        ? `${compareSnapshot.bookedSitesCount} / ${compareSnapshot.totalParkSites} (${
                            compareSnapshot.fullParkOccupancyPercent ?? '—'
                          }%)`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        fullParkOccDelta === null
                          ? 'text-studio-ink-muted'
                          : fullParkOccDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedNumber(fullParkOccDelta, '%')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">In-House Guests (Excl. Annuals)</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? `${primarySnapshot.inHouseGuests} (${primarySnapshot.inHouseBookingsCount} bookings)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.inHouseGuests} (${compareSnapshot.inHouseBookingsCount} bookings)`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        inHouseDelta === null
                          ? 'text-studio-ink-muted'
                          : inHouseDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedNumber(inHouseDelta, ' guests')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Potential Total Guests Onsite</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? `${primarySnapshot.potentialTotalGuests} (${primarySnapshot.annualGuestsCount} annuals across ${primarySnapshot.annualSitesCount} sites)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.potentialTotalGuests} (${compareSnapshot.annualGuestsCount} annuals across ${compareSnapshot.annualSitesCount} sites)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-studio-accent-ink font-semibold">
                      {formatSignedNumber(potentialGuestsDelta, ' guests')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Arrivals (Checked In / Total)</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? `${primarySnapshot.checkedInCount} / ${primarySnapshot.arrivalsCount}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.checkedInCount} / ${compareSnapshot.arrivalsCount}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-studio-ink-secondary">
                      {formatSignedNumber(arrivalsDelta, ' arr')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">
                      Departures (Checked Out / Total)
                    </td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? `${primarySnapshot.checkedOutCount} / ${primarySnapshot.departuresCount}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.checkedOutCount} / ${compareSnapshot.departuresCount}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-studio-ink-secondary">
                      {formatSignedNumber(departuresDelta, ' dep')}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Revenue (Ex-GST)</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">
                      {primarySnapshot
                        ? formatCurrency(primarySnapshot.revenueExGst, primarySnapshot.revenueLabel)
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? formatCurrency(compareSnapshot.revenueExGst, compareSnapshot.revenueLabel)
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        revenueDelta === null
                          ? 'text-studio-ink-muted'
                          : revenueDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedCurrency(revenueDelta)}
                    </td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Open Attention &amp; Tasks</td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {primarySnapshot
                        ? `${primarySnapshot.attentionOpenCount} attention · ${primarySnapshot.tasksOpenCount} tasks (${primarySnapshot.highUrgencyCount} urgent)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {compareSnapshot
                        ? `${compareSnapshot.attentionOpenCount} attention · ${compareSnapshot.tasksOpenCount} tasks (${compareSnapshot.highUrgencyCount} urgent)`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-studio-ink-muted">—</td>
                  </tr>

                  <tr>
                    <td className="px-4 py-2.5 font-semibold">Source PMS Reports</td>
                    <td className="px-4 py-2.5 text-[11px] text-studio-ink-secondary">
                      {primarySnapshot ? (
                        <div>
                          <span className="font-semibold text-studio-ink tabular-nums">
                            {primarySnapshot.sourceReportNames.length} reports
                          </span>
                          {primarySnapshot.sourceReportNames.length > 0 && (
                            <div className="mt-0.5 font-mono text-[10px] text-studio-ink-muted leading-relaxed">
                              {primarySnapshot.sourceReportNames.join(', ')}
                            </div>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-studio-ink-secondary">
                      {compareSnapshot ? (
                        <div>
                          <span className="font-semibold text-studio-ink tabular-nums">
                            {compareSnapshot.sourceReportNames.length} reports
                          </span>
                          {compareSnapshot.sourceReportNames.length > 0 && (
                            <div className="mt-0.5 font-mono text-[10px] text-studio-ink-muted leading-relaxed">
                              {compareSnapshot.sourceReportNames.join(', ')}
                            </div>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-studio-ink-muted">
                      {hasBothSnapshots ? 'Real Data' : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Saved Complete Daily Reports Archive */}
        <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
          <div className="px-4 py-3 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
              <h2 className="text-sm font-bold text-studio-ink">
                Saved Complete Daily Dashboard Reports Archive
              </h2>
            </div>
            <span className="text-xs text-studio-ink-muted tabular-nums">
              {allReports.length} saved day{allReports.length === 1 ? '' : 's'}
            </span>
          </div>

          {allReports.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-xs text-studio-ink-secondary">
                No daily dashboard reports have been archived yet for {activeProperty.name}.
              </p>
              <button
                type="button"
                onClick={() => onNavigateView('dashboard')}
                className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-xs font-semibold text-studio-accent-ink"
              >
                Open Dashboard to Run Update
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-studio-muted/60 text-studio-ink-muted border-b border-studio-border">
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      Report Date
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      07:00 Morning
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      12:00 Midday
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      16:00 Afternoon
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-studio-border text-studio-ink">
                  {allReports.map((rep) => (
                    <tr key={rep.reportDate} className="hover:bg-studio-surface-hover">
                      <td className="px-4 py-2.5 font-semibold tabular-nums whitespace-nowrap">
                        <div>{rep.reportDate}</div>
                        <div className="text-[11px] font-normal text-studio-ink-muted">
                          {formatDateHeading(rep.reportDate, todayLocalIso)}
                        </div>
                      </td>
                      {DASHBOARD_SLOTS.map((slotDef) => {
                        const s = getSlotFromReport(rep, slotDef.key);
                        return (
                          <td key={slotDef.key} className="px-4 py-2.5 tabular-nums">
                            {s ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setPrimaryDate(rep.reportDate);
                                  setPrimarySlotChoice(slotDef.key);
                                }}
                                className="text-left hover:underline"
                              >
                                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  Saved {s.capturedTimeLocal}
                                </div>
                                <div className="text-[11px] text-studio-ink-muted">
                                  {s.shortStayBooked}/{s.totalShortStaySites} SS · {s.inHouseGuests}{' '}
                                  guests
                                </div>
                              </button>
                            ) : (
                              <span className="text-studio-ink-muted">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPrimaryDate(rep.reportDate);
                              setPrimarySlotChoice(rep.latestSlot);
                            }}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCompareEnabled(true);
                              setCompareDate(rep.reportDate);
                              setCompareSlotChoice(rep.latestSlot);
                            }}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-accent-ink"
                          >
                            Compare
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadCompleteReport(rep)}
                            title="Download complete daily report (.txt)"
                            className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-accent-ink inline-flex items-center justify-center"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
