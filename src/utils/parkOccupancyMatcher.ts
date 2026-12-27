import type {
  DailyBriefingArrivalItem,
  DailyBriefingDepartureItem,
  OperationalSummary,
  StayingGuestRecord,
} from '../types/hba';

export type SiteMovementPrimaryStatus =
  | 'turnover'
  | 'arriving-pending'
  | 'arriving-checked-in'
  | 'departing-due'
  | 'departing-checked-out'
  | 'occupied';

export interface SiteOperationalStatus {
  featureId: string;
  primaryStatus: SiteMovementPrimaryStatus;
  /** True when the site currently holds an in-house short-stay guest (from Guests tab or checked-in arrival). */
  isShortStayOccupied: boolean;
  shortStayGuests: StayingGuestRecord[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
  hasPendingArrival: boolean;
  hasCheckedInArrival: boolean;
  hasDueDeparture: boolean;
  hasCheckedOutDeparture: boolean;
  isTurnover: boolean;
}

export interface ParkOperationalOverlay {
  byFeatureId: Map<string, SiteOperationalStatus>;
  unmappedShortStay: StayingGuestRecord[];
  unmappedArrivals: DailyBriefingArrivalItem[];
  unmappedDepartures: DailyBriefingDepartureItem[];
  counts: {
    shortStayOccupiedTotal: number;
    shortStayOccupiedMapped: number;
    arrivingTotal: number;
    arrivingPending: number;
    arrivingCheckedIn: number;
    arrivingMapped: number;
    departingTotal: number;
    departingDueOut: number;
    departingCheckedOut: number;
    departingMapped: number;
    turnoverSites: number;
  };
}

export interface MatchableParkSite {
  id: string;
  code: string;
  label: string;
  categoryOrType: string;
}

export function isWaitlistGuest(guest: StayingGuestRecord): boolean {
  if (guest.isWaitlist || guest.siteGroup === 'waitlist') return true;
  const combined = `${guest.site ?? ''} ${guest.category ?? ''} ${guest.note ?? ''}`;
  return /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(combined);
}

export function isAnnualGuest(guest: StayingGuestRecord): boolean {
  if (guest.isAnnual || guest.siteGroup === 'annual') return true;
  const combined = `${guest.site ?? ''} ${guest.category ?? ''} ${guest.note ?? ''}`;
  return /\bannual\b|\bpermanent\b/i.test(combined);
}

/**
 * Current short-stay onsite guests (matching Guests tab short-stay logic:
 * excludes Waitlist and excludes Annual/Permanent sites).
 */
export function isShortStayOccupiedGuest(guest: StayingGuestRecord): boolean {
  if (isWaitlistGuest(guest)) return false;
  if (isAnnualGuest(guest)) return false;
  return Boolean((guest.site ?? '').trim() || (guest.name ?? '').trim());
}

/**
 * Normalizes NewBook/PMS site labels such as "Site 14", "014", "Powered Sites 14",
 * "Unpowered 103", "Site 222A - Powered", "Cabin 1", "AMN-161" into ordered matchable tokens
 * (most specific first).
 */
export function extractNormalizedSiteKeys(rawSite: string): string[] {
  const raw = (rawSite ?? '').trim();
  if (!raw) return [];
  const upper = raw.toUpperCase();
  const keys = new Set<string>();
  let hasExplicitSubSiteSuffix = false;

  const addCode = (candidate: string) => {
    const cleaned = candidate.trim().toUpperCase().replace(/^(\d+)\s+([A-Z])$/, '$1$2');
    if (!cleaned) return;
    keys.add(cleaned);
    const noZero = cleaned.replace(/^0+(?=\d)/, '');
    if (noZero) keys.add(noZero);
    if (/^\d+[A-Z]$/.test(noZero || cleaned)) {
      hasExplicitSubSiteSuffix = true;
    }
  };

  // 1. Exact cleaned key
  const compact = upper.replace(/\s+/g, ' ').trim();
  keys.add(compact);

  // 2. Explicit numbered cabin patterns (e.g. "Cabin 2", "Deluxe Cabin #3") before generic "CABIN"
  const explicitCabinMatch = compact.match(/\bCABIN\s*#?\s*0*(\d+(?:\s*[A-Z])?)(?![A-Z0-9])/);
  if (explicitCabinMatch?.[1]) {
    const cabinNum = explicitCabinMatch[1].replace(/\s+/g, '').replace(/^0+(?=\d)/, '');
    keys.add(`CABIN ${cabinNum}`);
    keys.add(`C${cabinNum}`);
  }

  // 3. Explicit "Site 14" / "Site #222A" / "Unpowered Sites 185 A" / "Unpowered Sites 209 B" patterns
  const explicitSiteMatch = compact.match(
    /\bSITES?\s*#?\s*0*(\d+)(?:\s*([A-Z])(?![A-Z0-9]))?(?![A-Z0-9])/
  );
  if (explicitSiteMatch?.[1]) {
    const suffix = explicitSiteMatch[2] ?? '';
    // Avoid treating trailing unit letters like "10 M" or "15 V" as sub-site suffixes
    const validSuffix = suffix && !/^(?:M|V)$/.test(suffix) ? suffix : '';
    addCode(`${explicitSiteMatch[1]}${validSuffix}`);
  }

  // 4. Strip leading category prefixes ("POWERED SITES 14", "UNPOWERED 103", "UNPOWERED SITES 185 A", "SITE 222A - POWERED")
  const stripped = compact
    .replace(
      /^(?:POWERED|UNPOWERED|CAMP|TENT|CARAVAN|SHORT\s*STAY|HOLIDAY|ENSUITE|DRIVE[\s-]?THROUGH)\s+(?:SITES?\s+)?/i,
      ''
    )
    .replace(/^SITES?\s*#?\s*/i, '')
    .replace(/\s*[-–(].*$/, '')
    .trim();
  const strippedNumSuffix = stripped.match(/^0*(\d+)\s*([A-Z])?$/);
  if (strippedNumSuffix?.[1]) {
    const suffix = strippedNumSuffix[2] ?? '';
    addCode(`${strippedNumSuffix[1]}${suffix}`);
  } else if (stripped) {
    keys.add(stripped);
  }

  // 5. Fallback standalone site-number tokens, skipping dates (DD/MM/YYYY) and unit specs (15 AMP, 2 BED, 3 NIGHTS, 10M)
  //    Skip bare-number fallback when an explicit sub-site suffix (e.g. "185 A" -> "185A") was already captured,
  //    so sub-sites like 185A / 209B / 222A / 150B / 220A never collide with main sites 185 / 209 / 222 / 150 / 220.
  if (!hasExplicitSubSiteSuffix) {
    const withoutDates = compact
      .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
      .replace(
        /\b\d+\s*(?:AMP|AMPS|BED|BEDS|BDR|BEDROOM|BEDROOMS|NIGHT|NIGHTS|PAX|ADULT|ADULTS|CHILD|CHILDREN|GUEST|GUESTS|M|METRE|METRES|METER|METERS|FT|FEET|KW|V|VOLT)\b/g,
        ' '
      );

    // Check for space-separated "185 A" / "209 B" pairs first
    const spacedSubSite = withoutDates.match(/\b0*(\d{1,3})\s+([A-Z])(?![A-Z0-9])/);
    if (spacedSubSite?.[1] && spacedSubSite[2] && !/^(?:M|V)$/.test(spacedSubSite[2])) {
      const numericPart = Number.parseInt(spacedSubSite[1], 10);
      if (Number.isFinite(numericPart) && numericPart > 0 && numericPart <= 400) {
        addCode(`${numericPart}${spacedSubSite[2]}`);
      }
    }

    if (!hasExplicitSubSiteSuffix) {
      const tokens = withoutDates.split(/[\s,/;:|()\-–]+/).filter(Boolean);
      for (const tok of tokens) {
        if (/^0*\d+[A-Z]?$/.test(tok)) {
          const normalizedNum = tok.replace(/^0+(?=\d)/, '');
          // Ignore 4-digit years, long booking IDs, or electrical ratings like "15A" when "AMP" is omitted
          const numericPart = Number.parseInt(normalizedNum, 10);
          if (Number.isFinite(numericPart) && numericPart > 0 && numericPart <= 400) {
            keys.add(normalizedNum);
          }
        }
      }
    }
  }

  // 6. Generic cabin fallback LAST (only resolves if the map has a single cabin feature)
  if (/\bCABIN\b/i.test(upper)) {
    keys.add('CABIN');
  }

  return Array.from(keys);
}

function buildFeatureLookup(parkFeatures: MatchableParkSite[]): Map<string, string> {
  const lookup = new Map<string, string>();
  const register = (key: string, featureId: string, overwrite = false) => {
    const k = key.trim().toUpperCase();
    if (!k) return;
    if (overwrite || !lookup.has(k)) {
      lookup.set(k, featureId);
    }
  };

  const cabinFeatures = parkFeatures.filter(
    (f) => f.categoryOrType === 'Cabin' || f.code.trim().toUpperCase() === 'CABIN'
  );

  // Track A/B companion sub-sites per base site number (e.g. 220 -> [{ letter: 'B', id: 'site-220b' }])
  const abSubSitesByBase = new Map<string, Array<{ letter: 'A' | 'B'; id: string }>>();

  // First pass: short-stay accommodation sites (Powered Site, Camp Site, Cabin) take highest priority
  for (const f of parkFeatures) {
    if (
      f.categoryOrType === 'Powered Site' ||
      f.categoryOrType === 'Camp Site' ||
      f.categoryOrType === 'Cabin'
    ) {
      const codeUpper = f.code.trim().toUpperCase().replace(/^(\d+)\s+([A-Z])$/, '$1$2');
      const noZero = codeUpper.replace(/^0+(?=\d)/, '');
      register(codeUpper, f.id, true);
      register(noZero, f.id, true);
      register(`SITE ${codeUpper}`, f.id, true);
      if (noZero !== codeUpper) register(`SITE ${noZero}`, f.id, true);
      register(f.label.toUpperCase(), f.id, true);

      const abMatch = noZero.match(/^(\d+)([AB])$/);
      if (abMatch?.[1] && (abMatch[2] === 'A' || abMatch[2] === 'B')) {
        const list = abSubSitesByBase.get(abMatch[1]) ?? [];
        list.push({ letter: abMatch[2], id: f.id });
        abSubSitesByBase.set(abMatch[1], list);
      }

      if (f.categoryOrType === 'Cabin' || codeUpper === 'CABIN') {
        const cabinNumMatch = `${codeUpper} ${f.label.toUpperCase()}`.match(
          /\b(?:CABIN\s*#?|C)0*(\d+[A-Z]?)\b/
        );
        if (cabinNumMatch?.[1]) {
          const num = cabinNumMatch[1].replace(/^0+(?=\d)/, '');
          register(`CABIN ${num}`, f.id, true);
          register(`C${num}`, f.id, true);
        }
        // Only bind generic 'CABIN' key if there is a single cabin feature on the map
        if (cabinFeatures.length === 1) {
          register('CABIN', f.id, true);
        }
      }
    }
  }

  // Non-overwriting A/B companion alias when a base site has ONLY ONE lettered sub-site on the map
  // (e.g. Bridport's physical map labels Site 220's companion as 220B while NewBook exports "220 A").
  // Exact A/B matches above always take precedence; never falls back to the main site number.
  for (const [baseNum, entries] of abSubSitesByBase.entries()) {
    if (entries.length === 1) {
      const only = entries[0];
      const altLetter = only.letter === 'A' ? 'B' : 'A';
      const altCode = `${baseNum}${altLetter}`;
      register(altCode, only.id, false);
      register(`SITE ${altCode}`, only.id, false);
    }
  }

  // Second pass: Annual Site overrides (non-overwriting so short-stay sites keep priority)
  for (const f of parkFeatures) {
    if (f.categoryOrType === 'Annual Site') {
      const codeUpper = f.code.trim().toUpperCase().replace(/^(\d+)\s+([A-Z])$/, '$1$2');
      const noZero = codeUpper.replace(/^0+(?=\d)/, '');
      register(codeUpper, f.id, false);
      register(noZero, f.id, false);
      register(`SITE ${codeUpper}`, f.id, false);
      register(f.label.toUpperCase(), f.id, false);
    }
  }

  // Third pass: facilities/entrances as fallback only if not already claimed by a site number
  for (const f of parkFeatures) {
    if (f.categoryOrType === 'Facility' || f.categoryOrType === 'Entrance') {
      register(f.code.trim().toUpperCase(), f.id, false);
      register(f.label.trim().toUpperCase(), f.id, false);
    }
  }

  return lookup;
}

function resolveFeatureId(rawSite: string, lookup: Map<string, string>): string | null {
  const candidates = extractNormalizedSiteKeys(rawSite);
  for (const key of candidates) {
    const hit = lookup.get(key);
    if (hit) return hit;
  }
  return null;
}

function derivePrimaryStatus(entry: {
  shortStayGuests: StayingGuestRecord[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
}): {
  primaryStatus: SiteMovementPrimaryStatus;
  isShortStayOccupied: boolean;
  hasPendingArrival: boolean;
  hasCheckedInArrival: boolean;
  hasDueDeparture: boolean;
  hasCheckedOutDeparture: boolean;
  isTurnover: boolean;
} {
  const hasArrivals = entry.arrivals.length > 0;
  const hasDepartures = entry.departures.length > 0;
  const hasPendingArrival = entry.arrivals.some((a) => !a.checkedIn);
  const hasCheckedInArrival = entry.arrivals.some((a) => Boolean(a.checkedIn));
  const hasDueDeparture = entry.departures.some((d) => !d.checkedOut);
  const hasCheckedOutDeparture = entry.departures.some((d) => Boolean(d.checkedOut));
  const isTurnover = hasArrivals && hasDepartures;

  // Determine whether the site currently has an active short-stay guest in-house:
  // - If an arrival checked in manually today -> occupied.
  // - If listed in short-stay Guests tab AND NOT exclusively a departure that has already been checked out -> occupied.
  const allDeparturesCheckedOut = hasDepartures && !hasDueDeparture;
  const guestNamesDeparted = new Set(
    entry.departures
      .filter((d) => d.checkedOut)
      .map((d) => d.guestName.trim().toLowerCase())
      .filter(Boolean)
  );
  const hasNonDepartedShortStayGuest = entry.shortStayGuests.some((g) => {
    if (!allDeparturesCheckedOut) return true;
    const gName = g.name.trim().toLowerCase();
    return gName ? !guestNamesDeparted.has(gName) : false;
  });

  const isShortStayOccupied = hasCheckedInArrival || hasNonDepartedShortStayGuest;

  let primaryStatus: SiteMovementPrimaryStatus = 'occupied';
  if (isTurnover) {
    primaryStatus = 'turnover';
  } else if (hasArrivals) {
    primaryStatus = hasCheckedInArrival && !hasPendingArrival ? 'arriving-checked-in' : 'arriving-pending';
  } else if (hasDepartures) {
    primaryStatus = hasDueDeparture ? 'departing-due' : 'departing-checked-out';
  } else {
    primaryStatus = 'occupied';
  }

  return {
    primaryStatus,
    isShortStayOccupied,
    hasPendingArrival,
    hasCheckedInArrival,
    hasDueDeparture,
    hasCheckedOutDeparture,
    isTurnover,
  };
}

export function buildParkOperationalOverlay(
  operationalContext: OperationalSummary | null,
  parkFeatures: MatchableParkSite[]
): ParkOperationalOverlay {
  const empty: ParkOperationalOverlay = {
    byFeatureId: new Map(),
    unmappedShortStay: [],
    unmappedArrivals: [],
    unmappedDepartures: [],
    counts: {
      shortStayOccupiedTotal: 0,
      shortStayOccupiedMapped: 0,
      arrivingTotal: 0,
      arrivingPending: 0,
      arrivingCheckedIn: 0,
      arrivingMapped: 0,
      departingTotal: 0,
      departingDueOut: 0,
      departingCheckedOut: 0,
      departingMapped: 0,
      turnoverSites: 0,
    },
  };

  if (!operationalContext) return empty;

  const lookup = buildFeatureLookup(parkFeatures);
  const buckets = new Map<
    string,
    {
      shortStayGuests: StayingGuestRecord[];
      arrivals: DailyBriefingArrivalItem[];
      departures: DailyBriefingDepartureItem[];
    }
  >();

  const getBucket = (featureId: string) => {
    let existing = buckets.get(featureId);
    if (!existing) {
      existing = { shortStayGuests: [], arrivals: [], departures: [] };
      buckets.set(featureId, existing);
    }
    return existing;
  };

  const unmappedShortStay: StayingGuestRecord[] = [];
  const unmappedArrivals: DailyBriefingArrivalItem[] = [];
  const unmappedDepartures: DailyBriefingDepartureItem[] = [];

  const shortStayGuests = (operationalContext.guests ?? []).filter(isShortStayOccupiedGuest);
  for (const guest of shortStayGuests) {
    const featureId = resolveFeatureId(guest.site, lookup);
    if (featureId) {
      getBucket(featureId).shortStayGuests.push(guest);
    } else {
      unmappedShortStay.push(guest);
    }
  }

  const arrivals = operationalContext.arrivals ?? [];
  let arrivingMapped = 0;
  for (const arr of arrivals) {
    const featureId = resolveFeatureId(arr.site, lookup);
    if (featureId) {
      getBucket(featureId).arrivals.push(arr);
      arrivingMapped++;
    } else {
      unmappedArrivals.push(arr);
    }
  }

  const departures = operationalContext.departures ?? [];
  let departingMapped = 0;
  for (const dep of departures) {
    const featureId = resolveFeatureId(dep.site, lookup);
    if (featureId) {
      getBucket(featureId).departures.push(dep);
      departingMapped++;
    } else {
      unmappedDepartures.push(dep);
    }
  }

  const byFeatureId = new Map<string, SiteOperationalStatus>();
  let shortStayOccupiedMapped = 0;
  let turnoverSites = 0;

  for (const [featureId, bucket] of buckets.entries()) {
    const derived = derivePrimaryStatus(bucket);
    if (derived.isShortStayOccupied) shortStayOccupiedMapped++;
    if (derived.isTurnover) turnoverSites++;
    byFeatureId.set(featureId, {
      featureId,
      ...bucket,
      ...derived,
    });
  }

  // Count distinct unmapped short-stay occupied sites (accounting for unmapped checked-in arrivals)
  const unmappedOccupiedKeys = new Set<string>();
  for (const g of unmappedShortStay) {
    unmappedOccupiedKeys.add((g.site || g.id).trim().toUpperCase());
  }
  for (const a of unmappedArrivals) {
    if (a.checkedIn) {
      unmappedOccupiedKeys.add((a.site || a.id).trim().toUpperCase());
    }
  }

  const arrivingCheckedIn = arrivals.filter((a) => Boolean(a.checkedIn)).length;
  const arrivingPending = arrivals.length - arrivingCheckedIn;
  const departingCheckedOut = departures.filter((d) => Boolean(d.checkedOut)).length;
  const departingDueOut = departures.length - departingCheckedOut;

  return {
    byFeatureId,
    unmappedShortStay,
    unmappedArrivals,
    unmappedDepartures,
    counts: {
      shortStayOccupiedTotal: shortStayOccupiedMapped + unmappedOccupiedKeys.size,
      shortStayOccupiedMapped,
      arrivingTotal: arrivals.length,
      arrivingPending,
      arrivingCheckedIn,
      arrivingMapped,
      departingTotal: departures.length,
      departingDueOut,
      departingCheckedOut,
      departingMapped,
      turnoverSites,
    },
  };
}

export function getOperationalStatusSummaryLabel(status: SiteOperationalStatus): string {
  switch (status.primaryStatus) {
    case 'turnover': {
      const depDone = status.hasCheckedOutDeparture && !status.hasDueDeparture;
      const arrDone = status.hasCheckedInArrival && !status.hasPendingArrival;
      if (depDone && arrDone) return 'Turnover · Checked In';
      if (depDone) return 'Turnover · Out / Awaiting Arrival';
      return 'Same-Day Turnover (Out & In)';
    }
    case 'arriving-checked-in':
      return 'Arrived · Checked In';
    case 'arriving-pending':
      return 'Arriving Today';
    case 'departing-due':
      return 'Departing Today';
    case 'departing-checked-out':
      return 'Departed · Checked Out';
    case 'occupied':
    default:
      return 'Occupied · Short Stay';
  }
}

export interface ParsedStayDates {
  arrivalDate: string;
  departureDate: string;
}

/**
 * Extracts explicit Arrival and Departure date strings from a NewBook/PMS
 * stayDates range string (e.g. "28 Nov 2026 – 02 Dec 2026", "2026-11-28 - 2026-12-02",
 * "28/11/2026 to 02/12/2026").
 */
export function extractStayArrivalDeparture(stayDatesRaw?: string | null): ParsedStayDates {
  const raw = (stayDatesRaw ?? '').trim();
  if (!raw) return { arrivalDate: '', departureDate: '' };

  const parts = raw
    .split(/\s*(?:[–—]|\bto\b)\s*|\s+-\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return { arrivalDate: parts[0], departureDate: parts[1] };
  }
  if (parts.length === 1) {
    return { arrivalDate: parts[0], departureDate: '' };
  }
  return { arrivalDate: '', departureDate: '' };
}

export function formatArrivalDepartureLabel(dates: ParsedStayDates): string {
  const parts: string[] = [];
  if (dates.arrivalDate) parts.push(`Arr: ${dates.arrivalDate}`);
  if (dates.departureDate) parts.push(`Dep: ${dates.departureDate}`);
  return parts.join(' · ');
}

function normalizePersonKey(name: string): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Resolves Arrival and Departure dates for a Today arrival item by matching
 * against the site's short-stay guest records (falling back to briefingDate for arrival).
 */
export function resolveArrivalStayDates(
  arrival: DailyBriefingArrivalItem,
  siteGuests: StayingGuestRecord[],
  briefingDate?: string | null
): ParsedStayDates {
  const target = normalizePersonKey(arrival.guestName);
  const matched =
    siteGuests.find((g) => normalizePersonKey(g.name) === target) ??
    siteGuests.find((g) => target && normalizePersonKey(g.name).includes(target)) ??
    (siteGuests.length === 1 ? siteGuests[0] : undefined);

  const parsed = extractStayArrivalDeparture(matched?.stayDates);
  return {
    arrivalDate: parsed.arrivalDate || (briefingDate ?? '').trim(),
    departureDate: parsed.departureDate,
  };
}

/**
 * Resolves Arrival and Departure dates for a Today departure item by matching
 * against the site's short-stay guest records (falling back to briefingDate for departure).
 */
export function resolveDepartureStayDates(
  departure: DailyBriefingDepartureItem,
  siteGuests: StayingGuestRecord[],
  briefingDate?: string | null
): ParsedStayDates {
  const target = normalizePersonKey(departure.guestName);
  const matched =
    siteGuests.find((g) => normalizePersonKey(g.name) === target) ??
    siteGuests.find((g) => target && normalizePersonKey(g.name).includes(target)) ??
    (siteGuests.length === 1 ? siteGuests[0] : undefined);

  const parsed = extractStayArrivalDeparture(matched?.stayDates);
  return {
    arrivalDate: parsed.arrivalDate,
    departureDate: parsed.departureDate || (briefingDate ?? '').trim(),
  };
}

export interface ShortStayNoteLine {
  id: string;
  role: 'occupied' | 'arriving' | 'departing';
  guestName: string;
  arrivalDate: string;
  departureDate: string;
  note: string;
  formattedSummary: string;
}

/**
 * Builds normalized short-stay note entries (always including Arrival & Departure dates)
 * for display in notes columns, InfoWindows, tooltips, and exports.
 */
export function buildShortStayNoteEntries(
  status: SiteOperationalStatus,
  briefingDate?: string | null
): ShortStayNoteLine[] {
  const entries: ShortStayNoteLine[] = [];
  const seenGuestNames = new Set<string>();

  for (const g of status.shortStayGuests) {
    const dates = extractStayArrivalDeparture(g.stayDates);
    const datePart = formatArrivalDepartureLabel(dates);
    const noteText = (g.note ?? '').trim();
    const pieces = [
      g.name,
      datePart || (g.stayDates ? `Stay: ${g.stayDates}` : ''),
      noteText,
    ].filter(Boolean);
    seenGuestNames.add(normalizePersonKey(g.name));
    entries.push({
      id: `ss-${g.id}`,
      role: 'occupied',
      guestName: g.name,
      arrivalDate: dates.arrivalDate,
      departureDate: dates.departureDate,
      note: noteText,
      formattedSummary: pieces.join(' · '),
    });
  }

  for (const arr of status.arrivals) {
    const key = normalizePersonKey(arr.guestName);
    if (seenGuestNames.has(key)) continue;
    const dates = resolveArrivalStayDates(arr, status.shortStayGuests, briefingDate);
    const datePart = formatArrivalDepartureLabel(dates);
    const noteText = (arr.note ?? '').trim();
    const pieces = [
      `Arriving: ${arr.guestName}`,
      datePart,
      noteText,
    ].filter(Boolean);
    entries.push({
      id: `arr-${arr.id}`,
      role: 'arriving',
      guestName: arr.guestName,
      arrivalDate: dates.arrivalDate,
      departureDate: dates.departureDate,
      note: noteText,
      formattedSummary: pieces.join(' · '),
    });
  }

  for (const dep of status.departures) {
    const key = normalizePersonKey(dep.guestName);
    if (seenGuestNames.has(key)) continue;
    const dates = resolveDepartureStayDates(dep, status.shortStayGuests, briefingDate);
    const datePart = formatArrivalDepartureLabel(dates);
    const pieces = [`Departing: ${dep.guestName}`, datePart].filter(Boolean);
    entries.push({
      id: `dep-${dep.id}`,
      role: 'departing',
      guestName: dep.guestName,
      arrivalDate: dates.arrivalDate,
      departureDate: dates.departureDate,
      note: '',
      formattedSummary: pieces.join(' · '),
    });
  }

  return entries;
}

