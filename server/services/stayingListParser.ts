import type {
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
  mobilePhone?: string;
  phone?: string;
  email?: string;
  carRego?: string;
  isAnnual: boolean;
  isWaitlist: boolean;
  stayDates: string;
  followUpNeeded: boolean;
  note: string;
}

export interface ParsedStayingListResult {
  sourceReportId: string;
  sourceFileName: string;
  reportDate: string;
  /** All active guests on Bookings_Staying_List (including annuals and waitlist) */
  potentialTotalGuestsCount: number;
  /** Annual guests on Bookings_Staying_List (Annual Site + Annual Waitlist) */
  annualGuestsCount: number;
  /** Annual guests specifically on physical Annual Sites (excludes Waitlist) */
  annualPhysicalSiteGuestsCount: number;
  /** Annual guests on Waitlist - Annual entries */
  annualWaitlistGuestsCount: number;
  /** Short-stay In-House Guests = Bookings_Staying_List total minus annual guests in that list */
  inHouseGuestsCount: number;
  /** Potential guests physically/potentially onsite EXCLUDING Waitlist entries */
  onsitePotentialGuestsCount: number;
  /** Guests on Powered & Unpowered sites (excludes Waitlist & Annuals) */
  poweredUnpoweredGuestsCount: number;
  /** Guests on any other non-waitlist, non-annual accommodation (e.g. Cabins if present) */
  otherOnsiteGuestsCount: number;
  /** All active bookings on Bookings_Staying_List */
  stayingListBookingsCount: number;
  /** Active annual bookings in Bookings_Staying_List (Annual Site + Waitlist - Annual) */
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
  /** Structured active guest/booking entries extracted from Bookings_Staying_List */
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

export function isBookingsStayingListReport(rep: SavedReportFile): boolean {
  const metaHay = `${rep.fileName} ${rep.title} ${rep.reportSeriesKey ?? ''}`;
  if (/(?:bookings[_\s-]*)?stay(?:ing)?[_\s-]*list\b/i.test(metaHay)) {
    return true;
  }
  const head = (rep.contentText ?? '').slice(0, 1600);
  if (/\b(?:Bookings\s+)?Stay(?:ing)?\s+List\b/i.test(head)) {
    return true;
  }
  return /\bBooking\s+#\d+/i.test(head) && /\bStay\s+Information\b/i.test(head);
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
  isWaitlist: boolean
): string {
  const paxText = buildPaxBreakdownLabel(adults, children, infants, pets);
  if (isWaitlist) {
    return `${paxText} · Waitlist (${category})`;
  }
  if (isAnnual) {
    return `${paxText} · Annual Site`;
  }
  return `${paxText} · ${category}`;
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

  for (const g of allGuests) {
    const pax = g.guestsCount;
    stayingListBookingsCount++;
    potentialTotalGuestsCount += pax;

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

    // Cancelled bookings are listed with "Cancelled On: <date>" in NewBook Staying Lists
    if (/^Cancelled\s+On:/im.test(joined)) {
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
      mobilePhone: contacts.mobilePhone,
      phone: contacts.phone,
      email: contacts.email,
      carRego: contacts.carRego,
      isAnnual,
      isWaitlist,
      stayDates,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(
        hasExplicitPax ? adults : pax,
        children,
        infants,
        pets,
        blk.section,
        isAnnual,
        isWaitlist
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

  let cancelledBookingsSkipped = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];

  rows.forEach((row, idx) => {
    const statusVal = statusIdx >= 0 ? (row[statusIdx] ?? '').trim() : '';
    if (/\bcancel/i.test(statusVal)) {
      cancelledBookingsSkipped++;
      return;
    }

    const site = (siteIdx >= 0 ? row[siteIdx] : '')?.trim() || 'Assigned Site';
    const category = (categoryIdx >= 0 ? row[categoryIdx] : '')?.trim() || 'Powered Site';
    const name = (guestIdx >= 0 ? row[guestIdx] : '')?.trim() || `Guest ${idx + 1}`;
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

    if (adultsIdx >= 0 || childrenIdx >= 0 || infantsIdx >= 0) {
      adults = Number.parseInt(adultsIdx >= 0 ? row[adultsIdx] ?? '0' : '0', 10) || 0;
      children = Number.parseInt(childrenIdx >= 0 ? row[childrenIdx] ?? '0' : '0', 10) || 0;
      infants = Number.parseInt(infantsIdx >= 0 ? row[infantsIdx] ?? '0' : '0', 10) || 0;
      pax = Math.max(0, adults + children + infants);
    } else if (paxIdx >= 0) {
      const parsedPax = Number.parseInt(row[paxIdx] ?? '1', 10);
      pax = Number.isFinite(parsedPax) && parsedPax >= 0 ? parsedPax : 1;
      adults = pax;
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
      mobilePhone,
      phone,
      email,
      carRego,
      isAnnual,
      isWaitlist,
      stayDates,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(adults, children, infants, pets, category, isAnnual, isWaitlist),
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

function parseNewBookTabularPdfStayingList(rep: SavedReportFile): ParsedStayingListResult | null {
  const rawText = rep.contentText ?? '';
  if (!/#\d{4,}\b/.test(rawText)) {
    return null;
  }

  const resolvedDate = extractStayingListReportDateIso(rawText, rep.reportDate);
  const lines = rawText.split(/\r?\n/);
  let currentSection = 'Powered Site';
  let cancelledBookingsSkipped = 0;
  const shortStayGuests: ParsedStayingGuestEntry[] = [];
  const annualGuests: ParsedStayingGuestEntry[] = [];

  const rowStartRe =
    /^#(\d{4,})\s+(.+?)\s+((?:Waitlist\s*-\s*[A-Za-z\s]+|Powered\s+Sites?|Unpowered\s+Sites?|Annual\s+Sites?|Ensuite\s+Sites?|Cabins?|Villa|Site)\s*[A-Za-z0-9-]*)\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2})(?:\s+\d{1,2}:\d{2})?\s+(?:-\s*)?(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2})(?:\s+\d{1,2}:\d{2})?(.*)$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? '';
    if (!line) continue;

    const secMatch = line.match(/^([A-Za-z][A-Za-z0-9\s\-/]+?)\s*\((\d+)\)$/);
    if (
      secMatch &&
      !/^(Children|Infants|Payment|Page|Printed|Between)\b/i.test(line) &&
      !/mobile|email|phone|work|home/i.test(line)
    ) {
      currentSection = secMatch[1].trim();
      continue;
    }

    const m = line.match(rowStartRe);
    if (!m) continue;

    const bookingNum = m[1];
    const guestName = m[2].trim();
    const site = m[3].trim();
    const arrDate = cleanShortDate(m[4]);
    const depDate = cleanShortDate(m[5]);
    let tail = m[6]?.trim() ?? '';

    // Consume any wrapped contact/pax continuation lines before next #booking or page header
    while (i + 1 < lines.length) {
      const peek = lines[i + 1]?.trim() ?? '';
      if (
        !peek ||
        peek.startsWith('#') ||
        /^---\s*Page\b/i.test(peek) ||
        /^Printed\s+\d/i.test(peek) ||
        /^([A-Za-z][A-Za-z0-9\s\-/]+?)\s*\((\d+)\)$/.test(peek)
      ) {
        break;
      }
      tail = `${tail} ${peek}`.trim();
      i++;
    }

    if (/\bcancelled\b/i.test(tail)) {
      cancelledBookingsSkipped++;
      continue;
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

    let adults = 0;
    let children = 0;
    let infants = 0;
    if (adultsLabeled || childrenLabeled || infantsLabeled) {
      adults = adultsLabeled ? Number.parseInt(adultsLabeled[1], 10) : 0;
      children = childrenLabeled ? Number.parseInt(childrenLabeled[1], 10) : 0;
      infants = infantsLabeled ? Number.parseInt(infantsLabeled[1], 10) : 0;
    } else {
      const strippedContacts = tail
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')
        .replace(/(?:\+?61\s*0?[23478]|0[23478])(?:[\s()-]*\d){8}\b/g, ' ')
        .replace(/\$[\d,.]+/g, ' ');
      const smallNums = (strippedContacts.match(/\b([0-9]|1[0-9])\b/g) ?? []).map((n) =>
        Number.parseInt(n, 10)
      );
      adults = smallNums[0] ?? 1;
      children = smallNums[1] ?? 0;
      infants = smallNums[2] ?? 0;
    }

    const pax = Math.max(1, adults + children + infants);
    const combinedClass = `${currentSection} ${site}`;
    const isWaitlist = /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(combinedClass);
    const isAnnual = /\bannual\b|\bpermanent\b/i.test(combinedClass);
    const siteGroup = classifyStayingSiteGroup(currentSection, site, isAnnual, isWaitlist);
    const paxBreakdown = buildPaxBreakdownLabel(adults || pax, children, infants, 0);

    const entry: ParsedStayingGuestEntry = {
      id: `gst-${bookingNum}`,
      bookingRef: `#${bookingNum}`,
      name: guestName,
      site,
      category: currentSection,
      siteGroup,
      guestsCount: pax,
      adults: adults || pax,
      children,
      infants,
      pets: 0,
      paxBreakdown,
      mobilePhone: dedupeContactList(mobiles),
      phone: dedupeContactList(landlines),
      email: dedupeContactList(emailMatches),
      isAnnual,
      isWaitlist,
      stayDates: `${arrDate} – ${depDate}`,
      followUpNeeded: false,
      note: buildPaxBreakdownNote(adults || pax, children, infants, 0, currentSection, isAnnual, isWaitlist),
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

/**
 * Deterministically parses the latest active `Stay list.pdf` / `Bookings_Staying_List` report
 * (PDF, CSV, or XLSX) so that:
 *   - Potential Total Guests = all active guests on the Stay List
 *   - In-House Guests        = Stay List total minus the annual guests in that list
 *   - Potential Onsite       = Powered/Unpowered + physical Annual Sites (strictly excluding Waitlist)
 */
export function parseBookingsStayingListFromReports(
  reports: SavedReportFile[]
): ParsedStayingListResult | null {
  const stayingReports = reports.filter(isBookingsStayingListReport);
  if (stayingReports.length === 0) {
    return null;
  }

  for (const rep of stayingReports) {
    const pdfParsed = parseNewBookPdfStayingList(rep);
    if (pdfParsed) return pdfParsed;

    const pdfTabularParsed = parseNewBookTabularPdfStayingList(rep);
    if (pdfTabularParsed) return pdfTabularParsed;

    const tabularParsed = parseTabularStayingList(rep);
    if (tabularParsed) return tabularParsed;
  }

  return null;
}

/**
 * Resolves the latest `Stay list.pdf` / `Bookings_Staying_List` for a property strictly from
 * `pms-reports` (07:00 / 12:00 / 16:00 emailed reports and Reports Directory uploads).
 * Never falls back to Knowledge Library / Google Drive archive copies so stale reference files
 * cannot override or impersonate today's emailed Stay List.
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

  const candidates: SavedReportFile[] = [];
  for (const rep of mergedById.values()) {
    if (isBookingsStayingListReport(rep)) {
      const rawText = rep.contentText ?? '';
      const enrichedDate = extractStayingListReportDateIso(rawText, rep.reportDate);
      const enrichedTimestamp = extractPrintedTimestampIso(
        rawText,
        rep.sourceTimestamp ?? rep.updatedAt
      );
      candidates.push({
        ...rep,
        reportDate: enrichedDate,
        sourceTimestamp: enrichedTimestamp,
      });
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const dateCmp = b.reportDate.localeCompare(a.reportDate);
    if (dateCmp !== 0) return dateCmp;
    const tsA = Date.parse(a.sourceTimestamp ?? a.updatedAt) || 0;
    const tsB = Date.parse(b.sourceTimestamp ?? b.updatedAt) || 0;
    if (tsB !== tsA) return tsB - tsA;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  for (const rep of candidates) {
    const pdfParsed = parseNewBookPdfStayingList(rep);
    if (pdfParsed) return pdfParsed;

    const pdfTabularParsed = parseNewBookTabularPdfStayingList(rep);
    if (pdfTabularParsed) return pdfTabularParsed;

    const tabularParsed = parseTabularStayingList(rep);
    if (tabularParsed) return tabularParsed;
  }

  return null;
}

/**
 * Extracts real guest names & times from NewBook Checked In / Checked Out / Arrival / Departure lists
 * (e.g. `#58142 David Harrison Unpowered Sites 213 24 Nov 2026 12:00 25 Nov 2026 10:00 $0.00 CR Arrived`)
 * so any generic "Guest" placeholder in an existing briefing is hydrated with the real guest name.
 */
export function parseMovementRecordsFromReports(
  reports: SavedReportFile[]
): Map<string, ParsedMovementRecord> {
  const map = new Map<string, ParsedMovementRecord>();

  const rowRegex =
    /^#(\d+)\s+(.+?)\s+((?:Powered\s+Sites?|Unpowered\s+Sites?|Annual\s+Sites?|Cabins?|Villa|Ensuite\s+Sites?|Site)[^0-9]*\d+[A-Za-z]?)\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\s+(\d{1,2}:\d{2})\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\s+(\d{1,2}:\d{2})\s+(.+)$/i;

  for (const rep of reports) {
    const text = rep.contentText ?? '';
    if (!text) continue;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('#')) continue;
      const m = line.match(rowRegex);
      if (!m) continue;
      const bookingNum = m[1];
      const rec: ParsedMovementRecord = {
        bookingRef: `#${bookingNum}`,
        guestName: m[2].trim(),
        site: m[3].trim(),
        arrivalDateLabel: m[4].trim(),
        arrivalTime: m[5].trim(),
        departureDateLabel: m[6].trim(),
        departureTime: m[7].trim(),
        statusLabel: m[8].trim(),
      };
      map.set(bookingNum, rec);
      map.set(rec.site.toLowerCase(), rec);
    }
  }

  return map;
}

/**
 * Merges deterministic Staying List guest records (including full Adult/Child/Infant breakdown
 * and Mobile Phone / Phone / Email contacts) with any existing follow-up flags/notes on a briefing.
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
      stayDates: sg.stayDates,
      followUpNeeded: Boolean(prev?.followUpNeeded),
      note: prevCustomNote ? `${sg.note} · ${prevCustomNote}` : sg.note,
    };
  });
}
