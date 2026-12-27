import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  DailyBriefingArrivalItem,
  DailyBriefingDepartureItem,
  OperationalSummary,
  StayingGuestRecord,
  StayingSiteGroup,
} from '../types/hba';

const COLLECTION_NAME = 'operationalSnapshots';
const SUPPORTED_PROPERTY_IDS = new Set(['BSCP', 'DEMO-RMS']);

const MAX_GUESTS = 400;
const MAX_ARRIVALS = 150;
const MAX_DEPARTURES = 150;
const MAX_SOURCE_REPORTS = 30;

export interface OperationalStaysSnapshotRecord {
  id: 'BSCP' | 'DEMO-RMS';
  propertyId: 'BSCP' | 'DEMO-RMS';
  propertyName: string;
  snapshotDate: string;
  briefingGeneratedAt: string;
  stayingListSourceName: string;
  stayingListReportDate: string;
  sourceReportNames: string[];
  occupancyLabel: string;
  bookedSitesCount: number;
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
  contentSignature: string;
  updatedByUid: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

const lastSavedSignatureByProperty = new Map<string, string>();
const knownExistsByProperty = new Set<string>();

function trimStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function clampInt(value: unknown, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
  return Math.max(min, Math.min(max, n));
}

function normalizeDateYmd(value: unknown, fallback?: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (fallback && /^\d{4}-\d{2}-\d{2}$/.test(fallback)) return fallback;
  return new Date().toISOString().slice(0, 10);
}

function normalizeOptionalDateYmd(value: unknown): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function toIsoString(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function isSupportedPropertyId(propertyId: string): propertyId is 'BSCP' | 'DEMO-RMS' {
  return SUPPORTED_PROPERTY_IDS.has(propertyId);
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function normalizeSiteGroup(value: unknown): StayingSiteGroup | undefined {
  if (
    value === 'powered_unpowered' ||
    value === 'annual' ||
    value === 'other_onsite' ||
    value === 'waitlist'
  ) {
    return value;
  }
  return undefined;
}

export function sanitizeGuestRecord(raw: StayingGuestRecord, index: number): StayingGuestRecord {
  const id = trimStr(raw.id, 120) || `stay-${index + 1}`;
  const clean: StayingGuestRecord = {
    id,
    name: trimStr(raw.name, 160) || 'Guest',
    site: trimStr(raw.site, 120),
    stayDates: trimStr(raw.stayDates, 80),
    followUpNeeded: Boolean(raw.followUpNeeded),
    note: trimStr(raw.note, 240),
  };

  const bookingRef = trimStr(raw.bookingRef, 64);
  if (bookingRef) clean.bookingRef = bookingRef;

  const category = trimStr(raw.category, 80);
  if (category) clean.category = category;

  const siteGroup = normalizeSiteGroup(raw.siteGroup);
  if (siteGroup) clean.siteGroup = siteGroup;

  if (typeof raw.guestsCount === 'number' && Number.isFinite(raw.guestsCount)) {
    clean.guestsCount = clampInt(raw.guestsCount, 0, 50);
  }
  if (typeof raw.adults === 'number' && Number.isFinite(raw.adults)) {
    clean.adults = clampInt(raw.adults, 0, 50);
  }
  if (typeof raw.children === 'number' && Number.isFinite(raw.children)) {
    clean.children = clampInt(raw.children, 0, 50);
  }
  if (typeof raw.infants === 'number' && Number.isFinite(raw.infants)) {
    clean.infants = clampInt(raw.infants, 0, 50);
  }
  if (typeof raw.pets === 'number' && Number.isFinite(raw.pets)) {
    clean.pets = clampInt(raw.pets, 0, 20);
  }

  const paxBreakdown = trimStr(raw.paxBreakdown, 60);
  if (paxBreakdown) clean.paxBreakdown = paxBreakdown;

  const mobilePhone = trimStr(raw.mobilePhone, 48);
  if (mobilePhone) clean.mobilePhone = mobilePhone;

  const phone = trimStr(raw.phone, 48);
  if (phone) clean.phone = phone;

  const email = trimStr(raw.email, 120);
  if (email) clean.email = email;

  const carRego = trimStr(raw.carRego, 40);
  if (carRego) clean.carRego = carRego;

  if (typeof raw.isAnnual === 'boolean') clean.isAnnual = raw.isAnnual;
  if (typeof raw.isWaitlist === 'boolean') clean.isWaitlist = raw.isWaitlist;

  const groupName = trimStr(raw.groupName, 120);
  if (groupName) clean.groupName = groupName;

  return clean;
}

export function sanitizeArrivalRecord(
  raw: DailyBriefingArrivalItem,
  index: number
): DailyBriefingArrivalItem {
  const clean: DailyBriefingArrivalItem = {
    id: trimStr(raw.id, 120) || `arr-${index + 1}`,
    guestName: trimStr(raw.guestName, 160) || 'Arriving Guest',
    site: trimStr(raw.site, 120),
    arrivalTime: trimStr(raw.arrivalTime, 40),
    status: trimStr(raw.status, 60),
    note: trimStr(raw.note, 240),
    checkedIn: Boolean(raw.checkedIn),
  };
  const checkedInAt = trimStr(raw.checkedInAt, 40);
  if (checkedInAt) clean.checkedInAt = checkedInAt;
  const checkedInBy = trimStr(raw.checkedInBy, 120);
  if (checkedInBy) clean.checkedInBy = checkedInBy;
  return clean;
}

export function sanitizeDepartureRecord(
  raw: DailyBriefingDepartureItem,
  index: number
): DailyBriefingDepartureItem {
  const clean: DailyBriefingDepartureItem = {
    id: trimStr(raw.id, 120) || `dep-${index + 1}`,
    guestName: trimStr(raw.guestName, 160) || 'Departing Guest',
    site: trimStr(raw.site, 120),
    departureTime: trimStr(raw.departureTime, 40),
    status: trimStr(raw.status, 60),
    checkedOut: Boolean(raw.checkedOut),
  };
  const checkedOutAt = trimStr(raw.checkedOutAt, 40);
  if (checkedOutAt) clean.checkedOutAt = checkedOutAt;
  const checkedOutBy = trimStr(raw.checkedOutBy, 120);
  if (checkedOutBy) clean.checkedOutBy = checkedOutBy;
  return clean;
}

export function hasPersistableOperationalStays(
  operational: OperationalSummary | null | undefined
): boolean {
  if (!operational || operational.isSynthetic) return false;
  if (!isSupportedPropertyId(operational.propertyId)) return false;
  return (
    (operational.guests?.length ?? 0) > 0 ||
    (operational.arrivals?.length ?? 0) > 0 ||
    (operational.departures?.length ?? 0) > 0
  );
}

export function computeOperationalSnapshotSignature(
  operational: OperationalSummary
): string {
  const snapshotDate = normalizeDateYmd(
    operational.stayingListReportDate || operational.briefingDate
  );
  const guestDigest = (operational.guests ?? [])
    .slice(0, MAX_GUESTS)
    .map((g) => `${g.id}|${g.site}|${g.name}|${g.stayDates}|${g.isAnnual ? 1 : 0}|${g.guestsCount ?? 0}|${g.groupName ?? ''}`)
    .join(';');
  const arrivalDigest = (operational.arrivals ?? [])
    .slice(0, MAX_ARRIVALS)
    .map((a) => `${a.id}|${a.site}|${a.guestName}|${a.checkedIn ? 1 : 0}`)
    .join(';');
  const departureDigest = (operational.departures ?? [])
    .slice(0, MAX_DEPARTURES)
    .map((d) => `${d.id}|${d.site}|${d.guestName}|${d.checkedOut ? 1 : 0}`)
    .join(';');

  const combinedHash = fnv1aHex(
    `${operational.propertyId}|${snapshotDate}|${operational.stayingListSourceName ?? ''}|${operational.briefingGeneratedAt ?? ''}|${guestDigest}|${arrivalDigest}|${departureDigest}`
  );
  return `${operational.propertyId}_${snapshotDate}_g${operational.guests.length}_a${operational.arrivals.length}_d${operational.departures.length}_${combinedHash}`;
}

export function buildFirestoreOperationalSnapshotPayload(
  operational: OperationalSummary,
  updatedByUid: string,
  updatedByName: string
): Omit<OperationalStaysSnapshotRecord, 'createdAt' | 'updatedAt'> {
  const propertyId = operational.propertyId as 'BSCP' | 'DEMO-RMS';
  const guests = (operational.guests ?? []).slice(0, MAX_GUESTS).map(sanitizeGuestRecord);
  const arrivals = (operational.arrivals ?? []).slice(0, MAX_ARRIVALS).map(sanitizeArrivalRecord);
  const departures = (operational.departures ?? [])
    .slice(0, MAX_DEPARTURES)
    .map(sanitizeDepartureRecord);
  const sourceReportNames = (operational.sourceReportNames ?? [])
    .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
    .slice(0, MAX_SOURCE_REPORTS)
    .map((n) => trimStr(n, 180));

  const snapshotDate = normalizeDateYmd(
    operational.stayingListReportDate || operational.briefingDate
  );
  const contentSignature = computeOperationalSnapshotSignature(operational);

  return {
    id: propertyId,
    propertyId,
    propertyName: trimStr(operational.propertyName, 160) || propertyId,
    snapshotDate,
    briefingGeneratedAt: trimStr(operational.briefingGeneratedAt, 40),
    stayingListSourceName: trimStr(operational.stayingListSourceName, 180),
    stayingListReportDate: normalizeOptionalDateYmd(operational.stayingListReportDate),
    sourceReportNames,
    occupancyLabel: trimStr(operational.occupancyLabel, 120),
    bookedSitesCount: clampInt(operational.bookedSitesCount, 0, 2000),
    guestsCount: clampInt(operational.guestsCount, 0, 5000),
    inHouseBookingsCount: clampInt(operational.inHouseBookingsCount, 0, 2000),
    potentialTotalGuestsCount: clampInt(
      operational.potentialTotalGuestsCount ?? operational.totalGuestsCount,
      0,
      5000
    ),
    stayingListBookingsCount: clampInt(operational.stayingListBookingsCount, 0, 2000),
    annualGuestsCount: clampInt(operational.annualGuestsCount, 0, 5000),
    annualSitesCount: clampInt(
      operational.annualSitesCount ?? operational.annualPhysicalSitesCount,
      0,
      2000
    ),
    annualBookingsCount: clampInt(operational.annualBookingsCount, 0, 2000),
    arrivalsCount: clampInt(operational.arrivalsCount || arrivals.length, 0, 1000),
    checkedInCount: clampInt(operational.checkedInCount, 0, 1000),
    departuresCount: clampInt(operational.departuresCount || departures.length, 0, 1000),
    checkedOutCount: clampInt(operational.checkedOutCount, 0, 1000),
    guests,
    arrivals,
    departures,
    contentSignature,
    updatedByUid: trimStr(updatedByUid, 128),
    updatedByName: trimStr(updatedByName, 120) || 'HBA Staff',
  };
}

export async function loadFirestoreOperationalSnapshot(
  propertyId: string
): Promise<OperationalStaysSnapshotRecord | null> {
  if (!isSupportedPropertyId(propertyId)) return null;
  const docPath = `${COLLECTION_NAME}/${propertyId}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION_NAME, propertyId));
    if (!snap.exists()) {
      return null;
    }
    knownExistsByProperty.add(propertyId);
    const data = snap.data() as Record<string, unknown>;
    const guests = Array.isArray(data.guests)
      ? (data.guests as StayingGuestRecord[]).slice(0, MAX_GUESTS).map(sanitizeGuestRecord)
      : [];
    const arrivals = Array.isArray(data.arrivals)
      ? (data.arrivals as DailyBriefingArrivalItem[]).slice(0, MAX_ARRIVALS).map(sanitizeArrivalRecord)
      : [];
    const departures = Array.isArray(data.departures)
      ? (data.departures as DailyBriefingDepartureItem[])
          .slice(0, MAX_DEPARTURES)
          .map(sanitizeDepartureRecord)
      : [];

    const record: OperationalStaysSnapshotRecord = {
      id: propertyId,
      propertyId,
      propertyName: trimStr(data.propertyName, 160) || propertyId,
      snapshotDate: normalizeDateYmd(data.snapshotDate),
      briefingGeneratedAt: trimStr(data.briefingGeneratedAt, 40),
      stayingListSourceName: trimStr(data.stayingListSourceName, 180),
      stayingListReportDate: normalizeOptionalDateYmd(data.stayingListReportDate),
      sourceReportNames: Array.isArray(data.sourceReportNames)
        ? (data.sourceReportNames as string[]).slice(0, MAX_SOURCE_REPORTS)
        : [],
      occupancyLabel: trimStr(data.occupancyLabel, 120),
      bookedSitesCount: clampInt(data.bookedSitesCount, 0, 2000),
      guestsCount: clampInt(data.guestsCount, 0, 5000),
      inHouseBookingsCount: clampInt(data.inHouseBookingsCount, 0, 2000),
      potentialTotalGuestsCount: clampInt(data.potentialTotalGuestsCount, 0, 5000),
      stayingListBookingsCount: clampInt(data.stayingListBookingsCount, 0, 2000),
      annualGuestsCount: clampInt(data.annualGuestsCount, 0, 5000),
      annualSitesCount: clampInt(data.annualSitesCount, 0, 2000),
      annualBookingsCount: clampInt(data.annualBookingsCount, 0, 2000),
      arrivalsCount: clampInt(data.arrivalsCount, 0, 1000),
      checkedInCount: clampInt(data.checkedInCount, 0, 1000),
      departuresCount: clampInt(data.departuresCount, 0, 1000),
      checkedOutCount: clampInt(data.checkedOutCount, 0, 1000),
      guests,
      arrivals,
      departures,
      contentSignature: trimStr(data.contentSignature, 128),
      updatedByUid: trimStr(data.updatedByUid, 128),
      updatedByName: trimStr(data.updatedByName, 120) || 'HBA Staff',
      createdAt: toIsoString(data.createdAt),
      updatedAt: toIsoString(data.updatedAt),
    };

    if (record.contentSignature) {
      lastSavedSignatureByProperty.set(propertyId, record.contentSignature);
    }

    return record;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.GET, docPath);
    } catch {
      // Non-fatal fallback: caller continues with live server summary
    }
    return null;
  }
}

export async function saveFirestoreOperationalSnapshot(
  operational: OperationalSummary,
  firebaseUser: User | null | undefined,
  actorName: string
): Promise<{ saved: boolean; signature: string | null }> {
  if (!firebaseUser || !firebaseUser.emailVerified) {
    return { saved: false, signature: null };
  }
  if (!hasPersistableOperationalStays(operational)) {
    return { saved: false, signature: null };
  }

  const propertyId = operational.propertyId as 'BSCP' | 'DEMO-RMS';
  const payload = buildFirestoreOperationalSnapshotPayload(
    operational,
    firebaseUser.uid,
    actorName || firebaseUser.displayName || firebaseUser.email || 'HBA Staff'
  );

  // Skip no-op writes if this exact content signature was already saved in this session
  if (lastSavedSignatureByProperty.get(propertyId) === payload.contentSignature) {
    return { saved: false, signature: payload.contentSignature };
  }

  const docPath = `${COLLECTION_NAME}/${propertyId}`;
  const docRef = doc(db, COLLECTION_NAME, propertyId);

  try {
    let exists = knownExistsByProperty.has(propertyId);
    if (!exists) {
      const existingSnap = await getDoc(docRef);
      exists = existingSnap.exists();
      if (exists) {
        knownExistsByProperty.add(propertyId);
        const existingData = existingSnap.data() as Record<string, unknown>;
        if (existingData.contentSignature === payload.contentSignature) {
          lastSavedSignatureByProperty.set(propertyId, payload.contentSignature);
          return { saved: false, signature: payload.contentSignature };
        }
      }
    }

    if (!exists) {
      await setDoc(docRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownExistsByProperty.add(propertyId);
    } else {
      const { id: _id, propertyId: _pid, ...mutableFields } = payload;
      await updateDoc(docRef, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }

    lastSavedSignatureByProperty.set(propertyId, payload.contentSignature);
    return { saved: true, signature: payload.contentSignature };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    } catch {
      // Non-fatal: keep UI responsive even if Firestore write is denied or offline
    }
    return { saved: false, signature: null };
  }
}

export function mergeFirestoreSnapshotIntoOperational(
  serverOp: OperationalSummary,
  cloudSnap: OperationalStaysSnapshotRecord | null | undefined
): OperationalSummary {
  if (!cloudSnap || cloudSnap.propertyId !== serverOp.propertyId) {
    return serverOp;
  }

  const serverHasStays =
    (serverOp.guests?.length ?? 0) > 0 ||
    (serverOp.arrivals?.length ?? 0) > 0 ||
    (serverOp.departures?.length ?? 0) > 0;
  if (serverHasStays) {
    return serverOp;
  }

  const cloudHasStays =
    cloudSnap.guests.length > 0 ||
    cloudSnap.arrivals.length > 0 ||
    cloudSnap.departures.length > 0;
  if (!cloudHasStays) {
    return serverOp;
  }

  const denied = new Set(serverOp.deniedModules ?? []);
  const allowGuests = !denied.has('guests');
  const allowToday = !denied.has('today');
  const sourceName =
    cloudSnap.stayingListSourceName ||
    cloudSnap.sourceReportNames[0] ||
    'Saved Stay List';
  const dateLabel = cloudSnap.stayingListReportDate || cloudSnap.snapshotDate;

  const totalParkSites =
    serverOp.totalParkSites ?? serverOp.configuredFullParkSites ?? null;
  const bookedSitesCount =
    cloudSnap.bookedSitesCount > 0 ? cloudSnap.bookedSitesCount : serverOp.bookedSitesCount;
  const occupancyPercent =
    bookedSitesCount && totalParkSites && totalParkSites > 0
      ? Math.round((bookedSitesCount / totalParkSites) * 100)
      : serverOp.occupancyPercent;

  return {
    ...serverOp,
    dataSourceLabel: `Cloud Backup (${dateLabel}) · ${sourceName} · Persisted across restarts`,
    briefingDate: serverOp.briefingDate || cloudSnap.snapshotDate,
    briefingGeneratedAt: serverOp.briefingGeneratedAt || cloudSnap.briefingGeneratedAt || null,
    sourceReportNames:
      (serverOp.sourceReportNames?.length ?? 0) > 0
        ? serverOp.sourceReportNames
        : cloudSnap.sourceReportNames.length > 0
        ? cloudSnap.sourceReportNames
        : [sourceName],
    occupancyLabel: serverOp.occupancyLabel || cloudSnap.occupancyLabel || null,
    bookedSitesCount: bookedSitesCount ?? null,
    occupancyPercent: occupancyPercent ?? null,
    stayingListSourceName: allowGuests
      ? serverOp.stayingListSourceName || cloudSnap.stayingListSourceName || sourceName
      : serverOp.stayingListSourceName,
    stayingListReportDate: allowGuests
      ? serverOp.stayingListReportDate || cloudSnap.stayingListReportDate || cloudSnap.snapshotDate
      : serverOp.stayingListReportDate,
    guestsCount: allowGuests ? cloudSnap.guestsCount : serverOp.guestsCount,
    inHouseBookingsCount: allowGuests
      ? cloudSnap.inHouseBookingsCount
      : serverOp.inHouseBookingsCount,
    potentialTotalGuestsCount: allowGuests
      ? cloudSnap.potentialTotalGuestsCount
      : serverOp.potentialTotalGuestsCount,
    totalGuestsCount: allowGuests
      ? cloudSnap.potentialTotalGuestsCount
      : serverOp.totalGuestsCount,
    stayingListBookingsCount: allowGuests
      ? cloudSnap.stayingListBookingsCount
      : serverOp.stayingListBookingsCount,
    annualGuestsCount: allowGuests ? cloudSnap.annualGuestsCount : serverOp.annualGuestsCount,
    annualSitesCount: allowGuests ? cloudSnap.annualSitesCount : serverOp.annualSitesCount,
    annualBookingsCount: allowGuests
      ? cloudSnap.annualBookingsCount
      : serverOp.annualBookingsCount,
    arrivalsCount: allowToday ? cloudSnap.arrivalsCount : serverOp.arrivalsCount,
    checkedInCount: allowToday ? cloudSnap.checkedInCount : serverOp.checkedInCount,
    departuresCount: allowToday ? cloudSnap.departuresCount : serverOp.departuresCount,
    checkedOutCount: allowToday ? cloudSnap.checkedOutCount : serverOp.checkedOutCount,
    guests: allowGuests ? cloudSnap.guests : serverOp.guests,
    arrivals: allowToday ? cloudSnap.arrivals : serverOp.arrivals,
    departures: allowToday ? cloudSnap.departures : serverOp.departures,
  };
}
