import type { User } from 'firebase/auth';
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
import { db, handleFirestoreError, OperationType } from '../firebase';
import { buildAuthHeaders } from './authHeaders';
import type {
  DailyDashboardReport,
  DashboardSlotSnapshot,
  DashboardSnapshotSlotKey,
  OperationalSummary,
  PropertyId,
} from '../types/hba';

const COLLECTION_NAME = 'dailyDashboardReports';
const DEFAULT_TIMEZONE = 'Australia/Hobart';

export const DASHBOARD_SLOTS: readonly {
  key: DashboardSnapshotSlotKey;
  label: '07:00 Morning' | '12:00 Midday' | '16:00 Afternoon';
  shortLabel: string;
  field: 'slot0700' | 'slot1200' | 'slot1600';
}[] = [
  { key: '07:00', label: '07:00 Morning', shortLabel: '7am', field: 'slot0700' },
  { key: '12:00', label: '12:00 Midday', shortLabel: '12pm', field: 'slot1200' },
  { key: '16:00', label: '16:00 Afternoon', shortLabel: '4pm', field: 'slot1600' },
] as const;

export function formatSlotLabel(
  slot: DashboardSnapshotSlotKey
): '07:00 Morning' | '12:00 Midday' | '16:00 Afternoon' {
  if (slot === '07:00') return '07:00 Morning';
  if (slot === '12:00') return '12:00 Midday';
  return '16:00 Afternoon';
}

export function getPropertyLocalDateAndTimeClient(
  timezone = DEFAULT_TIMEZONE,
  now = new Date()
): { localDateIso: string; localHHMM: string; validTimezone: string } {
  let validTimezone = timezone || DEFAULT_TIMEZONE;
  try {
    Intl.DateTimeFormat('en-GB', { timeZone: validTimezone });
  } catch {
    validTimezone = DEFAULT_TIMEZONE;
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: validTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const getPart = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const year = getPart('year') || String(now.getUTCFullYear());
  const month = (getPart('month') || String(now.getUTCMonth() + 1)).padStart(2, '0');
  const day = (getPart('day') || String(now.getUTCDate())).padStart(2, '0');
  let hour = getPart('hour') || '00';
  if (hour === '24') hour = '00';
  const minute = (getPart('minute') || '00').padStart(2, '0');

  return {
    localDateIso: `${year}-${month}-${day}`,
    localHHMM: `${hour.padStart(2, '0')}:${minute}`,
    validTimezone,
  };
}

export function shiftIsoDateDays(baseIso: string, deltaDays: number): string {
  const m = baseIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return baseIso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function inferSlotFromLocalHHMM(localHHMM: string): DashboardSnapshotSlotKey {
  const m = localHHMM.match(/(\d{1,2}):(\d{2})/);
  if (m) {
    const minutes = Number.parseInt(m[1], 10) * 60 + Number.parseInt(m[2], 10);
    if (minutes < 11 * 60 + 45) return '07:00';
    if (minutes < 15 * 60 + 45) return '12:00';
    return '16:00';
  }
  return '07:00';
}

export function parseRevenueExGstLabel(label?: string | null): number | null {
  if (!label || typeof label !== 'string') return null;
  const match = label.match(/-?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/);
  if (!match) return null;
  const numeric = Number(`${match[1].replace(/,/g, '')}${match[2] ? `.${match[2]}` : ''}`);
  if (!Number.isFinite(numeric)) return null;
  return label.trim().startsWith('-') ? -numeric : numeric;
}

export function getSlotFromReport(
  report: DailyDashboardReport | null | undefined,
  slot: DashboardSnapshotSlotKey
): DashboardSlotSnapshot | null {
  if (!report) return null;
  if (slot === '07:00') return report.slot0700 ?? null;
  if (slot === '12:00') return report.slot1200 ?? null;
  return report.slot1600 ?? null;
}

export function getLatestSlotSnapshot(
  report: DailyDashboardReport | null | undefined
): DashboardSlotSnapshot | null {
  if (!report) return null;
  return report.slot1600 ?? report.slot1200 ?? report.slot0700 ?? null;
}

export function countSavedSlots(report: DailyDashboardReport | null | undefined): number {
  if (!report) return 0;
  return (report.slot0700 ? 1 : 0) + (report.slot1200 ? 1 : 0) + (report.slot1600 ? 1 : 0);
}

function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function sanitizeSlotSnapshot(
  s: DashboardSlotSnapshot,
  expectedSlot: DashboardSnapshotSlotKey
): DashboardSlotSnapshot {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(s.capturedDateLocal)
    ? s.capturedDateLocal
    : getPropertyLocalDateAndTimeClient().localDateIso;
  const safeTime = (s.capturedTimeLocal || '07:00').slice(0, 8);

  return {
    slot: expectedSlot,
    slotLabel: formatSlotLabel(expectedSlot),
    capturedAt: (s.capturedAt || new Date().toISOString()).slice(0, 40),
    capturedDateLocal: safeDate,
    capturedTimeLocal: safeTime,
    capturedBy: (s.capturedBy || 'HBA Hub').trim().slice(0, 120) || 'HBA Hub',
    captureSource:
      s.captureSource === 'auto' || s.captureSource === 'manual' || s.captureSource === 'briefing'
        ? s.captureSource
        : 'briefing',
    briefingGeneratedAt: (s.briefingGeneratedAt || '').slice(0, 40),
    shortStayBooked: clampNum(Math.round(s.shortStayBooked), 0, 10000),
    totalShortStaySites: clampNum(Math.round(s.totalShortStaySites), 0, 10000),
    shortStayOccupancyPercent:
      typeof s.shortStayOccupancyPercent === 'number' && Number.isFinite(s.shortStayOccupancyPercent)
        ? clampNum(Math.round(s.shortStayOccupancyPercent * 10) / 10, 0, 100)
        : null,
    bookedSitesCount:
      typeof s.bookedSitesCount === 'number' && Number.isFinite(s.bookedSitesCount)
        ? clampNum(Math.round(s.bookedSitesCount), 0, 10000)
        : null,
    totalParkSites:
      typeof s.totalParkSites === 'number' && Number.isFinite(s.totalParkSites)
        ? clampNum(Math.round(s.totalParkSites), 0, 10000)
        : null,
    fullParkOccupancyPercent:
      typeof s.fullParkOccupancyPercent === 'number' && Number.isFinite(s.fullParkOccupancyPercent)
        ? clampNum(Math.round(s.fullParkOccupancyPercent * 10) / 10, 0, 100)
        : null,
    annualSitesCount: clampNum(Math.round(s.annualSitesCount), 0, 10000),
    annualGuestsCount: clampNum(Math.round(s.annualGuestsCount), 0, 50000),
    inHouseGuests: clampNum(Math.round(s.inHouseGuests), 0, 50000),
    inHouseBookingsCount: clampNum(Math.round(s.inHouseBookingsCount), 0, 10000),
    potentialTotalGuests: clampNum(Math.round(s.potentialTotalGuests), 0, 50000),
    stayingListBookingsCount: clampNum(Math.round(s.stayingListBookingsCount), 0, 10000),
    arrivalsCount: clampNum(Math.round(s.arrivalsCount), 0, 5000),
    checkedInCount: clampNum(Math.round(s.checkedInCount), 0, 5000),
    departuresCount: clampNum(Math.round(s.departuresCount), 0, 5000),
    checkedOutCount: clampNum(Math.round(s.checkedOutCount), 0, 5000),
    revenueLabel: (s.revenueLabel || '').trim().slice(0, 120),
    revenueExGst:
      typeof s.revenueExGst === 'number' && Number.isFinite(s.revenueExGst)
        ? Math.round(s.revenueExGst * 100) / 100
        : null,
    attentionOpenCount: clampNum(Math.round(s.attentionOpenCount), 0, 5000),
    tasksOpenCount: clampNum(Math.round(s.tasksOpenCount), 0, 5000),
    highUrgencyCount: clampNum(Math.round(s.highUrgencyCount), 0, 5000),
    staffCommsOpenCount: clampNum(Math.round(s.staffCommsOpenCount), 0, 5000),
    maintenanceOpenCount: clampNum(Math.round(s.maintenanceOpenCount), 0, 5000),
    activeReportsCount: clampNum(Math.round(s.activeReportsCount), 0, 500),
    sourceReportNames: (Array.isArray(s.sourceReportNames) ? s.sourceReportNames : [])
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      .slice(0, 30)
      .map((n) => n.trim().slice(0, 160)),
    executiveSummary: (s.executiveSummary || '').trim().slice(0, 3000),
  };
}

export function buildSlotSnapshotFromOperational(
  operational: OperationalSummary,
  options: {
    slot?: DashboardSnapshotSlotKey;
    capturedBy: string;
    captureSource: 'auto' | 'manual' | 'briefing';
    timezone?: string;
    now?: Date;
  }
): { reportDate: string; snapshot: DashboardSlotSnapshot } {
  const tz = options.timezone || operational.briefingSchedule?.timezone || DEFAULT_TIMEZONE;
  const now = options.now ?? new Date();
  const { localDateIso, localHHMM } = getPropertyLocalDateAndTimeClient(tz, now);
  const slot = options.slot ?? inferSlotFromLocalHHMM(localHHMM);

  const totalParkSites =
    operational.totalParkSites ?? operational.configuredFullParkSites ?? null;
  const annualSitesCount =
    operational.annualPhysicalSitesCount ?? operational.annualSitesCount ?? 0;
  const totalShortStaySites =
    typeof totalParkSites === 'number' && totalParkSites > 0
      ? Math.max(0, totalParkSites - annualSitesCount)
      : 0;
  const shortStayBooked = operational.poweredUnpoweredBookingsCount ?? 0;
  const shortStayOccupancyPercent =
    totalShortStaySites > 0
      ? Math.round((shortStayBooked / totalShortStaySites) * 1000) / 10
      : null;

  const bookedSitesCount =
    typeof operational.bookedSitesCount === 'number' ? operational.bookedSitesCount : null;
  const fullParkOccupancyPercent =
    typeof operational.occupancyPercent === 'number'
      ? Math.round(operational.occupancyPercent * 10) / 10
      : bookedSitesCount !== null && totalParkSites && totalParkSites > 0
      ? Math.round((bookedSitesCount / totalParkSites) * 1000) / 10
      : null;

  const revenueLabel = (operational.revenueLabel ?? '').trim();
  const revenueExGst = parseRevenueExGstLabel(revenueLabel);
  const attentionOpenCount = (operational.attentionItems ?? []).filter(
    (a) => a.resolutionStatus !== 'Done'
  ).length;
  const tasksOpenCount = (operational.tasks ?? []).filter(
    (t) => t.resolutionStatus !== 'Done'
  ).length;

  const reportDate =
    operational.briefingDate && /^\d{4}-\d{2}-\d{2}$/.test(operational.briefingDate)
      ? operational.briefingDate
      : localDateIso;

  const snapshot = sanitizeSlotSnapshot(
    {
      slot,
      slotLabel: formatSlotLabel(slot),
      capturedAt: now.toISOString(),
      capturedDateLocal: localDateIso,
      capturedTimeLocal: localHHMM,
      capturedBy: options.capturedBy,
      captureSource: options.captureSource,
      briefingGeneratedAt: operational.briefingGeneratedAt ?? now.toISOString(),
      shortStayBooked,
      totalShortStaySites,
      shortStayOccupancyPercent,
      bookedSitesCount,
      totalParkSites,
      fullParkOccupancyPercent,
      annualSitesCount,
      annualGuestsCount: operational.annualGuestsCount ?? 0,
      inHouseGuests: operational.guestsCount ?? 0,
      inHouseBookingsCount: operational.inHouseBookingsCount ?? 0,
      potentialTotalGuests:
        operational.potentialTotalGuestsCount ?? operational.totalGuestsCount ?? 0,
      stayingListBookingsCount: operational.stayingListBookingsCount ?? 0,
      arrivalsCount: operational.arrivalsCount ?? 0,
      checkedInCount: operational.checkedInCount ?? 0,
      departuresCount: operational.departuresCount ?? 0,
      checkedOutCount: operational.checkedOutCount ?? 0,
      revenueLabel,
      revenueExGst,
      attentionOpenCount,
      tasksOpenCount,
      highUrgencyCount: operational.highUrgencyCount ?? 0,
      staffCommsOpenCount: operational.staffCommsOpenCount ?? 0,
      maintenanceOpenCount: operational.maintenanceOpenCount ?? 0,
      activeReportsCount: operational.activeReportsCount ?? 0,
      sourceReportNames: operational.sourceReportNames ?? [],
      executiveSummary: operational.executiveSummary ?? '',
    },
    slot
  );

  return { reportDate, snapshot };
}

function pickNewerSlot(
  a?: DashboardSlotSnapshot,
  b?: DashboardSlotSnapshot
): DashboardSlotSnapshot | undefined {
  if (!a) return b;
  if (!b) return a;
  const tsA = Date.parse(a.capturedAt) || 0;
  const tsB = Date.parse(b.capturedAt) || 0;
  if (tsB > tsA) return b;
  return a;
}

export function mergeDailyDashboardReports(
  serverReports: DailyDashboardReport[],
  firestoreReports: DailyDashboardReport[]
): DailyDashboardReport[] {
  const byDate = new Map<string, DailyDashboardReport>();

  for (const rep of [...serverReports, ...firestoreReports]) {
    if (!rep || !rep.reportDate) continue;
    const existing = byDate.get(rep.reportDate);
    if (!existing) {
      byDate.set(rep.reportDate, { ...rep });
      continue;
    }
    const slot0700 = pickNewerSlot(existing.slot0700, rep.slot0700);
    const slot1200 = pickNewerSlot(existing.slot1200, rep.slot1200);
    const slot1600 = pickNewerSlot(existing.slot1600, rep.slot1600);
    const latestSlot: DashboardSnapshotSlotKey = slot1600
      ? '16:00'
      : slot1200
      ? '12:00'
      : '07:00';
    const newerMeta =
      (Date.parse(rep.updatedAt) || 0) >= (Date.parse(existing.updatedAt) || 0) ? rep : existing;

    byDate.set(rep.reportDate, {
      ...existing,
      ...newerMeta,
      slot0700,
      slot1200,
      slot1600,
      latestSlot,
    });
  }

  return Array.from(byDate.values()).sort((a, b) => b.reportDate.localeCompare(a.reportDate));
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function mapDocToDailyReport(data: Record<string, unknown>): DailyDashboardReport | null {
  if (typeof data.id !== 'string' || typeof data.reportDate !== 'string') return null;
  const propertyId = data.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP';
  const slot0700 =
    data.slot0700 && typeof data.slot0700 === 'object'
      ? sanitizeSlotSnapshot(data.slot0700 as DashboardSlotSnapshot, '07:00')
      : undefined;
  const slot1200 =
    data.slot1200 && typeof data.slot1200 === 'object'
      ? sanitizeSlotSnapshot(data.slot1200 as DashboardSlotSnapshot, '12:00')
      : undefined;
  const slot1600 =
    data.slot1600 && typeof data.slot1600 === 'object'
      ? sanitizeSlotSnapshot(data.slot1600 as DashboardSlotSnapshot, '16:00')
      : undefined;
  const latestSlot: DashboardSnapshotSlotKey =
    data.latestSlot === '16:00' || data.latestSlot === '12:00' || data.latestSlot === '07:00'
      ? data.latestSlot
      : slot1600
      ? '16:00'
      : slot1200
      ? '12:00'
      : '07:00';

  return {
    id: data.id,
    propertyId,
    propertyName: typeof data.propertyName === 'string' ? data.propertyName : propertyId,
    reportDate: data.reportDate,
    timezone: typeof data.timezone === 'string' ? data.timezone : DEFAULT_TIMEZONE,
    latestSlot,
    slot0700,
    slot1200,
    slot1600,
    updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : 'system',
    updatedByName: typeof data.updatedByName === 'string' ? data.updatedByName : 'HBA Hub',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function formatCompleteDailyReportDocument(report: DailyDashboardReport): string {
  const lines: string[] = [
    `COMPLETE DAILY DASHBOARD REPORT — ${report.propertyName}`,
    `Report Date: ${report.reportDate} (${report.timezone})`,
    `Last Updated: ${report.updatedAt} by ${report.updatedByName}`,
    `Slots Recorded: ${countSavedSlots(report)} / 3 (07:00 Morning, 12:00 Midday, 16:00 Afternoon)`,
    `Financial Basis: All figures Ex-GST`,
    ``,
  ];

  for (const def of DASHBOARD_SLOTS) {
    const snap = getSlotFromReport(report, def.key);
    lines.push(`============================================================`);
    lines.push(`SLOT: ${def.label}`);
    if (!snap) {
      lines.push(`Status: Not captured yet`);
      lines.push(``);
      continue;
    }
    lines.push(
      `Captured: ${snap.capturedDateLocal} at ${snap.capturedTimeLocal} (${report.timezone}) · ISO: ${snap.capturedAt}`
    );
    lines.push(`Captured By: ${snap.capturedBy} (${snap.captureSource})`);
    lines.push(
      `Short Stay Sites Booked: ${snap.shortStayBooked} / ${snap.totalShortStaySites}${
        snap.shortStayOccupancyPercent !== null ? ` (${snap.shortStayOccupancyPercent}%)` : ''
      }`
    );
    lines.push(
      `Full Park Booked: ${
        snap.bookedSitesCount !== null && snap.totalParkSites !== null
          ? `${snap.bookedSitesCount} / ${snap.totalParkSites}${
              snap.fullParkOccupancyPercent !== null ? ` (${snap.fullParkOccupancyPercent}%)` : ''
            }`
          : '—'
      }`
    );
    lines.push(
      `In-House Guests (Excl. Annuals): ${snap.inHouseGuests} (${snap.inHouseBookingsCount} bookings)`
    );
    lines.push(
      `Potential Total Guests Onsite: ${snap.potentialTotalGuests} (${snap.stayingListBookingsCount} total bookings · ${snap.annualGuestsCount} annual guests across ${snap.annualSitesCount} annual sites)`
    );
    lines.push(`Arrivals: ${snap.checkedInCount} checked in / ${snap.arrivalsCount} expected`);
    lines.push(`Departures: ${snap.checkedOutCount} checked out / ${snap.departuresCount} due`);
    lines.push(`Revenue (Ex-GST): ${snap.revenueLabel || '—'}`);
    lines.push(
      `Open Attention & Tasks: ${snap.attentionOpenCount} attention · ${snap.tasksOpenCount} tasks · ${snap.highUrgencyCount} high priority · ${snap.staffCommsOpenCount} comms · ${snap.maintenanceOpenCount} maintenance`
    );
    lines.push(
      `Source Reports (${snap.sourceReportNames.length}): ${
        snap.sourceReportNames.length > 0 ? snap.sourceReportNames.join(', ') : 'None listed'
      }`
    );
    if (snap.executiveSummary) {
      lines.push(`Executive Summary: ${snap.executiveSummary}`);
    }
    lines.push(``);
  }

  return lines.join('\n');
}

export const dashboardHistoryService = {
  async fetchServerDailyReports(params: {
    userId: string;
    propertyId: PropertyId;
  }): Promise<DailyDashboardReport[]> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/briefing/dashboard-reports?${qs.toString()}`, { headers });
    const data = (await res.json()) as { reports?: DailyDashboardReport[]; error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to load saved daily dashboard reports.');
    }
    return data.reports ?? [];
  },

  async captureServerDailySnapshot(params: {
    userId: string;
    propertyId: PropertyId;
    slot?: DashboardSnapshotSlotKey;
    reportDate?: string;
  }): Promise<{
    report: DailyDashboardReport;
    capturedSlot: DashboardSnapshotSlotKey;
    reports: DailyDashboardReport[];
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/briefing/dashboard-reports/capture', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      report?: DailyDashboardReport;
      capturedSlot?: DashboardSnapshotSlotKey;
      reports?: DailyDashboardReport[];
      error?: string;
    };
    if (!res.ok || !data.report || !data.capturedSlot) {
      throw new Error(data.error ?? 'Unable to capture daily dashboard snapshot.');
    }
    return {
      report: data.report,
      capturedSlot: data.capturedSlot,
      reports: data.reports ?? [data.report],
    };
  },

  subscribeFirestoreDailyReports(
    propertyId: PropertyId,
    onUpdate: (reports: DailyDashboardReport[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const q = query(collection(db, COLLECTION_NAME), where('propertyId', '==', propertyId));
    return onSnapshot(
      q,
      (snap) => {
        const mapped: DailyDashboardReport[] = [];
        for (const docSnap of snap.docs) {
          const parsed = mapDocToDailyReport(docSnap.data() as Record<string, unknown>);
          if (parsed) mapped.push(parsed);
        }
        mapped.sort((a, b) => b.reportDate.localeCompare(a.reportDate));
        onUpdate(mapped);
      },
      (err) => {
        if (onError) {
          onError(err instanceof Error ? err : new Error(String(err)));
        } else {
          try {
            handleFirestoreError(err, OperationType.LIST, COLLECTION_NAME);
          } catch {
            // Logged by handleFirestoreError
          }
        }
      }
    );
  },

  async upsertFirestoreDailyReport(
    report: DailyDashboardReport,
    firebaseUser: User,
    actorName: string
  ): Promise<void> {
    if (!firebaseUser?.uid || !firebaseUser.emailVerified) return;
    const reportId = `${report.propertyId}_${report.reportDate}`;
    const docPath = `${COLLECTION_NAME}/${reportId}`;
    const ref = doc(db, COLLECTION_NAME, reportId);

    let opType = OperationType.GET;
    try {
      const existingSnap = await getDoc(ref);
      const existingData = existingSnap.exists()
        ? mapDocToDailyReport(existingSnap.data() as Record<string, unknown>)
        : null;

      const merged0700 = pickNewerSlot(existingData?.slot0700, report.slot0700);
      const merged1200 = pickNewerSlot(existingData?.slot1200, report.slot1200);
      const merged1600 = pickNewerSlot(existingData?.slot1600, report.slot1600);
      const latestSlot: DashboardSnapshotSlotKey = merged1600
        ? '16:00'
        : merged1200
        ? '12:00'
        : '07:00';

      const safePropertyName = (report.propertyName || report.propertyId).trim().slice(0, 160);
      const safeTimezone = (report.timezone || DEFAULT_TIMEZONE).trim().slice(0, 64);
      const safeActorName = (actorName || firebaseUser.displayName || 'HBA Staff').trim().slice(0, 120) || 'HBA Staff';

      const slotPayload: Record<string, unknown> = {};
      if (merged0700) slotPayload.slot0700 = sanitizeSlotSnapshot(merged0700, '07:00');
      if (merged1200) slotPayload.slot1200 = sanitizeSlotSnapshot(merged1200, '12:00');
      if (merged1600) slotPayload.slot1600 = sanitizeSlotSnapshot(merged1600, '16:00');

      if (!existingSnap.exists()) {
        opType = OperationType.CREATE;
        await setDoc(ref, {
          id: reportId,
          propertyId: report.propertyId,
          propertyName: safePropertyName,
          reportDate: report.reportDate,
          timezone: safeTimezone,
          latestSlot,
          ...slotPayload,
          updatedByUid: firebaseUser.uid,
          updatedByName: safeActorName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        opType = OperationType.UPDATE;
        await updateDoc(ref, {
          propertyName: safePropertyName,
          timezone: safeTimezone,
          latestSlot,
          ...slotPayload,
          updatedByUid: firebaseUser.uid,
          updatedByName: safeActorName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, opType, docPath);
    }
  },
};
