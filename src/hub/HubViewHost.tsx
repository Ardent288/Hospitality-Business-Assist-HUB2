import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Inbox,
  Loader2,
  Lock,
  Mail,
  MessageSquarePlus,
  Phone,
  Plus,
  RefreshCw,
  Search,
  SearchCheck,
  Trash2,
  TriangleAlert,
  Upload,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { dailyBriefingService } from '../services/dailyBriefingService';
import { reportDirectoryService } from '../services/reportDirectoryService';
import type {
  ActiveWorkspaceView,
  DailyBriefingArrivalItem,
  DailyBriefingAttentionItem,
  DailyBriefingDepartureItem,
  DailyBriefingTaskItem,
  HbaCapability,
  OperationalResolutionStatus,
  StayingGuestRecord,
} from '../types/hba';

export interface HubSelectionState {
  guestId: string | null;
  enquiryId: string | null;
  taskId: string | null;
  automationId: string | null;
}

interface HubViewHostProps {
  view: 'today' | 'enquiries' | 'guests' | 'tasks' | 'automations';
  selection: HubSelectionState;
  onUpdateSelection: (patch: Partial<HubSelectionState>) => void;
  onNavigateView: (view: ActiveWorkspaceView, nextSelection?: Partial<HubSelectionState>) => void;
}

const VIEW_META: Record<
  HubViewHostProps['view'],
  { title: string; subtitle: string; capability: HbaCapability }
> = {
  today: {
    title: "Today's Operations",
    subtitle: 'Arrivals, departures, and priority flags extracted from today’s daily reports (Ex-GST).',
    capability: 'today.view',
  },
  enquiries: {
    title: 'Enquiries & Guest Communications',
    subtitle: 'Enquiries and guest follow-ups extracted from your daily reports and Gmail (Ex-GST).',
    capability: 'enquiries.view',
  },
  guests: {
    title: 'Potential Guests Onsite & Staying List',
    subtitle:
      'Onsite lists exclude Waitlist entries · Split into Powered & Unpowered Sites and Annual Sites with guest breakdowns and Mobile / Phone contacts.',
    capability: 'guests.view',
  },
  tasks: {
    title: 'Operational Tasks',
    subtitle: 'Housekeeping, maintenance, and front-office tasks with date received, status, and investigation notes.',
    capability: 'tasks.view',
  },
  automations: {
    title: 'Automation Recommendations',
    subtitle: 'Report-supported and manually registered operational automations.',
    capability: 'automations.view',
  },
};

function getResolutionBadgeStyle(status: OperationalResolutionStatus): string {
  if (status === 'Done') {
    return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70';
  }
  if (status === 'Investigated') {
    return 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800/70';
  }
  return 'bg-studio-muted/60 text-studio-ink-secondary border border-studio-border';
}

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isWaitlistStayEntry(g: StayingGuestRecord): boolean {
  if (g.isWaitlist || g.siteGroup === 'waitlist') return true;
  return /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(
    `${g.site} ${g.category ?? ''} ${g.note ?? ''}`
  );
}

function isPoweredOrUnpoweredStayEntry(g: StayingGuestRecord): boolean {
  if (isWaitlistStayEntry(g) || g.isAnnual || g.siteGroup === 'annual') return false;
  if (g.siteGroup === 'powered_unpowered') return true;
  if (g.siteGroup === 'other_onsite') return false;
  return !/\b(cabin|villa|chalet|cottage|studio|glamping|bunkhouse|motel)\b/i.test(
    `${g.site} ${g.category ?? ''}`
  );
}

function isUnpoweredStayEntry(g: StayingGuestRecord): boolean {
  return /\bunpowered\b/i.test(`${g.site} ${g.category ?? ''}`);
}

function formatGuestBreakdown(g: StayingGuestRecord): string {
  if (g.paxBreakdown && g.paxBreakdown.trim()) {
    return g.paxBreakdown.trim();
  }
  const parts: string[] = [];
  if (typeof g.adults === 'number' && g.adults > 0) {
    parts.push(`${g.adults} Adult${g.adults === 1 ? '' : 's'}`);
  }
  if (typeof g.children === 'number' && g.children > 0) {
    parts.push(`${g.children} Child${g.children === 1 ? '' : 'ren'}`);
  }
  if (typeof g.infants === 'number' && g.infants > 0) {
    parts.push(`${g.infants} Infant${g.infants === 1 ? '' : 's'}`);
  }
  if (typeof g.pets === 'number' && g.pets > 0) {
    parts.push(`${g.pets} Pet${g.pets === 1 ? '' : 's'}`);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  if (g.note) {
    const firstPart = g.note.split('·')[0]?.trim();
    if (firstPart && /\b(adult|child|infant|guest)\b/i.test(firstPart)) {
      return firstPart;
    }
  }
  const total = typeof g.guestsCount === 'number' ? g.guestsCount : 1;
  return `${total} Guest${total === 1 ? '' : 's'}`;
}

function sumGuestBreakdownTotals(list: StayingGuestRecord[]): {
  guests: number;
  adults: number;
  children: number;
  infants: number;
  pets: number;
  summaryText: string;
} {
  let guests = 0;
  let adults = 0;
  let children = 0;
  let infants = 0;
  let pets = 0;

  for (const g of list) {
    const pax = typeof g.guestsCount === 'number' ? g.guestsCount : 1;
    guests += pax;
    adults += typeof g.adults === 'number' ? g.adults : pax;
    children += typeof g.children === 'number' ? g.children : 0;
    infants += typeof g.infants === 'number' ? g.infants : 0;
    pets += typeof g.pets === 'number' ? g.pets : 0;
  }

  const parts: string[] = [`${adults} Adult${adults === 1 ? '' : 's'}`];
  if (children > 0) parts.push(`${children} Child${children === 1 ? '' : 'ren'}`);
  if (infants > 0) parts.push(`${infants} Infant${infants === 1 ? '' : 's'}`);
  if (pets > 0) parts.push(`${pets} Pet${pets === 1 ? '' : 's'}`);

  return { guests, adults, children, infants, pets, summaryText: parts.join(' · ') };
}

function splitContactEntries(raw?: string): Array<{ numberPart: string; notePart: string; dialHref: string | null }> {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/,\s*(?=[+0-9(])/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((entry) => {
      const parenIdx = entry.indexOf('(');
      const numberPart = (parenIdx >= 0 ? entry.slice(0, parenIdx) : entry).trim();
      const notePart = parenIdx >= 0 ? entry.slice(parenIdx).trim() : '';
      const dialDigits = numberPart.replace(/[^\d+]/g, '');
      const dialHref = /^\+?\d{6,15}$/.test(dialDigits) ? `tel:${dialDigits}` : null;
      return { numberPart: numberPart || entry, notePart, dialHref };
    });
}

function splitEmailEntries(raw?: string): Array<{ addressPart: string; notePart: string; mailtoHref: string | null }> {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/,\s*/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((entry) => {
      const parenIdx = entry.indexOf('(');
      const addressPart = (parenIdx >= 0 ? entry.slice(0, parenIdx) : entry).trim();
      const notePart = parenIdx >= 0 ? entry.slice(parenIdx).trim() : '';
      const mailtoHref = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(addressPart)
        ? `mailto:${addressPart}`
        : null;
      return { addressPart: addressPart || entry, notePart, mailtoHref };
    });
}

function escapeCsvCell(value: string): string {
  const trimmed = value.replace(/\r?\n/g, ' ').trim();
  const safeFormula = /^[=@\t\r]/.test(trimmed) || (/^[+-]/.test(trimmed) && !/^\+\d{6,15}$/.test(trimmed.replace(/\s+/g, '')))
    ? `'${trimmed}`
    : trimmed;
  return `"${safeFormula.replace(/"/g, '""')}"`;
}

type GuestSortField =
  | 'site'
  | 'name'
  | 'surname'
  | 'guests'
  | 'arrival'
  | 'departure'
  | 'category'
  | 'booking_ref'
  | 'report';

type GuestSortDirection = 'asc' | 'desc';

const GUEST_SORT_OPTIONS: Array<{
  value: GuestSortField;
  label: string;
  ascHint: string;
  descHint: string;
}> = [
  { value: 'site', label: 'Site Number', ascHint: '1 → 999', descHint: '999 → 1' },
  { value: 'name', label: 'Guest Name', ascHint: 'A → Z', descHint: 'Z → A' },
  { value: 'surname', label: 'Surname / Last Name', ascHint: 'A → Z', descHint: 'Z → A' },
  { value: 'guests', label: 'Number of Guests', ascHint: 'Least → Most', descHint: 'Most → Least' },
  { value: 'arrival', label: 'Arrival Date', ascHint: 'Earliest → Latest', descHint: 'Latest → Earliest' },
  { value: 'departure', label: 'Departure Date', ascHint: 'Soonest → Latest', descHint: 'Latest → Soonest' },
  { value: 'category', label: 'Site Type / Category', ascHint: 'A → Z', descHint: 'Z → A' },
  { value: 'booking_ref', label: 'Booking #', ascHint: 'Low → High', descHint: 'High → Low' },
  { value: 'report', label: 'Report Order (PDF)', ascHint: 'Top → Bottom', descHint: 'Bottom → Top' },
];

const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const SHORT_MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function extractSiteSortKey(siteRaw: string): {
  hasNum: boolean;
  num: number;
  suffix: string;
  cleaned: string;
} {
  const cleaned = (siteRaw || '').trim();
  const matches = [...cleaned.matchAll(/(\d+)([A-Za-z]?)/g)];
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    return {
      hasNum: true,
      num: Number.parseInt(last[1], 10),
      suffix: (last[2] || '').toUpperCase(),
      cleaned,
    };
  }
  return { hasNum: false, num: Number.MAX_SAFE_INTEGER, suffix: '', cleaned };
}

function compareSiteNatural(aSite: string, bSite: string, dirMul: number): number {
  const ka = extractSiteSortKey(aSite);
  const kb = extractSiteSortKey(bSite);
  if (ka.hasNum !== kb.hasNum) {
    // Keep numbered physical sites ahead of unnumbered placeholders in both directions
    return ka.hasNum ? -1 : 1;
  }
  if (ka.hasNum && kb.hasNum && ka.num !== kb.num) {
    return (ka.num - kb.num) * dirMul;
  }
  if (ka.suffix !== kb.suffix) {
    return NATURAL_COLLATOR.compare(ka.suffix, kb.suffix) * dirMul;
  }
  return NATURAL_COLLATOR.compare(ka.cleaned, kb.cleaned) * dirMul;
}

function extractGuestSurname(nameRaw: string): string {
  const withoutNotes = (nameRaw || '').replace(/\([^)]*\)/g, ' ').trim();
  if (!withoutNotes) return '';
  if (withoutNotes.includes(',') && !withoutNotes.includes('&')) {
    return withoutNotes.split(',')[0].trim();
  }
  const tokens = withoutNotes.split(/\s+/).filter(Boolean);
  return tokens[tokens.length - 1] || withoutNotes;
}

function parseSingleStayDateMs(part: string): number | null {
  const s = part.trim();
  if (!s) return null;

  const dMonY = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (dMonY) {
    const monthIdx = SHORT_MONTH_INDEX[dMonY[2].toLowerCase()];
    if (monthIdx !== undefined) {
      return Date.UTC(Number.parseInt(dMonY[3], 10), monthIdx, Number.parseInt(dMonY[1], 10));
    }
  }

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return Date.UTC(
      Number.parseInt(iso[1], 10),
      Number.parseInt(iso[2], 10) - 1,
      Number.parseInt(iso[3], 10)
    );
  }

  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) {
    const rawYear = Number.parseInt(dmy[3], 10);
    const fullYear = rawYear < 100 ? 2000 + rawYear : rawYear;
    return Date.UTC(fullYear, Number.parseInt(dmy[2], 10) - 1, Number.parseInt(dmy[1], 10));
  }

  return null;
}

function parseStayDateRangeMs(stayDatesRaw: string): {
  arrivalMs: number | null;
  departureMs: number | null;
} {
  if (!stayDatesRaw) return { arrivalMs: null, departureMs: null };
  const parts = stayDatesRaw.split(/\s*(?:[–—]|\bto\b)\s*|\s+-\s+/i);
  const arrivalMs = parts[0] ? parseSingleStayDateMs(parts[0]) : null;
  const departureMs = parts[1] ? parseSingleStayDateMs(parts[1]) : arrivalMs;
  return { arrivalMs, departureMs };
}

function extractBookingRefNumber(bookingRef?: string): number | null {
  if (!bookingRef) return null;
  const m = bookingRef.match(/(\d+)/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function getGuestClassificationLabel(g: StayingGuestRecord): string {
  if (isWaitlistStayEntry(g)) return 'Waitlist';
  if (g.isAnnual) return 'Annual Site';
  if (isUnpoweredStayEntry(g)) return 'Unpowered Site';
  if (isPoweredOrUnpoweredStayEntry(g)) return 'Powered Site';
  return g.category || 'Onsite Accommodation';
}

function sortGuestRecords(
  records: StayingGuestRecord[],
  field: GuestSortField,
  direction: GuestSortDirection
): StayingGuestRecord[] {
  if (records.length <= 1) return records;
  const dirMul = direction === 'asc' ? 1 : -1;

  if (field === 'report') {
    return direction === 'asc' ? records : [...records].reverse();
  }

  return [...records].sort((a, b) => {
    if (field === 'site') {
      const siteCmp = compareSiteNatural(a.site, b.site, dirMul);
      if (siteCmp !== 0) return siteCmp;
      return NATURAL_COLLATOR.compare(a.name, b.name);
    }

    if (field === 'name') {
      const nameCmp = NATURAL_COLLATOR.compare(a.name, b.name) * dirMul;
      if (nameCmp !== 0) return nameCmp;
      return compareSiteNatural(a.site, b.site, 1);
    }

    if (field === 'surname') {
      const surA = extractGuestSurname(a.name);
      const surB = extractGuestSurname(b.name);
      const surCmp = NATURAL_COLLATOR.compare(surA, surB) * dirMul;
      if (surCmp !== 0) return surCmp;
      const fullCmp = NATURAL_COLLATOR.compare(a.name, b.name) * dirMul;
      if (fullCmp !== 0) return fullCmp;
      return compareSiteNatural(a.site, b.site, 1);
    }

    if (field === 'guests') {
      const paxA = typeof a.guestsCount === 'number' ? a.guestsCount : 1;
      const paxB = typeof b.guestsCount === 'number' ? b.guestsCount : 1;
      if (paxA !== paxB) return (paxA - paxB) * dirMul;
      const adultsA = typeof a.adults === 'number' ? a.adults : paxA;
      const adultsB = typeof b.adults === 'number' ? b.adults : paxB;
      if (adultsA !== adultsB) return (adultsA - adultsB) * dirMul;
      return compareSiteNatural(a.site, b.site, 1);
    }

    if (field === 'arrival' || field === 'departure') {
      const rangeA = parseStayDateRangeMs(a.stayDates);
      const rangeB = parseStayDateRangeMs(b.stayDates);
      const msA = field === 'arrival' ? rangeA.arrivalMs : rangeA.departureMs;
      const msB = field === 'arrival' ? rangeB.arrivalMs : rangeB.departureMs;
      if (msA === null && msB !== null) return 1;
      if (msA !== null && msB === null) return -1;
      if (msA !== null && msB !== null && msA !== msB) {
        return (msA - msB) * dirMul;
      }
      return compareSiteNatural(a.site, b.site, 1);
    }

    if (field === 'category') {
      const catA = getGuestClassificationLabel(a);
      const catB = getGuestClassificationLabel(b);
      const catCmp = NATURAL_COLLATOR.compare(catA, catB) * dirMul;
      if (catCmp !== 0) return catCmp;
      return compareSiteNatural(a.site, b.site, 1);
    }

    if (field === 'booking_ref') {
      const refA = extractBookingRefNumber(a.bookingRef);
      const refB = extractBookingRefNumber(b.bookingRef);
      if (refA === null && refB !== null) return 1;
      if (refA !== null && refB === null) return -1;
      if (refA !== null && refB !== null && refA !== refB) {
        return (refA - refB) * dirMul;
      }
      return NATURAL_COLLATOR.compare(a.bookingRef ?? '', b.bookingRef ?? '') * dirMul;
    }

    return 0;
  });
}

export const HubViewHost: React.FC<HubViewHostProps> = ({
  view,
  onNavigateView,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    operationalContext,
    refreshOperationalContext,
    hasCapability,
    workspaceConnected,
    signInWithGoogle,
    autoUpdateEnabled,
    setAutoUpdateEnabled,
    isUpdatingOperational,
    lastUpdatedAt,
    lastUpdateReport,
    dismissUpdateReport,
    triggerLiveUpdate,
  } = useSecurityContext();

  const [query, setQuery] = useState('');
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  // Attention item editing state (Today view)
  const [editingAttentionId, setEditingAttentionId] = useState<string | null>(null);
  const [attentionStatusDraft, setAttentionStatusDraft] =
    useState<OperationalResolutionStatus>('Open');
  const [attentionNoteDraft, setAttentionNoteDraft] = useState('');
  const [savingAttentionId, setSavingAttentionId] = useState<string | null>(null);
  const [movementFilter, setMovementFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [togglingMovementId, setTogglingMovementId] = useState<string | null>(null);
  const [guestViewMode, setGuestViewMode] = useState<
    'onsite_both' | 'powered_unpowered' | 'annual_onsite' | 'full_staying_list'
  >('onsite_both');
  const [poweredSiteSubFilter, setPoweredSiteSubFilter] = useState<'all' | 'powered' | 'unpowered'>(
    'all'
  );
  const [guestSortField, setGuestSortField] = useState<GuestSortField>('site');
  const [guestSortDirection, setGuestSortDirection] = useState<GuestSortDirection>('asc');
  const [uploadingStayList, setUploadingStayList] = useState(false);
  const stayListInputRef = useRef<HTMLInputElement | null>(null);

  // Task editing state (Tasks view)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskStatusDraft, setTaskStatusDraft] = useState<OperationalResolutionStatus>('Open');
  const [taskNoteDraft, setTaskNoteDraft] = useState('');
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);

  // Manual Automation modal state (Automations view)
  const [showAddAutomation, setShowAddAutomation] = useState(false);
  const [autoTitle, setAutoTitle] = useState('');
  const [autoCurrent, setAutoCurrent] = useState('');
  const [autoProposed, setAutoProposed] = useState('');
  const [autoModule, setAutoModule] = useState<HbaCapability>('today.view');
  const [autoStatus, setAutoStatus] = useState<'Proposed' | 'Active' | 'Paused'>('Proposed');
  const [autoEvidence, setAutoEvidence] = useState('');
  const [savingAutomation, setSavingAutomation] = useState(false);
  const [deletingAutomationId, setDeletingAutomationId] = useState<string | null>(null);

  const meta = VIEW_META[view];
  const permitted = authorized && hasCapability(meta.capability) && Boolean(activeProperty);

  const normalizedQuery = query.trim().toLowerCase();

  const attentionItems = useMemo(() => {
    const list = operationalContext?.attentionItems ?? [];
    if (!normalizedQuery) return list;
    return list.filter((a) =>
      `${a.title} ${a.detail} ${a.category} ${a.receivedDate} ${a.resolutionStatus} ${a.resolutionNotes ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [operationalContext?.attentionItems, normalizedQuery]);

  const arrivals = useMemo(() => {
    const list = operationalContext?.arrivals ?? [];
    return list.filter((a) => {
      if (movementFilter === 'pending' && a.checkedIn) return false;
      if (movementFilter === 'completed' && !a.checkedIn) return false;
      if (!normalizedQuery) return true;
      return `${a.guestName} ${a.site} ${a.status} ${a.note} ${a.checkedIn ? 'checked in' : 'pending'}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [operationalContext?.arrivals, normalizedQuery, movementFilter]);

  const departures = useMemo(() => {
    const list = operationalContext?.departures ?? [];
    return list.filter((d) => {
      if (movementFilter === 'pending' && d.checkedOut) return false;
      if (movementFilter === 'completed' && !d.checkedOut) return false;
      if (!normalizedQuery) return true;
      return `${d.guestName} ${d.site} ${d.status} ${d.checkedOut ? 'checked out' : 'due out'}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [operationalContext?.departures, normalizedQuery, movementFilter]);

  const allRawGuestRecords = useMemo(
    () => operationalContext?.guests ?? [],
    [operationalContext?.guests]
  );

  const allGuestRecords = useMemo(() => {
    const filtered = !normalizedQuery
      ? allRawGuestRecords
      : allRawGuestRecords.filter((g) =>
          `${g.name} ${g.groupName ?? ''} ${g.site} ${g.category ?? ''} ${g.bookingRef ?? ''} ${g.paxBreakdown ?? ''} ${g.mobilePhone ?? ''} ${g.phone ?? ''} ${g.email ?? ''} ${g.carRego ?? ''} ${g.stayDates} ${g.note}`
            .toLowerCase()
            .includes(normalizedQuery)
        );
    return sortGuestRecords(filtered, guestSortField, guestSortDirection);
  }, [allRawGuestRecords, normalizedQuery, guestSortField, guestSortDirection]);

  // Strictly exclude Waitlist entries from Potential Guests Onsite
  const waitlistRecordsUnfiltered = useMemo(
    () => allRawGuestRecords.filter((g) => isWaitlistStayEntry(g)),
    [allRawGuestRecords]
  );

  const poweredUnpoweredUnfiltered = useMemo(
    () => allRawGuestRecords.filter((g) => isPoweredOrUnpoweredStayEntry(g)),
    [allRawGuestRecords]
  );

  const annualOnsiteUnfiltered = useMemo(
    () => allRawGuestRecords.filter((g) => !isWaitlistStayEntry(g) && Boolean(g.isAnnual)),
    [allRawGuestRecords]
  );

  const otherOnsiteUnfiltered = useMemo(
    () =>
      allRawGuestRecords.filter(
        (g) =>
          !isWaitlistStayEntry(g) &&
          !g.isAnnual &&
          !isPoweredOrUnpoweredStayEntry(g)
      ),
    [allRawGuestRecords]
  );

  // Filtered lists matching live search query
  const poweredUnpoweredAllFiltered = useMemo(
    () => allGuestRecords.filter((g) => isPoweredOrUnpoweredStayEntry(g)),
    [allGuestRecords]
  );

  const poweredOnlyCount = useMemo(
    () => poweredUnpoweredAllFiltered.filter((g) => !isUnpoweredStayEntry(g)).length,
    [poweredUnpoweredAllFiltered]
  );

  const unpoweredOnlyCount = useMemo(
    () => poweredUnpoweredAllFiltered.filter((g) => isUnpoweredStayEntry(g)).length,
    [poweredUnpoweredAllFiltered]
  );

  const poweredUnpoweredRows = useMemo(() => {
    if (poweredSiteSubFilter === 'powered') {
      return poweredUnpoweredAllFiltered.filter((g) => !isUnpoweredStayEntry(g));
    }
    if (poweredSiteSubFilter === 'unpowered') {
      return poweredUnpoweredAllFiltered.filter((g) => isUnpoweredStayEntry(g));
    }
    return poweredUnpoweredAllFiltered;
  }, [poweredUnpoweredAllFiltered, poweredSiteSubFilter]);

  const annualOnsiteRows = useMemo(
    () => allGuestRecords.filter((g) => !isWaitlistStayEntry(g) && Boolean(g.isAnnual)),
    [allGuestRecords]
  );

  const otherOnsiteRows = useMemo(
    () =>
      allGuestRecords.filter(
        (g) =>
          !isWaitlistStayEntry(g) &&
          !g.isAnnual &&
          !isPoweredOrUnpoweredStayEntry(g)
      ),
    [allGuestRecords]
  );

  const poweredUnpoweredTotals = useMemo(
    () => sumGuestBreakdownTotals(poweredUnpoweredRows),
    [poweredUnpoweredRows]
  );

  const annualOnsiteTotals = useMemo(
    () => sumGuestBreakdownTotals(annualOnsiteRows),
    [annualOnsiteRows]
  );

  const unfilteredOnsiteTotals = useMemo(
    () =>
      sumGuestBreakdownTotals([
        ...poweredUnpoweredUnfiltered,
        ...annualOnsiteUnfiltered,
        ...otherOnsiteUnfiltered,
      ]),
    [poweredUnpoweredUnfiltered, annualOnsiteUnfiltered, otherOnsiteUnfiltered]
  );

  const unfilteredPoweredTotals = useMemo(
    () => sumGuestBreakdownTotals(poweredUnpoweredUnfiltered),
    [poweredUnpoweredUnfiltered]
  );

  const unfilteredAnnualTotals = useMemo(
    () => sumGuestBreakdownTotals(annualOnsiteUnfiltered),
    [annualOnsiteUnfiltered]
  );

  const waitlistExcludedGuestsCount =
    operationalContext?.waitlistGuestsExcludedCount ??
    sumGuestBreakdownTotals(waitlistRecordsUnfiltered).guests;

  const waitlistExcludedBookingsCount =
    operationalContext?.waitlistBookingsExcludedCount ?? waitlistRecordsUnfiltered.length;

  const canUploadReports = hasCapability('reports.view') && hasCapability('knowledge.manage');

  const enquiries = useMemo(() => {
    const list = operationalContext?.enquiries ?? [];
    if (!normalizedQuery) return list;
    return list.filter((e) =>
      `${e.contactName} ${e.topic} ${e.status} ${e.summary}`.toLowerCase().includes(normalizedQuery)
    );
  }, [operationalContext?.enquiries, normalizedQuery]);

  const tasks = useMemo(() => {
    const list = operationalContext?.tasks ?? [];
    if (!normalizedQuery) return list;
    return list.filter((t) =>
      `${t.title} ${t.area} ${t.urgency} ${t.status} ${t.receivedDate} ${t.resolutionStatus} ${t.notes ?? ''} ${t.relatedRef ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [operationalContext?.tasks, normalizedQuery]);

  const automations = useMemo(() => {
    const list = operationalContext?.automations ?? [];
    if (!normalizedQuery) return list;
    return list.filter((a) =>
      `${a.title} ${a.currentBehaviour} ${a.proposedBehaviour} ${a.evidenceNote}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [operationalContext?.automations, normalizedQuery]);

  if (!permitted || !activeProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>{meta.title} Restricted</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ??
              `Account "${activeIdentity.name}" lacks the ${meta.capability} capability required to view ${meta.title}.`}
          </p>
        </div>
      </div>
    );
  }

  const hasBriefing = Boolean(operationalContext?.briefingGeneratedAt);
  const totalArrivalsCount =
    operationalContext?.arrivalsCount ?? (operationalContext?.arrivals ?? []).length;
  const checkedInCount = operationalContext?.checkedInCount ?? 0;
  const pendingCheckIns = Math.max(0, totalArrivalsCount - checkedInCount);

  const totalDeparturesCount =
    operationalContext?.departuresCount ?? (operationalContext?.departures ?? []).length;
  const checkedOutCount = operationalContext?.checkedOutCount ?? 0;
  const pendingCheckOuts = Math.max(0, totalDeparturesCount - checkedOutCount);

  const handleToggleArrivalCheckIn = async (item: DailyBriefingArrivalItem) => {
    setTogglingMovementId(item.id);
    setBanner(null);
    try {
      await dailyBriefingService.updateArrivalCheckIn({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        arrivalId: item.id,
        checkedIn: !item.checkedIn,
      });
      await refreshOperationalContext();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update arrival check-in status.',
      });
    } finally {
      setTogglingMovementId(null);
    }
  };

  const handleToggleDepartureCheckOut = async (item: DailyBriefingDepartureItem) => {
    setTogglingMovementId(item.id);
    setBanner(null);
    try {
      await dailyBriefingService.updateDepartureCheckOut({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        departureId: item.id,
        checkedOut: !item.checkedOut,
      });
      await refreshOperationalContext();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update departure check-out status.',
      });
    } finally {
      setTogglingMovementId(null);
    }
  };

  // Attention item handlers
  const handleQuickAttentionStatus = async (
    item: DailyBriefingAttentionItem,
    nextStatus: OperationalResolutionStatus
  ) => {
    setSavingAttentionId(item.id);
    setBanner(null);
    try {
      await dailyBriefingService.updateAttentionItem({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        itemId: item.id,
        resolutionStatus: nextStatus,
      });
      await refreshOperationalContext();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update attention item.',
      });
    } finally {
      setSavingAttentionId(null);
    }
  };

  const handleSaveAttentionNote = async (itemId: string) => {
    setSavingAttentionId(itemId);
    setBanner(null);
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
      setBanner({ tone: 'success', text: 'Attention item status and notes saved.' });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save attention item notes.',
      });
    } finally {
      setSavingAttentionId(null);
    }
  };

  // Task handlers
  const handleQuickTaskStatus = async (
    task: DailyBriefingTaskItem,
    nextStatus: OperationalResolutionStatus
  ) => {
    setSavingTaskId(task.id);
    setBanner(null);
    try {
      await dailyBriefingService.updateTaskItem({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        taskId: task.id,
        resolutionStatus: nextStatus,
      });
      await refreshOperationalContext();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update task.',
      });
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleSaveTaskNote = async (taskId: string) => {
    setSavingTaskId(taskId);
    setBanner(null);
    try {
      await dailyBriefingService.updateTaskItem({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        taskId,
        resolutionStatus: taskStatusDraft,
        notes: taskNoteDraft,
      });
      setEditingTaskId(null);
      await refreshOperationalContext();
      setBanner({ tone: 'success', text: 'Task status and notes saved.' });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save task notes.',
      });
    } finally {
      setSavingTaskId(null);
    }
  };

  // Manual Automation handlers
  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAutomation(true);
    setBanner(null);
    try {
      const { automation } = await dailyBriefingService.addManualAutomation({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        title: autoTitle,
        currentBehaviour: autoCurrent,
        proposedBehaviour: autoProposed,
        requiredModule: autoModule,
        status: autoStatus,
        evidenceNote: autoEvidence,
      });
      setShowAddAutomation(false);
      setAutoTitle('');
      setAutoCurrent('');
      setAutoProposed('');
      setAutoEvidence('');
      setAutoStatus('Proposed');
      await refreshOperationalContext();
      setBanner({
        tone: 'success',
        text: `Added manual automation "${automation.title}".`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to add automation.',
      });
    } finally {
      setSavingAutomation(false);
    }
  };

  const handleDeleteManualAutomation = async (automationId: string) => {
    setDeletingAutomationId(automationId);
    setBanner(null);
    try {
      await dailyBriefingService.deleteManualAutomation({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        automationId,
      });
      await refreshOperationalContext();
      setBanner({ tone: 'success', text: 'Manual automation removed.' });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to remove automation.',
      });
    } finally {
      setDeletingAutomationId(null);
    }
  };

  const handleManualUpdate = async () => {
    setBanner(null);
    try {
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
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to complete live update.',
      });
    }
  };

  const handleUploadStayListFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const beforeSnap = operationalContext;
    setUploadingStayList(true);
    setBanner(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const fileBase64 = btoa(binary);

      const saved = await reportDirectoryService.uploadReport({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        fileName: file.name,
        category: 'In-House Guests',
        mimeType: file.type || undefined,
        fileBase64,
        aiEnabled: true,
        sourceSystem: 'NewBook',
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        uploadedFileName: `${saved.fileName} (${saved.reportDate})`,
        beforeSnapshot: beforeSnap,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload Stay List report.',
      });
    } finally {
      setUploadingStayList(false);
    }
  };

  const handleExportOnsiteGuestsCsv = () => {
    const onsiteRows: Array<{ listLabel: string; rec: StayingGuestRecord }> = [
      ...poweredUnpoweredRows.map((rec) => ({
        listLabel: isUnpoweredStayEntry(rec) ? 'Unpowered Site' : 'Powered Site',
        rec,
      })),
      ...annualOnsiteRows.map((rec) => ({
        listLabel: 'Annual Site',
        rec,
      })),
      ...otherOnsiteRows.map((rec) => ({
        listLabel: rec.category || 'Onsite Accommodation',
        rec,
      })),
    ];

    if (onsiteRows.length === 0) return;

    const header = [
      'List Group',
      'Guest Name',
      'Group Booking',
      'Booking Ref',
      'Site',
      'Total Guests',
      'Adults',
      'Children',
      'Infants',
      'Pets',
      'Breakdown',
      'Mobile Phone',
      'Phone',
      'Email',
      'Vehicle Rego',
      'Stay Dates',
    ];

    const csvLines = [
      header.map(escapeCsvCell).join(','),
      ...onsiteRows.map(({ listLabel, rec }) =>
        [
          listLabel,
          rec.name,
          rec.groupName ?? '',
          rec.bookingRef ?? '',
          rec.site,
          String(rec.guestsCount ?? 1),
          String(rec.adults ?? rec.guestsCount ?? 1),
          String(rec.children ?? 0),
          String(rec.infants ?? 0),
          String(rec.pets ?? 0),
          formatGuestBreakdown(rec),
          rec.mobilePhone ?? '',
          rec.phone ?? '',
          rec.email ?? '',
          rec.carRego ?? '',
          rec.stayDates,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateSlug =
      operationalContext?.stayingListReportDate ||
      operationalContext?.briefingDate ||
      new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `${activeProperty.shortCode || activeProperty.id}_Potential_Guests_Onsite_${dateSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const activeGuestSortOption =
    GUEST_SORT_OPTIONS.find((opt) => opt.value === guestSortField) ?? GUEST_SORT_OPTIONS[0];

  const handleToggleGuestColumnSort = (field: GuestSortField) => {
    if (guestSortField === field) {
      setGuestSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setGuestSortField(field);
      setGuestSortDirection(field === 'guests' ? 'desc' : 'asc');
    }
  };

  const renderGuestSortableHeader = (
    label: string,
    field: GuestSortField,
    align: 'left' | 'right' = 'left',
    paddingClass = 'px-3'
  ) => {
    const isNameActive =
      field === 'name'
        ? guestSortField === 'name' || guestSortField === 'surname'
        : guestSortField === field;
    const ariaSort: 'ascending' | 'descending' | 'none' = isNameActive
      ? guestSortDirection === 'asc'
        ? 'ascending'
        : 'descending'
      : 'none';

    return (
      <th
        aria-sort={ariaSort}
        className={`py-2.5 ${paddingClass} font-semibold ${
          align === 'right' ? 'text-right' : 'text-left'
        }`}
      >
        <button
          type="button"
          onClick={() =>
            handleToggleGuestColumnSort(
              field === 'name' && guestSortField === 'surname' ? 'surname' : field
            )
          }
          className={`inline-flex items-center gap-1 hover:text-studio-ink transition-colors whitespace-nowrap shrink-0 ${
            isNameActive ? 'text-studio-accent-ink font-bold' : 'text-studio-ink-muted'
          } ${align === 'right' ? 'ml-auto' : ''}`}
        >
          <span>
            {field === 'name' && guestSortField === 'surname' ? `${label} (Surname)` : label}
          </span>
          {isNameActive ? (
            guestSortDirection === 'asc' ? (
              <ArrowUp className="w-3 h-3 text-studio-accent-ink shrink-0" aria-hidden="true" />
            ) : (
              <ArrowDown className="w-3 h-3 text-studio-accent-ink shrink-0" aria-hidden="true" />
            )
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-55 shrink-0" aria-hidden="true" />
          )}
        </button>
      </th>
    );
  };

  const renderOnsiteGuestTable = (
    rows: StayingGuestRecord[],
    emptyMessage: string,
    mode: 'powered_unpowered' | 'annual' | 'other'
  ) => {
    if (rows.length === 0) {
      return <div className="px-4 py-6 text-xs text-studio-ink-muted">{emptyMessage}</div>;
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
              {renderGuestSortableHeader('Guest Name', 'name', 'left', 'px-4')}
              {renderGuestSortableHeader('Site', 'site', 'left', 'px-3')}
              {renderGuestSortableHeader('Guests', 'guests', 'right', 'px-3')}
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                Adult / Child Breakdown
              </th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Mobile Phone</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Phone</th>
              <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Email</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-studio-border">
            {rows.map((g) => {
              const mobiles = splitContactEntries(g.mobilePhone);
              const phones = splitContactEntries(g.phone);
              const emails = splitEmailEntries(g.email);
              const siteKindLabel =
                mode === 'annual'
                  ? 'Annual Site'
                  : mode === 'powered_unpowered'
                  ? isUnpoweredStayEntry(g)
                    ? 'Unpowered Site'
                    : 'Powered Site'
                  : g.category || 'Onsite';

              return (
                <tr key={g.id} className="hover:bg-studio-surface-hover align-top">
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-studio-ink leading-snug">{g.name}</div>
                    {g.groupName ? (
                      <div className="mt-0.5 text-[11px] font-medium text-studio-accent-ink">
                        Group Booking: {g.groupName}
                      </div>
                    ) : null}
                    <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                      {g.bookingRef ? `${g.bookingRef} · ` : ''}
                      {g.stayDates}
                      {g.followUpNeeded ? (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold"> · Follow-up needed</span>
                      ) : null}
                    </div>
                  </td>

                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-medium text-studio-ink tabular-nums">{g.site}</div>
                    <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                      {siteKindLabel}
                      {g.carRego ? ` · Rego ${g.carRego}` : ''}
                    </div>
                  </td>

                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-studio-ink tabular-nums whitespace-nowrap">
                    {typeof g.guestsCount === 'number' ? g.guestsCount : 1}
                  </td>

                  <td className="py-2.5 px-3 text-studio-ink tabular-nums">
                    {formatGuestBreakdown(g)}
                  </td>

                  <td className="py-2.5 px-3 font-mono tabular-nums">
                    {mobiles.length === 0 ? (
                      <span className="text-studio-ink-muted">—</span>
                    ) : (
                      <div className="space-y-0.5">
                        {mobiles.map((m, idx) => (
                          <div key={`${g.id}-mob-${idx}`} className="leading-snug">
                            {m.dialHref ? (
                              <a
                                href={m.dialHref}
                                className="text-studio-ink hover:text-studio-accent-ink hover:underline font-medium"
                              >
                                {m.numberPart}
                              </a>
                            ) : (
                              <span className="text-studio-ink font-medium">{m.numberPart}</span>
                            )}
                            {m.notePart ? (
                              <span className="font-sans text-[11px] text-studio-ink-muted ml-1">
                                {m.notePart}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3 font-mono tabular-nums">
                    {phones.length === 0 ? (
                      <span className="text-studio-ink-muted">—</span>
                    ) : (
                      <div className="space-y-0.5">
                        {phones.map((p, idx) => (
                          <div key={`${g.id}-ph-${idx}`} className="leading-snug">
                            {p.dialHref ? (
                              <a
                                href={p.dialHref}
                                className="text-studio-ink hover:text-studio-accent-ink hover:underline font-medium"
                              >
                                {p.numberPart}
                              </a>
                            ) : (
                              <span className="text-studio-ink font-medium">{p.numberPart}</span>
                            )}
                            {p.notePart ? (
                              <span className="font-sans text-[11px] text-studio-ink-muted ml-1">
                                {p.notePart}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-4 text-studio-ink-secondary">
                    {emails.length === 0 ? (
                      <span className="text-studio-ink-muted">—</span>
                    ) : (
                      <div className="space-y-0.5">
                        {emails.map((em, idx) => (
                          <div key={`${g.id}-em-${idx}`} className="leading-snug break-all">
                            {em.mailtoHref ? (
                              <a
                                href={em.mailtoHref}
                                className="text-studio-accent-ink hover:underline"
                              >
                                {em.addressPart}
                              </a>
                            ) : (
                              <span>{em.addressPart}</span>
                            )}
                            {em.notePart ? (
                              <span className="text-[11px] text-studio-ink-muted ml-1">
                                {em.notePart}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderEmptyReportPrompt = (sectionName: string) => (
    <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-3">
      <div className="text-sm font-bold text-studio-ink">
        {hasBriefing
          ? `No ${sectionName} listed in today’s daily reports`
          : `No daily reports loaded yet for ${activeProperty.name}`}
      </div>
      <p className="text-xs text-studio-ink-muted max-w-lg mx-auto leading-relaxed">
        {hasBriefing
          ? `Today’s AI Daily Report Briefing (${operationalContext?.briefingDate}) did not find ${sectionName} entries in the uploaded reports. Upload additional reports (e.g. Arrivals, In-House, Maintenance, or EOD exports) and rebuild the briefing.`
          : 'HBA Admin Hub shows only real live report data (zero synthetic records). Emailed reports arrive at 07:00, 12:00 & 16:00 with automatic Briefing updates at 07:15, 12:15 & 16:15 — or pull from Gmail / Google Drive anytime.'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onNavigateView('dashboard')}
          className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Mail className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Go to Dashboard (Gmail &amp; Schedule)</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigateView('reports')}
          className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
          <span>Open Reports &amp; NewBook</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Header & Live Search */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-studio-ink">{meta.title}</h1>
            <p className="text-xs text-studio-ink-muted mt-0.5 tabular-nums">
              {meta.subtitle} ·{' '}
              <span className="font-semibold text-studio-ink">{activeProperty.name}</span>
              {operationalContext?.briefingDate
                ? ` · Briefing ${operationalContext.briefingDate}`
                : ' · Awaiting daily reports'}
              {lastUpdatedAt ? ` · Updated ${formatShortTimestamp(lastUpdatedAt)}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-60 sm:flex-none">
              <Search
                className="w-3.5 h-3.5 text-studio-ink-muted absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  view === 'guests'
                    ? 'Search name, site, mobile, phone, email...'
                    : `Filter ${meta.title.toLowerCase()}...`
                }
                className="w-full h-9 pl-8 pr-3 rounded border border-studio-border-strong bg-studio-muted/60 text-xs text-studio-ink placeholder:text-studio-ink-muted"
              />
            </div>

            <button
              type="button"
              disabled={isUpdatingOperational}
              onClick={() => void handleManualUpdate()}
              title={
                workspaceConnected
                  ? 'Pull latest emailed reports (Stay list.pdf) from Gmail, rescan Reports Directory, and list changes'
                  : 'Connect Gmail to pull latest emailed reports (Stay list.pdf) and list changes'
              }
              className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-studio-accent-ink ${
                  isUpdatingOperational ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {isUpdatingOperational
                  ? 'Updating…'
                  : view === 'guests' && !workspaceConnected && hasCapability('reports.view')
                  ? 'Update (Connect Gmail)'
                  : 'Update'}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={autoUpdateEnabled}
              onClick={() => setAutoUpdateEnabled(!autoUpdateEnabled)}
              title="Toggle automatic live & scheduled 07:00 / 12:00 / 16:00 report updates"
              className={`h-9 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                autoUpdateEnabled
                  ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                  : 'border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary'
              }`}
            >
              <span>Auto-Update: {autoUpdateEnabled ? 'On' : 'Off'}</span>
            </button>

            {view === 'guests' && (
              <>
                <input
                  ref={stayListInputRef}
                  type="file"
                  accept=".pdf,.csv,.xlsx,.xls"
                  onChange={(e) => void handleUploadStayListFile(e)}
                  className="hidden"
                />
                {allRawGuestRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportOnsiteGuestsCsv}
                    className="h-9 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    <span>Export Onsite CSV</span>
                  </button>
                )}
                {canUploadReports && (
                  <button
                    type="button"
                    disabled={uploadingStayList}
                    onClick={() => stayListInputRef.current?.click()}
                    className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                  >
                    {uploadingStayList ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{uploadingStayList ? 'Uploading…' : 'Upload Stay List'}</span>
                  </button>
                )}
              </>
            )}

            {view === 'automations' && (
              <button
                type="button"
                onClick={() => setShowAddAutomation(true)}
                className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Automation</span>
              </button>
            )}
          </div>
        </div>

        {/* Update Completed — List of Changes */}
        {lastUpdateReport && lastUpdateReport.propertyId === activePropertyId && (
          <section
            role="status"
            aria-label="Latest update changes"
            className="bg-studio-surface border border-studio-border rounded-md px-4 py-3 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="font-bold text-studio-ink">{lastUpdateReport.headline}</span>
                <span className="text-studio-ink-muted tabular-nums">
                  · {formatShortTimestamp(lastUpdateReport.completedAt)}
                </span>
              </div>
              <button
                type="button"
                onClick={dismissUpdateReport}
                className="font-semibold text-studio-ink-secondary hover:text-studio-ink hover:underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
            <div className="text-[11px] font-semibold text-studio-ink-muted">List of Changes</div>
            <ul className="space-y-1 pl-5 list-disc text-studio-ink tabular-nums">
              {lastUpdateReport.changes.map((line, idx) => (
                <li key={`${lastUpdateReport.id}-chg-${idx}`} className="leading-snug">
                  {line}
                </li>
              ))}
            </ul>
          </section>
        )}

        {banner && (
          <div
            role="status"
            className={`rounded-md border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
              banner.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {banner.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{banner.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TODAY VIEW */}
        {view === 'today' && (
          <>
            {/* Arrivals, Checked In, Departures & Checked Out Summary Boxes */}
            <section
              aria-label="Today's arrival and departure movement summary"
              className="grid grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                <div className="text-[11px] font-semibold text-studio-ink-muted">Arrivals</div>
                <div className="mt-1 text-2xl font-bold text-studio-ink tabular-nums">
                  {totalArrivalsCount}
                </div>
                <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                  {hasBriefing ? `From ${operationalContext?.briefingDate} reports` : 'Awaiting daily reports'}
                </div>
              </article>

              <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                <div className="text-[11px] font-semibold text-studio-ink-muted">Checked In</div>
                <div
                  className={`mt-1 text-2xl font-bold tabular-nums ${
                    checkedInCount > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-studio-ink'
                  }`}
                >
                  {checkedInCount}
                </div>
                <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                  {hasBriefing
                    ? `of ${totalArrivalsCount} arrivals · ${pendingCheckIns} remaining`
                    : 'Updates from 07:00 / 12:00 / 16:00 reports'}
                </div>
              </article>

              <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                <div className="text-[11px] font-semibold text-studio-ink-muted">Departures</div>
                <div className="mt-1 text-2xl font-bold text-studio-ink tabular-nums">
                  {totalDeparturesCount}
                </div>
                <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                  {hasBriefing ? `From ${operationalContext?.briefingDate} reports` : 'Awaiting daily reports'}
                </div>
              </article>

              <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                <div className="text-[11px] font-semibold text-studio-ink-muted">Checked Out</div>
                <div
                  className={`mt-1 text-2xl font-bold tabular-nums ${
                    checkedOutCount > 0 ? 'text-studio-accent-ink' : 'text-studio-ink'
                  }`}
                >
                  {checkedOutCount}
                </div>
                <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                  {hasBriefing
                    ? `of ${totalDeparturesCount} departures · ${pendingCheckOuts} remaining`
                    : 'Updates from 07:00 / 12:00 / 16:00 reports'}
                </div>
              </article>
            </section>

            {!hasBriefing &&
            (operationalContext?.arrivals ?? []).length === 0 &&
            (operationalContext?.departures ?? []).length === 0 &&
            attentionItems.length === 0 ? (
              renderEmptyReportPrompt('arrivals or departures')
            ) : (
              <div className="space-y-4">
                {attentionItems.length > 0 && (
                  <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                    <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <TriangleAlert className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink">
                          Attention Required ({attentionItems.length})
                        </h2>
                      </div>
                      <span className="text-[11px] text-studio-ink-muted">
                        Mark Done or Investigated with notes
                      </span>
                    </div>
                    <div className="divide-y divide-studio-border">
                      {attentionItems.map((item) => {
                        const status = item.resolutionStatus ?? 'Open';
                        const isEditing = editingAttentionId === item.id;
                        const isSaving = savingAttentionId === item.id;

                        return (
                          <div
                            key={item.id}
                            className={`px-4 py-3 text-xs space-y-2 ${
                              status === 'Done' ? 'bg-studio-muted/60 opacity-85' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-0.5 min-w-0 flex-1">
                                <div
                                  className={`font-semibold ${
                                    status === 'Done'
                                      ? 'line-through text-studio-ink-muted'
                                      : 'text-studio-ink'
                                  }`}
                                >
                                  {item.title}
                                </div>
                                {item.detail && <div className="text-studio-ink-secondary">{item.detail}</div>}
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-studio-ink-muted">
                                  <span className="inline-flex items-center gap-1 font-medium text-studio-accent-ink">
                                    <Calendar className="w-3 h-3" aria-hidden="true" />
                                    <span>
                                      Received: {item.receivedDate || operationalContext?.briefingDate || '—'}
                                    </span>
                                  </span>
                                  <span>·</span>
                                  <span>{item.category}</span>
                                  {item.sourceReport ? (
                                    <>
                                      <span>·</span>
                                      <span>{item.sourceReport}</span>
                                    </>
                                  ) : null}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    item.severity === 'High'
                                      ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                                      : item.severity === 'Medium'
                                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
                                      : 'bg-studio-muted text-studio-ink-secondary'
                                  }`}
                                >
                                  {item.severity}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${getResolutionBadgeStyle(
                                    status
                                  )}`}
                                >
                                  {status}
                                </span>
                              </div>
                            </div>

                            {item.resolutionNotes && !isEditing && (
                              <div className="text-[11px] text-studio-ink bg-studio-muted/60 border border-studio-border rounded px-2.5 py-1.5">
                                <span className="font-semibold text-studio-accent-ink">Notes: </span>
                                {item.resolutionNotes}
                                {item.updatedBy && (
                                  <span className="text-studio-ink-muted ml-1.5">
                                    — {item.updatedBy}
                                    {item.updatedAt ? ` (${formatShortTimestamp(item.updatedAt)})` : ''}
                                  </span>
                                )}
                              </div>
                            )}

                            {!isEditing ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {status !== 'Investigated' && (
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() =>
                                      void handleQuickAttentionStatus(item, 'Investigated')
                                    }
                                    className="h-7 px-2.5 rounded border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/60 text-blue-700 dark:text-blue-400 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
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
                                    className="h-7 px-2.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                    <span>Mark Done</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleQuickAttentionStatus(item, 'Open')}
                                    className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    Reopen
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => {
                                    setEditingAttentionId(item.id);
                                    setAttentionStatusDraft(status);
                                    setAttentionNoteDraft(item.resolutionNotes ?? '');
                                  }}
                                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <MessageSquarePlus className="w-3 h-3" aria-hidden="true" />
                                  <span>{item.resolutionNotes ? 'Edit Notes' : 'Add Notes'}</span>
                                </button>
                              </div>
                            ) : (
                              <div className="p-2.5 rounded border border-studio-border-strong bg-studio-muted/60 space-y-2">
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="font-semibold text-studio-ink">Status:</span>
                                  {(['Open', 'Investigated', 'Done'] as OperationalResolutionStatus[]).map(
                                    (opt) => (
                                      <button
                                        key={opt}
                                        type="button"
                                        onClick={() => setAttentionStatusDraft(opt)}
                                        className={`px-2 py-0.5 rounded font-semibold border ${
                                          attentionStatusDraft === opt
                                            ? 'bg-studio-accent text-white border-studio-accent'
                                            : 'bg-studio-surface text-studio-ink-secondary border-studio-border'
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
                                  placeholder="Add investigation findings or resolution notes..."
                                  className="w-full p-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingAttentionId(null)}
                                    className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface text-[11px] font-medium text-studio-ink-secondary"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleSaveAttentionNote(item.id)}
                                    className="h-7 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {isSaving ? 'Saving…' : 'Save Update'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Interactive Movement Status Filter */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-studio-muted rounded">
                    {(
                      [
                        { id: 'all', label: 'All Movements' },
                        { id: 'pending', label: 'Pending Check-In / Out' },
                        { id: 'completed', label: 'Checked In / Out' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMovementFilter(opt.id)}
                        className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          movementFilter === opt.id
                            ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                            : 'text-studio-ink-secondary hover:text-studio-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-studio-ink-muted tabular-nums">
                    Tick Checked In / Checked Out below or sync new 07:00, 12:00 &amp; 16:00 reports
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                    <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                          Arrivals ({arrivals.length})
                        </h2>
                      </div>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">
                        {checkedInCount} checked in · {pendingCheckIns} remaining
                      </span>
                    </div>
                    {arrivals.length === 0 ? (
                      <div className="p-4 text-xs text-studio-ink-muted">No arrivals matched this filter.</div>
                    ) : (
                      <div className="divide-y divide-studio-border">
                        {arrivals.map((a) => {
                          const isBusy = togglingMovementId === a.id;
                          const isChecked = Boolean(a.checkedIn);
                          return (
                            <div
                              key={a.id}
                              className={`px-4 py-3 text-xs flex items-start justify-between gap-3 transition-colors ${
                                isChecked ? 'bg-studio-muted/60' : ''
                              }`}
                            >
                              <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={isBusy}
                                  onChange={() => void handleToggleArrivalCheckIn(a)}
                                  aria-label={`Checked in ${a.guestName} (${a.site})`}
                                  className="mt-0.5 w-4 h-4 rounded border-studio-border-strong text-emerald-700 dark:text-emerald-400 focus:ring-studio-accent cursor-pointer shrink-0 disabled:opacity-50"
                                />
                                <div className="space-y-0.5 min-w-0">
                                  <div className="font-semibold text-studio-ink">
                                    {a.guestName} · {a.site}
                                  </div>
                                  <div className="text-[11px] text-studio-ink-muted">
                                    <span
                                      className={`font-semibold ${
                                        isChecked ? 'text-emerald-700 dark:text-emerald-400' : 'text-studio-accent-ink'
                                      }`}
                                    >
                                      {isBusy ? 'Saving…' : isChecked ? 'Checked In' : a.status}
                                    </span>
                                    {a.note ? ` · ${a.note}` : ''}
                                    {a.checkedInBy
                                      ? ` · By ${a.checkedInBy}${
                                          a.checkedInAt ? ` (${formatShortTimestamp(a.checkedInAt)})` : ''
                                        }`
                                      : ''}
                                  </div>
                                </div>
                              </label>
                              <span className="font-mono tabular-nums text-[11px] text-studio-ink-secondary shrink-0">
                                {a.arrivalTime}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                    <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                          Departures ({departures.length})
                        </h2>
                      </div>
                      <span className="text-[11px] text-studio-accent-ink font-semibold tabular-nums">
                        {checkedOutCount} checked out · {pendingCheckOuts} remaining
                      </span>
                    </div>
                    {departures.length === 0 ? (
                      <div className="p-4 text-xs text-studio-ink-muted">No departures matched this filter.</div>
                    ) : (
                      <div className="divide-y divide-studio-border">
                        {departures.map((d) => {
                          const isBusy = togglingMovementId === d.id;
                          const isCheckedOut = Boolean(d.checkedOut);
                          return (
                            <div
                              key={d.id}
                              className={`px-4 py-3 text-xs flex items-start justify-between gap-3 transition-colors ${
                                isCheckedOut ? 'bg-studio-muted/60' : ''
                              }`}
                            >
                              <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  checked={isCheckedOut}
                                  disabled={isBusy}
                                  onChange={() => void handleToggleDepartureCheckOut(d)}
                                  aria-label={`Checked out ${d.guestName} (${d.site})`}
                                  className="mt-0.5 w-4 h-4 rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent cursor-pointer shrink-0 disabled:opacity-50"
                                />
                                <div className="space-y-0.5 min-w-0">
                                  <div className="font-semibold text-studio-ink">
                                    {d.guestName} · {d.site}
                                  </div>
                                  <div className="text-[11px] text-studio-ink-muted">
                                    <span
                                      className={`font-semibold ${
                                        isCheckedOut ? 'text-emerald-700 dark:text-emerald-400' : 'text-studio-ink-secondary'
                                      }`}
                                    >
                                      {isBusy ? 'Saving…' : isCheckedOut ? 'Checked Out' : d.status}
                                    </span>
                                    {d.checkedOutBy
                                      ? ` · By ${d.checkedOutBy}${
                                          d.checkedOutAt
                                            ? ` (${formatShortTimestamp(d.checkedOutAt)})`
                                            : ''
                                        }`
                                      : ''}
                                  </div>
                                </div>
                              </label>
                              <span className="font-mono tabular-nums text-[11px] text-studio-ink-secondary shrink-0">
                                {d.departureTime}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}
          </>
        )}

        {/* GUESTS VIEW */}
        {view === 'guests' &&
          (allRawGuestRecords.length === 0 ? (
            <div className="space-y-3">
              <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-3">
                <div className="text-sm font-bold text-studio-ink">
                  No emailed Stay List loaded yet for {activeProperty.name}
                </div>
                <p className="text-xs text-studio-ink-muted max-w-xl mx-auto leading-relaxed">
                  The Guests tab uses the latest{' '}
                  <span className="font-semibold text-studio-ink">Staying_List.pdf</span> (or{' '}
                  <span className="font-semibold text-studio-ink">Stay list.pdf</span>) as the
                  authoritative guest, site, and Group Booking roster, and cross-references{' '}
                  <span className="font-semibold text-studio-ink">Bookings_Staying_List.pdf</span>{' '}
                  for Mobile Phone, Phone, and Email details from your 07:00, 12:00 &amp; 16:00
                  email reports. Pull the latest reports from Gmail below or upload a report file.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {hasCapability('reports.view') && (
                    <button
                      type="button"
                      disabled={isUpdatingOperational}
                      onClick={() => void handleManualUpdate()}
                      className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {isUpdatingOperational ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isUpdatingOperational
                          ? 'Pulling Emailed Stay List…'
                          : workspaceConnected
                          ? 'Pull Latest Stay List from Gmail'
                          : 'Connect Gmail & Pull Latest Stay List'}
                      </span>
                    </button>
                  )}
                  {canUploadReports && (
                    <button
                      type="button"
                      disabled={uploadingStayList}
                      onClick={() => stayListInputRef.current?.click()}
                      className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                      <span>{uploadingStayList ? 'Uploading…' : 'Upload Stay list.pdf'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateView('reports')}
                    className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    <span>Open Reports Directory</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Summary KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                  <div className="text-[11px] font-semibold text-studio-ink-muted">
                    Potential Guests Onsite (Excl. Waitlist)
                  </div>
                  <div className="mt-1 text-2xl font-bold text-studio-ink tabular-nums">
                    {operationalContext?.onsitePotentialGuestsCount ?? unfilteredOnsiteTotals.guests}
                  </div>
                  <div className="mt-1 text-[11px] text-studio-ink-muted tabular-nums">
                    {operationalContext?.onsiteBookingsCount ??
                      poweredUnpoweredUnfiltered.length +
                        annualOnsiteUnfiltered.length +
                        otherOnsiteUnfiltered.length}{' '}
                    onsite sites
                    {waitlistExcludedBookingsCount > 0
                      ? ` · ${waitlistExcludedBookingsCount} waitlist excluded`
                      : ' · Zero waitlist entries'}
                  </div>
                </article>

                <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                  <div className="text-[11px] font-semibold text-studio-ink-muted">
                    Powered &amp; Unpowered Sites Onsite
                  </div>
                  <div className="mt-1 text-2xl font-bold text-studio-ink tabular-nums">
                    {operationalContext?.poweredUnpoweredGuestsCount ??
                      unfilteredPoweredTotals.guests}
                  </div>
                  <div className="mt-1 text-[11px] text-studio-ink-muted tabular-nums">
                    {operationalContext?.poweredUnpoweredBookingsCount ??
                      poweredUnpoweredUnfiltered.length}{' '}
                    short-stay sites · {unfilteredPoweredTotals.summaryText}
                  </div>
                </article>

                <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                  <div className="text-[11px] font-semibold text-studio-ink-muted">
                    Annual Sites Onsite (Excl. Waitlist)
                  </div>
                  <div className="mt-1 text-2xl font-bold text-studio-accent-ink tabular-nums">
                    {operationalContext?.annualPhysicalSiteGuestsCount ??
                      unfilteredAnnualTotals.guests}
                  </div>
                  <div className="mt-1 text-[11px] text-studio-ink-muted tabular-nums">
                    {operationalContext?.annualPhysicalSitesCount ?? annualOnsiteUnfiltered.length}{' '}
                    annual sites · {unfilteredAnnualTotals.summaryText}
                  </div>
                </article>

                <article className="bg-studio-surface border border-studio-border rounded-md px-4 py-3.5">
                  <div className="text-[11px] font-semibold text-studio-ink-muted">
                    In-House vs Full Staying List
                  </div>
                  <div className="mt-1 text-2xl font-bold text-studio-ink-secondary tabular-nums">
                    {operationalContext?.guestsCount ?? 0}
                    <span className="text-sm font-normal text-studio-ink-muted">
                      {' '}
                      /{' '}
                      {operationalContext?.potentialTotalGuestsCount ??
                        operationalContext?.totalGuestsCount ??
                        allRawGuestRecords.length}{' '}
                      total
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-studio-ink-muted tabular-nums">
                    In-House = Staying List minus {operationalContext?.annualGuestsCount ?? 0} annuals
                    {waitlistExcludedGuestsCount > 0
                      ? ` (incl. ${waitlistExcludedGuestsCount} waitlist)`
                      : ''}
                  </div>
                </article>
              </div>

              {/* View Selector, Sort Controls & Source Info Bar */}
              <div className="bg-studio-surface border border-studio-border rounded-md px-4 py-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-studio-ink-secondary tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                    <span>
                      Staying List:{' '}
                      <span className="font-semibold text-studio-ink">
                        {operationalContext?.stayingListSourceName || 'Staying_List.pdf'}
                      </span>
                      {operationalContext?.stayingListReportDate
                        ? ` (${operationalContext.stayingListReportDate})`
                        : ''}
                    </span>
                    {operationalContext?.stayingListContactReferenceName &&
                      !operationalContext?.stayingListUsingFallback && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Contacts cross-ref:{' '}
                            <span className="font-semibold text-studio-ink">
                              {operationalContext.stayingListContactReferenceName}
                            </span>
                            {typeof operationalContext.stayingListContactMatchedCount === 'number'
                              ? ` (${operationalContext.stayingListContactMatchedCount} matched)`
                              : ''}
                          </span>
                        </>
                      )}
                    {(operationalContext?.stayingListGroupBookingsCount ?? 0) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-studio-accent-ink">
                          {operationalContext?.stayingListGroupBookingsCount} group member booking
                          {operationalContext?.stayingListGroupBookingsCount === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      Waitlist excluded ({waitlistExcludedBookingsCount} booking
                      {waitlistExcludedBookingsCount === 1 ? '' : 's'})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {autoUpdateEnabled
                        ? workspaceConnected
                          ? 'Auto-Update active (07:00, 12:00 & 16:00 Gmail + 45s live sync)'
                          : 'Auto-Update active (45s live sync)'
                        : 'Auto-Update paused'}
                    </span>
                  </div>

                  {/* Sort Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="guest-sort-select"
                      className="text-xs font-semibold text-studio-ink-secondary whitespace-nowrap shrink-0"
                    >
                      Sort by:
                    </label>
                    <select
                      id="guest-sort-select"
                      value={guestSortField}
                      onChange={(e) => {
                        const nextField = e.target.value as GuestSortField;
                        setGuestSortField(nextField);
                        setGuestSortDirection(nextField === 'guests' ? 'desc' : 'asc');
                      }}
                      className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 text-xs font-semibold text-studio-ink focus:outline-none focus:border-studio-accent"
                    >
                      {GUEST_SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() =>
                        setGuestSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                      }
                      title="Toggle ascending or descending sort order"
                      className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums transition-colors"
                    >
                      {guestSortDirection === 'asc' ? (
                        <ArrowUp className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
                      ) : (
                        <ArrowDown
                          className="w-3.5 h-3.5 text-studio-accent-ink shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {guestSortDirection === 'asc'
                          ? activeGuestSortOption.ascHint
                          : activeGuestSortOption.descHint}
                      </span>
                    </button>
                  </div>
                </div>

                {operationalContext?.stayingListUsingFallback && (
                  <div className="px-3 py-2 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Temporarily showing <span className="font-semibold">{operationalContext.stayingListSourceName}</span> because no{' '}
                      <span className="font-semibold">Staying_List.pdf</span> has been synced yet. Click{' '}
                      <span className="font-semibold">Update</span> to pull the Staying List (with Group Bookings) and cross-reference contacts automatically.
                    </span>
                  </div>
                )}

                <div className="pt-2 border-t border-studio-border flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-studio-canvas rounded-md">
                    <button
                      type="button"
                      onClick={() => setGuestViewMode('onsite_both')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        guestViewMode === 'onsite_both'
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-ink-muted hover:text-studio-ink'
                      }`}
                    >
                      Both Onsite Lists ({poweredUnpoweredAllFiltered.length + annualOnsiteRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuestViewMode('powered_unpowered')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        guestViewMode === 'powered_unpowered'
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-ink-muted hover:text-studio-ink'
                      }`}
                    >
                      Powered &amp; Unpowered ({poweredUnpoweredAllFiltered.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuestViewMode('annual_onsite')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        guestViewMode === 'annual_onsite'
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-ink-muted hover:text-studio-ink'
                      }`}
                    >
                      Annual Sites ({annualOnsiteRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuestViewMode('full_staying_list')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        guestViewMode === 'full_staying_list'
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-ink-muted hover:text-studio-ink'
                      }`}
                    >
                      Full Staying List ({allGuestRecords.length})
                    </button>
                  </div>

                  <span className="text-[11px] text-studio-ink-muted tabular-nums">
                    Sorted by {activeGuestSortOption.label} (
                    {guestSortDirection === 'asc'
                      ? activeGuestSortOption.ascHint
                      : activeGuestSortOption.descHint}
                    ) · Click column headers to re-sort
                  </span>
                </div>
              </div>

              {/* LIST 1: Powered Sites & Unpowered Sites (Potential Guests Onsite — Excl. Waitlist) */}
              {(guestViewMode === 'onsite_both' || guestViewMode === 'powered_unpowered') && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-3 border-b border-studio-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                          01. Powered Sites &amp; Unpowered Sites — Potential Guests Onsite (
                          {poweredUnpoweredRows.length}{' '}
                          {poweredUnpoweredRows.length === 1 ? 'site' : 'sites'} ·{' '}
                          {poweredUnpoweredTotals.guests}{' '}
                          {poweredUnpoweredTotals.guests === 1 ? 'guest' : 'guests'})
                        </h2>
                      </div>
                      <p className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                        {poweredUnpoweredTotals.summaryText} · Powered ({poweredOnlyCount}) &amp; Unpowered (
                        {unpoweredOnlyCount}) · Waitlist entries excluded
                      </p>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-studio-canvas rounded-md">
                      <button
                        type="button"
                        onClick={() => setPoweredSiteSubFilter('all')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          poweredSiteSubFilter === 'all'
                            ? 'bg-studio-surface text-studio-ink shadow-xs'
                            : 'text-studio-ink-muted hover:text-studio-ink'
                        }`}
                      >
                        All ({poweredUnpoweredAllFiltered.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPoweredSiteSubFilter('powered')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          poweredSiteSubFilter === 'powered'
                            ? 'bg-studio-surface text-studio-ink shadow-xs'
                            : 'text-studio-ink-muted hover:text-studio-ink'
                        }`}
                      >
                        Powered ({poweredOnlyCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPoweredSiteSubFilter('unpowered')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          poweredSiteSubFilter === 'unpowered'
                            ? 'bg-studio-surface text-studio-ink shadow-xs'
                            : 'text-studio-ink-muted hover:text-studio-ink'
                        }`}
                      >
                        Unpowered ({unpoweredOnlyCount})
                      </button>
                    </div>
                  </div>

                  {renderOnsiteGuestTable(
                    poweredUnpoweredRows,
                    'No Powered or Unpowered site guests match the current filter.',
                    'powered_unpowered'
                  )}
                </section>
              )}

              {/* LIST 2: Annual Sites (Potential Guests Onsite — Excl. Waitlist) */}
              {(guestViewMode === 'onsite_both' || guestViewMode === 'annual_onsite') && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-3 border-b border-studio-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                          02. Annual Sites — Potential Guests Onsite ({annualOnsiteRows.length}{' '}
                          {annualOnsiteRows.length === 1 ? 'site' : 'sites'} ·{' '}
                          {annualOnsiteTotals.guests}{' '}
                          {annualOnsiteTotals.guests === 1 ? 'guest' : 'guests'})
                        </h2>
                      </div>
                      <p className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                        {annualOnsiteTotals.summaryText} · Physical Annual Sites only
                        {waitlistExcludedBookingsCount > 0
                          ? ` · Excludes ${waitlistExcludedBookingsCount} Waitlist - Annual entries`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {renderOnsiteGuestTable(
                    annualOnsiteRows,
                    'No Annual Site guests match the current search filter.',
                    'annual'
                  )}
                </section>
              )}

              {/* Optional non-waitlist Other Onsite Accommodation (e.g. if Cabins exist on a property's Stay List) */}
              {guestViewMode === 'onsite_both' && otherOnsiteRows.length > 0 && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-3 border-b border-studio-border">
                    <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                      03. Other Onsite Accommodation ({otherOnsiteRows.length} bookings ·{' '}
                      {sumGuestBreakdownTotals(otherOnsiteRows).guests} guests)
                    </h2>
                  </div>
                  {renderOnsiteGuestTable(
                    otherOnsiteRows,
                    'No additional onsite accommodation bookings.',
                    'other'
                  )}
                </section>
              )}

              {/* Reference View: Full Bookings Staying List (including Waitlist) */}
              {guestViewMode === 'full_staying_list' && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-3 border-b border-studio-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-studio-ink tabular-nums">
                          Full Staying List — Reference ({allGuestRecords.length} bookings)
                        </h2>
                      </div>
                      <p className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
                        Includes {waitlistExcludedBookingsCount} Waitlist entries that are excluded from the Potential Guests Onsite lists above.
                      </p>
                    </div>
                  </div>

                  {allGuestRecords.length === 0 ? (
                    <div className="px-4 py-6 text-xs text-studio-ink-muted">
                      No guest bookings match the current search filter.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
                            {renderGuestSortableHeader('Guest Name', 'name', 'left', 'px-4')}
                            {renderGuestSortableHeader('Site', 'site', 'left', 'px-3')}
                            {renderGuestSortableHeader('Guests', 'guests', 'right', 'px-3')}
                            <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Breakdown</th>
                            <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                              Mobile Phone
                            </th>
                            <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Phone</th>
                            {renderGuestSortableHeader(
                              'Classification',
                              'category',
                              'left',
                              'px-4'
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-studio-border">
                          {allGuestRecords.map((g) => {
                            const waitlist = isWaitlistStayEntry(g);
                            return (
                              <tr
                                key={g.id}
                                className={`hover:bg-studio-surface-hover align-top ${
                                  waitlist ? 'opacity-70 bg-studio-surface' : ''
                                }`}
                              >
                                <td className="py-2.5 px-4">
                                  <div className="font-semibold text-studio-ink">{g.name}</div>
                                  {g.groupName ? (
                                    <div className="text-[11px] font-medium text-studio-accent-ink">
                                      Group Booking: {g.groupName}
                                    </div>
                                  ) : null}
                                  <div className="text-[11px] text-studio-ink-muted tabular-nums">
                                    {g.bookingRef ? `${g.bookingRef} · ` : ''}
                                    {g.stayDates}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-studio-ink tabular-nums">{g.site}</td>
                                <td className="py-2.5 px-3 text-right font-mono font-semibold text-studio-ink tabular-nums">
                                  {typeof g.guestsCount === 'number' ? g.guestsCount : 1}
                                </td>
                                <td className="py-2.5 px-3 text-studio-ink tabular-nums">
                                  {formatGuestBreakdown(g)}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-studio-ink tabular-nums">
                                  {g.mobilePhone || '—'}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-studio-ink tabular-nums">
                                  {g.phone || '—'}
                                </td>
                                <td className="py-2.5 px-4 text-studio-ink-secondary">
                                  {waitlist
                                    ? 'Waitlist (Excluded from Onsite)'
                                    : g.isAnnual
                                    ? 'Annual Site (Onsite)'
                                    : isUnpoweredStayEntry(g)
                                    ? 'Unpowered Site (Onsite)'
                                    : 'Powered Site (Onsite)'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </div>
          ))}

        {/* ENQUIRIES VIEW */}
        {view === 'enquiries' &&
          (enquiries.length === 0 ? (
            <div className="space-y-3">
              {renderEmptyReportPrompt('enquiries')}
              <div className="bg-studio-surface border border-studio-border rounded-md p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-studio-ink-secondary">
                  Looking for live incoming guest emails? Open the Gmail &amp; Google Drive tab to read and reply-draft directly from your live inbox.
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateView('workspace')}
                  className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5"
                >
                  <Inbox className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Live Gmail Inbox</span>
                </button>
              </div>
            </div>
          ) : (
            <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Inbox className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-studio-ink">
                    Enquiries from Reports ({enquiries.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView('workspace')}
                  className="text-xs font-semibold text-studio-accent-ink hover:underline"
                >
                  Open Live Gmail Inbox
                </button>
              </div>
              <div className="divide-y divide-studio-border">
                {enquiries.map((e) => (
                  <div key={e.id} className="px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5 max-w-2xl">
                      <div className="font-semibold text-studio-ink">
                        {e.contactName} — {e.topic}
                      </div>
                      <div className="text-studio-ink-secondary">{e.summary}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          e.priority === 'High'
                            ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                            : 'bg-studio-muted text-studio-ink-secondary'
                        }`}
                      >
                        {e.priority}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink text-[11px] font-medium">
                        {e.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}

        {/* TASKS VIEW */}
        {view === 'tasks' &&
          (tasks.length === 0 ? (
            renderEmptyReportPrompt('operational tasks')
          ) : (
            <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-studio-ink">
                    Operational Tasks ({tasks.filter((t) => t.resolutionStatus !== 'Done').length} open / {tasks.length} total)
                  </h2>
                </div>
                <span className="text-[11px] text-studio-ink-muted">
                  Date received, Done / Investigated status &amp; notes
                </span>
              </div>
              <div className="divide-y divide-studio-border">
                {tasks.map((t) => {
                  const status = t.resolutionStatus ?? 'Open';
                  const isEditing = editingTaskId === t.id;
                  const isSaving = savingTaskId === t.id;

                  return (
                    <div
                      key={t.id}
                      className={`px-4 py-3 text-xs space-y-2 ${
                        status === 'Done' ? 'bg-studio-muted/60 opacity-85' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div
                            className={`font-semibold ${
                              status === 'Done' ? 'line-through text-studio-ink-muted' : 'text-studio-ink'
                            }`}
                          >
                            {t.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-studio-ink-muted">
                            <span className="inline-flex items-center gap-1 font-medium text-studio-accent-ink">
                              <Calendar className="w-3 h-3" aria-hidden="true" />
                              <span>
                                Received: {t.receivedDate || operationalContext?.briefingDate || '—'}
                              </span>
                            </span>
                            <span>·</span>
                            <span>Area: {t.area}</span>
                            {t.relatedRef ? (
                              <>
                                <span>·</span>
                                <span>Ref: {t.relatedRef}</span>
                              </>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              t.urgency === 'High'
                                ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                                : t.urgency === 'Medium'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
                                : 'bg-studio-muted text-studio-ink-secondary'
                            }`}
                          >
                            {t.urgency}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${getResolutionBadgeStyle(
                              status
                            )}`}
                          >
                            {status}
                          </span>
                        </div>
                      </div>

                      {t.notes && !isEditing && (
                        <div className="text-[11px] text-studio-ink bg-studio-muted/60 border border-studio-border rounded px-2.5 py-1.5">
                          <span className="font-semibold text-studio-accent-ink">Notes: </span>
                          {t.notes}
                          {t.updatedBy && (
                            <span className="text-studio-ink-muted ml-1.5">
                              — {t.updatedBy}
                              {t.updatedAt ? ` (${formatShortTimestamp(t.updatedAt)})` : ''}
                            </span>
                          )}
                        </div>
                      )}

                      {!isEditing ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {status !== 'Investigated' && (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleQuickTaskStatus(t, 'Investigated')}
                              className="h-7 px-2.5 rounded border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/60 text-blue-700 dark:text-blue-400 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <SearchCheck className="w-3 h-3" aria-hidden="true" />
                              <span>Mark Investigated</span>
                            </button>
                          )}
                          {status !== 'Done' ? (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleQuickTaskStatus(t, 'Done')}
                              className="h-7 px-2.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" aria-hidden="true" />
                              <span>Mark Done</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleQuickTaskStatus(t, 'Open')}
                              className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary text-[11px] font-semibold disabled:opacity-50"
                            >
                              Reopen
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => {
                              setEditingTaskId(t.id);
                              setTaskStatusDraft(status);
                              setTaskNoteDraft(t.notes ?? '');
                            }}
                            className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <MessageSquarePlus className="w-3 h-3" aria-hidden="true" />
                            <span>{t.notes ? 'Edit Notes' : 'Add Notes'}</span>
                          </button>
                        </div>
                      ) : (
                        <div className="p-2.5 rounded border border-studio-border-strong bg-studio-muted/60 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-semibold text-studio-ink">Status:</span>
                            {(['Open', 'Investigated', 'Done'] as OperationalResolutionStatus[]).map(
                              (opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => setTaskStatusDraft(opt)}
                                  className={`px-2 py-0.5 rounded font-semibold border ${
                                    taskStatusDraft === opt
                                      ? 'bg-studio-accent text-white border-studio-accent'
                                      : 'bg-studio-surface text-studio-ink-secondary border-studio-border'
                                  }`}
                                >
                                  {opt}
                                </button>
                              )
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={taskNoteDraft}
                            onChange={(e) => setTaskNoteDraft(e.target.value)}
                            placeholder="Add work completed, investigation notes, or follow-up details..."
                            className="w-full p-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingTaskId(null)}
                              className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface text-[11px] font-medium text-studio-ink-secondary"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveTaskNote(t.id)}
                              className="h-7 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              {isSaving ? 'Saving…' : 'Save Update'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

        {/* AUTOMATIONS VIEW */}
        {view === 'automations' &&
          (automations.length === 0 ? (
            <div className="space-y-3">
              <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-3">
                <div className="text-sm font-bold text-studio-ink">
                  No automations added yet for {activeProperty.name}
                </div>
                <p className="text-xs text-studio-ink-muted max-w-lg mx-auto leading-relaxed">
                  Add your own operational automation manually using the button below, or sync your
                  daily reports so HBA AI can propose report-supported workflow automations.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddAutomation(true)}
                    className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Add Automation Manually</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateView('reports')}
                    className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    <span>Open Reports Directory</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Workflow className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-studio-ink">
                    Automations ({automations.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddAutomation(true)}
                  className="text-xs font-semibold text-studio-accent-ink hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Automation</span>
                </button>
              </div>
              <div className="divide-y divide-studio-border">
                {automations.map((a) => (
                  <div key={a.id} className="p-4 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-studio-ink">{a.title}</span>
                        {a.isManual ? (
                          <span className="px-2 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink text-[10px] font-semibold">
                            Manual
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-studio-muted/60 border border-studio-border text-studio-ink-secondary text-[10px] font-semibold">
                            Report-Derived
                          </span>
                        )}
                        {a.status && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              a.status === 'Active'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                                : a.status === 'Paused'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
                                : 'bg-studio-muted text-studio-ink-secondary'
                            }`}
                          >
                            {a.status}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {!a.isManual && (
                          <span className="text-[11px] font-mono text-studio-ink-muted">
                            {a.supportingRecords} supporting record{a.supportingRecords === 1 ? '' : 's'}
                          </span>
                        )}
                        {a.isManual && (
                          <button
                            type="button"
                            disabled={deletingAutomationId === a.id}
                            onClick={() => void handleDeleteManualAutomation(a.id)}
                            className="h-7 px-2 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>{deletingAutomationId === a.id ? 'Removing…' : 'Remove'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-studio-ink-secondary">
                      <span className="font-semibold text-studio-ink">Current: </span>
                      {a.currentBehaviour}
                    </div>
                    <div className="text-studio-ink-secondary">
                      <span className="font-semibold text-studio-ink">Proposed: </span>
                      {a.proposedBehaviour}
                    </div>
                    <div className="text-[11px] text-studio-ink-muted">
                      Evidence / Notes: {a.evidenceNote}
                      {a.createdBy ? ` · Added by ${a.createdBy}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
      </div>

      {/* Add Manual Automation Modal */}
      {showAddAutomation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-automation-title"
        >
          <div className="bg-studio-surface border border-studio-border rounded-md w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-studio-border pb-3">
              <div>
                <h2 id="add-automation-title" className="text-base font-bold text-studio-ink">
                  Add New Automation
                </h2>
                <p className="text-xs text-studio-ink-muted">
                  Manually register a workflow automation for {activeProperty.name}. Manual entries are preserved across daily briefing rebuilds.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddAutomation(false)}
                aria-label="Close add automation modal"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateAutomation} className="space-y-3 text-xs">
              <div>
                <label htmlFor="auto-title" className="block font-semibold text-studio-ink mb-1">
                  Automation Title *
                </label>
                <input
                  id="auto-title"
                  required
                  value={autoTitle}
                  onChange={(e) => setAutoTitle(e.target.value)}
                  placeholder="e.g. Pre-arrival SMS gate code & balance reminder"
                  className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="auto-module" className="block font-semibold text-studio-ink mb-1">
                    Operational Area
                  </label>
                  <select
                    id="auto-module"
                    value={autoModule}
                    onChange={(e) => setAutoModule(e.target.value as HbaCapability)}
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    <option value="today.view">Today&apos;s Operations</option>
                    <option value="guests.view">Guests &amp; Stays</option>
                    <option value="enquiries.view">Enquiries &amp; Comms</option>
                    <option value="tasks.view">Housekeeping &amp; Tasks</option>
                    <option value="reports.view">Reports &amp; EOD</option>
                    <option value="automations.view">General Park Workflow</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="auto-status" className="block font-semibold text-studio-ink mb-1">
                    Status
                  </label>
                  <select
                    id="auto-status"
                    value={autoStatus}
                    onChange={(e) =>
                      setAutoStatus(e.target.value as 'Proposed' | 'Active' | 'Paused')
                    }
                    className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                  >
                    <option value="Proposed">Proposed</option>
                    <option value="Active">Active</option>
                    <option value="Paused">Paused</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="auto-current" className="block font-semibold text-studio-ink mb-1">
                  Current Manual Behaviour *
                </label>
                <textarea
                  id="auto-current"
                  required
                  rows={2}
                  value={autoCurrent}
                  onChange={(e) => setAutoCurrent(e.target.value)}
                  placeholder="Describe how staff currently handle this process..."
                  className="w-full p-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              <div>
                <label htmlFor="auto-proposed" className="block font-semibold text-studio-ink mb-1">
                  Proposed Automated Behaviour *
                </label>
                <textarea
                  id="auto-proposed"
                  required
                  rows={3}
                  value={autoProposed}
                  onChange={(e) => setAutoProposed(e.target.value)}
                  placeholder="Describe the trigger, action, and expected outcome..."
                  className="w-full p-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              <div>
                <label htmlFor="auto-evidence" className="block font-semibold text-studio-ink mb-1">
                  Trigger / Evidence Notes (optional)
                </label>
                <input
                  id="auto-evidence"
                  value={autoEvidence}
                  onChange={(e) => setAutoEvidence(e.target.value)}
                  placeholder="e.g. Trigger automatically after 07:00, 12:00 & 16:00 NewBook report runs"
                  className="w-full h-9 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-studio-ink"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
                <button
                  type="button"
                  onClick={() => setShowAddAutomation(false)}
                  className="h-9 px-3.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary hover:bg-studio-surface-hover font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAutomation || !autoTitle.trim() || !autoCurrent.trim() || !autoProposed.trim()}
                  className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {savingAutomation ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{savingAutomation ? 'Saving…' : 'Save Automation'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
