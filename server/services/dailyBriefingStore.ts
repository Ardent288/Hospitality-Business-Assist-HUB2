import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  BriefingScheduleStatus,
  DailyBriefingArrivalItem,
  DailyBriefingAttentionItem,
  DailyBriefingAutomationItem,
  DailyBriefingDepartureItem,
  DailyBriefingTaskItem,
  DailyDashboardReport,
  DailyReportBriefing,
  DashboardSlotSnapshot,
  DashboardSnapshotSlotKey,
  HbaCapability,
  HbaProperty,
  MaintenanceLogEntry,
  OperationalResolutionStatus,
  OperationalSummary,
  PropertyId,
  SavedReportFile,
  StaffCommunicationEntry,
  StayingGuestRecord,
  SurveyIssueItem,
  SurveyPraiseItem,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import { getOperationalLogsSnapshotSync } from './operationalLogsAnalyzer.ts';
import {
  countActiveReportsForProperty,
  getLatestAiEnabledReportsForPropertyAsync,
  getLatestAiEnabledReportsForPropertySync,
} from './reportDirectoryStore.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';
import {
  mergeMovementsIntoBriefing,
  mergeStayingListGuestsIntoBriefing,
  parseMovementRecordsFromReports,
  resolveDailyMovementsForPropertySync,
  resolveStayingListForPropertySync,
  type ParsedDailyMovementsResult,
  type ParsedMovementRecord,
  type ParsedStayingListResult,
} from './stayingListParser.ts';

const BRIEFINGS_DIR = path.resolve(process.cwd(), 'data', 'daily-briefings');
const BRIEFING_MODEL = 'gemini-4-hydrogen';

export class BriefingNotFoundError extends Error {
  constructor(message = 'Item or daily briefing not found.') {
    super(message);
    this.name = 'BriefingNotFoundError';
  }
}

export class BriefingForbiddenError extends Error {
  constructor(message = 'Permission denied.') {
    super(message);
    this.name = 'BriefingForbiddenError';
  }
}

export const DEFAULT_EMAIL_RUN_TIMES = ['07:00', '12:00', '16:00'] as const;
export const DEFAULT_BRIEFING_OFFSET_MINUTES = 15;
export const DEFAULT_PROPERTY_TIMEZONE = 'Australia/Hobart';

interface PropertyOperationalMeta {
  propertyId: PropertyId;
  fullParkSiteCount: number | null;
  manualAutomations: DailyBriefingAutomationItem[];
  scheduleEnabled: boolean;
  emailTimes: string[];
  offsetMinutes: number;
  timezone?: string;
  lastAutoRunSlot?: string | null;
  lastAutoRunAt?: string | null;
  lastAutoRunSummary?: string | null;
  lastBriefedReportsSignature?: string | null;
  updatedBy?: string;
  updatedAt?: string;
}

export interface PersistedOperationalStaysSnapshot {
  propertyId: PropertyId;
  propertyName: string;
  snapshotDate: string;
  briefingGeneratedAt?: string;
  stayingListSourceName?: string;
  stayingListReportDate?: string;
  sourceReportNames: string[];
  occupancyLabel?: string;
  bookedSitesCount?: number;
  guestsCount: number;
  inHouseBookingsCount: number;
  potentialTotalGuestsCount: number;
  stayingListBookingsCount: number;
  annualGuestsCount: number;
  annualSitesCount: number;
  annualBookingsCount: number;
  arrivalsCount: number;
  checkedInCount: number;
  departuresCount: number;
  checkedOutCount: number;
  guests: StayingGuestRecord[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
  contentSignature?: string;
  restoredAt: string;
}

const persistedSnapshotCache = new Map<string, PersistedOperationalStaysSnapshot>();

function resolvePersistedSnapshotPath(propertyId: PropertyId): string {
  const safeId = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(BRIEFINGS_DIR, `${safeId}-persisted-stays.json`);
}

export function getPersistedOperationalSnapshotSync(
  propertyId: PropertyId
): PersistedOperationalStaysSnapshot | null {
  const cached = persistedSnapshotCache.get(propertyId);
  if (cached) return cached;
  try {
    const filePath = resolvePersistedSnapshotPath(propertyId);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedOperationalStaysSnapshot;
    if (!parsed || parsed.propertyId !== propertyId || !Array.isArray(parsed.guests)) {
      return null;
    }
    persistedSnapshotCache.set(propertyId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function savePersistedOperationalSnapshotSync(
  snapshot: PersistedOperationalStaysSnapshot
): void {
  persistedSnapshotCache.set(snapshot.propertyId, snapshot);
  try {
    fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
    const filePath = resolvePersistedSnapshotPath(snapshot.propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error(
      '[DailyBriefingStore] Failed to cache persisted operational snapshot:',
      err instanceof Error ? err.message : err
    );
  }
}

export function clearPersistedOperationalSnapshotForTest(propertyId: PropertyId): void {
  persistedSnapshotCache.delete(propertyId);
  try {
    const filePath = resolvePersistedSnapshotPath(propertyId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function clampSafeInt(value: unknown, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
  return Math.max(min, Math.min(max, n));
}

export function restorePersistedOperationalSnapshot(
  ctx: ResolvedSecurityContext,
  input: Partial<PersistedOperationalStaysSnapshot>
): { restored: boolean; reason?: string; snapshot: PersistedOperationalStaysSnapshot | null } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }

  const propertyId = ctx.property.id;
  if (input.propertyId && input.propertyId !== propertyId) {
    throw new BriefingForbiddenError('Snapshot propertyId does not match the active authorised property.');
  }

  // Never overwrite a live on-disk Stay List that is already present on this server
  const liveStaying = resolveStayingListForPropertySync(propertyId);
  if (liveStaying && liveStaying.guests.length > 0) {
    return {
      restored: false,
      reason: 'live-staying-list-present',
      snapshot: getPersistedOperationalSnapshotSync(propertyId),
    };
  }

  const rawGuests = Array.isArray(input.guests) ? input.guests.slice(0, 400) : [];
  const rawArrivals = Array.isArray(input.arrivals) ? input.arrivals.slice(0, 150) : [];
  const rawDepartures = Array.isArray(input.departures) ? input.departures.slice(0, 150) : [];

  if (rawGuests.length === 0 && rawArrivals.length === 0 && rawDepartures.length === 0) {
    return {
      restored: false,
      reason: 'empty-snapshot',
      snapshot: getPersistedOperationalSnapshotSync(propertyId),
    };
  }

  const guests: StayingGuestRecord[] = rawGuests.map((g, idx) => ({
    id: typeof g?.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 120) : `stay-${idx + 1}`,
    bookingRef: typeof g?.bookingRef === 'string' ? g.bookingRef.trim().slice(0, 64) : undefined,
    name: typeof g?.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 160) : 'Guest',
    site: typeof g?.site === 'string' ? g.site.trim().slice(0, 120) : '',
    category: typeof g?.category === 'string' ? g.category.trim().slice(0, 80) : undefined,
    siteGroup:
      g?.siteGroup === 'powered_unpowered' ||
      g?.siteGroup === 'annual' ||
      g?.siteGroup === 'other_onsite' ||
      g?.siteGroup === 'waitlist'
        ? g.siteGroup
        : undefined,
    guestsCount:
      typeof g?.guestsCount === 'number' && Number.isFinite(g.guestsCount)
        ? clampSafeInt(g.guestsCount, 0, 50)
        : undefined,
    adults:
      typeof g?.adults === 'number' && Number.isFinite(g.adults)
        ? clampSafeInt(g.adults, 0, 50)
        : undefined,
    children:
      typeof g?.children === 'number' && Number.isFinite(g.children)
        ? clampSafeInt(g.children, 0, 50)
        : undefined,
    infants:
      typeof g?.infants === 'number' && Number.isFinite(g.infants)
        ? clampSafeInt(g.infants, 0, 50)
        : undefined,
    pets:
      typeof g?.pets === 'number' && Number.isFinite(g.pets)
        ? clampSafeInt(g.pets, 0, 20)
        : undefined,
    paxBreakdown: typeof g?.paxBreakdown === 'string' ? g.paxBreakdown.trim().slice(0, 60) : undefined,
    mobilePhone: typeof g?.mobilePhone === 'string' ? g.mobilePhone.trim().slice(0, 48) : undefined,
    phone: typeof g?.phone === 'string' ? g.phone.trim().slice(0, 48) : undefined,
    email: typeof g?.email === 'string' ? g.email.trim().slice(0, 120) : undefined,
    carRego: typeof g?.carRego === 'string' ? g.carRego.trim().slice(0, 40) : undefined,
    isAnnual: Boolean(g?.isAnnual),
    isWaitlist: Boolean(g?.isWaitlist),
    groupName: typeof g?.groupName === 'string' && g.groupName.trim() ? g.groupName.trim().slice(0, 120) : undefined,
    stayDates: typeof g?.stayDates === 'string' ? g.stayDates.trim().slice(0, 80) : '',
    followUpNeeded: Boolean(g?.followUpNeeded),
    note: typeof g?.note === 'string' ? g.note.trim().slice(0, 240) : '',
  }));

  const arrivals: DailyBriefingArrivalItem[] = rawArrivals.map((a, idx) => ({
    id: typeof a?.id === 'string' && a.id.trim() ? a.id.trim().slice(0, 120) : `arr-${idx + 1}`,
    guestName:
      typeof a?.guestName === 'string' && a.guestName.trim()
        ? a.guestName.trim().slice(0, 160)
        : 'Arriving Guest',
    site: typeof a?.site === 'string' ? a.site.trim().slice(0, 120) : '',
    arrivalTime: typeof a?.arrivalTime === 'string' ? a.arrivalTime.trim().slice(0, 40) : '',
    status: typeof a?.status === 'string' ? a.status.trim().slice(0, 60) : 'Expected',
    note: typeof a?.note === 'string' ? a.note.trim().slice(0, 240) : '',
    checkedIn: Boolean(a?.checkedIn),
    checkedInAt: typeof a?.checkedInAt === 'string' ? a.checkedInAt.trim().slice(0, 40) : undefined,
    checkedInBy: typeof a?.checkedInBy === 'string' ? a.checkedInBy.trim().slice(0, 120) : undefined,
  }));

  const departures: DailyBriefingDepartureItem[] = rawDepartures.map((d, idx) => ({
    id: typeof d?.id === 'string' && d.id.trim() ? d.id.trim().slice(0, 120) : `dep-${idx + 1}`,
    guestName:
      typeof d?.guestName === 'string' && d.guestName.trim()
        ? d.guestName.trim().slice(0, 160)
        : 'Departing Guest',
    site: typeof d?.site === 'string' ? d.site.trim().slice(0, 120) : '',
    departureTime: typeof d?.departureTime === 'string' ? d.departureTime.trim().slice(0, 40) : '',
    status: typeof d?.status === 'string' ? d.status.trim().slice(0, 60) : 'Scheduled',
    checkedOut: Boolean(d?.checkedOut),
    checkedOutAt:
      typeof d?.checkedOutAt === 'string' ? d.checkedOutAt.trim().slice(0, 40) : undefined,
    checkedOutBy:
      typeof d?.checkedOutBy === 'string' ? d.checkedOutBy.trim().slice(0, 120) : undefined,
  }));

  const snapshotDate =
    typeof input.snapshotDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.snapshotDate.trim())
      ? input.snapshotDate.trim()
      : new Date().toISOString().slice(0, 10);

  const snapshot: PersistedOperationalStaysSnapshot = {
    propertyId,
    propertyName:
      typeof input.propertyName === 'string' && input.propertyName.trim()
        ? input.propertyName.trim().slice(0, 160)
        : ctx.property.name,
    snapshotDate,
    briefingGeneratedAt:
      typeof input.briefingGeneratedAt === 'string'
        ? input.briefingGeneratedAt.trim().slice(0, 40)
        : '',
    stayingListSourceName:
      typeof input.stayingListSourceName === 'string'
        ? input.stayingListSourceName.trim().slice(0, 180)
        : '',
    stayingListReportDate:
      typeof input.stayingListReportDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(input.stayingListReportDate.trim())
        ? input.stayingListReportDate.trim()
        : snapshotDate,
    sourceReportNames: Array.isArray(input.sourceReportNames)
      ? input.sourceReportNames
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .slice(0, 30)
          .map((n) => n.trim().slice(0, 180))
      : [],
    occupancyLabel:
      typeof input.occupancyLabel === 'string' ? input.occupancyLabel.trim().slice(0, 120) : '',
    bookedSitesCount: clampSafeInt(input.bookedSitesCount, 0, 2000),
    guestsCount: clampSafeInt(input.guestsCount, 0, 5000),
    inHouseBookingsCount: clampSafeInt(input.inHouseBookingsCount, 0, 2000),
    potentialTotalGuestsCount: clampSafeInt(input.potentialTotalGuestsCount, 0, 5000),
    stayingListBookingsCount: clampSafeInt(input.stayingListBookingsCount, 0, 2000),
    annualGuestsCount: clampSafeInt(input.annualGuestsCount, 0, 5000),
    annualSitesCount: clampSafeInt(input.annualSitesCount, 0, 2000),
    annualBookingsCount: clampSafeInt(input.annualBookingsCount, 0, 2000),
    arrivalsCount: clampSafeInt(input.arrivalsCount ?? arrivals.length, 0, 1000),
    checkedInCount: clampSafeInt(input.checkedInCount, 0, 1000),
    departuresCount: clampSafeInt(input.departuresCount ?? departures.length, 0, 1000),
    checkedOutCount: clampSafeInt(input.checkedOutCount, 0, 1000),
    guests,
    arrivals,
    departures,
    contentSignature:
      typeof input.contentSignature === 'string' ? input.contentSignature.trim().slice(0, 128) : '',
    restoredAt: new Date().toISOString(),
  };

  savePersistedOperationalSnapshotSync(snapshot);
  return { restored: true, snapshot };
}

function normalizeHHMM(val: string): string | null {
  const m = val.trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!m) return null;
  const hh = Number.parseInt(m[1], 10);
  const mm = Number.parseInt(m[2], 10);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function addMinutesToHHMM(hhmm: string, offsetMinutes: number): string {
  const norm = normalizeHHMM(hhmm) ?? '07:00';
  const [hStr, mStr] = norm.split(':');
  const totalMins =
    ((Number.parseInt(hStr, 10) * 60 + Number.parseInt(mStr, 10) + offsetMinutes) % 1440 + 1440) %
    1440;
  const outH = Math.floor(totalMins / 60);
  const outM = totalMins % 60;
  return `${String(outH).padStart(2, '0')}:${String(outM).padStart(2, '0')}`;
}

export function getPropertyLocalDateAndTime(
  timezone = DEFAULT_PROPERTY_TIMEZONE,
  now = new Date()
): { localDateIso: string; localHHMM: string; validTimezone: string } {
  let validTimezone = timezone || DEFAULT_PROPERTY_TIMEZONE;
  try {
    Intl.DateTimeFormat('en-GB', { timeZone: validTimezone });
  } catch {
    validTimezone = DEFAULT_PROPERTY_TIMEZONE;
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

function buildReportsSignature(reports: SavedReportFile[]): string {
  return reports
    .map((r) => `${r.id}:${r.reportDate}:${r.sourceTimestamp ?? r.updatedAt}:${r.sizeBytes}`)
    .join('|');
}

export function computeBriefingScheduleStatus(
  property: Pick<HbaProperty, 'id' | 'timezone'>,
  meta?: PropertyOperationalMeta,
  now = new Date()
): BriefingScheduleStatus {
  const resolvedMeta = meta ?? getPropertyOperationalMeta(property.id);
  const emailTimes =
    resolvedMeta.emailTimes.length > 0
      ? [...resolvedMeta.emailTimes].sort()
      : [...DEFAULT_EMAIL_RUN_TIMES];
  const offsetMinutes = resolvedMeta.offsetMinutes;
  const briefingTimes = emailTimes.map((t) => addMinutesToHHMM(t, offsetMinutes));
  const { localDateIso, localHHMM, validTimezone } = getPropertyLocalDateAndTime(
    resolvedMeta.timezone ?? property.timezone ?? DEFAULT_PROPERTY_TIMEZONE,
    now
  );

  // Determine the latest scheduled briefing slot that has already arrived today (if any)
  let currentIdx = -1;
  for (let i = 0; i < briefingTimes.length; i++) {
    if (localHHMM >= briefingTimes[i]) {
      currentIdx = i;
    }
  }

  const currentSlotKey =
    currentIdx >= 0 ? `${localDateIso}@${briefingTimes[currentIdx]}` : null;
  const currentSlotLabel =
    currentIdx >= 0
      ? `${briefingTimes[currentIdx]} (${offsetMinutes}m after ${emailTimes[currentIdx]} email run)`
      : null;

  // Determine the next upcoming briefing slot and next upcoming email run independently
  const nextTodayIdx = briefingTimes.findIndex((bt) => bt > localHHMM);
  const nextBriefingTime =
    nextTodayIdx >= 0 ? briefingTimes[nextTodayIdx] : briefingTimes[0] ?? '07:15';
  const briefingDayWord = nextTodayIdx >= 0 ? 'Today' : 'Tomorrow';

  const nextEmailIdx = emailTimes.findIndex((et) => et > localHHMM);
  const nextEmailTime =
    nextEmailIdx >= 0 ? emailTimes[nextEmailIdx] : emailTimes[0] ?? '07:00';
  const emailDayWord = nextEmailIdx >= 0 ? 'Today' : 'Tomorrow';

  return {
    enabled: resolvedMeta.scheduleEnabled,
    timezone: validTimezone,
    emailTimes,
    offsetMinutes,
    briefingTimes,
    currentSlotKey,
    currentSlotLabel,
    nextBriefingAtLabel: `${briefingDayWord} at ${nextBriefingTime} (${validTimezone})`,
    nextEmailRunLabel: `${emailDayWord} at ${nextEmailTime}`,
    lastAutoRunSlot: resolvedMeta.lastAutoRunSlot ?? null,
    lastAutoRunAt: resolvedMeta.lastAutoRunAt ?? null,
    lastAutoRunSummary: resolvedMeta.lastAutoRunSummary ?? null,
  };
}

function resolveBriefingFilePath(propertyId: PropertyId): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.resolve(BRIEFINGS_DIR, `${safeProp}.json`);
  if (!filePath.startsWith(BRIEFINGS_DIR + path.sep)) {
    throw new Error('Invalid property briefing path.');
  }
  return filePath;
}

function resolveMetaFilePath(propertyId: PropertyId): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.resolve(BRIEFINGS_DIR, `${safeProp}-meta.json`);
  if (!filePath.startsWith(BRIEFINGS_DIR + path.sep)) {
    throw new Error('Invalid property metadata path.');
  }
  return filePath;
}

export function getPropertyOperationalMeta(propertyId: PropertyId): PropertyOperationalMeta {
  try {
    const filePath = resolveMetaFilePath(propertyId);
    if (!fs.existsSync(filePath)) {
      return {
        propertyId,
        fullParkSiteCount: null,
        manualAutomations: [],
        scheduleEnabled: true,
        emailTimes: [...DEFAULT_EMAIL_RUN_TIMES],
        offsetMinutes: DEFAULT_BRIEFING_OFFSET_MINUTES,
      };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PropertyOperationalMeta>;
    const fullParkSiteCount =
      typeof parsed.fullParkSiteCount === 'number' &&
      Number.isFinite(parsed.fullParkSiteCount) &&
      parsed.fullParkSiteCount > 0
        ? Math.round(parsed.fullParkSiteCount)
        : null;
    const manualAutomations = Array.isArray(parsed.manualAutomations)
      ? parsed.manualAutomations.map((a) => ({
          ...a,
          isManual: true,
        }))
      : [];

    const parsedEmailTimes = Array.isArray(parsed.emailTimes)
      ? Array.from(
          new Set(
            parsed.emailTimes
              .map((t) => (typeof t === 'string' ? normalizeHHMM(t) : null))
              .filter((t): t is string => Boolean(t))
          )
        ).sort()
      : [];

    const offsetMinutes =
      typeof parsed.offsetMinutes === 'number' &&
      Number.isFinite(parsed.offsetMinutes) &&
      parsed.offsetMinutes >= 1 &&
      parsed.offsetMinutes <= 120
        ? Math.round(parsed.offsetMinutes)
        : DEFAULT_BRIEFING_OFFSET_MINUTES;

    return {
      propertyId,
      fullParkSiteCount,
      manualAutomations,
      scheduleEnabled: typeof parsed.scheduleEnabled === 'boolean' ? parsed.scheduleEnabled : true,
      emailTimes: parsedEmailTimes.length > 0 ? parsedEmailTimes : [...DEFAULT_EMAIL_RUN_TIMES],
      offsetMinutes,
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone : undefined,
      lastAutoRunSlot:
        typeof parsed.lastAutoRunSlot === 'string' ? parsed.lastAutoRunSlot : null,
      lastAutoRunAt: typeof parsed.lastAutoRunAt === 'string' ? parsed.lastAutoRunAt : null,
      lastAutoRunSummary:
        typeof parsed.lastAutoRunSummary === 'string' ? parsed.lastAutoRunSummary : null,
      lastBriefedReportsSignature:
        typeof parsed.lastBriefedReportsSignature === 'string'
          ? parsed.lastBriefedReportsSignature
          : null,
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return {
      propertyId,
      fullParkSiteCount: null,
      manualAutomations: [],
      scheduleEnabled: true,
      emailTimes: [...DEFAULT_EMAIL_RUN_TIMES],
      offsetMinutes: DEFAULT_BRIEFING_OFFSET_MINUTES,
    };
  }
}

function savePropertyOperationalMeta(meta: PropertyOperationalMeta): void {
  try {
    fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
    const filePath = resolveMetaFilePath(meta.propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error('[DailyBriefingStore] Failed to persist property meta:', err instanceof Error ? err.message : err);
  }
}

const VALID_RESOLUTION_STATUSES = new Set<OperationalResolutionStatus>([
  'Open',
  'Investigated',
  'Done',
]);

function normalizeResolutionStatus(val: unknown): OperationalResolutionStatus {
  if (val === 'Investigated' || val === 'Done' || val === 'Open') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'done' || lower === 'completed' || lower === 'closed' || lower === 'resolved') {
      return 'Done';
    }
    if (lower === 'investigated' || lower === 'in review' || lower === 'investigating') {
      return 'Investigated';
    }
  }
  return 'Open';
}

function computeFullParkOccupancy(
  bookedSitesCount: number | undefined,
  extractedTotalParkSites: number | undefined,
  configuredFullParkSites: number | null,
  fallbackOccupancyLabel?: string
): {
  bookedSitesCount?: number;
  totalParkSites?: number;
  occupancyPercent: number | null;
  occupancyLabel?: string;
} {
  const effectiveTotalParkSites =
    configuredFullParkSites && configuredFullParkSites > 0
      ? configuredFullParkSites
      : extractedTotalParkSites && extractedTotalParkSites > 0
      ? extractedTotalParkSites
      : undefined;

  if (
    typeof bookedSitesCount === 'number' &&
    bookedSitesCount >= 0 &&
    typeof effectiveTotalParkSites === 'number' &&
    effectiveTotalParkSites > 0
  ) {
    const pct = Math.min(100, Math.round((bookedSitesCount / effectiveTotalParkSites) * 1000) / 10);
    return {
      bookedSitesCount,
      totalParkSites: effectiveTotalParkSites,
      occupancyPercent: pct,
      occupancyLabel: `${pct}% (${bookedSitesCount}/${effectiveTotalParkSites} full park sites)`,
    };
  }

  return {
    bookedSitesCount,
    totalParkSites: effectiveTotalParkSites,
    occupancyPercent: null,
    occupancyLabel: fallbackOccupancyLabel,
  };
}

function ensureExGstLabel(label?: string): string | undefined {
  if (!label || !label.trim()) return undefined;
  const trimmed = label.trim();
  if (/ex[\s-]?gst/i.test(trimmed)) return trimmed;
  return `${trimmed} (Ex-GST)`;
}

function inferCheckedInFromStatus(status: unknown, explicitFlag?: unknown): boolean {
  if (explicitFlag === true) return true;
  const s = typeof status === 'string' ? status.trim() : '';
  if (!s) return false;
  if (/\b(not\s+checked|unarrived|pending|expected|scheduled|confirmed\s+arrival|due\s+in|cancelled|no[\s-]?show)\b/i.test(s)) {
    return false;
  }
  if (explicitFlag === false && !/\b(checked[\s-]?in|arrived|in[\s-]?house|on[\s-]?site)\b/i.test(s)) {
    return false;
  }
  return /\b(checked[\s-]?in|arrived|in[\s-]?house|on[\s-]?site)\b/i.test(s);
}

function inferCheckedOutFromStatus(status: unknown, explicitFlag?: unknown): boolean {
  if (explicitFlag === true) return true;
  const s = typeof status === 'string' ? status.trim() : '';
  if (!s) return false;
  if (/\b(not\s+checked|due\s+out|scheduled|pending|expected|in[\s-]?house|staying|cancelled)\b/i.test(s)) {
    return false;
  }
  if (explicitFlag === false && !/\b(checked[\s-]?out|departed|vacated|left)\b/i.test(s)) {
    return false;
  }
  return /\b(checked[\s-]?out|departed|vacated|left)\b/i.test(s);
}

function hydrateBriefingDefaults(
  briefing: DailyReportBriefing,
  meta: PropertyOperationalMeta
): DailyReportBriefing {
  const defaultDate = briefing.briefingDate || new Date().toISOString().slice(0, 10);

  let latestReports: SavedReportFile[] = [];
  try {
    latestReports = getLatestAiEnabledReportsForPropertySync(briefing.propertyId, 50);
  } catch {
    latestReports = [];
  }

  const parsedStaying = resolveStayingListForPropertySync(briefing.propertyId, latestReports);
  const parsedMovements = resolveDailyMovementsForPropertySync(briefing.propertyId, latestReports);
  const movementMap = parseMovementRecordsFromReports(latestReports);
  const logsSnapshot = getOperationalLogsSnapshotSync(briefing.propertyId);

  const attentionItems: DailyBriefingAttentionItem[] = (briefing.attentionItems ?? []).map((item) => ({
    ...item,
    receivedDate: item.receivedDate || defaultDate,
    resolutionStatus: normalizeResolutionStatus(item.resolutionStatus),
  }));

  const fallbackArrivals: DailyBriefingArrivalItem[] = (briefing.arrivals ?? []).map((a) => {
    const checkedIn = inferCheckedInFromStatus(a.status, a.checkedIn);
    const digits = a.id.match(/\d{4,}/)?.[0];
    const matchedMove =
      (digits ? movementMap.get(digits) : undefined) ?? movementMap.get(a.site.trim().toLowerCase());
    const guestName =
      (!a.guestName || /^guest$/i.test(a.guestName.trim())) && matchedMove?.guestName
        ? matchedMove.guestName
        : a.guestName;
    const arrivalTime =
      (!a.arrivalTime || /^tbd$/i.test(a.arrivalTime.trim())) && matchedMove?.arrivalTime
        ? matchedMove.arrivalTime
        : a.arrivalTime;
    return {
      ...a,
      guestName,
      arrivalTime,
      checkedIn,
    };
  });

  const fallbackDepartures: DailyBriefingDepartureItem[] = (briefing.departures ?? []).map((d) => {
    const checkedOut = inferCheckedOutFromStatus(d.status, d.checkedOut);
    const digits = d.id.match(/\d{4,}/)?.[0];
    const matchedMove =
      (digits ? movementMap.get(digits) : undefined) ?? movementMap.get(d.site.trim().toLowerCase());
    const guestName =
      (!d.guestName || /^guest$/i.test(d.guestName.trim())) && matchedMove?.guestName
        ? matchedMove.guestName
        : d.guestName;
    const departureTime =
      (!d.departureTime || /^tbd$/i.test(d.departureTime.trim())) && matchedMove?.departureTime
        ? matchedMove.departureTime
        : d.departureTime;
    return {
      ...d,
      guestName,
      departureTime,
      checkedOut,
    };
  });

  const mergedMovements = parsedMovements
    ? mergeMovementsIntoBriefing(parsedMovements, fallbackArrivals, fallbackDepartures)
    : { arrivals: fallbackArrivals, departures: fallbackDepartures };
  const arrivals = mergedMovements.arrivals;
  const departures = mergedMovements.departures;

  const tasks: DailyBriefingTaskItem[] = (briefing.tasks ?? []).map((t) => ({
    ...t,
    receivedDate: t.receivedDate || defaultDate,
    resolutionStatus: normalizeResolutionStatus(t.resolutionStatus ?? t.status),
  }));

  const surveyIssues: SurveyIssueItem[] = (briefing.surveyIssues ?? []).map((si) => ({
    ...si,
    receivedDate: si.receivedDate || defaultDate,
    resolutionStatus: normalizeResolutionStatus(si.resolutionStatus),
  }));

  const surveyPraises: SurveyPraiseItem[] = (briefing.surveyPraises ?? []).map((sp) => ({
    ...sp,
    receivedDate: sp.receivedDate || defaultDate,
  }));

  const checkedInFromRows = arrivals.filter((a) => a.checkedIn).length;
  const checkedOutFromRows = departures.filter((d) => d.checkedOut).length;
  const arrivalsCount = parsedMovements?.hasArrivalsSource
    ? arrivals.length
    : Math.max(briefing.metrics.arrivalsCount ?? arrivals.length, arrivals.length);
  const departuresCount = parsedMovements?.hasDeparturesSource
    ? departures.length
    : Math.max(briefing.metrics.departuresCount ?? departures.length, departures.length);
  const checkedInCount = parsedMovements?.hasArrivalsSource
    ? checkedInFromRows
    : typeof briefing.metrics.checkedInCount === 'number' &&
      Number.isFinite(briefing.metrics.checkedInCount)
    ? Math.max(Math.round(briefing.metrics.checkedInCount), checkedInFromRows)
    : checkedInFromRows;
  const checkedOutCount = parsedMovements?.hasDeparturesSource
    ? checkedOutFromRows
    : typeof briefing.metrics.checkedOutCount === 'number' &&
      Number.isFinite(briefing.metrics.checkedOutCount)
    ? Math.max(Math.round(briefing.metrics.checkedOutCount), checkedOutFromRows)
    : checkedOutFromRows;

  let potentialTotalGuestsCount: number | undefined;
  let annualGuestsCount: number | undefined;
  let annualSitesCount: number | undefined;
  let inHouseCount: number;
  let stayingListBookingsCount: number | undefined;
  let annualBookingsCount: number | undefined;
  let inHouseBookingsCount: number | undefined;
  let hydratedGuests = briefing.guests ?? [];
  let executiveSummary = briefing.executiveSummary;

  let hydratedStayingSourceName: string | null = null;
  let hydratedStayingReportDate: string | null = null;

  if (parsedStaying) {
    potentialTotalGuestsCount = parsedStaying.potentialTotalGuestsCount;
    annualGuestsCount = parsedStaying.annualGuestsCount;
    annualSitesCount =
      parsedStaying.annualPhysicalSitesCount > 0
        ? parsedStaying.annualPhysicalSitesCount
        : parsedStaying.annualBookingsCount;
    inHouseCount = parsedStaying.inHouseGuestsCount;
    stayingListBookingsCount = parsedStaying.stayingListBookingsCount;
    annualBookingsCount = parsedStaying.annualBookingsCount;
    inHouseBookingsCount = parsedStaying.inHouseBookingsCount;
    hydratedGuests = mergeStayingListGuestsIntoBriefing(parsedStaying, hydratedGuests);
    hydratedStayingSourceName = parsedStaying.sourceFileName;
    hydratedStayingReportDate = parsedStaying.reportDate;

    if (/Active in-house bookings stand at \d+\s*\(excluding annuals\)/i.test(executiveSummary)) {
      executiveSummary = executiveSummary.replace(
        /Active in-house bookings stand at \d+\s*\(excluding annuals\)/i,
        `In-house guests stand at ${inHouseCount} across ${inHouseBookingsCount} short-stay bookings (${potentialTotalGuestsCount} potential total guests across all ${stayingListBookingsCount} active bookings on ${parsedStaying.sourceFileName}, minus ${annualGuestsCount} annual guests)`
      );
    }
  } else {
    const persistedSnap = getPersistedOperationalSnapshotSync(briefing.propertyId);
    if (persistedSnap && persistedSnap.guests.length > 0) {
      hydratedGuests = persistedSnap.guests;
      potentialTotalGuestsCount = persistedSnap.potentialTotalGuestsCount;
      annualGuestsCount = persistedSnap.annualGuestsCount;
      annualSitesCount = persistedSnap.annualSitesCount;
      inHouseCount = persistedSnap.guestsCount;
      stayingListBookingsCount = persistedSnap.stayingListBookingsCount;
      annualBookingsCount = persistedSnap.annualBookingsCount;
      inHouseBookingsCount = persistedSnap.inHouseBookingsCount;
      hydratedStayingSourceName = persistedSnap.stayingListSourceName || null;
      hydratedStayingReportDate =
        persistedSnap.stayingListReportDate || persistedSnap.snapshotDate || null;
    } else {
      hydratedGuests = [];
      potentialTotalGuestsCount = undefined;
      annualGuestsCount = undefined;
      annualSitesCount = undefined;
      inHouseCount = 0;
      stayingListBookingsCount = undefined;
      annualBookingsCount = undefined;
      inHouseBookingsCount = undefined;
    }
  }

  const occ = computeFullParkOccupancy(
    briefing.metrics.bookedSitesCount,
    briefing.metrics.totalParkSites,
    meta.fullParkSiteCount,
    briefing.metrics.occupancyLabel
  );

  const staffCommunications: StaffCommunicationEntry[] =
    logsSnapshot.staffCommunications.length > 0
      ? logsSnapshot.staffCommunications
      : briefing.staffCommunications ?? [];
  const maintenanceLog: MaintenanceLogEntry[] =
    logsSnapshot.maintenanceLog.length > 0
      ? logsSnapshot.maintenanceLog
      : briefing.maintenanceLog ?? [];

  const staffCommsCount = staffCommunications.length;
  const staffCommsOpenCount = staffCommunications.filter(
    (c) => c.resolutionStatus !== 'Done'
  ).length;
  const maintenanceLogCount = maintenanceLog.length;
  const maintenanceOpenCount = maintenanceLog.filter(
    (m) => m.resolutionStatus !== 'Done'
  ).length;

  return {
    ...briefing,
    executiveSummary,
    metrics: {
      ...briefing.metrics,
      arrivalsCount,
      checkedInCount,
      departuresCount,
      checkedOutCount,
      potentialTotalGuestsCount,
      totalGuestsCount: potentialTotalGuestsCount,
      annualGuestsCount,
      annualSitesCount,
      inHouseCount,
      stayingListBookingsCount,
      annualBookingsCount,
      inHouseBookingsCount,
      onsitePotentialGuestsCount: parsedStaying?.onsitePotentialGuestsCount,
      onsiteBookingsCount: parsedStaying?.onsiteBookingsCount,
      poweredUnpoweredGuestsCount: parsedStaying?.poweredUnpoweredGuestsCount,
      poweredUnpoweredBookingsCount: parsedStaying?.poweredUnpoweredBookingsCount,
      annualPhysicalSiteGuestsCount: parsedStaying?.annualPhysicalSiteGuestsCount,
      annualPhysicalSitesCount: parsedStaying?.annualPhysicalSitesCount,
      waitlistGuestsExcludedCount: parsedStaying?.waitlistGuestsExcludedCount,
      waitlistBookingsExcludedCount: parsedStaying?.waitlistBookingsExcludedCount,
      stayingListSourceName: hydratedStayingSourceName,
      stayingListReportDate: hydratedStayingReportDate,
      stayingListContactReferenceName: parsedStaying?.contactReferenceSourceName ?? null,
      stayingListContactMatchedCount: parsedStaying?.contactCrossRefMatchedCount,
      stayingListGroupBookingsCount: parsedStaying?.groupBookingsCount,
      stayingListUsingFallback: parsedStaying?.usingFallbackBookingsStayingList,
      bookedSitesCount: occ.bookedSitesCount,
      totalParkSites: occ.totalParkSites,
      occupancyPercent: occ.occupancyPercent,
      staffCommsCount,
      staffCommsOpenCount,
      maintenanceLogCount,
      maintenanceOpenCount,
      occupancyLabel: occ.occupancyLabel,
      revenueLabel: ensureExGstLabel(briefing.metrics.revenueLabel),
      financialTaxBasis: 'Ex-GST',
    },
    attentionItems,
    arrivals,
    departures,
    guests: hydratedGuests,
    tasks,
    surveyIssues,
    surveyPraises,
    staffCommunications,
    maintenanceLog,
  };
}

export function getLatestDailyBriefing(propertyId: PropertyId): DailyReportBriefing | null {
  try {
    const filePath = resolveBriefingFilePath(propertyId);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as DailyReportBriefing;
    if (!parsed || typeof parsed.propertyId !== 'string' || typeof parsed.executiveSummary !== 'string') {
      return null;
    }
    const meta = getPropertyOperationalMeta(propertyId);
    return hydrateBriefingDefaults(parsed, meta);
  } catch {
    return null;
  }
}

export function saveDailyBriefing(briefing: DailyReportBriefing): void {
  try {
    fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
    const filePath = resolveBriefingFilePath(briefing.propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(briefing, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error('[DailyBriefingStore] Failed to persist briefing:', err instanceof Error ? err.message : err);
  }
}

const VALID_AUTOMATION_CAPS = new Set<HbaCapability>([
  'today.view',
  'guests.view',
  'enquiries.view',
  'tasks.view',
  'reports.view',
  'automations.view',
]);

function normalizeDateString(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const isoMatch = trimmed.match(/\d{4}-\d{2}-\d{2}/);
    if (isoMatch) return isoMatch[0];
    if (trimmed.length >= 6 && trimmed.length <= 24) return trimmed;
  }
  return fallback;
}

function normalizeBriefingResponse(
  raw: Record<string, unknown>,
  meta: {
    propertyId: PropertyId;
    propertyName: string;
    briefingDate: string;
    generatedBy: string;
    sourceReportIds: string[];
    sourceReportNames: string[];
    excludedSupersededReportNames: string[];
    configuredFullParkSites: number | null;
    previousBriefing: DailyReportBriefing | null;
    parsedStaying?: ParsedStayingListResult | null;
    parsedMovements?: ParsedDailyMovementsResult | null;
    movementMap?: Map<string, ParsedMovementRecord>;
  }
): DailyReportBriefing {
  const safeArr = <T,>(val: unknown): T[] => (Array.isArray(val) ? (val as T[]) : []);
  const str = (val: unknown, fallback = '', max = 400): string =>
    typeof val === 'string' && val.trim() ? val.trim().slice(0, max) : fallback;
  const num = (val: unknown, fallback = 0): number =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : fallback;
  const optNum = (val: unknown): number | undefined =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : undefined;

  const prevAttentionByKey = new Map<string, DailyBriefingAttentionItem>();
  for (const prev of meta.previousBriefing?.attentionItems ?? []) {
    prevAttentionByKey.set(prev.id, prev);
    prevAttentionByKey.set(prev.title.trim().toLowerCase(), prev);
  }

  const prevTaskByKey = new Map<string, DailyBriefingTaskItem>();
  for (const prev of meta.previousBriefing?.tasks ?? []) {
    prevTaskByKey.set(prev.id, prev);
    prevTaskByKey.set(prev.title.trim().toLowerCase(), prev);
  }

  const rawAttention = safeArr<Record<string, unknown>>(raw.attentionItems);
  const attentionItems: DailyBriefingAttentionItem[] = rawAttention.slice(0, 20).map((item, i) => {
    const sev =
      item.severity === 'High' || item.severity === 'Medium' || item.severity === 'Low'
        ? item.severity
        : 'Medium';
    const id = str(item.id, `ATT-${i + 1}`, 40);
    const title = str(item.title, 'Operational attention item', 160);
    const prevMatch =
      prevAttentionByKey.get(id) ?? prevAttentionByKey.get(title.trim().toLowerCase());
    return {
      id,
      severity: sev,
      title,
      detail: str(item.detail, '', 400),
      category: str(item.category, 'Operations', 60),
      sourceReport: str(item.sourceReport, '', 140) || undefined,
      receivedDate: normalizeDateString(item.receivedDate, prevMatch?.receivedDate ?? meta.briefingDate),
      resolutionStatus: prevMatch?.resolutionStatus ?? 'Open',
      resolutionNotes: prevMatch?.resolutionNotes,
      updatedBy: prevMatch?.updatedBy,
      updatedAt: prevMatch?.updatedAt,
    };
  });

  const sameDayPrevBriefing =
    meta.previousBriefing && meta.previousBriefing.briefingDate === meta.briefingDate
      ? meta.previousBriefing
      : null;

  const prevArrivalByKey = new Map<string, DailyBriefingArrivalItem>();
  for (const prev of sameDayPrevBriefing?.arrivals ?? []) {
    prevArrivalByKey.set(prev.id, prev);
    prevArrivalByKey.set(
      `${prev.guestName.trim().toLowerCase()}::${prev.site.trim().toLowerCase()}`,
      prev
    );
  }

  const prevDepartureByKey = new Map<string, DailyBriefingDepartureItem>();
  for (const prev of sameDayPrevBriefing?.departures ?? []) {
    prevDepartureByKey.set(prev.id, prev);
    prevDepartureByKey.set(
      `${prev.guestName.trim().toLowerCase()}::${prev.site.trim().toLowerCase()}`,
      prev
    );
  }

  const aiArrivals: DailyBriefingArrivalItem[] = safeArr<Record<string, unknown>>(raw.arrivals)
    .slice(0, 250)
    .map((a, i) => {
      const id = str(a.id, `ARR-${i + 1}`, 40);
      const site = str(a.site, 'Unassigned', 80);
      const digits = id.match(/\d{4,}/)?.[0];
      const matchedMove =
        (digits ? meta.movementMap?.get(digits) : undefined) ??
        meta.movementMap?.get(site.toLowerCase());
      const rawGuestName = str(a.guestName, '', 120);
      const guestName =
        (!rawGuestName || /^guest$/i.test(rawGuestName)) && matchedMove?.guestName
          ? matchedMove.guestName
          : rawGuestName || 'Guest';
      const rawArrivalTime = str(a.arrivalTime, '', 40);
      const arrivalTime =
        (!rawArrivalTime || /^tbd$/i.test(rawArrivalTime)) && matchedMove?.arrivalTime
          ? matchedMove.arrivalTime
          : rawArrivalTime || 'TBD';
      const rawStatus = str(a.status, 'Expected', 60);
      const reportCheckedIn = inferCheckedInFromStatus(rawStatus, a.checkedIn);
      const prevMatch =
        prevArrivalByKey.get(id) ??
        prevArrivalByKey.get(`${guestName.toLowerCase()}::${site.toLowerCase()}`);

      const checkedIn = reportCheckedIn
        ? true
        : prevMatch?.checkedInBy
        ? Boolean(prevMatch.checkedIn)
        : Boolean(prevMatch?.checkedIn && reportCheckedIn);

      const status =
        checkedIn && !inferCheckedInFromStatus(rawStatus, true) ? 'Checked In' : rawStatus;

      return {
        id,
        guestName,
        site,
        arrivalTime,
        status,
        note: str(a.note, '', 300),
        checkedIn,
        checkedInAt: checkedIn ? prevMatch?.checkedInAt : undefined,
        checkedInBy: checkedIn ? prevMatch?.checkedInBy : undefined,
      };
    });

  const aiDepartures: DailyBriefingDepartureItem[] = safeArr<Record<string, unknown>>(
    raw.departures
  )
    .slice(0, 250)
    .map((d, i) => {
      const id = str(d.id, `DEP-${i + 1}`, 40);
      const site = str(d.site, 'Unassigned', 80);
      const digits = id.match(/\d{4,}/)?.[0];
      const matchedMove =
        (digits ? meta.movementMap?.get(digits) : undefined) ??
        meta.movementMap?.get(site.toLowerCase());
      const rawGuestName = str(d.guestName, '', 120);
      const guestName =
        (!rawGuestName || /^guest$/i.test(rawGuestName)) && matchedMove?.guestName
          ? matchedMove.guestName
          : rawGuestName || 'Guest';
      const rawDepartureTime = str(d.departureTime, '', 40);
      const departureTime =
        (!rawDepartureTime || /^tbd$/i.test(rawDepartureTime)) && matchedMove?.departureTime
          ? matchedMove.departureTime
          : rawDepartureTime || 'TBD';
      const rawStatus = str(d.status, 'Scheduled', 60);
      const reportCheckedOut = inferCheckedOutFromStatus(rawStatus, d.checkedOut);
      const prevMatch =
        prevDepartureByKey.get(id) ??
        prevDepartureByKey.get(`${guestName.toLowerCase()}::${site.toLowerCase()}`);

      const checkedOut = reportCheckedOut
        ? true
        : prevMatch?.checkedOutBy
        ? Boolean(prevMatch.checkedOut)
        : Boolean(prevMatch?.checkedOut && reportCheckedOut);

      const status =
        checkedOut && !inferCheckedOutFromStatus(rawStatus, true) ? 'Checked Out' : rawStatus;

      return {
        id,
        guestName,
        site,
        departureTime,
        status,
        checkedOut,
        checkedOutAt: checkedOut ? prevMatch?.checkedOutAt : undefined,
        checkedOutBy: checkedOut ? prevMatch?.checkedOutBy : undefined,
      };
    });

  const mergedNormalizedMovements = meta.parsedMovements
    ? mergeMovementsIntoBriefing(
        meta.parsedMovements,
        [...(sameDayPrevBriefing?.arrivals ?? []), ...aiArrivals],
        [...(sameDayPrevBriefing?.departures ?? []), ...aiDepartures]
      )
    : { arrivals: aiArrivals, departures: aiDepartures };

  const arrivals = mergedNormalizedMovements.arrivals;
  const departures = mergedNormalizedMovements.departures;

  const rawGuestsList: DailyReportBriefing['guests'] = safeArr<Record<string, unknown>>(raw.guests)
    .slice(0, 160)
    .map((g, i) => ({
      id: str(g.id, `GST-${i + 1}`, 40),
      name: str(g.name, 'Guest', 120),
      site: str(g.site, 'Unassigned', 80),
      stayDates: str(g.stayDates, meta.briefingDate, 80),
      followUpNeeded: Boolean(g.followUpNeeded),
      note: str(g.note, '', 300),
    }));

  const guests = meta.parsedStaying
    ? mergeStayingListGuestsIntoBriefing(meta.parsedStaying, rawGuestsList)
    : rawGuestsList;

  const enquiries = safeArr<Record<string, unknown>>(raw.enquiries)
    .slice(0, 60)
    .map((e, i) => ({
      id: str(e.id, `ENQ-${i + 1}`, 40),
      contactName: str(e.contactName, 'Enquiry Contact', 120),
      topic: str(e.topic, 'Booking Enquiry', 120),
      priority: (e.priority === 'High' ? 'High' : 'Normal') as 'High' | 'Normal',
      status: str(e.status, 'Open', 60),
      summary: str(e.summary, '', 400),
    }));

  const tasks: DailyBriefingTaskItem[] = safeArr<Record<string, unknown>>(raw.tasks)
    .slice(0, 80)
    .map((t, i) => {
      const id = str(t.id, `TSK-${i + 1}`, 40);
      const title = str(t.title, 'Operational Task', 160);
      const prevMatch = prevTaskByKey.get(id) ?? prevTaskByKey.get(title.trim().toLowerCase());
      const resolutionStatus = prevMatch?.resolutionStatus ?? normalizeResolutionStatus(t.status);
      return {
        id,
        title,
        area: str(t.area, 'Operations', 80),
        urgency: (t.urgency === 'High' || t.urgency === 'Medium' || t.urgency === 'Low'
          ? t.urgency
          : 'Medium') as 'High' | 'Medium' | 'Low',
        status: prevMatch ? resolutionStatus : str(t.status, 'Open', 60),
        relatedRef: str(t.relatedRef, '', 80) || undefined,
        receivedDate: normalizeDateString(t.receivedDate, prevMatch?.receivedDate ?? meta.briefingDate),
        resolutionStatus,
        notes: prevMatch?.notes,
        updatedBy: prevMatch?.updatedBy,
        updatedAt: prevMatch?.updatedAt,
      };
    });

  const automations: DailyBriefingAutomationItem[] = safeArr<Record<string, unknown>>(raw.automations)
    .slice(0, 15)
    .map((a, i) => {
      const cap =
        typeof a.requiredModule === 'string' && VALID_AUTOMATION_CAPS.has(a.requiredModule as HbaCapability)
          ? (a.requiredModule as HbaCapability)
          : 'today.view';
      return {
        id: str(a.id, `AUT-${i + 1}`, 40),
        title: str(a.title, 'Operational Follow-up Workflow', 160),
        currentBehaviour: str(a.currentBehaviour, 'Manual review from daily reports', 240),
        proposedBehaviour: str(a.proposedBehaviour, '', 300),
        supportingRecords: Math.max(1, num(a.supportingRecords, 1)),
        requiredModule: cap,
        evidenceNote: str(a.evidenceNote, 'Derived from daily reports', 240),
        isManual: false,
        status: 'Proposed',
      };
    });

  const prevSurveyIssueByKey = new Map<string, SurveyIssueItem>();
  for (const si of meta.previousBriefing?.surveyIssues ?? []) {
    prevSurveyIssueByKey.set(si.id, si);
    prevSurveyIssueByKey.set(si.issueDescription.trim().toLowerCase(), si);
  }

  const surveyIssues: SurveyIssueItem[] = safeArr<Record<string, unknown>>(raw.surveyIssues)
    .slice(0, 50)
    .map((i, idx) => {
      const id = str(i.id, `SURV-ISS-${idx + 1}`, 40);
      const desc = str(i.issueDescription, str(i.detail, 'Survey issue reported'), 500);
      const prevMatch = prevSurveyIssueByKey.get(id) ?? prevSurveyIssueByKey.get(desc.trim().toLowerCase());
      const resolutionStatus = prevMatch?.resolutionStatus ?? normalizeResolutionStatus(i.resolutionStatus ?? i.status);
      return {
        id,
        guestName: str(i.guestName, '', 100) || undefined,
        site: str(i.site, '', 60) || undefined,
        category: str(i.category, 'Guest Survey Issue', 80),
        issueDescription: desc,
        severity: (i.severity === 'High' || i.severity === 'Medium' || i.severity === 'Low'
          ? i.severity
          : 'Medium') as 'High' | 'Medium' | 'Low',
        receivedDate: normalizeDateString(i.receivedDate, prevMatch?.receivedDate ?? meta.briefingDate),
        resolutionStatus,
        resolutionNotes: prevMatch?.resolutionNotes ?? (str(i.resolutionNotes, '', 600) || undefined),
        updatedBy: prevMatch?.updatedBy,
        updatedAt: prevMatch?.updatedAt,
        sourceReport: str(i.sourceReport, 'Surveys_Results_List.pdf', 120),
      };
    });

  const surveyPraises: SurveyPraiseItem[] = safeArr<Record<string, unknown>>(raw.surveyPraises)
    .slice(0, 50)
    .map((p, idx) => ({
      id: str(p.id, `SURV-PRS-${idx + 1}`, 40),
      guestName: str(p.guestName, '', 100) || undefined,
      site: str(p.site, '', 60) || undefined,
      rating: typeof p.rating === 'number' ? p.rating : str(p.rating, '10/10', 30),
      praiseComment: str(p.praiseComment, str(p.comment, 'Positive guest feedback'), 500),
      staffMentioned: str(p.staffMentioned, '', 100) || undefined,
      category: str(p.category, 'Guest Praise', 80),
      receivedDate: normalizeDateString(p.receivedDate, meta.briefingDate),
      sourceReport: str(p.sourceReport, 'Surveys_Results_List.pdf', 120),
    }));

  const rawMetrics =
    raw.metrics && typeof raw.metrics === 'object'
      ? (raw.metrics as Record<string, unknown>)
      : {};

  // In-House Guests = Staying List total minus annual guests in that list (including Group Bookings)
  // Potential Total Guests = all active guests on the Staying List (Bookings_Staying_List used only for contact cross-reference)
  const rawPotentialTotalGuests =
    optNum(rawMetrics.potentialTotalGuestsCount) ?? optNum(rawMetrics.totalGuestsCount);
  const rawAnnualGuests =
    optNum(rawMetrics.annualGuestsCount) ?? optNum(rawMetrics.annualSitesCount) ?? 0;
  const rawAnnualSites = optNum(rawMetrics.annualSitesCount) ?? 0;
  const rawInHouse = optNum(rawMetrics.inHouseCount);

  let potentialTotalGuestsCount: number | undefined;
  let annualGuestsCount: number | undefined;
  let annualSitesCount: number | undefined;
  let inHouseCount: number;
  let stayingListBookingsCount: number | undefined;
  let annualBookingsCount: number | undefined;
  let inHouseBookingsCount: number | undefined;

  if (meta.parsedStaying) {
    potentialTotalGuestsCount = meta.parsedStaying.potentialTotalGuestsCount;
    annualGuestsCount = meta.parsedStaying.annualGuestsCount;
    annualSitesCount =
      meta.parsedStaying.annualPhysicalSitesCount > 0
        ? meta.parsedStaying.annualPhysicalSitesCount
        : meta.parsedStaying.annualBookingsCount;
    inHouseCount = meta.parsedStaying.inHouseGuestsCount;
    stayingListBookingsCount = meta.parsedStaying.stayingListBookingsCount;
    annualBookingsCount = meta.parsedStaying.annualBookingsCount;
    inHouseBookingsCount = meta.parsedStaying.inHouseBookingsCount;
  } else if (typeof rawPotentialTotalGuests === 'number') {
    potentialTotalGuestsCount = rawPotentialTotalGuests;
    annualGuestsCount = rawAnnualGuests;
    annualSitesCount = rawAnnualSites > 0 ? rawAnnualSites : undefined;
    inHouseCount = Math.max(0, rawPotentialTotalGuests - rawAnnualGuests);
  } else if (typeof rawInHouse === 'number') {
    inHouseCount = Math.max(0, rawInHouse);
    if (rawAnnualGuests > 0) {
      annualGuestsCount = rawAnnualGuests;
      potentialTotalGuestsCount = inHouseCount + rawAnnualGuests;
    }
    annualSitesCount = rawAnnualSites > 0 ? rawAnnualSites : undefined;
  } else {
    inHouseCount = Math.max(0, guests.length - rawAnnualGuests);
    if (rawAnnualGuests > 0) {
      annualGuestsCount = rawAnnualGuests;
      potentialTotalGuestsCount = guests.length;
    }
    annualSitesCount = rawAnnualSites > 0 ? rawAnnualSites : undefined;
  }

  // Booked % calculated strictly on the FULL number of sites in the park (including blocked-out sites)
  const bookedSitesCount = optNum(rawMetrics.bookedSitesCount);
  const extractedTotalParkSites = optNum(rawMetrics.totalParkSites);
  const occ = computeFullParkOccupancy(
    bookedSitesCount,
    extractedTotalParkSites,
    meta.configuredFullParkSites,
    str(rawMetrics.occupancyLabel, '', 100) || undefined
  );

  const openAttentionHigh = attentionItems.filter(
    (a) => a.severity === 'High' && a.resolutionStatus !== 'Done'
  ).length;
  const openTasksHigh = tasks.filter(
    (t) => t.urgency === 'High' && t.resolutionStatus !== 'Done'
  ).length;
  const highUrgencyComputed = openAttentionHigh + openTasksHigh;

  const checkedInRowsCount = arrivals.filter((a) => a.checkedIn).length;
  const checkedOutRowsCount = departures.filter((d) => d.checkedOut).length;
  const arrivalsTotal = meta.parsedMovements?.hasArrivalsSource
    ? arrivals.length
    : Math.max(num(rawMetrics.arrivalsCount, arrivals.length), arrivals.length);
  const departuresTotal = meta.parsedMovements?.hasDeparturesSource
    ? departures.length
    : Math.max(num(rawMetrics.departuresCount, departures.length), departures.length);
  const checkedInCount = meta.parsedMovements?.hasArrivalsSource
    ? checkedInRowsCount
    : Math.min(
        arrivalsTotal,
        Math.max(num(rawMetrics.checkedInCount, checkedInRowsCount), checkedInRowsCount)
      );
  const checkedOutCount = meta.parsedMovements?.hasDeparturesSource
    ? checkedOutRowsCount
    : Math.min(
        departuresTotal,
        Math.max(num(rawMetrics.checkedOutCount, checkedOutRowsCount), checkedOutRowsCount)
      );

  const logsSnapshot = getOperationalLogsSnapshotSync(meta.propertyId);
  const staffCommunications = logsSnapshot.staffCommunications;
  const maintenanceLog = logsSnapshot.maintenanceLog;
  const staffCommsCount = staffCommunications.length;
  const staffCommsOpenCount = staffCommunications.filter(
    (c) => c.resolutionStatus !== 'Done'
  ).length;
  const maintenanceLogCount = maintenanceLog.length;
  const maintenanceOpenCount = maintenanceLog.filter(
    (m) => m.resolutionStatus !== 'Done'
  ).length;

  return {
    propertyId: meta.propertyId,
    propertyName: meta.propertyName,
    briefingDate: meta.briefingDate,
    generatedAt: new Date().toISOString(),
    generatedBy: meta.generatedBy,
    sourceReportIds: meta.sourceReportIds,
    sourceReportNames: meta.sourceReportNames,
    excludedSupersededReportNames:
      meta.excludedSupersededReportNames.length > 0
        ? meta.excludedSupersededReportNames
        : undefined,
    executiveSummary: str(
      raw.executiveSummary,
      `Daily report briefing generated from ${meta.sourceReportNames.length} saved report(s). All financial values reported Ex-GST.`,
      2000
    ),
    metrics: {
      arrivalsCount: arrivalsTotal,
      checkedInCount,
      departuresCount: departuresTotal,
      checkedOutCount,
      potentialTotalGuestsCount,
      totalGuestsCount: potentialTotalGuestsCount,
      annualGuestsCount,
      annualSitesCount,
      inHouseCount,
      stayingListBookingsCount,
      annualBookingsCount,
      inHouseBookingsCount,
      onsitePotentialGuestsCount: meta.parsedStaying?.onsitePotentialGuestsCount,
      onsiteBookingsCount: meta.parsedStaying?.onsiteBookingsCount,
      poweredUnpoweredGuestsCount: meta.parsedStaying?.poweredUnpoweredGuestsCount,
      poweredUnpoweredBookingsCount: meta.parsedStaying?.poweredUnpoweredBookingsCount,
      annualPhysicalSiteGuestsCount: meta.parsedStaying?.annualPhysicalSiteGuestsCount,
      annualPhysicalSitesCount: meta.parsedStaying?.annualPhysicalSitesCount,
      waitlistGuestsExcludedCount: meta.parsedStaying?.waitlistGuestsExcludedCount,
      waitlistBookingsExcludedCount: meta.parsedStaying?.waitlistBookingsExcludedCount,
      stayingListSourceName: meta.parsedStaying?.sourceFileName ?? null,
      stayingListReportDate: meta.parsedStaying?.reportDate ?? null,
      stayingListContactReferenceName: meta.parsedStaying?.contactReferenceSourceName ?? null,
      stayingListContactMatchedCount: meta.parsedStaying?.contactCrossRefMatchedCount,
      stayingListGroupBookingsCount: meta.parsedStaying?.groupBookingsCount,
      stayingListUsingFallback: meta.parsedStaying?.usingFallbackBookingsStayingList,
      bookedSitesCount: occ.bookedSitesCount,
      totalParkSites: occ.totalParkSites,
      occupancyPercent: occ.occupancyPercent,
      enquiriesCount: Math.max(num(rawMetrics.enquiriesCount, enquiries.length), enquiries.length),
      tasksCount: Math.max(num(rawMetrics.tasksCount, tasks.length), tasks.length),
      highUrgencyCount: Math.max(num(rawMetrics.highUrgencyCount, highUrgencyComputed), openAttentionHigh),
      staffCommsCount,
      staffCommsOpenCount,
      maintenanceLogCount,
      maintenanceOpenCount,
      occupancyLabel: occ.occupancyLabel,
      revenueLabel: ensureExGstLabel(str(rawMetrics.revenueLabel, '', 90) || undefined),
      financialTaxBasis: 'Ex-GST',
    },
    attentionItems,
    arrivals,
    departures,
    guests,
    enquiries,
    tasks,
    automations,
    surveyIssues,
    surveyPraises,
    staffCommunications,
    maintenanceLog,
  };
}

/**
 * Generates and persists a structured Daily Report Briefing strictly from real
 * AI-enabled reports stored in the active property's Reports Directory.
 */
export async function generateDailyBriefingFromReports(
  ctx: ResolvedSecurityContext,
  options?: { triggerSlot?: string }
): Promise<DailyReportBriefing> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new Error(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'reports.view')) {
    throw new Error('Permission denied: reports.view capability is required to generate a Daily Report Briefing.');
  }

  return executePropertyBriefingGeneration(ctx.property, {
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    triggerSlot: options?.triggerSlot,
  });
}

async function executePropertyBriefingGeneration(
  property: HbaProperty,
  actor: {
    actorUid: string;
    actorName: string;
    triggerSlot?: string;
  }
): Promise<DailyReportBriefing> {
  const { latestReports: activeReports, supersededReports } =
    await getLatestAiEnabledReportsForPropertyAsync(property.id, 18);

  if (activeReports.length === 0) {
    throw new Error(
      `No AI-enabled reports are saved for ${property.name} (${property.id}). Pull your 07:00 / 12:00 / 16:00 emailed reports from Gmail, sync from Google Drive, or upload reports in Reports & NewBook first.`
    );
  }

  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    throw new Error('AI service is not configured. Configure GEMINI_API_KEY in Settings > Secrets.');
  }

  const propertyMeta = getPropertyOperationalMeta(property.id);
  const previousBriefing = getLatestDailyBriefing(property.id);
  const { localDateIso: todayIso } = getPropertyLocalDateAndTime(
    propertyMeta.timezone ?? property.timezone ?? DEFAULT_PROPERTY_TIMEZONE
  );
  const parsedStaying = resolveStayingListForPropertySync(property.id, activeReports);
  const parsedMovements = resolveDailyMovementsForPropertySync(property.id, activeReports);
  const movementMap = parseMovementRecordsFromReports(activeReports);
  const logsSnapshot = getOperationalLogsSnapshotSync(property.id);
  const perReportBudget = Math.max(3800, Math.floor(104000 / activeReports.length));

  const combinedReportsText = activeReports
    .map((rep, idx) => {
      const fullText = rep.contentText ?? '';
      let text = fullText;
      if (fullText.length > perReportBudget) {
        const headBudget = Math.floor(perReportBudget * 0.25);
        const tailBudget = perReportBudget - headBudget;
        text = `${fullText.slice(0, headBudget)}\n...[middle rows omitted — showing latest entries at end of report]...\n${fullText.slice(-tailBudget)}`;
      }
      return `=== LATEST REPORT ${idx + 1}: ${rep.title} (File: ${rep.fileName} | Series: ${rep.reportSeriesKey ?? rep.title} | Category: ${rep.category} | Report Date: ${rep.reportDate} | Updated: ${rep.sourceTimestamp ?? rep.updatedAt}) ===
${rep.notes ? `Notes: ${rep.notes}\n` : ''}${text}`;
    })
    .join('\n\n');

  const fullParkHint = propertyMeta.fullParkSiteCount
    ? `Configured FULL number of sites in ${property.name}: ${propertyMeta.fullParkSiteCount} sites (use this exact full park capacity as totalParkSites when calculating booked %).`
    : `Extract totalParkSites as the FULL number of sites in the park (including blocked-out, out-of-order, or maintenance sites) — NEVER use only the day's available sites.`;

  const verifiedStayingHint = parsedStaying
    ? `\nVERIFIED PRE-PARSED STAYING LIST METRICS (authoritative source: ${parsedStaying.sourceFileName}${
        parsedStaying.contactReferenceSourceName &&
        !parsedStaying.usingFallbackBookingsStayingList
          ? ` · contacts cross-referenced from ${parsedStaying.contactReferenceSourceName}`
          : ''
      } — USE THESE EXACT NUMBERS):
   - Potential Total Guests (all active guests on ${parsedStaying.sourceFileName}${
        parsedStaying.groupBookingsCount ? `, including ${parsedStaying.groupBookingsCount} group member bookings` : ''
      }): ${parsedStaying.potentialTotalGuestsCount} guests across ${parsedStaying.stayingListBookingsCount} active bookings
   - Annual Guests in ${parsedStaying.sourceFileName}: ${parsedStaying.annualGuestsCount} guests (${parsedStaying.annualPhysicalSiteGuestsCount} on ${parsedStaying.annualPhysicalSitesCount} Annual Sites${parsedStaying.annualWaitlistBookingsCount > 0 ? ` + ${parsedStaying.annualWaitlistGuestsCount} across ${parsedStaying.annualWaitlistBookingsCount} Annual Waitlist bookings` : ''})
   - In-House Guests (${parsedStaying.sourceFileName} total minus annual guests in that list): ${parsedStaying.inHouseGuestsCount} guests across ${parsedStaying.inHouseBookingsCount} short-stay bookings\n`
    : '';

  const verifiedMovementsHint = parsedMovements
    ? `\nVERIFIED PRE-PARSED DAILY MOVEMENTS (${parsedMovements.sourceReportNames.join(', ')} — USE THESE EXACT NUMBERS):
   - Arrivals: ${parsedMovements.arrivals.length} total (${parsedMovements.checkedInCount} checked in, ${parsedMovements.pendingArrivalsCount} awaiting arrival)
   - Departures: ${parsedMovements.departures.length} total (${parsedMovements.checkedOutCount} checked out, ${parsedMovements.pendingDeparturesCount} due to depart)\n`
    : '';

  const openComms = logsSnapshot.staffCommunications.filter((c) => c.resolutionStatus !== 'Done');
  const openMaint = logsSnapshot.maintenanceLog.filter((m) => m.resolutionStatus !== 'Done');
  const verifiedLogsHint =
    openComms.length > 0 || openMaint.length > 0
      ? `\nVERIFIED STAFF COMMUNICATION LOG & MAINTENANCE LOG ITEMS (MUST BE NOTED IN DAILY BRIEFING):
   - Staff Communication Log: ${logsSnapshot.staffCommunications.length} total entries (${openComms.length} open/follow-up)${
          openComms.length > 0
            ? '\n     ' +
              openComms
                .slice(0, 12)
                .map(
                  (c) =>
                    `• [${c.date}] ${c.staffMember}${c.guestOrSite ? ` (${c.guestOrSite})` : ''} [${c.priority}]: ${c.subject} — ${c.message.slice(0, 160)}`
                )
                .join('\n     ')
            : ''
        }
   - Maintenance Log: ${logsSnapshot.maintenanceLog.length} total entries (${openMaint.length} open/active)${
          openMaint.length > 0
            ? '\n     ' +
              openMaint
                .slice(0, 12)
                .map(
                  (m) =>
                    `• [${m.dateReported}] ${m.locationOrSite} (${m.category}) [${m.priority}]: ${m.issueTitle} — ${m.description.slice(0, 160)}`
                )
                .join('\n     ')
            : ''
        }\n`
      : '';

  const prompt = `You are HBA AI generating today's Daily Report Briefing for ${property.name} (${property.id}, ${property.location}).
Today's date: ${todayIso}.${verifiedStayingHint}${verifiedMovementsHint}${verifiedLogsHint}

STRICT ACCURACY, FINANCIAL & OPERATIONAL CALCULATION RULES:
1. ZERO FABRICATION: Extract ONLY real operational facts, guest names, sites/cabins, counts, balances, occupancy/revenue figures, enquiries, maintenance/housekeeping tasks, staff communications, and urgent attention items that explicitly appear in the uploaded reports or verified logs below. NEVER invent synthetic guests, sites, tasks, or numbers, and ALWAYS include real guest names from the reports (never write generic "Guest" when a name is printed in the report).
2. ALL FINANCIAL DATA EX-GST (MANDATORY): Every monetary/financial value (revenueLabel, executiveSummary revenue/tariff figures, balances owing, quotes, maintenance costs, fees) MUST be reported Ex-GST (excluding 10% Australian GST). If a report only lists GST-inclusive (Inc-GST) totals without an Ex-GST column, convert each figure by dividing by 1.1 (rounded to 2 decimal places) and explicitly label financial totals with "(Ex-GST)".
3. IN-HOUSE GUESTS & POTENTIAL TOTAL GUESTS FROM STAYING LIST (MANDATORY):
   - The authoritative guest and site roster (including all Group Bookings) is the Staying List (Staying_List.pdf / Stay list.pdf). Bookings_Staying_List.pdf is used ONLY as a contact cross-reference (Mobile Phone, Phone, Email) for the Guests tab.
   - "potentialTotalGuestsCount" (and "totalGuestsCount") = ALL active guests on the Staying List (summing Adults + Children + Infants across every active non-cancelled booking including Group Bookings and annuals).
   - "annualGuestsCount" = total guests on annual entries in the Staying List.
   - "inHouseCount" = Staying List total MINUS the annual guests in that list (Math.max(0, potentialTotalGuestsCount - annualGuestsCount)).
4. BOOKED PERCENTAGE ON FULL PARK SITES (MANDATORY):
   - ${fullParkHint}
   - Extract "bookedSitesCount" = number of booked/occupied sites for the day.
   - Calculate occupancy / booked percentage strictly as (bookedSitesCount / totalParkSites) * 100 — NEVER divide by the day's available/unblocked sites because sites are blocked out for various operational reasons.
   - Format "occupancyLabel" clearly (e.g. "68.5% (137/200 full park sites)").
5. DATE RECEIVED ON ATTENTION ITEMS & TASKS (MANDATORY):
   - Every item in "attentionItems" and "tasks" MUST include "receivedDate" (YYYY-MM-DD) indicating the date the information/report was received (from the source report's Report Date or email/entry date).
6. Write a concise, practical shift executiveSummary (3-5 sentences) summarizing key numbers (In-House Guests = Staying List total minus annuals, Potential Total Guests = all on Staying List, full-park booked %, Ex-GST revenue if present), open Staff Communication Log notes & Maintenance Log priorities when present, and which report files were analysed.
7. For attentionItems, highlight real balances owing (Ex-GST), late arrivals, uncleaned/blocked cabins, High-priority Staff Communication Log handover items, High-priority Maintenance Log faults, VIP/accessibility requests, or anomalies explicitly shown in the reports, citing the sourceReport filename.
8. For automations, only propose practical workflow improvements directly supported by patterns visible in the uploaded reports (or return [] if not applicable).
9. SURVEY ANALYSIS & GUEST PRAISES (MANDATORY):
   - Scan all uploaded survey reports (e.g. Surveys_Results_List.pdf or survey exports).
   - Extract "surveyIssues": guest complaints, maintenance issues, cleanliness flags, service issues, or negative feedback that need looking at. Include guestName, site, category, issueDescription, severity (High/Medium/Low), receivedDate, and sourceReport.
   - Extract "surveyPraises": positive feedback, guest commendations, compliments, high ratings, and staff praised. Include guestName, site, rating, praiseComment, staffMentioned, category, receivedDate, and sourceReport.
10. CHECKED IN & CHECKED OUT TRACKING FROM NEW REPORTS (MANDATORY):
   - Reports arrive at 07:00, 12:00, and 16:00 daily and contain updated check-in and check-out movements.
   - Extract "metrics.checkedInCount" = total number of today's arrivals already Checked In / Arrived / On-Site according to the latest report(s) (0 if none checked in yet).
   - Extract "metrics.checkedOutCount" = total number of today's departures already Checked Out / Departed / Vacated according to the latest report(s) (0 if none checked out yet).
   - On each entry in "arrivals", set boolean "checkedIn" = true if the report shows the guest has checked in / arrived / is in-house, or false if still expected / unarrived, and set "status" clearly (e.g. "Checked In" vs "Expected").
   - On each entry in "departures", set boolean "checkedOut" = true if the report shows the guest has checked out / departed / vacated, or false if still scheduled / due out, and set "status" clearly (e.g. "Checked Out" vs "Scheduled").
11. STAFF COMMUNICATION LOG & MAINTENANCE LOG INCLUSION (MANDATORY):
   - Whenever Staff Communication Log spreadsheet/entries or Maintenance Log spreadsheet/entries are present, note open handover communications in "executiveSummary" and "attentionItems", and include active maintenance faults in "tasks" (with area = site/location and relatedRef = source spreadsheet filename).

SAVED DAILY REPORTS (${activeReports.length} file${activeReports.length === 1 ? '' : 's'}):
${combinedReportsText}`;

  const response = await ai.models.generateContent({
    model: BRIEFING_MODEL,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          metrics: {
            type: Type.OBJECT,
            properties: {
              arrivalsCount: { type: Type.NUMBER },
              checkedInCount: { type: Type.NUMBER },
              departuresCount: { type: Type.NUMBER },
              checkedOutCount: { type: Type.NUMBER },
              potentialTotalGuestsCount: { type: Type.NUMBER },
              totalGuestsCount: { type: Type.NUMBER },
              annualGuestsCount: { type: Type.NUMBER },
              annualSitesCount: { type: Type.NUMBER },
              inHouseCount: { type: Type.NUMBER },
              bookedSitesCount: { type: Type.NUMBER },
              totalParkSites: { type: Type.NUMBER },
              enquiriesCount: { type: Type.NUMBER },
              tasksCount: { type: Type.NUMBER },
              highUrgencyCount: { type: Type.NUMBER },
              occupancyLabel: { type: Type.STRING },
              revenueLabel: { type: Type.STRING },
            },
          },
          attentionItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                severity: { type: Type.STRING },
                title: { type: Type.STRING },
                detail: { type: Type.STRING },
                category: { type: Type.STRING },
                sourceReport: { type: Type.STRING },
                receivedDate: { type: Type.STRING },
              },
            },
          },
          arrivals: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                guestName: { type: Type.STRING },
                site: { type: Type.STRING },
                arrivalTime: { type: Type.STRING },
                status: { type: Type.STRING },
                checkedIn: { type: Type.BOOLEAN },
                note: { type: Type.STRING },
              },
            },
          },
          departures: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                guestName: { type: Type.STRING },
                site: { type: Type.STRING },
                departureTime: { type: Type.STRING },
                status: { type: Type.STRING },
                checkedOut: { type: Type.BOOLEAN },
              },
            },
          },
          guests: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                name: { type: Type.STRING },
                site: { type: Type.STRING },
                stayDates: { type: Type.STRING },
                followUpNeeded: { type: Type.BOOLEAN },
                note: { type: Type.STRING },
              },
            },
          },
          enquiries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                contactName: { type: Type.STRING },
                topic: { type: Type.STRING },
                priority: { type: Type.STRING },
                status: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
            },
          },
          tasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                area: { type: Type.STRING },
                urgency: { type: Type.STRING },
                status: { type: Type.STRING },
                relatedRef: { type: Type.STRING },
                receivedDate: { type: Type.STRING },
              },
            },
          },
          automations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                currentBehaviour: { type: Type.STRING },
                proposedBehaviour: { type: Type.STRING },
                supportingRecords: { type: Type.NUMBER },
                requiredModule: { type: Type.STRING },
                evidenceNote: { type: Type.STRING },
              },
            },
          },
          surveyIssues: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                guestName: { type: Type.STRING },
                site: { type: Type.STRING },
                category: { type: Type.STRING },
                issueDescription: { type: Type.STRING },
                severity: { type: Type.STRING },
                receivedDate: { type: Type.STRING },
                sourceReport: { type: Type.STRING },
              },
            },
          },
          surveyPraises: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                guestName: { type: Type.STRING },
                site: { type: Type.STRING },
                rating: { type: Type.STRING },
                praiseComment: { type: Type.STRING },
                staffMentioned: { type: Type.STRING },
                category: { type: Type.STRING },
                receivedDate: { type: Type.STRING },
                sourceReport: { type: Type.STRING },
              },
            },
          },
        },
        required: ['executiveSummary', 'metrics', 'attentionItems', 'arrivals', 'departures', 'guests', 'enquiries', 'tasks', 'surveyIssues', 'surveyPraises'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('AI did not return a structured daily briefing. Please retry.');
  }

  let parsedJson: Record<string, unknown>;
  try {
    parsedJson = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('AI returned malformed JSON for the daily briefing. Please retry.');
  }

  const latestReportDate = activeReports[0]?.reportDate || todayIso;
  const excludedSupersededNames = supersededReports.map((r) => r.fileName);

  const briefing = normalizeBriefingResponse(parsedJson, {
    propertyId: property.id,
    propertyName: property.name,
    briefingDate: latestReportDate,
    generatedBy: actor.actorName,
    sourceReportIds: activeReports.map((r) => r.id),
    sourceReportNames: activeReports.map((r) => r.fileName),
    excludedSupersededReportNames: excludedSupersededNames,
    configuredFullParkSites: propertyMeta.fullParkSiteCount,
    previousBriefing,
    parsedStaying,
    parsedMovements,
    movementMap,
  });

  if (actor.triggerSlot) {
    briefing.triggerSlot = actor.triggerSlot;
  }

  saveDailyBriefing(briefing);

  // Record this real dashboard briefing into the complete daily dashboard report archive (07:00 / 12:00 / 16:00)
  recordDailyDashboardSnapshotFromBriefing(briefing, {
    captureSource: actor.triggerSlot ? 'auto' : 'briefing',
    capturedBy: actor.actorName,
    capturedByUid: actor.actorUid,
    timezone: property.timezone ?? DEFAULT_PROPERTY_TIMEZONE,
  });

  // Record latest briefed report signature & scheduled slot tracking in property meta
  const freshMeta = getPropertyOperationalMeta(property.id);
  freshMeta.lastBriefedReportsSignature = buildReportsSignature(activeReports);
  const scheduleStatus = computeBriefingScheduleStatus(property, freshMeta);
  const effectiveSlot = actor.triggerSlot || scheduleStatus.currentSlotKey;
  if (effectiveSlot) {
    freshMeta.lastAutoRunSlot = effectiveSlot;
  }
  freshMeta.lastAutoRunAt = briefing.generatedAt;
  freshMeta.lastAutoRunSummary = `${
    actor.triggerSlot ? `Scheduled ${actor.triggerSlot.split('@')[1] ?? actor.triggerSlot} update` : 'Briefing updated'
  } from ${activeReports.length} latest report(s).`;
  savePropertyOperationalMeta(freshMeta);

  recordAuditEvent({
    action: 'briefing.generate',
    actorUid: actor.actorUid,
    actorName: actor.actorName,
    propertyId: property.id,
    targetId: `BRIEFING-${property.id}-${briefing.briefingDate}`,
    targetTitle: `Daily Report Briefing (${briefing.briefingDate})`,
    detail: `${
      actor.triggerSlot ? `[Auto-Schedule ${actor.triggerSlot}] ` : ''
    }Generated AI Daily Report Briefing using strictly the latest ${activeReports.length} report(s): ${activeReports
      .map((r) => r.fileName)
      .slice(0, 5)
      .join(', ')}${
      excludedSupersededNames.length > 0
        ? ` · Automatically excluded ${excludedSupersededNames.length} superseded older version(s): ${excludedSupersededNames.slice(0, 4).join(', ')}`
        : ''
    }.`,
  });

  return briefing;
}

/**
 * Invoked by the background Node.js scheduler after the 07:00, 12:00, and 16:00
 * email runs (at 07:15, 12:15, and 16:15 local property time). Runs an automatic
 * briefing update whenever a scheduled +15m slot is due and either no briefing
 * exists for today or new/updated report files have arrived since the last run.
 */
export async function runScheduledPropertyBriefingIfDue(
  property: HbaProperty
): Promise<{ ran: boolean; slotKey: string | null; reason: string }> {
  const meta = getPropertyOperationalMeta(property.id);
  const schedule = computeBriefingScheduleStatus(property, meta);

  if (!schedule.enabled) {
    return { ran: false, slotKey: schedule.currentSlotKey, reason: 'Auto-schedule paused' };
  }
  if (!schedule.currentSlotKey) {
    return { ran: false, slotKey: null, reason: 'Before first scheduled slot today' };
  }
  if (!isGeminiConfigured()) {
    return { ran: false, slotKey: schedule.currentSlotKey, reason: 'AI service not configured' };
  }

  const { latestReports } = await getLatestAiEnabledReportsForPropertyAsync(property.id, 12);
  if (latestReports.length === 0) {
    return { ran: false, slotKey: schedule.currentSlotKey, reason: 'No active reports in directory' };
  }

  const currentSig = buildReportsSignature(latestReports);
  const existingBriefing = getLatestDailyBriefing(property.id);
  const slotAlreadyCompleted = meta.lastAutoRunSlot === schedule.currentSlotKey;
  const reportsChangedSinceLastBriefing = currentSig !== meta.lastBriefedReportsSignature;

  // Run if:
  // (a) No briefing exists yet at all, OR
  // (b) Reports in the directory changed since the last briefing and we are inside/past a scheduled slot, OR
  // (c) This scheduled slot (e.g. 07:15, 12:15, 16:15) has NOT run yet AND existing briefing is from an earlier date/report set
  if (slotAlreadyCompleted && !reportsChangedSinceLastBriefing && existingBriefing) {
    return { ran: false, slotKey: schedule.currentSlotKey, reason: 'Slot already up to date' };
  }

  if (!reportsChangedSinceLastBriefing && existingBriefing) {
    // Mark that the scheduler verified this slot; if new Gmail/Drive reports arrive moments later,
    // reportsChangedSinceLastBriefing becomes true and triggers immediately!
    meta.lastAutoRunSlot = schedule.currentSlotKey;
    meta.lastAutoRunAt = new Date().toISOString();
    meta.lastAutoRunSummary = `Checked at ${
      schedule.currentSlotKey.split('@')[1] ?? schedule.currentSlotKey
    } — saved reports already up to date (${latestReports.length} latest report(s)).`;
    savePropertyOperationalMeta(meta);
    return {
      ran: false,
      slotKey: schedule.currentSlotKey,
      reason: 'Reports unchanged since previous briefing; slot verified',
    };
  }

  const slotTime = schedule.currentSlotKey.split('@')[1] ?? 'Scheduled';
  await executePropertyBriefingGeneration(property, {
    actorUid: 'system-auto-scheduler',
    actorName: `Auto-Briefing (${slotTime})`,
    triggerSlot: schedule.currentSlotKey,
  });

  return {
    ran: true,
    slotKey: schedule.currentSlotKey,
    reason: `Generated scheduled ${slotTime} briefing`,
  };
}

export function updateBriefingScheduleConfig(
  ctx: ResolvedSecurityContext,
  input: {
    enabled?: boolean;
    emailTimes?: string[];
    offsetMinutes?: number;
  }
): BriefingScheduleStatus {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (
    !hasCapability(ctx, 'reports.view') &&
    !hasCapability(ctx, 'dashboard.view') &&
    !hasCapability(ctx, 'settings.view')
  ) {
    throw new BriefingForbiddenError('Permission denied to modify automatic briefing schedule.');
  }

  const meta = getPropertyOperationalMeta(ctx.property.id);
  if (typeof input.enabled === 'boolean') {
    meta.scheduleEnabled = input.enabled;
  }
  if (Array.isArray(input.emailTimes)) {
    const cleaned = Array.from(
      new Set(
        input.emailTimes
          .map((t) => (typeof t === 'string' ? normalizeHHMM(t) : null))
          .filter((t): t is string => Boolean(t))
      )
    ).sort();
    if (cleaned.length === 0) {
      throw new Error('Provide at least one valid HH:MM email delivery time (e.g. 07:00, 12:00, 16:00).');
    }
    meta.emailTimes = cleaned;
  }
  if (typeof input.offsetMinutes === 'number' && Number.isFinite(input.offsetMinutes)) {
    if (input.offsetMinutes < 1 || input.offsetMinutes > 120) {
      throw new Error('Briefing delay offset must be between 1 and 120 minutes.');
    }
    meta.offsetMinutes = Math.round(input.offsetMinutes);
  }

  meta.updatedBy = ctx.identity.name;
  meta.updatedAt = new Date().toISOString();
  savePropertyOperationalMeta(meta);

  const status = computeBriefingScheduleStatus(ctx.property, meta);

  recordAuditEvent({
    action: 'briefing.schedule',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: `SCHEDULE-${ctx.property.id}`,
    targetTitle: `${ctx.property.name} Auto-Briefing Schedule`,
    detail: `Auto-Briefing ${status.enabled ? 'Enabled' : 'Paused'} · Email runs: ${status.emailTimes.join(
      ', '
    )} (+${status.offsetMinutes}m → Briefing at ${status.briefingTimes.join(', ')} ${status.timezone}).`,
  });

  return status;
}

export function updateAttentionItemResolution(
  ctx: ResolvedSecurityContext,
  itemId: string,
  input: {
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    receivedDate?: string;
  }
): { item: DailyBriefingAttentionItem; briefing: DailyReportBriefing } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'today.view') && !hasCapability(ctx, 'dashboard.view')) {
    throw new BriefingForbiddenError('Permission denied: today.view or dashboard.view capability is required.');
  }

  const briefing = getLatestDailyBriefing(ctx.property.id);
  if (!briefing) {
    throw new BriefingNotFoundError('No daily report briefing exists for this property yet.');
  }

  const idx = briefing.attentionItems.findIndex((i) => i.id === itemId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Attention item not found.');
  }

  const current = briefing.attentionItems[idx];
  const nextStatus =
    input.resolutionStatus && VALID_RESOLUTION_STATUSES.has(input.resolutionStatus)
      ? input.resolutionStatus
      : current.resolutionStatus;

  const nextNotes =
    typeof input.resolutionNotes === 'string'
      ? input.resolutionNotes.trim().slice(0, 1200)
      : current.resolutionNotes;

  const nextReceivedDate =
    typeof input.receivedDate === 'string' && input.receivedDate.trim()
      ? normalizeDateString(input.receivedDate, current.receivedDate)
      : current.receivedDate;

  const updatedItem: DailyBriefingAttentionItem = {
    ...current,
    receivedDate: nextReceivedDate,
    resolutionStatus: nextStatus,
    resolutionNotes: nextNotes || undefined,
    updatedBy: ctx.identity.name,
    updatedAt: new Date().toISOString(),
  };

  briefing.attentionItems[idx] = updatedItem;
  briefing.metrics.highUrgencyCount =
    briefing.attentionItems.filter((a) => a.severity === 'High' && a.resolutionStatus !== 'Done').length +
    briefing.tasks.filter((t) => t.urgency === 'High' && t.resolutionStatus !== 'Done').length;

  saveDailyBriefing(briefing);

  recordAuditEvent({
    action: 'attention.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: updatedItem.id,
    targetTitle: updatedItem.title,
    detail: `Marked Attention item as ${updatedItem.resolutionStatus}${updatedItem.resolutionNotes ? ` · Notes: ${updatedItem.resolutionNotes.slice(0, 160)}` : ''}.`,
  });

  return { item: updatedItem, briefing };
}

export function updateArrivalCheckInStatus(
  ctx: ResolvedSecurityContext,
  arrivalId: string,
  input: { checkedIn: boolean }
): { item: DailyBriefingArrivalItem; briefing: DailyReportBriefing } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'today.view') && !hasCapability(ctx, 'dashboard.view')) {
    throw new BriefingForbiddenError('Permission denied: today.view or dashboard.view capability is required.');
  }

  const briefing = getLatestDailyBriefing(ctx.property.id);
  const persistedSnap = !briefing ? getPersistedOperationalSnapshotSync(ctx.property.id) : null;
  if (!briefing && !persistedSnap) {
    throw new BriefingNotFoundError('No daily report briefing exists for this property yet.');
  }

  const arrivalsList = briefing ? briefing.arrivals : persistedSnap!.arrivals;
  const idx = arrivalsList.findIndex((a) => a.id === arrivalId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Arrival record not found.');
  }

  const current = arrivalsList[idx];
  const prevCheckedIn = Boolean(current.checkedIn);
  const nextCheckedIn = Boolean(input.checkedIn);
  const nowIso = new Date().toISOString();

  const updatedItem: DailyBriefingArrivalItem = {
    ...current,
    checkedIn: nextCheckedIn,
    status: nextCheckedIn ? 'Checked In' : 'Expected',
    checkedInAt: nextCheckedIn ? nowIso : undefined,
    checkedInBy: nextCheckedIn ? ctx.identity.name : undefined,
  };

  arrivalsList[idx] = updatedItem;
  const rowCheckedInCount = arrivalsList.filter((a) => a.checkedIn).length;
  const delta = nextCheckedIn === prevCheckedIn ? 0 : nextCheckedIn ? 1 : -1;

  let returnedBriefing: DailyReportBriefing;
  if (briefing) {
    const maxArrivals = Math.max(briefing.metrics.arrivalsCount, briefing.arrivals.length);
    const prevCount = briefing.metrics.checkedInCount ?? rowCheckedInCount;
    briefing.metrics.checkedInCount = Math.min(
      maxArrivals,
      Math.max(rowCheckedInCount, prevCount + delta)
    );
    saveDailyBriefing(briefing);
    returnedBriefing = briefing;
  } else {
    const snap = persistedSnap!;
    const maxArrivals = Math.max(snap.arrivalsCount, snap.arrivals.length);
    snap.checkedInCount = Math.min(
      maxArrivals,
      Math.max(rowCheckedInCount, (snap.checkedInCount ?? rowCheckedInCount) + delta)
    );
    savePersistedOperationalSnapshotSync(snap);
    returnedBriefing = {
      propertyId: snap.propertyId,
      propertyName: snap.propertyName,
      briefingDate: snap.snapshotDate,
      generatedAt: snap.briefingGeneratedAt || snap.restoredAt,
      generatedBy: ctx.identity.name,
      sourceReportIds: [],
      sourceReportNames: snap.sourceReportNames,
      executiveSummary: `Cloud backup restored (${snap.snapshotDate}).`,
      metrics: {
        arrivalsCount: snap.arrivalsCount,
        checkedInCount: snap.checkedInCount,
        departuresCount: snap.departuresCount,
        checkedOutCount: snap.checkedOutCount,
        inHouseCount: snap.guestsCount,
        enquiriesCount: 0,
        tasksCount: 0,
        highUrgencyCount: 0,
      },
      attentionItems: [],
      arrivals: snap.arrivals,
      departures: snap.departures,
      guests: snap.guests,
      enquiries: [],
      tasks: [],
      automations: [],
      surveyIssues: [],
      surveyPraises: [],
    };
  }

  recordAuditEvent({
    action: 'arrival.checkin',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: updatedItem.id,
    targetTitle: `${updatedItem.guestName} (${updatedItem.site})`,
    detail: nextCheckedIn
      ? `Marked arrival Checked In (${updatedItem.guestName} · ${updatedItem.site}).`
      : `Reverted arrival to Expected (${updatedItem.guestName} · ${updatedItem.site}).`,
  });

  return { item: updatedItem, briefing: returnedBriefing };
}

export function updateDepartureCheckOutStatus(
  ctx: ResolvedSecurityContext,
  departureId: string,
  input: { checkedOut: boolean }
): { item: DailyBriefingDepartureItem; briefing: DailyReportBriefing } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'today.view') && !hasCapability(ctx, 'dashboard.view')) {
    throw new BriefingForbiddenError('Permission denied: today.view or dashboard.view capability is required.');
  }

  const briefing = getLatestDailyBriefing(ctx.property.id);
  const persistedSnap = !briefing ? getPersistedOperationalSnapshotSync(ctx.property.id) : null;
  if (!briefing && !persistedSnap) {
    throw new BriefingNotFoundError('No daily report briefing exists for this property yet.');
  }

  const departuresList = briefing ? briefing.departures : persistedSnap!.departures;
  const idx = departuresList.findIndex((d) => d.id === departureId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Departure record not found.');
  }

  const current = departuresList[idx];
  const prevCheckedOut = Boolean(current.checkedOut);
  const nextCheckedOut = Boolean(input.checkedOut);
  const nowIso = new Date().toISOString();

  const updatedItem: DailyBriefingDepartureItem = {
    ...current,
    checkedOut: nextCheckedOut,
    status: nextCheckedOut ? 'Checked Out' : 'Scheduled',
    checkedOutAt: nextCheckedOut ? nowIso : undefined,
    checkedOutBy: nextCheckedOut ? ctx.identity.name : undefined,
  };

  departuresList[idx] = updatedItem;
  const rowCheckedOutCount = departuresList.filter((d) => d.checkedOut).length;
  const delta = nextCheckedOut === prevCheckedOut ? 0 : nextCheckedOut ? 1 : -1;

  let returnedBriefing: DailyReportBriefing;
  if (briefing) {
    const maxDepartures = Math.max(briefing.metrics.departuresCount, briefing.departures.length);
    const prevCount = briefing.metrics.checkedOutCount ?? rowCheckedOutCount;
    briefing.metrics.checkedOutCount = Math.min(
      maxDepartures,
      Math.max(rowCheckedOutCount, prevCount + delta)
    );
    saveDailyBriefing(briefing);
    returnedBriefing = briefing;
  } else {
    const snap = persistedSnap!;
    const maxDepartures = Math.max(snap.departuresCount, snap.departures.length);
    snap.checkedOutCount = Math.min(
      maxDepartures,
      Math.max(rowCheckedOutCount, (snap.checkedOutCount ?? rowCheckedOutCount) + delta)
    );
    savePersistedOperationalSnapshotSync(snap);
    returnedBriefing = {
      propertyId: snap.propertyId,
      propertyName: snap.propertyName,
      briefingDate: snap.snapshotDate,
      generatedAt: snap.briefingGeneratedAt || snap.restoredAt,
      generatedBy: ctx.identity.name,
      sourceReportIds: [],
      sourceReportNames: snap.sourceReportNames,
      executiveSummary: `Cloud backup restored (${snap.snapshotDate}).`,
      metrics: {
        arrivalsCount: snap.arrivalsCount,
        checkedInCount: snap.checkedInCount,
        departuresCount: snap.departuresCount,
        checkedOutCount: snap.checkedOutCount,
        inHouseCount: snap.guestsCount,
        enquiriesCount: 0,
        tasksCount: 0,
        highUrgencyCount: 0,
      },
      attentionItems: [],
      arrivals: snap.arrivals,
      departures: snap.departures,
      guests: snap.guests,
      enquiries: [],
      tasks: [],
      automations: [],
      surveyIssues: [],
      surveyPraises: [],
    };
  }

  recordAuditEvent({
    action: 'departure.checkout',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: updatedItem.id,
    targetTitle: `${updatedItem.guestName} (${updatedItem.site})`,
    detail: nextCheckedOut
      ? `Marked departure Checked Out (${updatedItem.guestName} · ${updatedItem.site}).`
      : `Reverted departure to Scheduled (${updatedItem.guestName} · ${updatedItem.site}).`,
  });

  return { item: updatedItem, briefing: returnedBriefing };
}

export function updateSurveyIssueResolution(
  ctx: ResolvedSecurityContext,
  itemId: string,
  input: {
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    receivedDate?: string;
  }
): { item: SurveyIssueItem; briefing: DailyReportBriefing } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'reports.view') && !hasCapability(ctx, 'dashboard.view')) {
    throw new BriefingForbiddenError('Permission denied: reports.view or dashboard.view capability is required.');
  }

  const briefing = getLatestDailyBriefing(ctx.property.id);
  if (!briefing) {
    throw new BriefingNotFoundError('No daily report briefing exists for this property yet.');
  }

  if (!Array.isArray(briefing.surveyIssues)) {
    briefing.surveyIssues = [];
  }

  const idx = briefing.surveyIssues.findIndex((i) => i.id === itemId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Survey issue item not found.');
  }

  const current = briefing.surveyIssues[idx];
  const nextStatus =
    input.resolutionStatus && VALID_RESOLUTION_STATUSES.has(input.resolutionStatus)
      ? input.resolutionStatus
      : current.resolutionStatus;

  const nextNotes =
    typeof input.resolutionNotes === 'string'
      ? input.resolutionNotes.trim().slice(0, 1200)
      : current.resolutionNotes;

  const nextReceivedDate =
    typeof input.receivedDate === 'string' && input.receivedDate.trim()
      ? normalizeDateString(input.receivedDate, current.receivedDate)
      : current.receivedDate;

  const updatedItem: SurveyIssueItem = {
    ...current,
    receivedDate: nextReceivedDate,
    resolutionStatus: nextStatus,
    resolutionNotes: nextNotes || undefined,
    updatedBy: ctx.identity.name,
    updatedAt: new Date().toISOString(),
  };

  briefing.surveyIssues[idx] = updatedItem;
  saveDailyBriefing(briefing);

  recordAuditEvent({
    action: 'attention.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: updatedItem.id,
    targetTitle: updatedItem.issueDescription.slice(0, 50),
    detail: `Marked Survey Issue as ${updatedItem.resolutionStatus}${updatedItem.resolutionNotes ? ` · Notes: ${updatedItem.resolutionNotes.slice(0, 160)}` : ''}.`,
  });

  return { item: updatedItem, briefing };
}

export function updateTaskItemResolution(
  ctx: ResolvedSecurityContext,
  taskId: string,
  input: {
    resolutionStatus?: OperationalResolutionStatus;
    notes?: string;
    receivedDate?: string;
  }
): { task: DailyBriefingTaskItem; briefing: DailyReportBriefing } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'tasks.view')) {
    throw new BriefingForbiddenError('Permission denied: tasks.view capability is required.');
  }

  const briefing = getLatestDailyBriefing(ctx.property.id);
  if (!briefing) {
    throw new BriefingNotFoundError('No daily report briefing exists for this property yet.');
  }

  const idx = briefing.tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Task not found.');
  }

  const current = briefing.tasks[idx];
  const nextStatus =
    input.resolutionStatus && VALID_RESOLUTION_STATUSES.has(input.resolutionStatus)
      ? input.resolutionStatus
      : current.resolutionStatus;

  const nextNotes =
    typeof input.notes === 'string' ? input.notes.trim().slice(0, 1200) : current.notes;

  const nextReceivedDate =
    typeof input.receivedDate === 'string' && input.receivedDate.trim()
      ? normalizeDateString(input.receivedDate, current.receivedDate)
      : current.receivedDate;

  const updatedTask: DailyBriefingTaskItem = {
    ...current,
    receivedDate: nextReceivedDate,
    resolutionStatus: nextStatus,
    status: nextStatus,
    notes: nextNotes || undefined,
    updatedBy: ctx.identity.name,
    updatedAt: new Date().toISOString(),
  };

  briefing.tasks[idx] = updatedTask;
  briefing.metrics.highUrgencyCount =
    briefing.attentionItems.filter((a) => a.severity === 'High' && a.resolutionStatus !== 'Done').length +
    briefing.tasks.filter((t) => t.urgency === 'High' && t.resolutionStatus !== 'Done').length;

  saveDailyBriefing(briefing);

  recordAuditEvent({
    action: 'task.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: updatedTask.id,
    targetTitle: updatedTask.title,
    detail: `Marked Task as ${updatedTask.resolutionStatus}${updatedTask.notes ? ` · Notes: ${updatedTask.notes.slice(0, 160)}` : ''}.`,
  });

  return { task: updatedTask, briefing };
}

export interface CreateManualAutomationInput {
  title: string;
  currentBehaviour: string;
  proposedBehaviour: string;
  requiredModule?: HbaCapability;
  evidenceNote?: string;
  status?: 'Proposed' | 'Active' | 'Paused';
}

export function addManualAutomation(
  ctx: ResolvedSecurityContext,
  input: CreateManualAutomationInput
): DailyBriefingAutomationItem {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'automations.view')) {
    throw new BriefingForbiddenError('Permission denied: automations.view capability is required to add automations.');
  }

  const title = (input.title ?? '').trim().slice(0, 160);
  const currentBehaviour = (input.currentBehaviour ?? '').trim().slice(0, 400);
  const proposedBehaviour = (input.proposedBehaviour ?? '').trim().slice(0, 500);
  if (!title) throw new Error('Automation title is required.');
  if (!currentBehaviour) throw new Error('Current behaviour description is required.');
  if (!proposedBehaviour) throw new Error('Proposed automation behaviour is required.');

  const requiredModule: HbaCapability =
    input.requiredModule && VALID_AUTOMATION_CAPS.has(input.requiredModule)
      ? input.requiredModule
      : 'automations.view';

  const status: 'Proposed' | 'Active' | 'Paused' =
    input.status === 'Active' || input.status === 'Paused' || input.status === 'Proposed'
      ? input.status
      : 'Proposed';

  const meta = getPropertyOperationalMeta(ctx.property.id);
  const nowIso = new Date().toISOString();
  const id = `AUT-MAN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  const created: DailyBriefingAutomationItem = {
    id,
    title,
    currentBehaviour,
    proposedBehaviour,
    supportingRecords: 1,
    requiredModule,
    evidenceNote:
      (input.evidenceNote ?? '').trim().slice(0, 400) ||
      `Added manually by ${ctx.identity.name} on ${nowIso.slice(0, 10)}`,
    isManual: true,
    status,
    createdBy: ctx.identity.name,
    createdAt: nowIso,
  };

  meta.manualAutomations.unshift(created);
  meta.updatedBy = ctx.identity.name;
  meta.updatedAt = nowIso;
  savePropertyOperationalMeta(meta);

  recordAuditEvent({
    action: 'automation.create',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: created.id,
    targetTitle: created.title,
    detail: `Manually added automation (${created.status}, module: ${created.requiredModule}).`,
  });

  return created;
}

export function deleteManualAutomation(
  ctx: ResolvedSecurityContext,
  automationId: string
): { deletedId: string } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'automations.view')) {
    throw new BriefingForbiddenError('Permission denied: automations.view capability is required.');
  }

  const meta = getPropertyOperationalMeta(ctx.property.id);
  const idx = meta.manualAutomations.findIndex((a) => a.id === automationId);
  if (idx === -1) {
    throw new BriefingNotFoundError('Manual automation not found.');
  }

  const [removed] = meta.manualAutomations.splice(idx, 1);
  meta.updatedBy = ctx.identity.name;
  meta.updatedAt = new Date().toISOString();
  savePropertyOperationalMeta(meta);

  recordAuditEvent({
    action: 'automation.delete',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: removed.id,
    targetTitle: removed.title,
    detail: `Removed manual automation "${removed.title}".`,
  });

  return { deletedId: removed.id };
}

export function setPropertyFullParkSites(
  ctx: ResolvedSecurityContext,
  totalParkSites: number
): { fullParkSiteCount: number; briefing: DailyReportBriefing | null } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (!hasCapability(ctx, 'dashboard.view') && !hasCapability(ctx, 'reports.view') && !hasCapability(ctx, 'settings.view')) {
    throw new BriefingForbiddenError('Permission denied to update full park site capacity.');
  }

  if (!Number.isFinite(totalParkSites) || totalParkSites <= 0 || totalParkSites > 10000) {
    throw new Error('Full park site count must be a positive number between 1 and 10,000.');
  }

  const rounded = Math.round(totalParkSites);
  const meta = getPropertyOperationalMeta(ctx.property.id);
  meta.fullParkSiteCount = rounded;
  meta.updatedBy = ctx.identity.name;
  meta.updatedAt = new Date().toISOString();
  savePropertyOperationalMeta(meta);

  // Immediately recalculate booked % on existing briefing if present
  const existing = getLatestDailyBriefing(ctx.property.id);
  if (existing) {
    const occ = computeFullParkOccupancy(
      existing.metrics.bookedSitesCount,
      rounded,
      rounded,
      existing.metrics.occupancyLabel
    );
    existing.metrics.totalParkSites = rounded;
    existing.metrics.occupancyPercent = occ.occupancyPercent;
    existing.metrics.occupancyLabel = occ.occupancyLabel;
    saveDailyBriefing(existing);
  }

  recordAuditEvent({
    action: 'property.park_sites',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: `PARK-SITES-${ctx.property.id}`,
    targetTitle: `${ctx.property.name} Full Park Site Count`,
    detail: `Set full park site capacity to ${rounded} sites for booked % calculations (includes blocked-out sites).`,
  });

  return { fullParkSiteCount: rounded, briefing: existing };
}

/**
 * Builds the strictly permission-filtered OperationalSummary purely from the live
 * Daily Report Briefing and saved property operational metadata (never synthetic/demo data).
 */
export function buildLiveOperationalSummary(
  property: HbaProperty,
  ctx: ResolvedSecurityContext
): OperationalSummary {
  const briefing = getLatestDailyBriefing(property.id);
  const meta = getPropertyOperationalMeta(property.id);
  const activeReportsCount = countActiveReportsForProperty(property.id);

  const canToday = hasCapability(ctx, 'today.view');
  const canGuests = hasCapability(ctx, 'guests.view');
  const canEnquiries = hasCapability(ctx, 'enquiries.view');
  const canTasks = hasCapability(ctx, 'tasks.view');
  const canReports = hasCapability(ctx, 'reports.view');
  const canAutomations = hasCapability(ctx, 'automations.view');

  const deniedModules: string[] = [];
  if (!canToday) deniedModules.push('Today');
  if (!canGuests) deniedModules.push('Guests');
  if (!canEnquiries) deniedModules.push('Enquiries');
  if (!canTasks) deniedModules.push('Tasks');
  if (!canReports) deniedModules.push('Reports');
  if (!canAutomations) deniedModules.push('Automations');

  const mergedAutomationsMap = new Map<string, DailyBriefingAutomationItem>();
  for (const m of meta.manualAutomations) {
    mergedAutomationsMap.set(m.id, { ...m, isManual: true });
  }
  for (const b of briefing?.automations ?? []) {
    if (!mergedAutomationsMap.has(b.id)) {
      mergedAutomationsMap.set(b.id, b);
    }
  }

  const permittedAutomations = canAutomations
    ? Array.from(mergedAutomationsMap.values()).filter(
        (a) => a.isManual || hasCapability(ctx, a.requiredModule)
      )
    : [];

  const permittedSupportingCount = permittedAutomations.reduce(
    (sum, item) => sum + item.supportingRecords,
    0
  );

  const briefingSchedule = computeBriefingScheduleStatus(property, meta);
  const logsSnapshot = getOperationalLogsSnapshotSync(property.id);
  const canComms = canReports || canToday;
  const canMaintenance = canReports || canToday || canTasks;
  const permittedComms = canComms ? logsSnapshot.staffCommunications : [];
  const permittedMaint = canMaintenance ? logsSnapshot.maintenanceLog : [];
  const commsOpenCount = permittedComms.filter((c) => c.resolutionStatus !== 'Done').length;
  const maintOpenCount = permittedMaint.filter((m) => m.resolutionStatus !== 'Done').length;

  if (!briefing) {
    const standaloneStaying = resolveStayingListForPropertySync(property.id);
    const standaloneMovements = resolveDailyMovementsForPropertySync(property.id);
    const persistedSnap =
      !standaloneStaying && !standaloneMovements
        ? getPersistedOperationalSnapshotSync(property.id)
        : null;
    const usePersisted = Boolean(
      !standaloneStaying &&
        !standaloneMovements &&
        persistedSnap &&
        (persistedSnap.guests.length > 0 ||
          persistedSnap.arrivals.length > 0 ||
          persistedSnap.departures.length > 0)
    );

    const standaloneGuests =
      canGuests && standaloneStaying
        ? mergeStayingListGuestsIntoBriefing(standaloneStaying, [])
        : canGuests && usePersisted && persistedSnap
        ? persistedSnap.guests
        : [];
    const standaloneArrivals =
      canToday && standaloneMovements?.hasArrivalsSource
        ? standaloneMovements.arrivals
        : canToday && usePersisted && persistedSnap
        ? persistedSnap.arrivals
        : [];
    const standaloneDepartures =
      canToday && standaloneMovements?.hasDeparturesSource
        ? standaloneMovements.departures
        : canToday && usePersisted && persistedSnap
        ? persistedSnap.departures
        : [];

    const persistedDate =
      persistedSnap?.stayingListReportDate || persistedSnap?.snapshotDate || null;
    const persistedSource =
      persistedSnap?.stayingListSourceName ||
      persistedSnap?.sourceReportNames[0] ||
      'Saved Stay List';

    const dataSourceLabel =
      activeReportsCount > 0 || standaloneStaying || standaloneMovements
        ? `${activeReportsCount} saved report${activeReportsCount === 1 ? '' : 's'} ready${
            standaloneStaying
              ? ` · Staying List (${standaloneStaying.reportDate})`
              : standaloneMovements
              ? ` · Daily Movements (${standaloneMovements.reportDate})`
              : ''
          } · Auto-Briefing at ${briefingSchedule.briefingTimes.join(', ')}`
        : usePersisted && persistedSnap
        ? `Cloud Backup (${persistedDate}) · ${persistedSource} · Persisted across restarts`
        : `Awaiting emailed reports (${briefingSchedule.emailTimes.join(', ')}) · Auto-Briefing at ${briefingSchedule.briefingTimes.join(', ')}`;

    const canSeeAggregates = canReports || canToday;
    const persistedBookedSites =
      usePersisted && persistedSnap && (persistedSnap.bookedSitesCount ?? 0) > 0
        ? persistedSnap.bookedSitesCount!
        : null;
    const persistedOccPercent =
      persistedBookedSites && meta.fullParkSiteCount && meta.fullParkSiteCount > 0
        ? Math.round((persistedBookedSites / meta.fullParkSiteCount) * 100)
        : null;

    const standaloneSourceNames = Array.from(
      new Set([
        ...(standaloneStaying ? [standaloneStaying.sourceFileName] : []),
        ...(standaloneMovements ? standaloneMovements.sourceReportNames : []),
      ])
    );

    return {
      propertyId: property.id,
      propertyName: property.name,
      isSynthetic: false,
      dataSourceLabel,
      briefingDate:
        standaloneStaying?.reportDate ??
        standaloneMovements?.reportDate ??
        (usePersisted ? persistedDate : null),
      briefingGeneratedAt:
        usePersisted && persistedSnap?.briefingGeneratedAt
          ? persistedSnap.briefingGeneratedAt
          : null,
      briefingSchedule,
      executiveSummary: null,
      sourceReportNames:
        standaloneSourceNames.length > 0
          ? standaloneSourceNames
          : usePersisted && persistedSnap
          ? persistedSnap.sourceReportNames.length > 0
            ? persistedSnap.sourceReportNames
            : [persistedSource]
          : [],
      activeReportsCount,
      occupancyLabel:
        canSeeAggregates && usePersisted && persistedSnap?.occupancyLabel
          ? persistedSnap.occupancyLabel
          : null,
      occupancyPercent: canSeeAggregates ? persistedOccPercent : null,
      bookedSitesCount: canSeeAggregates ? persistedBookedSites : null,
      totalParkSites: meta.fullParkSiteCount,
      configuredFullParkSites: meta.fullParkSiteCount,
      revenueLabel: null,
      financialTaxBasis: 'Ex-GST',
      arrivalsCount:
        canToday || canReports
          ? standaloneMovements?.hasArrivalsSource
            ? standaloneMovements.arrivals.length
            : usePersisted && persistedSnap
            ? persistedSnap.arrivalsCount
            : 0
          : 0,
      checkedInCount:
        canToday || canReports
          ? standaloneMovements?.hasArrivalsSource
            ? standaloneMovements.checkedInCount
            : usePersisted && persistedSnap
            ? persistedSnap.checkedInCount
            : 0
          : 0,
      departuresCount:
        canToday || canReports
          ? standaloneMovements?.hasDeparturesSource
            ? standaloneMovements.departures.length
            : usePersisted && persistedSnap
            ? persistedSnap.departuresCount
            : 0
          : 0,
      checkedOutCount:
        canToday || canReports
          ? standaloneMovements?.hasDeparturesSource
            ? standaloneMovements.checkedOutCount
            : usePersisted && persistedSnap
            ? persistedSnap.checkedOutCount
            : 0
          : 0,
      potentialTotalGuestsCount:
        canGuests || canReports
          ? standaloneStaying?.potentialTotalGuestsCount ??
            (usePersisted && persistedSnap ? persistedSnap.potentialTotalGuestsCount : 0)
          : 0,
      totalGuestsCount:
        canGuests || canReports
          ? standaloneStaying?.potentialTotalGuestsCount ??
            (usePersisted && persistedSnap ? persistedSnap.potentialTotalGuestsCount : 0)
          : 0,
      annualGuestsCount:
        canGuests || canReports
          ? standaloneStaying?.annualGuestsCount ??
            (usePersisted && persistedSnap ? persistedSnap.annualGuestsCount : 0)
          : 0,
      annualSitesCount:
        canGuests || canReports
          ? standaloneStaying?.annualPhysicalSitesCount ??
            (usePersisted && persistedSnap ? persistedSnap.annualSitesCount : 0)
          : 0,
      guestsCount:
        canGuests || canReports
          ? standaloneStaying?.inHouseGuestsCount ??
            (usePersisted && persistedSnap ? persistedSnap.guestsCount : 0)
          : 0,
      stayingListBookingsCount:
        canGuests || canReports
          ? standaloneStaying?.stayingListBookingsCount ??
            (usePersisted && persistedSnap ? persistedSnap.stayingListBookingsCount : 0)
          : 0,
      annualBookingsCount:
        canGuests || canReports
          ? standaloneStaying?.annualBookingsCount ??
            (usePersisted && persistedSnap ? persistedSnap.annualBookingsCount : 0)
          : 0,
      inHouseBookingsCount:
        canGuests || canReports
          ? standaloneStaying?.inHouseBookingsCount ??
            (usePersisted && persistedSnap ? persistedSnap.inHouseBookingsCount : 0)
          : 0,
      onsitePotentialGuestsCount:
        canGuests || canReports ? standaloneStaying?.onsitePotentialGuestsCount ?? 0 : undefined,
      onsiteBookingsCount:
        canGuests || canReports ? standaloneStaying?.onsiteBookingsCount ?? 0 : undefined,
      poweredUnpoweredGuestsCount:
        canGuests || canReports ? standaloneStaying?.poweredUnpoweredGuestsCount ?? 0 : undefined,
      poweredUnpoweredBookingsCount:
        canGuests || canReports ? standaloneStaying?.poweredUnpoweredBookingsCount ?? 0 : undefined,
      annualPhysicalSiteGuestsCount:
        canGuests || canReports ? standaloneStaying?.annualPhysicalSiteGuestsCount ?? 0 : undefined,
      annualPhysicalSitesCount:
        canGuests || canReports ? standaloneStaying?.annualPhysicalSitesCount ?? 0 : undefined,
      waitlistGuestsExcludedCount:
        canGuests || canReports ? standaloneStaying?.waitlistGuestsExcludedCount ?? 0 : undefined,
      waitlistBookingsExcludedCount:
        canGuests || canReports ? standaloneStaying?.waitlistBookingsExcludedCount ?? 0 : undefined,
      stayingListSourceName:
        canGuests || canReports
          ? standaloneStaying?.sourceFileName ?? (usePersisted ? persistedSource : null)
          : null,
      stayingListReportDate:
        canGuests || canReports
          ? standaloneStaying?.reportDate ?? (usePersisted ? persistedDate : null)
          : null,
      stayingListContactReferenceName:
        canGuests || canReports ? standaloneStaying?.contactReferenceSourceName ?? null : null,
      stayingListContactMatchedCount:
        canGuests || canReports ? standaloneStaying?.contactCrossRefMatchedCount : undefined,
      stayingListGroupBookingsCount:
        canGuests || canReports ? standaloneStaying?.groupBookingsCount : undefined,
      stayingListUsingFallback:
        canGuests || canReports ? standaloneStaying?.usingFallbackBookingsStayingList : undefined,
      enquiriesCount: 0,
      tasksCount: 0,
      highUrgencyCount: 0,
      staffCommsCount: permittedComms.length,
      staffCommsOpenCount: commsOpenCount,
      maintenanceLogCount: permittedMaint.length,
      maintenanceOpenCount: maintOpenCount,
      automationRecommendationsCount: canAutomations ? permittedAutomations.length : 0,
      automationSupportingRecordsCount: canAutomations ? permittedSupportingCount : 0,
      attentionItems: [],
      arrivals: standaloneArrivals,
      departures: standaloneDepartures,
      guests: standaloneGuests,
      enquiries: [],
      tasks: [],
      automations: permittedAutomations,
      surveyIssues: [],
      surveyPraises: [],
      staffCommunications: permittedComms,
      maintenanceLog: permittedMaint,
      staffCommsSharePointUrl: canComms ? logsSnapshot.staffCommsSharePointUrl : undefined,
      maintenanceSharePointUrl: canMaintenance ? logsSnapshot.maintenanceSharePointUrl : undefined,
      deniedModules,
    };
  }

  const canSeeAggregates = canReports || canToday;

  return {
    propertyId: property.id,
    propertyName: property.name,
    isSynthetic: false,
    dataSourceLabel: `Live Daily Briefing (${briefing.briefingDate}) · ${briefing.sourceReportNames.length} report${
      briefing.sourceReportNames.length === 1 ? '' : 's'
    } · Auto-updates ${briefingSchedule.briefingTimes.join(', ')}`,
    briefingDate: briefing.briefingDate,
    briefingGeneratedAt: briefing.generatedAt,
    briefingSchedule,
    executiveSummary: briefing.executiveSummary,
    sourceReportNames: briefing.sourceReportNames,
    excludedSupersededReportNames: briefing.excludedSupersededReportNames ?? [],
    activeReportsCount,
    occupancyLabel: canSeeAggregates ? briefing.metrics.occupancyLabel ?? null : null,
    occupancyPercent: canSeeAggregates ? briefing.metrics.occupancyPercent ?? null : null,
    bookedSitesCount: canSeeAggregates ? briefing.metrics.bookedSitesCount ?? null : null,
    totalParkSites: canSeeAggregates
      ? briefing.metrics.totalParkSites ?? meta.fullParkSiteCount
      : null,
    configuredFullParkSites: meta.fullParkSiteCount,
    revenueLabel: canReports ? briefing.metrics.revenueLabel ?? null : null,
    financialTaxBasis: 'Ex-GST',
    arrivalsCount: canToday || canReports ? briefing.metrics.arrivalsCount : 0,
    checkedInCount: canToday || canReports ? briefing.metrics.checkedInCount ?? 0 : 0,
    departuresCount: canToday || canReports ? briefing.metrics.departuresCount : 0,
    checkedOutCount: canToday || canReports ? briefing.metrics.checkedOutCount ?? 0 : 0,
    potentialTotalGuestsCount:
      canGuests || canReports
        ? briefing.metrics.potentialTotalGuestsCount ?? briefing.metrics.totalGuestsCount
        : undefined,
    totalGuestsCount:
      canGuests || canReports
        ? briefing.metrics.potentialTotalGuestsCount ?? briefing.metrics.totalGuestsCount
        : undefined,
    annualGuestsCount:
      canGuests || canReports ? briefing.metrics.annualGuestsCount : undefined,
    annualSitesCount: canGuests || canReports ? briefing.metrics.annualSitesCount : undefined,
    guestsCount: canGuests || canReports ? briefing.metrics.inHouseCount : 0,
    stayingListBookingsCount:
      canGuests || canReports ? briefing.metrics.stayingListBookingsCount : undefined,
    annualBookingsCount:
      canGuests || canReports ? briefing.metrics.annualBookingsCount : undefined,
    inHouseBookingsCount:
      canGuests || canReports ? briefing.metrics.inHouseBookingsCount : undefined,
    onsitePotentialGuestsCount:
      canGuests || canReports ? briefing.metrics.onsitePotentialGuestsCount : undefined,
    onsiteBookingsCount:
      canGuests || canReports ? briefing.metrics.onsiteBookingsCount : undefined,
    poweredUnpoweredGuestsCount:
      canGuests || canReports ? briefing.metrics.poweredUnpoweredGuestsCount : undefined,
    poweredUnpoweredBookingsCount:
      canGuests || canReports ? briefing.metrics.poweredUnpoweredBookingsCount : undefined,
    annualPhysicalSiteGuestsCount:
      canGuests || canReports ? briefing.metrics.annualPhysicalSiteGuestsCount : undefined,
    annualPhysicalSitesCount:
      canGuests || canReports ? briefing.metrics.annualPhysicalSitesCount : undefined,
    waitlistGuestsExcludedCount:
      canGuests || canReports ? briefing.metrics.waitlistGuestsExcludedCount : undefined,
    waitlistBookingsExcludedCount:
      canGuests || canReports ? briefing.metrics.waitlistBookingsExcludedCount : undefined,
    stayingListSourceName:
      canGuests || canReports ? briefing.metrics.stayingListSourceName ?? null : null,
    stayingListReportDate:
      canGuests || canReports ? briefing.metrics.stayingListReportDate ?? null : null,
    stayingListContactReferenceName:
      canGuests || canReports ? briefing.metrics.stayingListContactReferenceName ?? null : null,
    stayingListContactMatchedCount:
      canGuests || canReports ? briefing.metrics.stayingListContactMatchedCount : undefined,
    stayingListGroupBookingsCount:
      canGuests || canReports ? briefing.metrics.stayingListGroupBookingsCount : undefined,
    stayingListUsingFallback:
      canGuests || canReports ? briefing.metrics.stayingListUsingFallback : undefined,
    enquiriesCount: canEnquiries || canReports ? briefing.metrics.enquiriesCount : 0,
    tasksCount: canTasks || canReports ? briefing.metrics.tasksCount : 0,
    highUrgencyCount: canSeeAggregates || canTasks ? briefing.metrics.highUrgencyCount : 0,
    staffCommsCount: permittedComms.length,
    staffCommsOpenCount: commsOpenCount,
    maintenanceLogCount: permittedMaint.length,
    maintenanceOpenCount: maintOpenCount,
    automationRecommendationsCount: canAutomations ? permittedAutomations.length : 0,
    automationSupportingRecordsCount: canAutomations ? permittedSupportingCount : 0,
    attentionItems: canSeeAggregates || canTasks ? briefing.attentionItems : [],
    arrivals: canToday ? briefing.arrivals : [],
    departures: canToday ? briefing.departures : [],
    guests: canGuests ? briefing.guests : [],
    enquiries: canEnquiries ? briefing.enquiries : [],
    tasks: canTasks ? briefing.tasks : [],
    automations: permittedAutomations,
    surveyIssues: canReports || canToday ? briefing.surveyIssues ?? [] : [],
    surveyPraises: canReports || canToday ? briefing.surveyPraises ?? [] : [],
    staffCommunications: permittedComms,
    maintenanceLog: permittedMaint,
    staffCommsSharePointUrl: canComms ? logsSnapshot.staffCommsSharePointUrl : undefined,
    maintenanceSharePointUrl: canMaintenance ? logsSnapshot.maintenanceSharePointUrl : undefined,
    deniedModules,
  };
}

// =============================================================================
// Complete Daily Dashboard Snapshot Reports (07:00, 12:00 & 16:00 Archive)
// =============================================================================

function resolveDashboardReportsFilePath(propertyId: PropertyId): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.resolve(BRIEFINGS_DIR, `${safeProp}-dashboard-reports.json`);
  if (!filePath.startsWith(BRIEFINGS_DIR + path.sep)) {
    throw new Error('Invalid property dashboard reports path.');
  }
  return filePath;
}

export function parseRevenueExGstFromLabel(label?: string | null): number | null {
  if (!label || typeof label !== 'string') return null;
  const match = label.match(/-?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/);
  if (!match) return null;
  const numeric = Number(`${match[1].replace(/,/g, '')}${match[2] ? `.${match[2]}` : ''}`);
  if (!Number.isFinite(numeric)) return null;
  return label.trim().startsWith('-') ? -numeric : numeric;
}

export function formatDashboardSlotLabel(
  slot: DashboardSnapshotSlotKey
): '07:00 Morning' | '12:00 Midday' | '16:00 Afternoon' {
  if (slot === '07:00') return '07:00 Morning';
  if (slot === '12:00') return '12:00 Midday';
  return '16:00 Afternoon';
}

export function inferDashboardSlotKey(
  triggerSlot?: string | null,
  localHHMM?: string
): DashboardSnapshotSlotKey {
  const candidateTime =
    (typeof triggerSlot === 'string' && triggerSlot.includes('@')
      ? triggerSlot.split('@')[1]
      : triggerSlot) ||
    localHHMM ||
    '07:00';
  const m = candidateTime.match(/(\d{1,2}):(\d{2})/);
  if (m) {
    const minutes = Number.parseInt(m[1], 10) * 60 + Number.parseInt(m[2], 10);
    if (minutes < 11 * 60 + 45) return '07:00';
    if (minutes < 15 * 60 + 45) return '12:00';
    return '16:00';
  }
  return '07:00';
}

function getLatestSlotInReport(report: DailyDashboardReport): DashboardSnapshotSlotKey {
  if (report.slot1600) return '16:00';
  if (report.slot1200) return '12:00';
  return '07:00';
}

function readDashboardReportsDisk(propertyId: PropertyId): DailyDashboardReport[] {
  try {
    const filePath = resolveDashboardReportsFilePath(propertyId);
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DailyDashboardReport =>
        Boolean(item && typeof item === 'object' && typeof (item as DailyDashboardReport).reportDate === 'string')
    );
  } catch {
    return [];
  }
}

function writeDashboardReportsDisk(
  propertyId: PropertyId,
  reports: DailyDashboardReport[]
): void {
  try {
    fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
    const filePath = resolveDashboardReportsFilePath(propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    const sorted = [...reports].sort((a, b) => b.reportDate.localeCompare(a.reportDate));
    fs.writeFileSync(tmp, JSON.stringify(sorted, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error(
      '[DailyBriefingStore] Failed to persist daily dashboard reports:',
      err instanceof Error ? err.message : err
    );
  }
}

export function buildSlotSnapshotFromBriefing(
  briefing: DailyReportBriefing,
  meta: PropertyOperationalMeta,
  options?: {
    slotOverride?: DashboardSnapshotSlotKey;
    captureSource?: 'auto' | 'manual' | 'briefing';
    capturedBy?: string;
    capturedAt?: Date;
    timezone?: string;
  }
): DashboardSlotSnapshot {
  const tz = options?.timezone || meta.timezone || DEFAULT_PROPERTY_TIMEZONE;
  const capturedDate =
    options?.capturedAt ??
    (briefing.generatedAt && !Number.isNaN(Date.parse(briefing.generatedAt))
      ? new Date(briefing.generatedAt)
      : new Date());
  const { localDateIso, localHHMM } = getPropertyLocalDateAndTime(tz, capturedDate);
  const slot =
    options?.slotOverride ?? inferDashboardSlotKey(briefing.triggerSlot ?? null, localHHMM);

  const logsSnapshot = getOperationalLogsSnapshotSync(briefing.propertyId);
  const staffCommsOpenCount = logsSnapshot.staffCommunications.filter(
    (c) => c.resolutionStatus !== 'Done'
  ).length;
  const maintenanceOpenCount = logsSnapshot.maintenanceLog.filter(
    (m) => m.resolutionStatus !== 'Done'
  ).length;

  const totalParkSites =
    typeof briefing.metrics.totalParkSites === 'number' && briefing.metrics.totalParkSites > 0
      ? briefing.metrics.totalParkSites
      : meta.fullParkSiteCount;
  const annualSitesCount =
    briefing.metrics.annualPhysicalSitesCount ?? briefing.metrics.annualSitesCount ?? 0;
  const totalShortStaySites =
    typeof totalParkSites === 'number' && totalParkSites > 0
      ? Math.max(0, totalParkSites - annualSitesCount)
      : 0;
  const shortStayBooked = briefing.metrics.poweredUnpoweredBookingsCount ?? 0;
  const shortStayOccupancyPercent =
    totalShortStaySites > 0
      ? Math.round((shortStayBooked / totalShortStaySites) * 1000) / 10
      : null;

  const bookedSitesCount =
    typeof briefing.metrics.bookedSitesCount === 'number'
      ? briefing.metrics.bookedSitesCount
      : null;
  const fullParkOccupancyPercent =
    typeof briefing.metrics.occupancyPercent === 'number'
      ? Math.round(briefing.metrics.occupancyPercent * 10) / 10
      : bookedSitesCount !== null && totalParkSites && totalParkSites > 0
      ? Math.round((bookedSitesCount / totalParkSites) * 1000) / 10
      : null;

  const revenueLabel = (briefing.metrics.revenueLabel ?? '').trim();
  const revenueExGst = parseRevenueExGstFromLabel(revenueLabel);
  const attentionOpenCount = (briefing.attentionItems ?? []).filter(
    (a) => a.resolutionStatus !== 'Done'
  ).length;
  const tasksOpenCount = (briefing.tasks ?? []).filter(
    (t) => t.resolutionStatus !== 'Done'
  ).length;

  return {
    slot,
    slotLabel: formatDashboardSlotLabel(slot),
    capturedAt: capturedDate.toISOString(),
    capturedDateLocal: localDateIso,
    capturedTimeLocal: localHHMM,
    capturedBy: (options?.capturedBy || briefing.generatedBy || 'HBA Hub').slice(0, 120),
    captureSource: options?.captureSource ?? (briefing.triggerSlot ? 'auto' : 'briefing'),
    briefingGeneratedAt: (briefing.generatedAt ?? capturedDate.toISOString()).slice(0, 40),
    shortStayBooked,
    totalShortStaySites,
    shortStayOccupancyPercent,
    bookedSitesCount,
    totalParkSites: totalParkSites ?? null,
    fullParkOccupancyPercent,
    annualSitesCount,
    annualGuestsCount: briefing.metrics.annualGuestsCount ?? 0,
    inHouseGuests: briefing.metrics.inHouseCount ?? 0,
    inHouseBookingsCount: briefing.metrics.inHouseBookingsCount ?? 0,
    potentialTotalGuests:
      briefing.metrics.potentialTotalGuestsCount ?? briefing.metrics.totalGuestsCount ?? 0,
    stayingListBookingsCount: briefing.metrics.stayingListBookingsCount ?? 0,
    arrivalsCount: briefing.metrics.arrivalsCount ?? 0,
    checkedInCount: briefing.metrics.checkedInCount ?? 0,
    departuresCount: briefing.metrics.departuresCount ?? 0,
    checkedOutCount: briefing.metrics.checkedOutCount ?? 0,
    revenueLabel: revenueLabel.slice(0, 120),
    revenueExGst,
    attentionOpenCount,
    tasksOpenCount,
    highUrgencyCount: briefing.metrics.highUrgencyCount ?? 0,
    staffCommsOpenCount,
    maintenanceOpenCount,
    activeReportsCount: countActiveReportsForProperty(briefing.propertyId),
    sourceReportNames: (briefing.sourceReportNames ?? []).slice(0, 30).map((s) => s.slice(0, 160)),
    executiveSummary: (briefing.executiveSummary ?? '').slice(0, 3000),
  };
}

export function recordDailyDashboardSnapshotFromBriefing(
  briefing: DailyReportBriefing,
  options?: {
    slotOverride?: DashboardSnapshotSlotKey;
    reportDateOverride?: string;
    captureSource?: 'auto' | 'manual' | 'briefing';
    capturedBy?: string;
    capturedByUid?: string;
    capturedAt?: Date;
    timezone?: string;
  }
): DailyDashboardReport {
  const meta = getPropertyOperationalMeta(briefing.propertyId);
  const tz = options?.timezone || meta.timezone || DEFAULT_PROPERTY_TIMEZONE;
  const snapshot = buildSlotSnapshotFromBriefing(briefing, meta, {
    slotOverride: options?.slotOverride,
    captureSource: options?.captureSource,
    capturedBy: options?.capturedBy,
    capturedAt: options?.capturedAt,
    timezone: tz,
  });

  const reportDate =
    (options?.reportDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(options.reportDateOverride)
      ? options.reportDateOverride
      : /^\d{4}-\d{2}-\d{2}$/.test(briefing.briefingDate)
      ? briefing.briefingDate
      : snapshot.capturedDateLocal);

  const reports = readDashboardReportsDisk(briefing.propertyId);
  const existingIdx = reports.findIndex((r) => r.reportDate === reportDate);
  const nowIso = new Date().toISOString();
  const safeUid = (options?.capturedByUid || 'system').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'system';
  const safeName = (options?.capturedBy || briefing.generatedBy || 'HBA Hub').slice(0, 120);

  const base: DailyDashboardReport =
    existingIdx >= 0
      ? { ...reports[existingIdx] }
      : {
          id: `${briefing.propertyId}_${reportDate}`,
          propertyId: briefing.propertyId,
          propertyName: briefing.propertyName,
          reportDate,
          timezone: tz,
          latestSlot: snapshot.slot,
          updatedByUid: safeUid,
          updatedByName: safeName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

  if (snapshot.slot === '07:00') {
    base.slot0700 = snapshot;
  } else if (snapshot.slot === '12:00') {
    base.slot1200 = snapshot;
  } else {
    base.slot1600 = snapshot;
  }

  base.latestSlot = getLatestSlotInReport(base);
  base.updatedByUid = safeUid;
  base.updatedByName = safeName;
  base.updatedAt = nowIso;

  if (existingIdx >= 0) {
    reports[existingIdx] = base;
  } else {
    reports.unshift(base);
  }

  writeDashboardReportsDisk(briefing.propertyId, reports);
  return base;
}

export function listDailyDashboardReportsForProperty(
  property: Pick<HbaProperty, 'id' | 'name' | 'timezone'>
): DailyDashboardReport[] {
  let reports = readDashboardReportsDisk(property.id);
  const latestBriefing = getLatestDailyBriefing(property.id);

  // Ensure the latest live briefing is always represented in its corresponding date & slot
  if (latestBriefing) {
    const meta = getPropertyOperationalMeta(property.id);
    const tz = property.timezone || meta.timezone || DEFAULT_PROPERTY_TIMEZONE;
    const genDate =
      latestBriefing.generatedAt && !Number.isNaN(Date.parse(latestBriefing.generatedAt))
        ? new Date(latestBriefing.generatedAt)
        : new Date();
    const { localDateIso, localHHMM } = getPropertyLocalDateAndTime(tz, genDate);
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(latestBriefing.briefingDate)
      ? latestBriefing.briefingDate
      : localDateIso;
    const inferredSlot = inferDashboardSlotKey(latestBriefing.triggerSlot ?? null, localHHMM);

    const dayDoc = reports.find((r) => r.reportDate === targetDate);
    const existingSlot =
      inferredSlot === '07:00'
        ? dayDoc?.slot0700
        : inferredSlot === '12:00'
        ? dayDoc?.slot1200
        : dayDoc?.slot1600;

    const shouldBackfill =
      !existingSlot ||
      (existingSlot.captureSource !== 'manual' &&
        latestBriefing.generatedAt > existingSlot.briefingGeneratedAt);

    if (shouldBackfill) {
      recordDailyDashboardSnapshotFromBriefing(latestBriefing, {
        slotOverride: inferredSlot,
        reportDateOverride: targetDate,
        captureSource: latestBriefing.triggerSlot ? 'auto' : 'briefing',
        capturedBy: latestBriefing.generatedBy,
        capturedByUid: 'system-briefing-sync',
        capturedAt: genDate,
        timezone: tz,
      });
      reports = readDashboardReportsDisk(property.id);
    }
  }

  return reports.sort((a, b) => b.reportDate.localeCompare(a.reportDate));
}

export function captureDailyDashboardSnapshot(
  ctx: ResolvedSecurityContext,
  options?: {
    slot?: DashboardSnapshotSlotKey;
    reportDate?: string;
  }
): {
  report: DailyDashboardReport;
  capturedSlot: DashboardSnapshotSlotKey;
  reports: DailyDashboardReport[];
} {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Access denied.');
  }
  if (!hasCapability(ctx, 'dashboard.view')) {
    throw new BriefingForbiddenError('Permission denied: dashboard.view capability is required.');
  }

  const property = ctx.property;
  const briefing = getLatestDailyBriefing(property.id);
  if (!briefing) {
    throw new BriefingNotFoundError(
      'No live Daily Report Briefing is loaded yet. Run Update or Rebuild AI Briefing on the Dashboard first.'
    );
  }

  const tz = property.timezone || DEFAULT_PROPERTY_TIMEZONE;
  const now = new Date();
  const { localDateIso, localHHMM } = getPropertyLocalDateAndTime(tz, now);
  const slot = options?.slot ?? inferDashboardSlotKey(null, localHHMM);
  const targetDate =
    options?.reportDate && /^\d{4}-\d{2}-\d{2}$/.test(options.reportDate)
      ? options.reportDate
      : /^\d{4}-\d{2}-\d{2}$/.test(briefing.briefingDate)
      ? briefing.briefingDate
      : localDateIso;

  const report = recordDailyDashboardSnapshotFromBriefing(briefing, {
    slotOverride: slot,
    reportDateOverride: targetDate,
    captureSource: 'manual',
    capturedBy: ctx.identity.name,
    capturedByUid: ctx.identity.uid || ctx.identity.id,
    capturedAt: now,
    timezone: tz,
  });

  const reports = readDashboardReportsDisk(property.id).sort((a, b) =>
    b.reportDate.localeCompare(a.reportDate)
  );
  return { report, capturedSlot: slot, reports };
}
