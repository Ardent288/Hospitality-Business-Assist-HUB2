import type {
  DailyBriefingArrivalItem,
  DailyBriefingDepartureItem,
  DailyReportBriefing,
  PropertyId,
  SavedReportFile,
  StayingGuestRecord,
  StayingSiteGroup,
} from '../../src/types/hba.ts';
import { getLatestAiEnabledReportsForPropertySync } from './reportDirectoryStore.ts';

export interface ParsedStayingGuestEntry {
  id: string;
  bookingRef: string;
  name: string;
  site: string;
  category: string;
  siteGroup: StayingSiteGroup;
  guestsCount: number;
  adults: number;
  children: number;
  infants: number;
  pets: number;
  paxBreakdown: string;
  /** Internal flag indicating whether the source report explicitly provided Adults/Children/Infants counts */
  hasExplicitPax?: boolean;
  mobilePhone?: string;
  phone?: string;
  email?: string;
  carRego?: string;
  isAnnual: boolean;
  isWaitlist: boolean;
  groupName?: string;
  stayDates: string;
  followUpNeeded: boolean;
  note: string;
}

export interface ParsedStayingListResult {
  sourceReportId: string;
  sourceFileName: string;
  reportDate: string;
  /** Contact cross-reference report filename (e.g. Bookings_Staying_List.pdf) when used to enrich Mobile/Phone/Email */
  contactReferenceSourceName?: string | null;
  /** Number of Staying List guest records enriched via contact cross-reference */
  contactCrossRefMatchedCount?: number;
  /** Number of individual bookings belonging to a Group Booking */
  groupBookingsCount?: number;
  /** True only when no primary Staying List report exists yet and Bookings_Staying_List is used as a temporary fallback */
  usingFallbackBookingsStayingList?: boolean;
  /** All active guests on the authoritative Staying List (including annuals, group bookings, and waitlist) */
  potentialTotalGuestsCount: number;
  /** Annual guests on Staying List (Annual Site + Annual Waitlist) */
  annualGuestsCount: number;
  /** Annual guests specifically on physical Annual Sites (excludes Waitlist) */
  annualPhysicalSiteGuestsCount: number;
  /** Annual guests on Waitlist - Annual entries */
  annualWaitlistGuestsCount: number;
  /** Short-stay In-House Guests = Staying List total minus annual guests in that list */
  inHouseGuestsCount: number;
  /** Potential guests physically/potentially onsite EXCLUDING Waitlist entries */
  onsitePotentialGuestsCount: number;
  /** Guests on Powered & Unpowered sites (excludes Waitlist & Annuals) */
  poweredUnpoweredGuestsCount: number;
  /** Guests on any other non-waitlist, non-annual accommodation (e.g. Cabins if present) */
  otherOnsiteGuestsCount: number;
  /** All active bookings on Staying List */
  stayingListBookingsCount: number;
  /** Active annual bookings in Staying List (Annual Site + Waitlist - Annual) */
  annualBookingsCount: number;
  /** Active physical Annual Site bookings (excludes Waitlist) */
  annualPhysicalSitesCount: number;
  /** Active Waitlist bookings excluded from Potential Guests Onsite */
  annualWaitlistBookingsCount: number;
  /** Active non-annual short-stay bookings */
  inHouseBookingsCount: number;
  /** Active bookings onsite EXCLUDING Waitlist entries */
  onsiteBookingsCount: number;
  /** Active Powered & Unpowered site bookings (excludes Waitlist) */
  poweredUnpoweredBookingsCount: number;
  /** Active other non-waitlist short-stay bookings */
  otherOnsiteBookingsCount: number;
  /** Total Waitlist guests excluded from Potential Guests Onsite (annual or general waitlist) */
  waitlistGuestsExcludedCount: number;
  /** Total Waitlist bookings excluded from Potential Guests Onsite */
  waitlistBookingsExcludedCount: number;
  /** Cancelled bookings skipped from active counts */
  cancelledBookingsSkipped: number;
  /** Structured active guest/booking entries extracted from Staying List (with contacts cross-referenced from Bookings_Staying_List) */
  guests: ParsedStayingGuestEntry[];
}

export interface ParsedMovementRecord {
  bookingRef: string;
  guestName: string;
  site: string;
  arrivalDateLabel?: string;
  arrivalTime?: string;
  departureDateLabel?: string;
  departureTime?: string;
  balanceLabel?: string;
  statusLabel?: string;
  groupName?: string;
}

export interface ParsedDailyMovementsResult {
  reportDate: string;
  hasArrivalsSource: boolean;
  hasDeparturesSource: boolean;
  sourceReportNames: string[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
  checkedInCount: number;
  pendingArrivalsCount: number;
  checkedOutCount: number;
  pendingDeparturesCount: number;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const KNOWN_FIELD_PREFIX =
  /^(Arrival|Departure|Site|Adults|Children|Infants|\(0-2\)|\(3-17\)|Pets|Booking\s+#|Booking\s+Company|Booking\s+Details|Stay\s+Information|Guest\s+Address|Guest\s+Contact|Quoted\s+Rates|Repeat\s+Billing|Booking\s+Source|Booking\s+Reason|Booking\s+Cancellation|Booked\s+By|Booked\s+On|Cancelled\s+On|Cancelled\s+By|Email(?:\s+address)?|E-mail|Mobile(?:\s+phone|\s+number|\s+no\.?)?|Cell(?:\s+phone)?|SMS(?:\s+phone|\s+number)?|Home\s+phone|Work\s+phone|Business\s+phone|Daytime\s+phone|After\s+hours\s+phone|Secondary\s+phone|Other\s+phone|Phone(?:\s+number|\s+no\.?)?|Telephone|Landline|Tel\.?|Car\s+licen[cs]e|Registration|---\s*Page|Printed\s+\d|Page\s+\d|No\s+Address\s+Provided|Australia|New\s+Zealand|\d+\s+Nights\s+Booked|\d+\s+Previous|\d+\s+Answered|\d+\s+Credit\s+Card|Last\s+Stayed)/i;

const ADDRESS_OR_STATE_LINE =
  /^(?:\d+[A-Za-z]?(?:[/-]\d+[A-Za-z]?)?(?:\s+[A-Za-z]|$)|(?:PO|GPO)\s+Box\b|Locked\s+Bag\b|RMB\b|RSD\b|CMB\b|MS\s*\d|Unit\s+\d|Villa\s+\d|Lot\s+\d|Flat\s+\d|Apt\s+\d|Suite\s+\d|Level\s+\d|Shop\s+\d|C\/-|Care\s+of\b|No\s+Address\s+Provided\b|Australia$|New\s+Zealand$|(?:NSW|VIC|QLD|TAS|SA|WA|NT|ACT)\s*,?\s*\d{4}\b|.*\b(?:NSW|VIC|QLD|TAS|SA|WA|NT|ACT)\s*,?\s*\d{4}$)/i;

const STATE_POSTCODE_OR_COUNTRY =
  /^(?:(?:NSW|VIC|QLD|TAS|SA|WA|NT|ACT)\s*,?\s*\d{4}\b|\d{4}$|Australia$|New\s+Zealand$)/i;

const MOBILE_LABEL_REGEX =
  /^(?:Mobile\s*phone|Mobile\s*number|Mobile\s*no\.?|Mobile|Cell\s*phone|Cell|SMS(?:\s*phone|\s*number)?)\s*:\s*(.*)$/i;

const PHONE_LABEL_REGEX =
  /^(Home\s*phone|Work\s*phone|Business\s*phone|Daytime\s*phone|After\s*hours\s*phone|Secondary\s*phone|Other\s*phone|Phone\s*number|Phone\s*no\.?|Phone|Telephone|Landline|Tel\.?)\s*:\s*(.*)$/i;

const EMAIL_LABEL_REGEX = /^(?:Email\s*address|Email|E-mail)\s*:\s*(.*)$/i;

const REGO_LABEL_REGEX = /^(?:Car\s+licen[cs]e(?:\s+plate)?|Registration|Vehicle\s+rego)\s*:\s*(.*)$/i;

/**
 * Identifies the detailed NewBook `Bookings_Staying_List.pdf` report.
 * This report is used as a CONTACT CROSS-REFERENCE (Mobile Phone, Phone, Email, Car Rego)
 * for the Guests tab — NOT as the primary guest/site roster when `Staying_List` is available.
 */
export function isBookingsStayingListReferenceReport(rep: SavedReportFile): boolean {
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/\bbookings[_\s-]*stay(?:ing)?[_\s-]*list\b/i.test(metaHay)) {
    return true;
  }
  // If the filename/title explicitly names Staying List / Stay list (without "Bookings"),
  // treat it strictly as the primary Staying List regardless of internal PDF card layout.
  if (/(?:^|[\s_-])stay(?:ing)?[_\s-]*list\b/i.test(metaHay)) {
    return false;
  }
  const head = (rep.contentText ?? '').slice(0, 1600);
  if (/\bBookings\s+Stay(?:ing)?\s+List\b/i.test(head)) {
    return true;
  }
  if (/^\s*Stay(?:ing)?\s+List\b/im.test(head)) {
    return false;
  }
  return /\bBooking\s+#\d+/i.test(head) && /\bStay\s+Information\b/i.test(head);
}

/**
 * Identifies the authoritative NewBook `Staying_List` / `Stay list` report
 * (which contains the accurate list of all guests, sites, and Group Bookings).
 */
export function isPrimaryStayingListReport(rep: SavedReportFile): boolean {
  if (isBookingsStayingListReferenceReport(rep)) {
    return false;
  }
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/(?:^|[\s_-])stay(?:ing)?[_\s-]*list\b/i.test(metaHay)) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1600);
  return /^\s*Stay(?:ing)?\s+List\b/im.test(head);
}

/**
 * Matches either the authoritative `Staying_List` or the `Bookings_Staying_List` reference report.
 */
export function isBookingsStayingListReport(rep: SavedReportFile): boolean {
  return isPrimaryStayingListReport(rep) || isBookingsStayingListReferenceReport(rep);
}

/**
 * Identifies NewBook's `Checked_In_List.pdf` / `Arrived_List` daily arrivals report (already checked in).
 */
export function isCheckedInListReport(rep: SavedReportFile): boolean {
  if (isBookingsStayingListReport(rep)) return false;
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/\b(?:checked[_\s-]*in|arrived)[_\s-]*list\b/i.test(metaHay)) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1200);
  return /^\s*(?:Checked\s+In|Arrived)\s+List\b/im.test(head);
}

/**
 * Identifies NewBook's `Checked_Out_List.pdf` / `Departed_List` daily departures report (already checked out).
 */
export function isCheckedOutListReport(rep: SavedReportFile): boolean {
  if (isBookingsStayingListReport(rep)) return false;
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/\b(?:checked[_\s-]*out|departed)[_\s-]*list\b/i.test(metaHay)) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1200);
  return /^\s*(?:Checked\s+Out|Departed)\s+List\b/im.test(head);
}

/**
 * Identifies NewBook's `Due_to_Depart_List.pdf` / `Departures_List` pending departures report.
 */
export function isDueToDepartReport(rep: SavedReportFile): boolean {
  if (isBookingsStayingListReport(rep) || isCheckedOutListReport(rep)) return false;
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/\b(?:due[_\s-]*to[_\s-]*depart(?:[_\s-]*list)?|departures?[_\s-]*list)\b/i.test(metaHay)) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1200);
  return /^\s*(?:Due\s+to\s+Depart(?:\s+List)?|Departures?\s+List)\b/im.test(head);
}

/**
 * Identifies NewBook's `Bookings_List.pdf` / `Arrivals_List` / `Due_to_Arrive_List` pending arrivals report.
 * Explicitly excludes `Bookings_Staying_List` and `Staying_List`.
 */
export function isPendingArrivalsReport(rep: SavedReportFile): boolean {
  if (
    isBookingsStayingListReport(rep) ||
    isCheckedInListReport(rep) ||
    isCheckedOutListReport(rep) ||
    isDueToDepartReport(rep)
  ) {
    return false;
  }
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (
    /(?:^|[\s_-])(?:bookings[_\s-]*list|arrivals?[_\s-]*list|due[_\s-]*to[_\s-]*arrive(?:[_\s-]*list)?)\b/i.test(
      metaHay
    )
  ) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1200);
  return /^\s*(?:Bookings\s+List|Arrivals?\s+List|Due\s+to\s+Arrive(?:\s+List)?)\b/im.test(head);
}

export function extractStayingListReportDateIso(rawText: string, fallbackIso: string): string {
  const head = rawText.slice(0, 1500);
  // Match "Bookings Staying List\nFor 23 Nov 2026" or "For 23 Nov 2026"
  const forMatch = head.match(/\bFor\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i);
  if (forMatch) {
    const day = forMatch[1].padStart(2, '0');
    const mon = MONTH_MAP[forMatch[2].toLowerCase()];
    const year = forMatch[3];
    if (mon) return `${year}-${mon}-${day}`;
  }

  const printedMatch = head.match(/\bPrinted\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i);
  if (printedMatch) {
    const day = printedMatch[1].padStart(2, '0');
    const mon = MONTH_MAP[printedMatch[2].toLowerCase()];
    const year = printedMatch[3];
    if (mon) return `${year}-${mon}-${day}`;
  }

  const otherHeaderMatch = head.match(
    /\b(?:As\s+at|Date:?|Between)\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i
  );
  if (otherHeaderMatch) {
    const day = otherHeaderMatch[1].padStart(2, '0');
    const mon = MONTH_MAP[otherHeaderMatch[2].toLowerCase()];
    const year = otherHeaderMatch[3];
    if (mon) return `${year}-${mon}-${day}`;
  }

  return fallbackIso;
}

function extractPrintedTimestampIso(rawText: string, fallbackIso: string): string {
  const head = rawText.slice(0, 1000);
  const m = head.match(/\bPrinted\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\s+(\d{1,2}):(\d{2})\b/i);
  if (m) {
    const day = m[1].padStart(2, '0');
    const mon = MONTH_MAP[m[2].toLowerCase()];
    const year = m[3];
    const hh = m[4].padStart(2, '0');
    const mm = m[5].padStart(2, '0');
    if (mon) {
      return `${year}-${mon}-${day}T${hh}:${mm}:00Z`;
    }
  }
  return fallbackIso;
}

function cleanShortDate(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/);
  return m ? m[1] : trimmed;
}

function isLikelyGuestNameContinuation(
  prevLine: string,
  nextLine: string,
  afterNextLine: string
): boolean {
  if (!nextLine) return false;
  if (KNOWN_FIELD_PREFIX.test(nextLine)) return false;
  if (ADDRESS_OR_STATE_LINE.test(nextLine)) return false;
  if (nextLine.includes('@') || nextLine.includes(':')) return false;
  if (/^\+?\d[\d\s()-]{5,}$/.test(nextLine)) return false;

  // If the line right after nextLine is "TAS, 7250" or "Australia" and prevLine does not end with "&" or ",",
  // nextLine is the suburb/town rather than part of the guest name.
  const endsWithConnector = /[&,/]\s*$/.test(prevLine);
  if (!endsWithConnector && STATE_POSTCODE_OR_COUNTRY.test(afterNextLine)) {
    return false;
  }

  // All-caps town/suburb lines (e.g. "DEVONPORT", "TURNERS BEACH", "SOUTH LAUNCESTON")
  if (
    !endsWithConnector &&
    nextLine.length >= 4 &&
    nextLine === nextLine.toUpperCase() &&
    /^[A-Z\s'-]+$/.test(nextLine)
  ) {
    return false;
  }

  if (endsWithConnector) {
    return /^[A-Za-z][A-Za-z\s'&.,/-]{1,50}$/.test(nextLine);
  }

  // Multi-person names (e.g. "Georgina Brown & Michael" -> "Hesselman",
  // "Michael, Darryl, Mary & Kylee" -> "Ebert & Levings",
  // "Paul & Amanda" -> "Heazlewood/McCormack",
  // "Mr & Mrs David & Annette" -> "Whitemore")
  if (/[&,]/.test(prevLine) || /^(Mr|Mrs|Ms|Miss|Dr|Prof)\b/i.test(prevLine)) {
    return /^[A-Za-z][A-Za-z\s'&/-]{1,45}$/.test(nextLine);
  }

  return false;
}

function extractGuestNameFromNewBookBlock(lines: string[]): string {
  let startSearchIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^(Cancelled\s+By|Booked\s+On):/i.test(lines[i])) {
      startSearchIdx = i + 1;
    }
  }

  const candidateIndices: number[] = [];
  if (startSearchIdx >= 0) {
    for (let i = startSearchIdx; i < Math.min(lines.length, startSearchIdx + 6); i++) {
      candidateIndices.push(i);
    }
  } else {
    for (let i = 1; i < lines.length; i++) {
      candidateIndices.push(i);
    }
  }

  for (const idx of candidateIndices) {
    const line = lines[idx]?.trim() ?? '';
    if (!line) continue;
    if (KNOWN_FIELD_PREFIX.test(line)) continue;
    if (ADDRESS_OR_STATE_LINE.test(line)) continue;
    if (line.includes('@') || /^\+?\d[\d\s()-]{6,}$/.test(line)) continue;

    const nameParts = [line];
    let cursor = idx;
    while (nameParts.length < 3 && cursor + 1 < lines.length) {
      const nextLine = lines[cursor + 1]?.trim() ?? '';
      const afterNextLine = lines[cursor + 2]?.trim() ?? '';
      if (isLikelyGuestNameContinuation(nameParts[nameParts.length - 1], nextLine, afterNextLine)) {
        nameParts.push(nextLine);
        cursor++;
      } else {
        break;
      }
    }

    return nameParts.join(' ').replace(/\s+/g, ' ').trim();
  }

  return 'Registered Guest';
}

function consumePhoneOrMobileValue(
  lines: string[],
  startIdx: number,
  initialRemainder: string
): { value: string; nextIdx: number } {
  let val = initialRemainder.trim();
  let idx = startIdx;

  // If value wrapped onto the immediately following line after ":"
  if (!val && idx + 1 < lines.length) {
    const peek = lines[idx + 1]?.trim() ?? '';
    if (
      peek &&
      !KNOWN_FIELD_PREFIX.test(peek) &&
      !/^n\/a$/i.test(peek) &&
      /\d{4,}/.test(peek)
    ) {
      val = peek;
      idx++;
    }
  }

  if (!val || /^n\/a$/i.test(val)) {
    return { value: '', nextIdx: idx };
  }

  // Handle unclosed "(" that wraps onto next line, e.g. "0409525721 (rick's" + "mobile)"
  const openCount = (val.match(/\(/g) ?? []).length;
  const closeCount = (val.match(/\)/g) ?? []).length;
  if (openCount > closeCount && idx + 1 < lines.length) {
    const nextLine = lines[idx + 1]?.trim() ?? '';
    if (nextLine && nextLine.includes(')') && !nextLine.includes(':')) {
      val = `${val} ${nextLine}`;
      idx++;
    }
  } else if (idx + 1 < lines.length) {
    // Handle standalone parenthetical note on next line, e.g. "(Melissa mobile)" or "(Mark)"
    const nextLine = lines[idx + 1]?.trim() ?? '';
    if (
      /^\([^()]{1,40}\)$/.test(nextLine) &&
      !/^\((?:0-2|3-17)\)/.test(nextLine)
    ) {
      val = `${val} ${nextLine}`;
      idx++;
    } else if (/^\([^()]{1,30}$/.test(nextLine) && idx + 2 < lines.length) {
      const nextLine2 = lines[idx + 2]?.trim() ?? '';
      if (/^[^()]{1,30}\)$/.test(nextLine2)) {
        val = `${val} ${nextLine} ${nextLine2}`;
        idx += 2;
      }
    }
  }

  return {
    value: val.replace(/\s+/g, ' ').trim(),
    nextIdx: idx,
  };
}

function consumeEmailValue(
  lines: string[],
  startIdx: number,
  initialRemainder: string
): { value: string; nextIdx: number } {
  let val = initialRemainder.trim();
  let idx = startIdx;

  if (!val && idx + 1 < lines.length) {
    const peek = lines[idx + 1]?.trim() ?? '';
    if (peek && !KNOWN_FIELD_PREFIX.test(peek) && !/^n\/a$/i.test(peek)) {
      val = peek;
      idx++;
    }
  }

  if (!val || /^n\/a$/i.test(val)) {
    return { value: '', nextIdx: idx };
  }

  // Stitch PDF column-wrapped email fragments (e.g. "maree.davies@heidelbergmaterial" + "s.com"
  // or "chris.hughes@launceston.tas.gov" + ".au (Chris's Email)" or "user@outlook.c" + "om")
  while (idx + 1 < lines.length) {
    const nextLine = lines[idx + 1]?.trim() ?? '';
    if (!nextLine || KNOWN_FIELD_PREFIX.test(nextLine) || ADDRESS_OR_STATE_LINE.test(nextLine)) {
      break;
    }

    // Continuation of broken email token (optional trailing parenthetical label)
    const fragMatch = nextLine.match(/^([A-Za-z0-9._+-]+)(\s*\([^)]*\))?$/);
    const openNoteMatch = nextLine.match(/^\([^()]{1,40}\)$/);

    if (fragMatch) {
      const token = fragMatch[1];
      const notePart = fragMatch[2] ?? '';
      const looksLikeWrappedEmail =
        (!val.includes('(') && !/\.(com|au|net|org|edu|gov|io|co|uk|nz|biz|info|me|live|icloud)$/i.test(val)) ||
        token.startsWith('.') ||
        (!val.includes('@') && token.includes('@'));

      if (looksLikeWrappedEmail) {
        val = `${val}${token}${notePart ? ` ${notePart.trim()}` : ''}`;
        idx++;
        continue;
      }
    } else if (openNoteMatch && !val.includes('(')) {
      val = `${val} ${nextLine}`;
      idx++;
      continue;
    }
    break;
  }

  // Handle unclosed "(" in email note across line wrap, e.g. "(Darryl's" + "Email)"
  const openCount = (val.match(/\(/g) ?? []).length;
  const closeCount = (val.match(/\)/g) ?? []).length;
  if (openCount > closeCount && idx + 1 < lines.length) {
    const nextLine = lines[idx + 1]?.trim() ?? '';
    if (nextLine && nextLine.includes(')') && !nextLine.includes(':')) {
      val = `${val} ${nextLine}`;
      idx++;
    }
  }

  return {
    value: val.replace(/\s+/g, ' ').trim(),
    nextIdx: idx,
  };
}

function dedupeContactList(items: string[]): string | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned || /^n\/a$/i.test(cleaned)) continue;
    const key = cleaned.toLowerCase().replace(/\s+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out.length > 0 ? out.join(', ') : undefined;
}

function extractContactsFromNewBookBlock(lines: string[]): {
  mobilePhone?: string;
  phone?: string;
  email?: string;
  carRego?: string;
} {
  const mobiles: string[] = [];
  const phones: string[] = [];
  const emails: string[] = [];
  const regos: string[] = [];

  const normalizedLines: string[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    let raw = lines[idx]?.trim() ?? '';
    if (!raw) continue;

    // Stitch narrow PDF column label wraps such as "Mobile" + "phone: 04..." or "Email" + "address: ..."
    const nextRaw = lines[idx + 1]?.trim() ?? '';
    if (
      /^(?:Mobile|Cell|SMS|Home|Work|Business|Daytime|After\s*hours|Secondary|Other)$/i.test(raw) &&
      /^(?:phone|number|no\.?)\s*:/i.test(nextRaw)
    ) {
      raw = `${raw} ${nextRaw}`;
      idx++;
    } else if (/^Email$/i.test(raw) && /^address\s*:/i.test(nextRaw)) {
      raw = `${raw} ${nextRaw}`;
      idx++;
    }

    // Split ONLY if multiple "Label: Value" contact pairs were placed on the same horizontal PDF line
    const colonCount = (raw.match(/:/g) ?? []).length;
    if (colonCount >= 2) {
      const segments = raw.split(
        /(?<=:\s*\S[^:]*?)\s+(?=(?:Mobile(?:\s+phone|\s+number|\s+no\.?)?|Home\s+phone|Work\s+phone|Business\s+phone|After\s+hours\s+phone|Phone(?:\s+number|\s+no\.?)?|Telephone|Landline|Email(?:\s+address)?|E-mail|Car\s+licen[cs]e(?:\s+plate)?|Registration)\s*:)/i
      );
      for (const seg of segments) {
        if (seg.trim()) normalizedLines.push(seg.trim());
      }
    } else {
      normalizedLines.push(raw);
    }
  }

  for (let i = 0; i < normalizedLines.length; i++) {
    const line = normalizedLines[i]?.trim() ?? '';
    if (!line) continue;

    const mobMatch = line.match(MOBILE_LABEL_REGEX);
    if (mobMatch) {
      const consumed = consumePhoneOrMobileValue(normalizedLines, i, mobMatch[1]);
      if (consumed.value) {
        mobiles.push(consumed.value);
      }
      i = consumed.nextIdx;
      continue;
    }

    const phoneMatch = line.match(PHONE_LABEL_REGEX);
    if (phoneMatch) {
      const rawLabel = phoneMatch[1].trim();
      const consumed = consumePhoneOrMobileValue(normalizedLines, i, phoneMatch[2]);
      if (consumed.value) {
        let formatted = consumed.value;
        // Preserve subtype qualifier if NewBook exports Home/Work/After-hours phone without parentheses
        if (/^(Home|Work|Business|Daytime|After\s*hours)\b/i.test(rawLabel) && !formatted.includes('(')) {
          const shortQualifier = rawLabel.replace(/\s*phone$/i, '').trim();
          formatted = `${formatted} (${shortQualifier})`;
        }
        phones.push(formatted);
      }
      i = consumed.nextIdx;
      continue;
    }

    const emailMatch = line.match(EMAIL_LABEL_REGEX);
    if (emailMatch) {
      const consumed = consumeEmailValue(normalizedLines, i, emailMatch[1]);
      if (consumed.value && consumed.value.includes('@')) {
        emails.push(consumed.value);
      }
      i = consumed.nextIdx;
      continue;
    }

    const regoMatch = line.match(REGO_LABEL_REGEX);
    if (regoMatch) {
      const regoVal = regoMatch[1].trim();
      if (regoVal && !/^n\/a$/i.test(regoVal)) {
        regos.push(regoVal);
      }
    }
  }

  return {
    mobilePhone: dedupeContactList(mobiles),
    phone: dedupeContactList(phones),
    email: dedupeContactList(emails),
    carRego: dedupeContactList(regos),
  };
}

export function buildPaxBreakdownLabel(
  adults: number,
  children: number,
  infants: number,
  pets = 0
): string {
  const parts: string[] = [];
  if (adults > 0) parts.push(`${adults} Adult${adults === 1 ? '' : 's'}`);
  if (children > 0) parts.push(`${children} Child${children === 1 ? '' : 'ren'}`);
  if (infants > 0) parts.push(`${infants} Infant${infants === 1 ? '' : 's'}`);
  if (parts.length === 0) parts.push('1 Guest');
  if (pets > 0) parts.push(`${pets} Pet${pets === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function buildPaxBreakdownNote(
  adults: number,
  children: number,
  infants: number,
  pets: number,
  category: string,
  isAnnual: boolean,
  isWaitlist: boolean,
  groupName?: string
): string {
  const paxText = buildPaxBreakdownLabel(adults, children, infants, pets);
  const groupSuffix = groupName ? ` · Group: ${groupName}` : '';
  if (isWaitlist) {
    return `${paxText} · Waitlist (${category})${groupSuffix}`;
  }
  if (isAnnual) {
    return `${paxText} · Annual Site${groupSuffix}`;
  }
  return `${paxText} · ${category}${groupSuffix}`;
}

export function classifyStayingSiteGroup(
  category: string,
  site: string,
  isAnnual: boolean,
  isWaitlist: boolean
): StayingSiteGroup {
  if (isWaitlist) return 'waitlist';
  if (isAnnual) return 'annual';

  const combined = `${category} ${site}`;
  if (/\b(powered|unpowered|ensuite\s+sites?|tent\s+sites?|camp\s*sites?|caravan\s+sites?)\b/i.test(combined)) {
    return 'powered_unpowered';
  }
  if (/\b(cabin|villa|chalet|cottage|studio|glamping|bunkhouse|motel|apartment|unit)\b/i.test(combined)) {
    return 'other_onsite';
  }
  return 'powered_unpowered';
}

function finalizeStayingResult(
  rep: SavedReportFile,
  reportDateIso: string,
  shortStayGuests: ParsedStayingGuestEntry[],
  annualGuests: ParsedStayingGuestEntry[],
  cancelledBookingsSkipped: number
): ParsedStayingListResult | null {
  const allGuests = [...shortStayGuests, ...annualGuests];
  if (allGuests.length === 0) {
    return null;
  }

  let potentialTotalGuestsCount = 0;
  let annualGuestsCount = 0;
  let annualPhysicalSiteGuestsCount = 0;
  let annualWaitlistGuestsCount = 0;
  let onsitePotentialGuestsCount = 0;
  let poweredUnpoweredGuestsCount = 0;
  let otherOnsiteGuestsCount = 0;
  let waitlistGuestsExcludedCount = 0;

  let stayingListBookingsCount = 0;
  let annualBookingsCount = 0;
  let annualPhysicalSitesCount = 0;
  let annualWaitlistBookingsCount = 0;
  let inHouseBookingsCount = 0;
  let onsiteBookingsCount = 0;
  let poweredUnpoweredBookingsCount = 0;
  let otherOnsiteBookingsCount = 0;
  let waitlistBookingsExcludedCount = 0;
  let groupBookingsCount = 0;

  for (const g of allGuests) {
    const pax = g.guestsCount;
    stayingListBookingsCount++;
    potentialTotalGuestsCount += pax;
    if (g.groupName) {
      groupBookingsCount++;
    }

    if (g.isWaitlist) {
      waitlistBookingsExcludedCount++;
      waitlistGuestsExcludedCount += pax;
    } else {
      onsiteBookingsCount++;
      onsitePotentialGuestsCount += pax;
      if (g.siteGroup === 'powered_unpowered') {
        poweredUnpoweredBookingsCount++;
        poweredUnpoweredGuestsCount += pax;
      } else if (g.siteGroup === 'other_onsite') {
        otherOnsiteBookingsCount++;
        otherOnsiteGuestsCount += pax;
      }
    }

    if (g.isAnnual) {
      annualBookingsCount++;
      annualGuestsCount += pax;
      if (g.isWaitlist) {
        annualWaitlistBookingsCount++;
        annualWaitlistGuestsCount += pax;
      } else {
        annualPhysicalSitesCount++;
        annualPhysicalSiteGuestsCount += pax;
      }
    } else {
      inHouseBookingsCount++;
    }
  }

  // Standing invariant: In-House Guests = Potential Total Guests minus Annual Guests on Staying List
  const inHouseGuestsCount = Math.max(0, potentialTotalGuestsCount - annualGuestsCount);

  return {
    sourceReportId: rep.id,
    sourceFileName: rep.fileName,
    reportDate: reportDateIso,
    groupBookingsCount,
    potentialTotalGuestsCount,
    annualGuestsCount,
    annualPhysicalSiteGuestsCount,
    annualWaitlistGuestsCount,
    inHouseGuestsCount,
    onsitePotentialGuestsCount,
    poweredUnpoweredGuestsCount,
    otherOnsiteGuestsCount,
    stayingListBookingsCount,
    annualBookingsCount,
    annualPhysicalSitesCount,
    annualWaitlistBookingsCount,
    inHouseBookingsCount,
    onsiteBookingsCount,
    poweredUnpoweredBookingsCount,
    otherOnsiteBookingsCount,
    waitlistGuestsExcludedCount,
    waitlistBookingsExcludedCount,
    cancelledBookingsSkipped,
    guests: allGuests,
  };
}

function parseNewBookPdfStayingList(rep: SavedReportFile): ParsedStayingListResult | null {
  const rawText = rep.contentText ?? '';
  if (!/Booking\s+#\d+/i.test(rawText)) {
    return null;
  }

  const resolvedDate = extractStayingListReportDateIso(rawText, rep.reportDate);
  const lines = rawText.split(/\r?\n/);
  let currentSection = 'Powered Site';

  interface RawBookingBlock {
    bookingNum: string;
    section: string;
    lines: string[];
  }

  const blocks: RawBookingBlock[] = [];
  let currentBlock: RawBookingBlock | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Match NewBook section headers such as "Powered Site (13)", "Unpowered Sites (2)", "Annual Site (50)", "Waitlist - Annual (13)"
    const secMatch = line.match(/^([A-Za-z][A-Za-z0-9\s\-/]+?)\s*\((\d+)\)$/);
    if (
      secMatch &&
      !/^(Children|Infants|Payment|Page|Printed|Between)\b/i.test(line) &&
      !/mobile|email|phone|work|home/i.test(line)
    ) {
      currentSection = secMatch[1].trim();
      continue;
    }

    const bkMatch = line.match(/^Booking\s+#(\d+)\b(.*)$/i);
    if (bkMatch) {
      if (currentBlock) {
        blocks.push(currentBlock);
      }
      const trailing = bkMatch[2]?.trim() ?? '';
      currentBlock = {
        bookingNum: bkMatch[1],
        section: currentSection,
        lines: trailing ? [`Booking #${bkMatch[1]}`, trailing] : [line],
      };
      continue;
    }

    if (currentBlock) {
      currentBlock.lines.push(line);
    }
  }

  if (currentBlock) {
    blocks.push(currentBlock);
  }

  if (blocks.length === 0) {
    return null;
  }

  let cancelledBookingsSkipped = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];

  for (const blk of blocks) {
    const joined = blk.lines.join('\n');

    // Cancelled bookings are listed with "Cancelled On: <date>" or a non-empty "Booking Cancellation Reason:"
    const cancelReasonMatch = joined.match(/^Booking\s+Cancellation\s+Reason:\s*(.+)$/im);
    const hasCancelReason = Boolean(
      cancelReasonMatch &&
        cancelReasonMatch[1].trim() &&
        !/^(?:n\/a|none|no\s+cancellation\s+reason)$/i.test(cancelReasonMatch[1].trim())
    );
    if (/^Cancelled\s+On:/im.test(joined) || hasCancelReason) {
      cancelledBookingsSkipped++;
      continue;
    }

    const siteMatch = joined.match(/^Site:\s*(.+)$/im);
    const site = siteMatch ? siteMatch[1].trim() : blk.section;

    const arrivalMatch = joined.match(/^Arrival:\s*(.+)$/im);
    const departureMatch = joined.match(/^Departure:\s*(.+)$/im);
    const arrivalLabel = arrivalMatch ? cleanShortDate(arrivalMatch[1]) : '';
    const departureLabel = departureMatch ? cleanShortDate(departureMatch[1]) : '';
    const stayDates =
      arrivalLabel && departureLabel
        ? `${arrivalLabel} – ${departureLabel}`
        : arrivalLabel || departureLabel || resolvedDate;

    const repeatBillingMatch = joined.match(/^Repeat\s+Billing:\s*(.+)$/im);
    const quotedRatesMatch = joined.match(/^Quoted\s+Rates:\s*(.+)$/im);
    const classificationText = `${blk.section} ${site} ${repeatBillingMatch?.[1] ?? ''} ${quotedRatesMatch?.[1] ?? ''}`;

    const isWaitlist =
      /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(
        `${blk.section} ${site} ${repeatBillingMatch?.[1] ?? ''} ${quotedRatesMatch?.[1] ?? ''}`
      );
    const isAnnual = /\bannual\b|\bpermanent\b/i.test(classificationText);

    const adultsMatch = joined.match(/\bAdults\s*:\s*(\d+)/i);
    const childrenMatch = joined.match(/\bChildren(?:\s*\([^)]*\))?\s*:\s*(\d+)/i);
    const infantsMatch = joined.match(/\bInfants(?:\s*\([^)]*\))?\s*:\s*(\d+)/i);
    const petsMatch = joined.match(/\bPets(?:\s*\([^)]*\))?\s*:\s*(\d+)/i);

    const adults = adultsMatch ? Number.parseInt(adultsMatch[1], 10) : 0;
    const children = childrenMatch ? Number.parseInt(childrenMatch[1], 10) : 0;
    const infants = infantsMatch ? Number.parseInt(infantsMatch[1], 10) : 0;
    const pets = petsMatch ? Number.parseInt(petsMatch[1], 10) : 0;
    const hasExplicitPax = Boolean(adultsMatch || childrenMatch || infantsMatch);
    const pax = hasExplicitPax ? Math.max(0, adults + children + infants) : 1;

    const guestName = extractGuestNameFromNewBookBlock(blk.lines);
    const contacts = extractContactsFromNewBookBlock(blk.lines);
    const groupMatch = joined.match(/^(?:Booking\s+Group|Group(?:\s+Booking)?)\s*:\s*(.+)$/im);
    const groupName =
      groupMatch && groupMatch[1].trim() && !/^n\/a$/i.test(groupMatch[1].trim())
        ? groupMatch[1].trim()
        : undefined;
    const bookingRef = `#${blk.bookingNum}`;
    const siteGroup = classifyStayingSiteGroup(blk.section, site, isAnnual, isWaitlist);
    const paxBreakdown = buildPaxBreakdownLabel(
      hasExplicitPax ? adults : pax,
      children,
      infants,
      pets
    );

    const entry: ParsedStayingGuestEntry = {
      id: `gst-${blk.bookingNum}`,
      bookingRef,
      name: guestName,
      site,
      category: blk.section,
      siteGroup,
      guestsCount: pax,
      adults: hasExplicitPax ? adults : pax,
      children,
      infants,
      pets,
      paxBreakdown,
      hasExplicitPax,
      mobilePhone: contacts.mobilePhone,
      phone: contacts.phone,
      email: contacts.email,
      carRego: contacts.carRego,
      isAnnual,
      isWaitlist,
      groupName,
      stayDates,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(
        hasExplicitPax ? adults : pax,
        children,
        infants,
        pets,
        blk.section,
        isAnnual,
        isWaitlist,
        groupName
      ),
    };

    if (isAnnual) {
      annualGuests.push(entry);
    } else {
      shortStayGuests.push(entry);
    }
  }

  return finalizeStayingResult(
    rep,
    resolvedDate,
    shortStayGuests,
    annualGuests,
    cancelledBookingsSkipped
  );
}

function splitCsvLineSimple(line: string, delimiter: ',' | '\t' | '|'): string[] {
  if (delimiter === '|') {
    const trimmed = line.replace(/^\||\|$/g, '');
    return trimmed.split('|').map((c) => c.trim());
  }
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function extractFullTabularRows(rep: SavedReportFile): { headers: string[]; rows: string[][] } {
  const text = (rep.contentText ?? '').trim();
  if (text && !/^Unable to read report/i.test(text)) {
    const rawLines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !/^===\s*Sheet:/i.test(l) && !/^\|?\s*[-:]+\s*(\|\s*[-:]+\s*)+\|?$/.test(l));

    if (rawLines.length >= 2) {
      const sample = rawLines[0];
      const delimiter: ',' | '\t' | '|' = sample.includes('\t')
        ? '\t'
        : sample.split('|').length >= 4
        ? '|'
        : ',';
      const parsedLines = rawLines.map((l) => splitCsvLineSimple(l, delimiter));
      const headerIdx = parsedLines.findIndex(
        (cols) =>
          cols.length >= 3 &&
          cols.some((c) => /\b(guest|name|site|booking|arrival|adults|mobile|phone)\b/i.test(c))
      );
      if (headerIdx >= 0 && headerIdx + 1 < parsedLines.length) {
        const headers = parsedLines[headerIdx];
        const rows = parsedLines
          .slice(headerIdx + 1)
          .filter((r) => r.some((cell) => cell.length > 0));
        if (rows.length > (rep.previewRows?.length ?? 0)) {
          return { headers, rows };
        }
      }
    }
  }

  return {
    headers: rep.previewHeaders ?? [],
    rows: rep.previewRows ?? [],
  };
}

function parseTabularStayingList(rep: SavedReportFile): ParsedStayingListResult | null {
  const { headers, rows } = extractFullTabularRows(rep);
  if (headers.length === 0 || rows.length === 0) {
    return null;
  }

  const findCol = (re: RegExp, excludeRe?: RegExp) =>
    headers.findIndex((h) => {
      const clean = h.trim();
      return re.test(clean) && (!excludeRe || !excludeRe.test(clean));
    });

  const statusIdx = findCol(/\b(status|state)\b/i);
  const siteIdx = findCol(/\b(site|cabin|room|unit|location)\b/i);
  const categoryIdx = findCol(/\b(category|type|rate|tariff|billing)\b/i);
  const guestIdx = findCol(/\b(guest|name|client|customer)\b/i, /\bcompany\b/i);
  const bookingIdx = findCol(/\b(booking|ref|id|reservation)\b/i);
  const arrivalIdx = findCol(/\b(arrival|arrive|check.?in|from)\b/i);
  const departureIdx = findCol(/\b(departure|depart|check.?out|to)\b/i);
  const paxIdx = findCol(/\b(guests|pax|occupants|total\s*guests|people)\b/i);
  const adultsIdx = findCol(/\badults?\b/i);
  const childrenIdx = findCol(/\bchild(ren)?\b/i);
  const infantsIdx = findCol(/\binfants?\b/i);
  const petsIdx = findCol(/\bpets?\b/i);
  const mobileIdx = findCol(/\b(mobile|cell|sms|mob)\b/i);
  const phoneIdx = findCol(/\b(phone|telephone|landline|tel)\b/i, /\b(mobile|cell|sms|mob)\b/i);
  const homePhoneIdx = findCol(/\bhome\s*phone\b/i);
  const workPhoneIdx = findCol(/\bwork\s*phone\b/i);
  const emailIdx = findCol(/\b(email|e-mail)\b/i);
  const regoIdx = findCol(/\b(rego|registration|licen[cs]e\s*plate|vehicle)\b/i);

  const groupColIdx = findCol(/\b(group|group\s*name|group\s*booking)\b/i);

  let cancelledBookingsSkipped = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];
  let activeGroupName: string | undefined;
  let remainingGroupMembers = 0;

  rows.forEach((row, idx) => {
    const statusVal = statusIdx >= 0 ? (row[statusIdx] ?? '').trim() : '';
    if (/\bcancel/i.test(statusVal)) {
      cancelledBookingsSkipped++;
      return;
    }

    const rawSiteCell = (siteIdx >= 0 ? row[siteIdx] : '')?.trim() || '';
    const rawNameCell = (guestIdx >= 0 ? row[guestIdx] : '')?.trim() || '';

    // Detect NewBook Group Booking summary wrapper rows (e.g. Site = "2 Bookings" or Guest = "Swain - Group")
    const groupCountMatch = rawSiteCell.match(/^(\d+)\s+Bookings?$/i);
    if (groupCountMatch) {
      activeGroupName =
        rawNameCell.replace(/\s*-\s*Group$/i, '').trim() || rawNameCell || 'Group Booking';
      remainingGroupMembers = Number.parseInt(groupCountMatch[1], 10) || 0;
      return;
    }

    const explicitGroupCol = groupColIdx >= 0 ? (row[groupColIdx] ?? '').trim() : '';
    let rowGroupName = explicitGroupCol || undefined;
    if (!rowGroupName && activeGroupName && remainingGroupMembers > 0) {
      rowGroupName = activeGroupName;
      remainingGroupMembers--;
      if (remainingGroupMembers <= 0) {
        activeGroupName = undefined;
      }
    }

    const site = rawSiteCell || 'Assigned Site';
    const category = (categoryIdx >= 0 ? row[categoryIdx] : '')?.trim() || 'Powered Site';
    const name = rawNameCell || `Guest ${idx + 1}`;
    const rawBookingRef = (bookingIdx >= 0 ? row[bookingIdx] : '')?.trim() || `${idx + 1}`;
    const bookingRef = rawBookingRef.startsWith('#') ? rawBookingRef : `#${rawBookingRef}`;
    const arr = (arrivalIdx >= 0 ? row[arrivalIdx] : '')?.trim() || '';
    const dep = (departureIdx >= 0 ? row[departureIdx] : '')?.trim() || '';
    const stayDates = arr && dep ? `${arr} – ${dep}` : arr || dep || rep.reportDate;

    let pax = 1;
    let adults = 0;
    let children = 0;
    let infants = 0;
    const pets = petsIdx >= 0 ? Number.parseInt(row[petsIdx] ?? '0', 10) || 0 : 0;
    let hasExplicitPax = false;

    if (adultsIdx >= 0 || childrenIdx >= 0 || infantsIdx >= 0) {
      adults = Number.parseInt(adultsIdx >= 0 ? row[adultsIdx] ?? '0' : '0', 10) || 0;
      children = Number.parseInt(childrenIdx >= 0 ? row[childrenIdx] ?? '0' : '0', 10) || 0;
      infants = Number.parseInt(infantsIdx >= 0 ? row[infantsIdx] ?? '0' : '0', 10) || 0;
      pax = Math.max(0, adults + children + infants);
      hasExplicitPax = true;
    } else if (paxIdx >= 0) {
      const parsedPax = Number.parseInt(row[paxIdx] ?? '1', 10);
      pax = Number.isFinite(parsedPax) && parsedPax >= 0 ? parsedPax : 1;
      adults = pax;
      hasExplicitPax = true;
    } else {
      adults = 1;
    }

    const mobilePhone = dedupeContactList([
      mobileIdx >= 0 ? row[mobileIdx] ?? '' : '',
    ]);
    const phone = dedupeContactList([
      phoneIdx >= 0 ? row[phoneIdx] ?? '' : '',
      homePhoneIdx >= 0 && row[homePhoneIdx]?.trim() ? `${row[homePhoneIdx].trim()} (Home)` : '',
      workPhoneIdx >= 0 && row[workPhoneIdx]?.trim() ? `${row[workPhoneIdx].trim()} (Work)` : '',
    ]);
    const email = dedupeContactList([emailIdx >= 0 ? row[emailIdx] ?? '' : '']);
    const carRego = dedupeContactList([regoIdx >= 0 ? row[regoIdx] ?? '' : '']);

    const combinedClass = `${site} ${category} ${statusVal}`;
    const isWaitlist = /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(combinedClass);
    const isAnnual = /\bannual\b|\bpermanent\b/i.test(combinedClass);
    const siteGroup = classifyStayingSiteGroup(category, site, isAnnual, isWaitlist);
    const paxBreakdown = buildPaxBreakdownLabel(adults, children, infants, pets);

    const entry: ParsedStayingGuestEntry = {
      id: `gst-${rawBookingRef.replace(/[^a-zA-Z0-9_-]/g, '') || idx + 1}`,
      bookingRef,
      name,
      site,
      category,
      siteGroup,
      guestsCount: pax,
      adults,
      children,
      infants,
      pets,
      paxBreakdown,
      hasExplicitPax,
      mobilePhone,
      phone,
      email,
      carRego,
      isAnnual,
      isWaitlist,
      groupName: rowGroupName,
      stayDates,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(
        adults,
        children,
        infants,
        pets,
        category,
        isAnnual,
        isWaitlist,
        rowGroupName
      ),
    };

    if (isAnnual) {
      annualGuests.push(entry);
    } else {
      shortStayGuests.push(entry);
    }
  });

  return finalizeStayingResult(
    rep,
    rep.reportDate,
    shortStayGuests,
    annualGuests,
    cancelledBookingsSkipped
  );
}

const TABULAR_DATE_TOKEN =
  '(?:\\d{1,2}\\s+[A-Za-z]{3,9}\\s+20\\d{2}|\\d{1,2}\\/\\d{1,2}\\/20\\d{2})';
const TABULAR_TIME_CAPTURE = '(?:\\s+(\\d{1,2}:\\d{2}(?:\\s*[AP]M)?))?';
const TABULAR_RECORD_DATE_RE = new RegExp(
  `^#(\\d{3,})\\s+(.+?)\\s+(${TABULAR_DATE_TOKEN})${TABULAR_TIME_CAPTURE}\\s+(?:[-–—]\\s*)?(${TABULAR_DATE_TOKEN})${TABULAR_TIME_CAPTURE}(.*)$`,
  'i'
);

const TABULAR_SITE_SPLIT_RE =
  /^(.+?)\s+((?:Waitlist\s*-\s*[A-Za-z0-9\s\-/&']+?|The\s+Cabin\s+By\s+The\s+Sea(?:\s+Cabin)?|Powered\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Unpowered\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Annual\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Ensuite\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Camp\s*Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Tent\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Caravan\s+Sites?(?:\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?)?|Deluxe\s+Cabins?(?:\s+[A-Za-z0-9-]+)?|Park\s+Cabins?(?:\s+[A-Za-z0-9-]+)?|Cabins?(?:\s+[A-Za-z0-9-]+)?|Villas?(?:\s+[A-Za-z0-9-]+)?|Site\s+[A-Za-z0-9]+(?:\s+[A-Za-z])?(?:\s*-\s*[A-Za-z0-9\s]+)?))$/i;

interface AssembledTabularRow {
  section: string;
  text: string;
}

/**
 * Collects multi-line wrapped `#NNNN` records from NewBook tabular PDFs
 * (such as `Staying_List.pdf`, `Bookings_List.pdf`, `Checked_In_List.pdf`),
 * cleanly handling guest names and site labels that wrap across 2-4 PDF lines
 * (e.g. `Stacey & Hayden\nCarpenter` or `Unpowered Sites 52 -\nMH`).
 */
function assembleNewBookTabularPdfRows(rawText: string): AssembledTabularRow[] {
  const lines = rawText.split(/\r?\n/);
  const assembled: AssembledTabularRow[] = [];
  let currentSection = 'Powered Site';
  let currentRecordParts: string[] | null = null;
  let currentRecordSection = currentSection;

  const flush = () => {
    if (currentRecordParts && currentRecordParts.length > 0) {
      assembled.push({
        section: currentRecordSection,
        text: currentRecordParts.join(' ').replace(/\s+/g, ' ').trim(),
      });
    }
    currentRecordParts = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Page markers, footers, and column headers terminate an open row
    if (
      /^---\s*Page\b/i.test(line) ||
      /^Printed\s+\d/i.test(line) ||
      /^Page\s+\d+\s+of\s+\d+/i.test(line) ||
      /^Total\b/i.test(line) ||
      /^(?:Booking|Ref)\s+Guest\s+Site\b/i.test(line) ||
      /^Booking\s+ID\s+Booking\s+Name\b/i.test(line) ||
      /^No\s+Bookings\s+were\s+found\b/i.test(line) ||
      /^Bridport\s+Seaside\s+Caravan\s+Park$/i.test(line) ||
      /^(?:Bookings\s+)?Stay(?:ing)?\s+List$/i.test(line) ||
      /^(?:Bookings|Checked\s+In|Checked\s+Out|Due\s+to\s+Depart|Arrivals?|Departures?)\s+List\b/i.test(
        line
      ) ||
      /^For\s+\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}/i.test(line)
    ) {
      flush();
      continue;
    }

    // Section headers such as "Powered Site (13)", "Unpowered Sites (5)", "Annual Site (50)", "Waitlist - Annual (3)"
    const secMatch = line.match(/^([A-Za-z][A-Za-z0-9\s\-/&']+?)\s*\((\d+)\)$/);
    if (
      secMatch &&
      !/^(Children|Infants|Payment|Page|Printed|Between)\b/i.test(line) &&
      !/mobile|email|phone|work|home/i.test(line)
    ) {
      flush();
      currentSection = secMatch[1].trim();
      continue;
    }

    if (/^#\d{3,}\b/.test(line)) {
      flush();
      currentRecordParts = [line];
      currentRecordSection = currentSection;
      continue;
    }

    if (currentRecordParts) {
      currentRecordParts.push(line);
    }
  }

  flush();
  return assembled;
}

function splitGuestAndSite(
  beforeDates: string,
  fallbackSection: string
): { guestName: string; site: string; category: string } | null {
  const cleaned = beforeDates.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const siteMatch = cleaned.match(TABULAR_SITE_SPLIT_RE);
  if (siteMatch) {
    const guestName = siteMatch[1].trim();
    const site = siteMatch[2].trim();
    let category = fallbackSection;
    if (/^Waitlist\b/i.test(site)) category = 'Waitlist - Annual';
    else if (/^Annual\b/i.test(site)) category = 'Annual Site';
    else if (/^Unpowered\b/i.test(site)) category = 'Unpowered Sites';
    else if (/^Powered\b/i.test(site)) category = 'Powered Site';
    else if (/cabin|villa/i.test(site)) category = 'Cabin';
    return { guestName, site, category };
  }

  // Fallback when a section-grouped Stay List prints only the numeric site code (e.g. "52 - MH", "185 A", "209B", or "132")
  const shortCodeMatch = cleaned.match(
    /^(.+?)\s+(\d{1,3}(?:\s*[A-Z])?(?:\s*-\s*(?:MH|walk\s+to|[A-Z]{1,4}))?)$/i
  );
  if (shortCodeMatch) {
    const guestName = shortCodeMatch[1].trim();
    const siteCode = shortCodeMatch[2].trim();
    const prefix = fallbackSection && !/^Site$/i.test(fallbackSection) ? fallbackSection : 'Site';
    return {
      guestName,
      site: `${prefix} ${siteCode}`.replace(/\s+/g, ' ').trim(),
      category: fallbackSection || 'Powered Site',
    };
  }

  return null;
}

function parseNewBookTabularPdfStayingList(rep: SavedReportFile): ParsedStayingListResult | null {
  const rawText = rep.contentText ?? '';
  if (!/#\d{3,}\b/.test(rawText)) {
    return null;
  }

  const resolvedDate = extractStayingListReportDateIso(rawText, rep.reportDate);
  const rows = assembleNewBookTabularPdfRows(rawText);
  if (rows.length === 0) {
    return null;
  }

  let cancelledBookingsSkipped = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];
  let activeGroupName: string | undefined;
  let remainingGroupMembers = 0;

  for (const row of rows) {
    const m = row.text.match(TABULAR_RECORD_DATE_RE);
    if (!m) continue;

    const bookingNum = m[1];
    const beforeDates = m[2].trim();
    const arrDate = cleanShortDate(m[3]);
    const depDate = cleanShortDate(m[5]);
    const tail = m[7]?.trim() ?? '';

    const isCancelled = /\bcancelled\b/i.test(tail);

    // Group Booking summary wrapper row (e.g. `#2741 Swain Dec/Jan 26/27 - Group 2 Bookings 27 Dec 2026 ...`)
    // Do NOT add the parent wrapper as a fake site; tag the next N child bookings with `groupName`.
    const groupHeaderMatch = beforeDates.match(/^(.+?)\s+(\d+)\s+Bookings?$/i);
    if (groupHeaderMatch) {
      if (isCancelled) {
        activeGroupName = undefined;
        remainingGroupMembers = 0;
      } else {
        activeGroupName = cleanNewBookGroupLabel(groupHeaderMatch[1]);
        remainingGroupMembers = Number.parseInt(groupHeaderMatch[2], 10) || 0;
      }
      continue;
    }

    if (isCancelled) {
      if (remainingGroupMembers > 0) {
        remainingGroupMembers--;
        if (remainingGroupMembers <= 0) activeGroupName = undefined;
      }
      cancelledBookingsSkipped++;
      continue;
    }

    const split = splitGuestAndSite(beforeDates, row.section);
    if (!split) continue;

    let rowGroupName: string | undefined;
    if (activeGroupName && remainingGroupMembers > 0) {
      rowGroupName = activeGroupName;
      remainingGroupMembers--;
      if (remainingGroupMembers <= 0) {
        activeGroupName = undefined;
      }
    }

    const emailMatches = tail.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
    const phoneTokens =
      tail.match(/(?:\+?61\s*0?[23478]|0[23478])(?:[\s()-]*\d){8}\b/g)?.map((t) => t.trim()) ?? [];

    const mobiles: string[] = [];
    const landlines: string[] = [];
    for (const tok of phoneTokens) {
      const compact = tok.replace(/[\s()-]/g, '');
      if (/^(?:\+?610?4|04)/.test(compact)) {
        mobiles.push(tok);
      } else {
        landlines.push(tok);
      }
    }

    const adultsLabeled = tail.match(/\bAdults?\s*:?\s*(\d+)/i);
    const childrenLabeled = tail.match(/\bChild(?:ren)?\s*:?\s*(\d+)/i);
    const infantsLabeled = tail.match(/\bInfants?\s*:?\s*(\d+)/i);
    const petsLabeled = tail.match(/\bPets?\s*:?\s*(\d+)/i);
    const slashPaxMatch = tail.match(/(?:^|\s)(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{1,2}))?(?:\s|$)/);
    const shortPaxMatch = tail.match(/\b(\d{1,2})A(?:\s+(\d{1,2})C)?(?:\s+(\d{1,2})I)?\b/i);

    let adults = 0;
    let children = 0;
    let infants = 0;
    const pets = petsLabeled ? Number.parseInt(petsLabeled[1], 10) : 0;
    let hasExplicitPax = false;

    if (adultsLabeled || childrenLabeled || infantsLabeled) {
      adults = adultsLabeled ? Number.parseInt(adultsLabeled[1], 10) : 0;
      children = childrenLabeled ? Number.parseInt(childrenLabeled[1], 10) : 0;
      infants = infantsLabeled ? Number.parseInt(infantsLabeled[1], 10) : 0;
      hasExplicitPax = true;
    } else if (slashPaxMatch) {
      adults = Number.parseInt(slashPaxMatch[1], 10) || 0;
      children = Number.parseInt(slashPaxMatch[2], 10) || 0;
      infants = slashPaxMatch[3] ? Number.parseInt(slashPaxMatch[3], 10) || 0 : 0;
      hasExplicitPax = true;
    } else if (shortPaxMatch) {
      adults = Number.parseInt(shortPaxMatch[1], 10) || 0;
      children = shortPaxMatch[2] ? Number.parseInt(shortPaxMatch[2], 10) || 0 : 0;
      infants = shortPaxMatch[3] ? Number.parseInt(shortPaxMatch[3], 10) || 0 : 0;
      hasExplicitPax = true;
    } else {
      const strippedContacts = tail
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')
        .replace(/(?:\+?61\s*0?[23478]|0[23478])(?:[\s()-]*\d){8}\b/g, ' ')
        .replace(/\$[\d,.]+/g, ' ')
        .replace(/\b(?:DR|CR)\b/g, ' ');
      const smallNums = (strippedContacts.match(/\b([0-9]|1[0-9])\b/g) ?? []).map((n) =>
        Number.parseInt(n, 10)
      );
      if (smallNums.length >= 2) {
        adults = smallNums[0] ?? 1;
        children = smallNums[1] ?? 0;
        infants = smallNums[2] ?? 0;
        hasExplicitPax = true;
      } else {
        adults = 1;
        children = 0;
        infants = 0;
        hasExplicitPax = false;
      }
    }

    const pax = Math.max(1, adults + children + infants);
    const combinedClass = `${row.section} ${split.category} ${split.site}`;
    const isWaitlist = /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(combinedClass);
    const isAnnual = /\bannual\b|\bpermanent\b/i.test(combinedClass);
    const siteGroup = classifyStayingSiteGroup(split.category, split.site, isAnnual, isWaitlist);
    const paxBreakdown = buildPaxBreakdownLabel(adults || pax, children, infants, pets);

    const entry: ParsedStayingGuestEntry = {
      id: `gst-${bookingNum}`,
      bookingRef: `#${bookingNum}`,
      name: split.guestName,
      site: split.site,
      category: split.category,
      siteGroup,
      guestsCount: pax,
      adults: adults || pax,
      children,
      infants,
      pets,
      paxBreakdown,
      hasExplicitPax,
      mobilePhone: dedupeContactList(mobiles),
      phone: dedupeContactList(landlines),
      email: dedupeContactList(emailMatches),
      isAnnual,
      isWaitlist,
      groupName: rowGroupName,
      stayDates: `${arrDate} – ${depDate}`,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(
        adults || pax,
        children,
        infants,
        pets,
        split.category,
        isAnnual,
        isWaitlist,
        rowGroupName
      ),
    };

    if (isAnnual) {
      annualGuests.push(entry);
    } else {
      shortStayGuests.push(entry);
    }
  }

  return finalizeStayingResult(
    rep,
    resolvedDate,
    shortStayGuests,
    annualGuests,
    cancelledBookingsSkipped
  );
}

function parseSingleStayingReport(rep: SavedReportFile): ParsedStayingListResult | null {
  const pdfParsed = parseNewBookPdfStayingList(rep);
  if (pdfParsed) return pdfParsed;

  const pdfTabularParsed = parseNewBookTabularPdfStayingList(rep);
  if (pdfTabularParsed) return pdfTabularParsed;

  const tabularParsed = parseTabularStayingList(rep);
  if (tabularParsed) return tabularParsed;

  return null;
}

function normalizeCrossRefName(name: string): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeCrossRefSite(site: string): string {
  const s = (site ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const numMatch = s.match(/\b0*(\d+)(?:\s*([a-z]))?(?![a-z0-9])/);
  if (numMatch && !/\bwait\s*list\b/i.test(s)) {
    const isAnnual = /\bannual\b/.test(s);
    const isCabin = /\bcabin\b/.test(s);
    const suffix = numMatch[2] && !/^(?:m|v)$/.test(numMatch[2]) ? numMatch[2] : '';
    return `${isAnnual ? 'annual' : isCabin ? 'cabin' : 'site'}:${numMatch[1]}${suffix}`;
  }
  return s;
}

function mergeContactValues(primary?: string, reference?: string): string | undefined {
  const items: string[] = [];
  if (primary) items.push(...primary.split(',').map((s) => s.trim()));
  if (reference) items.push(...reference.split(',').map((s) => s.trim()));
  return dedupeContactList(items);
}

/**
 * Cross-references guest contact details (Mobile Phone, Phone, Email, Car Rego — plus
 * Adult/Child/Infant pax counts ONLY when omitted on the Staying List) from
 * `Bookings_Staying_List.pdf` onto the authoritative `Staying_List` guest roster.
 * Never adds, drops, or replaces sites/guests/group bookings from `Staying_List`.
 */
export function enrichStayingListWithContactReference(
  primary: ParsedStayingListResult,
  contactRef: ParsedStayingListResult
): ParsedStayingListResult {
  const byBookingDigits = new Map<string, ParsedStayingGuestEntry>();
  const bySiteAndName = new Map<string, ParsedStayingGuestEntry>();
  const byNameUnique = new Map<string, ParsedStayingGuestEntry | 'AMBIGUOUS'>();

  for (const ref of contactRef.guests) {
    const digits = ref.bookingRef.replace(/\D/g, '');
    if (digits && !byBookingDigits.has(digits)) {
      byBookingDigits.set(digits, ref);
    }

    const nameKey = normalizeCrossRefName(ref.name);
    const siteKey = normalizeCrossRefSite(ref.site);
    if (nameKey && siteKey) {
      const composite = `${siteKey}::${nameKey}`;
      if (!bySiteAndName.has(composite)) {
        bySiteAndName.set(composite, ref);
      }
    }
    if (nameKey) {
      if (!byNameUnique.has(nameKey)) {
        byNameUnique.set(nameKey, ref);
      } else {
        byNameUnique.set(nameKey, 'AMBIGUOUS');
      }
    }
  }

  let matchedCount = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];

  for (const g of primary.guests) {
    const digits = g.bookingRef.replace(/\D/g, '');
    const nameKey = normalizeCrossRefName(g.name);
    const siteKey = normalizeCrossRefSite(g.site);
    const uniqueNameCandidate = nameKey ? byNameUnique.get(nameKey) : undefined;

    const ref =
      (digits ? byBookingDigits.get(digits) : undefined) ??
      (siteKey && nameKey ? bySiteAndName.get(`${siteKey}::${nameKey}`) : undefined) ??
      (uniqueNameCandidate && uniqueNameCandidate !== 'AMBIGUOUS'
        ? uniqueNameCandidate
        : undefined);

    let enriched = g;
    if (ref) {
      const nextMobile = mergeContactValues(g.mobilePhone, ref.mobilePhone);
      const nextPhone = mergeContactValues(g.phone, ref.phone);
      const nextEmail = mergeContactValues(g.email, ref.email);
      const nextRego = mergeContactValues(g.carRego, ref.carRego);

      const shouldEnrichPax = !g.hasExplicitPax && Boolean(ref.hasExplicitPax);
      const nextAdults = shouldEnrichPax ? ref.adults : g.adults;
      const nextChildren = shouldEnrichPax ? ref.children : g.children;
      const nextInfants = shouldEnrichPax ? ref.infants : g.infants;
      const nextPets = shouldEnrichPax ? ref.pets : g.pets;
      const nextGuestsCount = shouldEnrichPax ? ref.guestsCount : g.guestsCount;
      const nextPaxBreakdown = shouldEnrichPax
        ? buildPaxBreakdownLabel(nextAdults, nextChildren, nextInfants, nextPets)
        : g.paxBreakdown;
      const nextNote = shouldEnrichPax
        ? buildPaxBreakdownNote(
            nextAdults,
            nextChildren,
            nextInfants,
            nextPets,
            g.category,
            g.isAnnual,
            g.isWaitlist,
            g.groupName
          )
        : g.note;

      if (
        nextMobile ||
        nextPhone ||
        nextEmail ||
        nextRego ||
        shouldEnrichPax
      ) {
        matchedCount++;
      }

      enriched = {
        ...g,
        adults: nextAdults,
        children: nextChildren,
        infants: nextInfants,
        pets: nextPets,
        guestsCount: nextGuestsCount,
        paxBreakdown: nextPaxBreakdown,
        hasExplicitPax: g.hasExplicitPax || ref.hasExplicitPax,
        mobilePhone: nextMobile,
        phone: nextPhone,
        email: nextEmail,
        carRego: nextRego,
        note: nextNote,
      };
    }

    if (enriched.isAnnual) {
      annualGuests.push(enriched);
    } else {
      shortStayGuests.push(enriched);
    }
  }

  const rebuilt = finalizeStayingResult(
    {
      id: primary.sourceReportId,
      fileName: primary.sourceFileName,
      reportDate: primary.reportDate,
    } as SavedReportFile,
    primary.reportDate,
    shortStayGuests,
    annualGuests,
    primary.cancelledBookingsSkipped
  );

  if (!rebuilt) {
    return {
      ...primary,
      contactReferenceSourceName: contactRef.sourceFileName,
      contactCrossRefMatchedCount: matchedCount,
      usingFallbackBookingsStayingList: false,
    };
  }

  return {
    ...rebuilt,
    contactReferenceSourceName: contactRef.sourceFileName,
    contactCrossRefMatchedCount: matchedCount,
    usingFallbackBookingsStayingList: false,
  };
}

function sortStayingCandidatesNewestFirst(list: SavedReportFile[]): SavedReportFile[] {
  return [...list]
    .map((rep) => {
      const rawText = rep.contentText ?? '';
      return {
        ...rep,
        reportDate: extractStayingListReportDateIso(rawText, rep.reportDate),
        sourceTimestamp: extractPrintedTimestampIso(rawText, rep.sourceTimestamp ?? rep.updatedAt),
      };
    })
    .sort((a, b) => {
      const dateCmp = b.reportDate.localeCompare(a.reportDate);
      if (dateCmp !== 0) return dateCmp;
      const tsA = Date.parse(a.sourceTimestamp ?? a.updatedAt) || 0;
      const tsB = Date.parse(b.sourceTimestamp ?? b.updatedAt) || 0;
      if (tsB !== tsA) return tsB - tsA;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

function resolveStayingAndContactReports(reports: SavedReportFile[]): ParsedStayingListResult | null {
  const primaryCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isPrimaryStayingListReport)
  );
  const contactRefCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isBookingsStayingListReferenceReport)
  );

  let primaryResult: ParsedStayingListResult | null = null;
  for (const rep of primaryCandidates) {
    const parsed = parseSingleStayingReport(rep);
    if (parsed) {
      primaryResult = parsed;
      break;
    }
  }

  let contactRefResult: ParsedStayingListResult | null = null;
  for (const rep of contactRefCandidates) {
    const parsed = parseSingleStayingReport(rep);
    if (parsed) {
      contactRefResult = parsed;
      break;
    }
  }

  // Primary path: Staying List is the authoritative guest/site/group roster,
  // cross-referenced against Bookings_Staying_List for Mobile Phone, Phone, and Email.
  if (primaryResult) {
    if (contactRefResult) {
      return enrichStayingListWithContactReference(primaryResult, contactRefResult);
    }
    return {
      ...primaryResult,
      contactReferenceSourceName: null,
      contactCrossRefMatchedCount: 0,
      usingFallbackBookingsStayingList: false,
    };
  }

  // Fallback only when no Staying List has been synced/uploaded yet
  if (contactRefResult) {
    return {
      ...contactRefResult,
      contactReferenceSourceName: contactRefResult.sourceFileName,
      contactCrossRefMatchedCount: contactRefResult.guests.length,
      usingFallbackBookingsStayingList: true,
    };
  }

  return null;
}

/**
 * Deterministically parses the authoritative `Staying_List` / `Stay list` report (including
 * all Group Bookings) and cross-references `Bookings_Staying_List` strictly for guest
 * Mobile Phone, Phone, and Email contacts.
 */
export function parseBookingsStayingListFromReports(
  reports: SavedReportFile[]
): ParsedStayingListResult | null {
  return resolveStayingAndContactReports(reports);
}

/**
 * Resolves the latest `Staying_List` (authoritative roster) and `Bookings_Staying_List`
 * (contact cross-reference) for a property strictly from `pms-reports` (07:00 / 12:00 / 16:00
 * emailed reports and Reports Directory uploads).
 * Never falls back to Knowledge Library / Google Drive archive copies.
 */
export function resolveStayingListForPropertySync(
  propertyId: PropertyId,
  providedReports?: SavedReportFile[]
): ParsedStayingListResult | null {
  const mergedById = new Map<string, SavedReportFile>();

  if (providedReports) {
    for (const rep of providedReports) {
      mergedById.set(rep.id, rep);
    }
  }

  try {
    const directoryReports = getLatestAiEnabledReportsForPropertySync(propertyId, 100);
    for (const rep of directoryReports) {
      if (!mergedById.has(rep.id)) {
        mergedById.set(rep.id, rep);
      }
    }
  } catch {
    // Ignore transient directory scan error when providedReports are present
  }

  return resolveStayingAndContactReports(Array.from(mergedById.values()));
}

function cleanNewBookGroupLabel(raw: string): string {
  const cleaned = raw
    .replace(/(?:\s*-\s*(?:Group|Split))+$/gi, '')
    .replace(/\s+Group$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim() || 'Group Booking';
}

function parseTabularMovementReportRows(rep: SavedReportFile): ParsedMovementRecord[] {
  const text = rep.contentText ?? '';
  if (!text || !/#\d{3,}\b/.test(text)) {
    return [];
  }

  const rows = assembleNewBookTabularPdfRows(text);
  const parsed: ParsedMovementRecord[] = [];
  let activeGroupName: string | undefined;
  let remainingGroupMembers = 0;

  for (const row of rows) {
    const m = row.text.match(TABULAR_RECORD_DATE_RE);
    if (!m) continue;

    const bookingNum = m[1];
    const beforeDates = m[2].trim();
    const tail = m[7]?.trim() ?? '';
    const isCancelled = /\bcancelled\b/i.test(tail);

    // Group Booking summary wrapper row (e.g. "#2741 Swain Dec/Jan 26/27 - Group 2 Bookings ...")
    const groupHeaderMatch = beforeDates.match(/^(.+?)\s+(\d+)\s+Bookings?$/i);
    if (groupHeaderMatch) {
      if (isCancelled) {
        activeGroupName = undefined;
        remainingGroupMembers = 0;
      } else {
        activeGroupName = cleanNewBookGroupLabel(groupHeaderMatch[1]);
        remainingGroupMembers = Number.parseInt(groupHeaderMatch[2], 10) || 0;
      }
      continue;
    }

    if (isCancelled) {
      if (remainingGroupMembers > 0) {
        remainingGroupMembers--;
        if (remainingGroupMembers <= 0) activeGroupName = undefined;
      }
      continue;
    }

    const split = splitGuestAndSite(beforeDates, row.section);
    if (!split) continue;

    let rowGroupName: string | undefined;
    if (activeGroupName && remainingGroupMembers > 0) {
      rowGroupName = activeGroupName;
      remainingGroupMembers--;
      if (remainingGroupMembers <= 0) {
        activeGroupName = undefined;
      }
    }

    let guestName = split.guestName;
    if (/^no\s+guest\s+data$/i.test(guestName) && rowGroupName) {
      guestName = `No Guest Data (${rowGroupName})`;
    }

    const balanceMatch = tail.match(/(\$[\d,]+(?:\.\d{2})?\s*(?:DR|CR))/i);

    parsed.push({
      bookingRef: `#${bookingNum}`,
      guestName,
      site: split.site,
      arrivalDateLabel: cleanShortDate(m[3]),
      arrivalTime: m[4]?.trim() || undefined,
      departureDateLabel: cleanShortDate(m[5]),
      departureTime: m[6]?.trim() || undefined,
      balanceLabel: balanceMatch ? balanceMatch[1].replace(/\s+/g, ' ').trim() : undefined,
      statusLabel: tail || undefined,
      groupName: rowGroupName,
    });
  }

  return parsed;
}

function shortDateLabelToIso(label?: string): string | null {
  if (!label) return null;
  const m = label.trim().match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})$/);
  if (!m) return null;
  const mon = MONTH_MAP[m[2].toLowerCase()];
  if (!mon) return null;
  return `${m[3]}-${mon}-${m[1].padStart(2, '0')}`;
}

function buildArrivalNoteFromMovement(
  rec: ParsedMovementRecord,
  reportDateIso: string
): string {
  const parts: string[] = [];
  if (rec.balanceLabel) {
    const drMatch = rec.balanceLabel.match(/^\$([\d,]+(?:\.\d{2})?)\s*DR$/i);
    if (drMatch) {
      const amount = Number.parseFloat(drMatch[1].replace(/,/g, ''));
      if (Number.isFinite(amount) && amount > 0) {
        parts.push(`Balance owing: $${drMatch[1]}`);
      }
    }
  }
  if (rec.groupName) {
    parts.push(`Group: ${rec.groupName}`);
  }
  const arrivalIso = shortDateLabelToIso(rec.arrivalDateLabel);
  if (arrivalIso && reportDateIso && arrivalIso !== reportDateIso && rec.arrivalDateLabel) {
    parts.push(`Scheduled arrival ${rec.arrivalDateLabel}`);
  }
  return parts.join(' · ');
}

/**
 * Deterministically parses all daily arrivals & departures from NewBook's four daily movement
 * reports (`Bookings_List`, `Checked_In_List`, `Checked_Out_List`, `Due_to_Depart_List`),
 * preventing LLM array truncation from dropping arrivals, departures, or same-day turnovers.
 */
export function parseDailyMovementsFromReports(
  reports: SavedReportFile[]
): ParsedDailyMovementsResult | null {
  const checkedInCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isCheckedInListReport)
  );
  const pendingArrivalsCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isPendingArrivalsReport)
  );
  const checkedOutCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isCheckedOutListReport)
  );
  const dueToDepartCandidates = sortStayingCandidatesNewestFirst(
    reports.filter(isDueToDepartReport)
  );

  const latestCheckedIn = checkedInCandidates[0] ?? null;
  const latestPendingArrivals = pendingArrivalsCandidates[0] ?? null;
  const latestCheckedOut = checkedOutCandidates[0] ?? null;
  const latestDueToDepart = dueToDepartCandidates[0] ?? null;

  const selectedRaw = [
    latestCheckedIn,
    latestPendingArrivals,
    latestCheckedOut,
    latestDueToDepart,
  ].filter((r): r is SavedReportFile => Boolean(r));

  if (selectedRaw.length === 0) {
    return null;
  }

  // Align to the newest movement report date so stale previous-day lists cannot mix into today
  const latestDate = selectedRaw
    .map((r) => r.reportDate)
    .sort((a, b) => b.localeCompare(a))[0];

  const activeCheckedIn =
    latestCheckedIn && latestCheckedIn.reportDate === latestDate ? latestCheckedIn : null;
  const activePendingArrivals =
    latestPendingArrivals && latestPendingArrivals.reportDate === latestDate
      ? latestPendingArrivals
      : null;
  const activeCheckedOut =
    latestCheckedOut && latestCheckedOut.reportDate === latestDate ? latestCheckedOut : null;
  const activeDueToDepart =
    latestDueToDepart && latestDueToDepart.reportDate === latestDate ? latestDueToDepart : null;

  const hasArrivalsSource = Boolean(activeCheckedIn || activePendingArrivals);
  const hasDeparturesSource = Boolean(activeCheckedOut || activeDueToDepart);

  const sourceReportNames: string[] = [];
  for (const r of [
    activePendingArrivals,
    activeCheckedIn,
    activeDueToDepart,
    activeCheckedOut,
  ]) {
    if (r && !sourceReportNames.includes(r.fileName)) {
      sourceReportNames.push(r.fileName);
    }
  }

  const arrivalsByDigits = new Map<string, DailyBriefingArrivalItem>();
  const orderedPendingArrivals: DailyBriefingArrivalItem[] = [];
  const orderedCheckedInArrivals: DailyBriefingArrivalItem[] = [];

  // Parse Checked_In_List first so already-arrived bookings always take precedence over Bookings_List
  if (activeCheckedIn) {
    for (const rec of parseTabularMovementReportRows(activeCheckedIn)) {
      const digits = rec.bookingRef.replace(/\D/g, '');
      if (!digits || arrivalsByDigits.has(digits)) continue;
      const item: DailyBriefingArrivalItem = {
        id: `arr-${digits}`,
        guestName: rec.guestName,
        site: rec.site,
        arrivalTime: rec.arrivalTime || '12:00',
        status: 'Checked In',
        note: buildArrivalNoteFromMovement(rec, latestDate),
        checkedIn: true,
      };
      arrivalsByDigits.set(digits, item);
      orderedCheckedInArrivals.push(item);
    }
  }

  if (activePendingArrivals) {
    for (const rec of parseTabularMovementReportRows(activePendingArrivals)) {
      const digits = rec.bookingRef.replace(/\D/g, '');
      if (!digits || arrivalsByDigits.has(digits)) continue;
      const isArrivedInTail = /\b(?:arrived|checked[\s-]?in)\b/i.test(rec.statusLabel ?? '');
      const item: DailyBriefingArrivalItem = {
        id: `arr-${digits}`,
        guestName: rec.guestName,
        site: rec.site,
        arrivalTime: rec.arrivalTime || '12:00',
        status: isArrivedInTail ? 'Checked In' : 'Confirmed',
        note: buildArrivalNoteFromMovement(rec, latestDate),
        checkedIn: isArrivedInTail,
      };
      arrivalsByDigits.set(digits, item);
      if (isArrivedInTail) {
        orderedCheckedInArrivals.push(item);
      } else {
        orderedPendingArrivals.push(item);
      }
    }
  }

  const departuresByDigits = new Map<string, DailyBriefingDepartureItem>();
  const orderedPendingDepartures: DailyBriefingDepartureItem[] = [];
  const orderedCheckedOutDepartures: DailyBriefingDepartureItem[] = [];

  // Parse Checked_Out_List first so already-departed bookings take precedence over Due_to_Depart_List
  if (activeCheckedOut) {
    for (const rec of parseTabularMovementReportRows(activeCheckedOut)) {
      const digits = rec.bookingRef.replace(/\D/g, '');
      if (!digits || departuresByDigits.has(digits)) continue;
      const item: DailyBriefingDepartureItem = {
        id: `dep-${digits}`,
        guestName: rec.guestName,
        site: rec.site,
        departureTime: rec.departureTime || '10:00',
        status: 'Checked Out',
        checkedOut: true,
      };
      departuresByDigits.set(digits, item);
      orderedCheckedOutDepartures.push(item);
    }
  }

  if (activeDueToDepart) {
    for (const rec of parseTabularMovementReportRows(activeDueToDepart)) {
      const digits = rec.bookingRef.replace(/\D/g, '');
      if (!digits || departuresByDigits.has(digits)) continue;
      const isDepartedInTail = /\b(?:departed|checked[\s-]?out)\b/i.test(rec.statusLabel ?? '');
      const item: DailyBriefingDepartureItem = {
        id: `dep-${digits}`,
        guestName: rec.guestName,
        site: rec.site,
        departureTime: rec.departureTime || '10:00',
        status: isDepartedInTail ? 'Checked Out' : 'Due Out',
        checkedOut: isDepartedInTail,
      };
      departuresByDigits.set(digits, item);
      if (isDepartedInTail) {
        orderedCheckedOutDepartures.push(item);
      } else {
        orderedPendingDepartures.push(item);
      }
    }
  }

  const arrivals = [...orderedPendingArrivals, ...orderedCheckedInArrivals];
  const departures = [...orderedPendingDepartures, ...orderedCheckedOutDepartures];

  return {
    reportDate: latestDate,
    hasArrivalsSource,
    hasDeparturesSource,
    sourceReportNames,
    arrivals,
    departures,
    checkedInCount: orderedCheckedInArrivals.length,
    pendingArrivalsCount: orderedPendingArrivals.length,
    checkedOutCount: orderedCheckedOutDepartures.length,
    pendingDeparturesCount: orderedPendingDepartures.length,
  };
}

/**
 * Resolves the latest deterministic daily arrivals & departures for a property strictly from
 * `pms-reports` (`Bookings_List`, `Checked_In_List`, `Checked_Out_List`, `Due_to_Depart_List`).
 */
export function resolveDailyMovementsForPropertySync(
  propertyId: PropertyId,
  providedReports?: SavedReportFile[]
): ParsedDailyMovementsResult | null {
  const mergedById = new Map<string, SavedReportFile>();

  if (providedReports) {
    for (const rep of providedReports) {
      mergedById.set(rep.id, rep);
    }
  }

  try {
    const directoryReports = getLatestAiEnabledReportsForPropertySync(propertyId, 100);
    for (const rep of directoryReports) {
      if (!mergedById.has(rep.id)) {
        mergedById.set(rep.id, rep);
      }
    }
  } catch {
    // Ignore transient directory scan error when providedReports are present
  }

  return parseDailyMovementsFromReports(Array.from(mergedById.values()));
}

/**
 * Merges deterministic daily arrivals & departures from NewBook PDFs into an existing briefing,
 * preserving manual staff check-in / check-out actions (`checkedInBy` / `checkedOutBy`) while
 * guaranteeing zero bookings are dropped by LLM truncation.
 */
export function mergeMovementsIntoBriefing(
  parsedMovements: ParsedDailyMovementsResult,
  existingArrivals: DailyBriefingArrivalItem[],
  existingDepartures: DailyBriefingDepartureItem[]
): {
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
} {
  let mergedArrivals = existingArrivals;
  if (parsedMovements.hasArrivalsSource) {
    const prevById = new Map<string, DailyBriefingArrivalItem>();
    const prevByDigits = new Map<string, DailyBriefingArrivalItem>();
    const prevBySiteName = new Map<string, DailyBriefingArrivalItem>();

    for (const prev of existingArrivals) {
      prevById.set(prev.id.toLowerCase(), prev);
      const digits = prev.id.match(/\d{4,}/)?.[0];
      if (digits && !prevByDigits.has(digits)) {
        prevByDigits.set(digits, prev);
      }
      const composite = `${normalizeCrossRefSite(prev.site)}::${normalizeCrossRefName(prev.guestName)}`;
      if (composite !== '::' && !prevBySiteName.has(composite)) {
        prevBySiteName.set(composite, prev);
      }
    }

    mergedArrivals = parsedMovements.arrivals.map((det) => {
      const digits = det.id.replace(/\D/g, '');
      const composite = `${normalizeCrossRefSite(det.site)}::${normalizeCrossRefName(det.guestName)}`;
      const prev =
        prevById.get(det.id.toLowerCase()) ??
        (digits ? prevByDigits.get(digits) : undefined) ??
        prevBySiteName.get(composite);

      const manualStaffCheckIn = Boolean(prev?.checkedIn && prev?.checkedInBy);
      const checkedIn = det.checkedIn || manualStaffCheckIn;
      const status = checkedIn ? 'Checked In' : det.status;

      const prevNote = prev?.note?.trim() ?? '';
      const detNote = det.note?.trim() ?? '';
      const mergedNote =
        prevNote && detNote && !prevNote.includes(detNote) && !detNote.includes(prevNote)
          ? `${detNote} · ${prevNote}`
          : detNote || prevNote;

      return {
        ...det,
        status,
        note: mergedNote,
        checkedIn,
        checkedInAt: checkedIn ? prev?.checkedInAt : undefined,
        checkedInBy: checkedIn ? prev?.checkedInBy : undefined,
      };
    });
  }

  let mergedDepartures = existingDepartures;
  if (parsedMovements.hasDeparturesSource) {
    const prevById = new Map<string, DailyBriefingDepartureItem>();
    const prevByDigits = new Map<string, DailyBriefingDepartureItem>();
    const prevBySiteName = new Map<string, DailyBriefingDepartureItem>();

    for (const prev of existingDepartures) {
      prevById.set(prev.id.toLowerCase(), prev);
      const digits = prev.id.match(/\d{4,}/)?.[0];
      if (digits && !prevByDigits.has(digits)) {
        prevByDigits.set(digits, prev);
      }
      const composite = `${normalizeCrossRefSite(prev.site)}::${normalizeCrossRefName(prev.guestName)}`;
      if (composite !== '::' && !prevBySiteName.has(composite)) {
        prevBySiteName.set(composite, prev);
      }
    }

    mergedDepartures = parsedMovements.departures.map((det) => {
      const digits = det.id.replace(/\D/g, '');
      const composite = `${normalizeCrossRefSite(det.site)}::${normalizeCrossRefName(det.guestName)}`;
      const prev =
        prevById.get(det.id.toLowerCase()) ??
        (digits ? prevByDigits.get(digits) : undefined) ??
        prevBySiteName.get(composite);

      const manualStaffCheckOut = Boolean(prev?.checkedOut && prev?.checkedOutBy);
      const checkedOut = det.checkedOut || manualStaffCheckOut;
      const status = checkedOut ? 'Checked Out' : det.status;

      return {
        ...det,
        status,
        checkedOut,
        checkedOutAt: checkedOut ? prev?.checkedOutAt : undefined,
        checkedOutBy: checkedOut ? prev?.checkedOutBy : undefined,
      };
    });
  }

  return {
    arrivals: mergedArrivals,
    departures: mergedDepartures,
  };
}

/**
 * Extracts real guest names & times from NewBook Checked In / Checked Out / Arrival / Departure lists
 * (including multi-line wrapped rows and Group Booking child rows) so any generic "Guest" placeholder
 * in an existing briefing is hydrated with the real guest name.
 */
export function parseMovementRecordsFromReports(
  reports: SavedReportFile[]
): Map<string, ParsedMovementRecord> {
  const map = new Map<string, ParsedMovementRecord>();

  for (const rep of reports) {
    const rows = parseTabularMovementReportRows(rep);
    for (const rec of rows) {
      const digits = rec.bookingRef.replace(/\D/g, '');
      if (digits) {
        map.set(digits, rec);
      }
      map.set(rec.site.toLowerCase(), rec);
    }
  }

  return map;
}

/**
 * Merges deterministic Staying List guest records (including Group Bookings, full Adult/Child/Infant
 * breakdown, and cross-referenced Mobile Phone / Phone / Email contacts) with any existing follow-up
 * flags/notes on a briefing.
 */
export function mergeStayingListGuestsIntoBriefing(
  parsedStaying: ParsedStayingListResult,
  existingGuests: DailyReportBriefing['guests']
): StayingGuestRecord[] {
  const existingByKey = new Map<string, StayingGuestRecord>();
  for (const g of existingGuests) {
    existingByKey.set(g.id.toLowerCase(), g);
    const digits = g.id.match(/\d{4,}/)?.[0];
    if (digits) existingByKey.set(digits, g);
    existingByKey.set(g.site.trim().toLowerCase(), g);
  }

  return parsedStaying.guests.map((sg) => {
    const digits = sg.bookingRef.replace(/\D/g, '');
    const prev =
      existingByKey.get(sg.id.toLowerCase()) ??
      (digits ? existingByKey.get(digits) : undefined) ??
      existingByKey.get(sg.site.trim().toLowerCase());

    const prevCustomNote =
      prev?.note &&
      prev.note.trim() &&
      prev.note.trim() !== sg.note &&
      !prev.note.trim().startsWith(sg.paxBreakdown)
        ? prev.note.trim()
        : '';

    return {
      id: sg.id,
      bookingRef: sg.bookingRef,
      name: sg.name,
      site: sg.site,
      category: sg.category,
      siteGroup: sg.siteGroup,
      guestsCount: sg.guestsCount,
      adults: sg.adults,
      children: sg.children,
      infants: sg.infants,
      pets: sg.pets,
      paxBreakdown: sg.paxBreakdown,
      mobilePhone: sg.mobilePhone,
      phone: sg.phone,
      email: sg.email,
      carRego: sg.carRego,
      isAnnual: sg.isAnnual,
      isWaitlist: sg.isWaitlist,
      groupName: sg.groupName,
      stayDates: sg.stayDates,
      followUpNeeded: Boolean(prev?.followUpNeeded),
      note: prevCustomNote ? `${sg.note} · ${prevCustomNote}` : sg.note,
    };
  });
}
