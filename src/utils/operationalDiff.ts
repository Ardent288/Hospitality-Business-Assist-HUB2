import type { OperationalSummary, PropertyId, StayingGuestRecord } from '../types/hba';

export interface OperationalUpdateReport {
  id: string;
  propertyId: PropertyId;
  completedAt: string;
  trigger: 'manual' | 'auto';
  hasDataChanges: boolean;
  headline: string;
  changes: string[];
  importedFiles: string[];
  discoveredFilesCount: number;
  syncWarning?: string;
}

function isWaitlistEntry(g: StayingGuestRecord): boolean {
  if (g.isWaitlist || g.siteGroup === 'waitlist') return true;
  return /\bwait\s*-?\s*list\b|\bwaiting\s+list\b/i.test(
    `${g.site} ${g.category ?? ''} ${g.note ?? ''}`
  );
}

function isPoweredOrUnpoweredEntry(g: StayingGuestRecord): boolean {
  if (isWaitlistEntry(g) || g.isAnnual || g.siteGroup === 'annual') return false;
  if (g.siteGroup === 'powered_unpowered') return true;
  if (g.siteGroup === 'other_onsite') return false;
  return !/\b(cabin|villa|chalet|cottage|studio|glamping|bunkhouse|motel)\b/i.test(
    `${g.site} ${g.category ?? ''}`
  );
}

function bookingIdentityKey(g: StayingGuestRecord): string {
  const ref = (g.bookingRef ?? '').trim().toLowerCase();
  if (ref) return `ref:${ref}`;
  return `guest:${g.name.trim().toLowerCase()}::${g.site.trim().toLowerCase()}`;
}

function summarizeGuestList(list: StayingGuestRecord[]): {
  bookings: number;
  guests: number;
  withPhoneContacts: number;
} {
  let guests = 0;
  let withPhoneContacts = 0;
  for (const g of list) {
    guests += typeof g.guestsCount === 'number' ? g.guestsCount : 1;
    if ((g.mobilePhone && g.mobilePhone.trim()) || (g.phone && g.phone.trim())) {
      withPhoneContacts++;
    }
  }
  return { bookings: list.length, guests, withPhoneContacts };
}

function formatGuestLabel(g: StayingGuestRecord): string {
  const pax = typeof g.guestsCount === 'number' ? g.guestsCount : 1;
  return `${g.name} (${g.site} · ${pax} ${pax === 1 ? 'guest' : 'guests'})`;
}

function summarizeNamedDiffs(
  prevList: StayingGuestRecord[],
  nextList: StayingGuestRecord[],
  sectionLabel: string,
  changesOut: string[]
): void {
  const prevMap = new Map<string, StayingGuestRecord>();
  for (const g of prevList) prevMap.set(bookingIdentityKey(g), g);

  const nextMap = new Map<string, StayingGuestRecord>();
  for (const g of nextList) nextMap.set(bookingIdentityKey(g), g);

  const added: StayingGuestRecord[] = [];
  const removed: StayingGuestRecord[] = [];
  const updated: string[] = [];

  for (const [key, nextRec] of nextMap.entries()) {
    const prevRec = prevMap.get(key);
    if (!prevRec) {
      added.push(nextRec);
      continue;
    }
    const prevPax = typeof prevRec.guestsCount === 'number' ? prevRec.guestsCount : 1;
    const nextPax = typeof nextRec.guestsCount === 'number' ? nextRec.guestsCount : 1;
    if (prevRec.site !== nextRec.site) {
      updated.push(`${nextRec.name} (${prevRec.site} → ${nextRec.site})`);
    } else if (prevPax !== nextPax) {
      updated.push(`${nextRec.name} (${nextRec.site}: ${prevPax} → ${nextPax} guests)`);
    }
  }

  for (const [key, prevRec] of prevMap.entries()) {
    if (!nextMap.has(key)) {
      removed.push(prevRec);
    }
  }

  if (added.length > 0) {
    const preview = added.slice(0, 4).map(formatGuestLabel).join(', ');
    const more = added.length > 4 ? ` +${added.length - 4} more` : '';
    changesOut.push(`Added to ${sectionLabel}: ${preview}${more}`);
  }

  if (removed.length > 0) {
    const preview = removed.slice(0, 4).map(formatGuestLabel).join(', ');
    const more = removed.length > 4 ? ` +${removed.length - 4} more` : '';
    changesOut.push(`Departed / removed from ${sectionLabel}: ${preview}${more}`);
  }

  if (updated.length > 0) {
    const preview = updated.slice(0, 4).join(', ');
    const more = updated.length > 4 ? ` +${updated.length - 4} more` : '';
    changesOut.push(`Updated in ${sectionLabel}: ${preview}${more}`);
  }
}

export function computeOperationalUpdateReport(params: {
  prev: OperationalSummary | null;
  next: OperationalSummary | null;
  propertyId: PropertyId;
  trigger: 'manual' | 'auto';
  importedFiles?: string[];
  discoveredFilesCount?: number;
  uploadedFileName?: string;
  checkedGmail?: boolean;
  checkedDirectory?: boolean;
  syncWarning?: string;
}): OperationalUpdateReport {
  const completedAt = new Date().toISOString();
  const importedFiles = params.importedFiles ?? [];
  const discoveredFilesCount = params.discoveredFilesCount ?? 0;
  const changes: string[] = [];

  if (params.uploadedFileName) {
    changes.push(`Uploaded Stay List report: ${params.uploadedFileName}`);
  }

  if (importedFiles.length > 0) {
    changes.push(
      `Imported ${importedFiles.length} new emailed report${
        importedFiles.length === 1 ? '' : 's'
      } from Gmail: ${importedFiles.join(', ')}`
    );
  }

  if (discoveredFilesCount > 0) {
    changes.push(
      `Discovered ${discoveredFilesCount} new report file${
        discoveredFilesCount === 1 ? '' : 's'
      } in the Reports Directory`
    );
  }

  const prevSameProp =
    params.prev && params.prev.propertyId === params.propertyId ? params.prev : null;
  const next = params.next && params.next.propertyId === params.propertyId ? params.next : null;

  if (prevSameProp && next) {
    if (
      prevSameProp.stayingListSourceName !== next.stayingListSourceName ||
      prevSameProp.stayingListReportDate !== next.stayingListReportDate
    ) {
      if (next.stayingListSourceName) {
        changes.push(
          `Stay List source updated to ${next.stayingListSourceName}${
            next.stayingListReportDate ? ` (${next.stayingListReportDate})` : ''
          }`
        );
      }
    }

    const prevPowered = (prevSameProp.guests ?? []).filter(isPoweredOrUnpoweredEntry);
    const nextPowered = (next.guests ?? []).filter(isPoweredOrUnpoweredEntry);
    const prevPoweredStats = summarizeGuestList(prevPowered);
    const nextPoweredStats = summarizeGuestList(nextPowered);

    if (
      prevPoweredStats.bookings !== nextPoweredStats.bookings ||
      prevPoweredStats.guests !== nextPoweredStats.guests
    ) {
      changes.push(
        `Powered & Unpowered Sites onsite: ${prevPoweredStats.bookings} → ${nextPoweredStats.bookings} sites (${prevPoweredStats.guests} → ${nextPoweredStats.guests} guests)`
      );
    }
    summarizeNamedDiffs(prevPowered, nextPowered, 'Powered & Unpowered Sites', changes);

    const prevAnnual = (prevSameProp.guests ?? []).filter(
      (g) => !isWaitlistEntry(g) && Boolean(g.isAnnual)
    );
    const nextAnnual = (next.guests ?? []).filter(
      (g) => !isWaitlistEntry(g) && Boolean(g.isAnnual)
    );
    const prevAnnualStats = summarizeGuestList(prevAnnual);
    const nextAnnualStats = summarizeGuestList(nextAnnual);

    if (
      prevAnnualStats.bookings !== nextAnnualStats.bookings ||
      prevAnnualStats.guests !== nextAnnualStats.guests
    ) {
      changes.push(
        `Annual Sites onsite: ${prevAnnualStats.bookings} → ${nextAnnualStats.bookings} sites (${prevAnnualStats.guests} → ${nextAnnualStats.guests} guests)`
      );
    }
    summarizeNamedDiffs(prevAnnual, nextAnnual, 'Annual Sites', changes);

    const prevPhones = prevPoweredStats.withPhoneContacts + prevAnnualStats.withPhoneContacts;
    const nextPhones = nextPoweredStats.withPhoneContacts + nextAnnualStats.withPhoneContacts;
    if (prevPhones !== nextPhones) {
      changes.push(
        `Onsite guest Mobile Phone / Phone contacts: ${prevPhones} → ${nextPhones} bookings with phone numbers`
      );
    }

    const prevWaitlist =
      prevSameProp.waitlistBookingsExcludedCount ??
      (prevSameProp.guests ?? []).filter(isWaitlistEntry).length;
    const nextWaitlist =
      next.waitlistBookingsExcludedCount ??
      (next.guests ?? []).filter(isWaitlistEntry).length;
    if (prevWaitlist !== nextWaitlist) {
      changes.push(`Waitlist bookings excluded from onsite lists: ${prevWaitlist} → ${nextWaitlist}`);
    }

    const prevTotalPotential =
      prevSameProp.potentialTotalGuestsCount ?? prevSameProp.totalGuestsCount ?? 0;
    const nextTotalPotential = next.potentialTotalGuestsCount ?? next.totalGuestsCount ?? 0;
    if (
      prevSameProp.guestsCount !== next.guestsCount ||
      prevTotalPotential !== nextTotalPotential
    ) {
      changes.push(
        `Park-wide guest totals: In-House ${prevSameProp.guestsCount} → ${next.guestsCount} · Potential Total ${prevTotalPotential} → ${nextTotalPotential}`
      );
    }

    if (
      prevSameProp.arrivalsCount !== next.arrivalsCount ||
      prevSameProp.checkedInCount !== next.checkedInCount
    ) {
      changes.push(
        `Arrivals & Check-Ins: ${prevSameProp.arrivalsCount} (${prevSameProp.checkedInCount} checked in) → ${next.arrivalsCount} (${next.checkedInCount} checked in)`
      );
    }

    if (
      prevSameProp.departuresCount !== next.departuresCount ||
      prevSameProp.checkedOutCount !== next.checkedOutCount
    ) {
      changes.push(
        `Departures & Check-Outs: ${prevSameProp.departuresCount} (${prevSameProp.checkedOutCount} checked out) → ${next.departuresCount} (${next.checkedOutCount} checked out)`
      );
    }

    const prevOpenTasks = (prevSameProp.tasks ?? []).filter(
      (t) => t.resolutionStatus !== 'Done'
    ).length;
    const nextOpenTasks = (next.tasks ?? []).filter((t) => t.resolutionStatus !== 'Done').length;
    if (prevOpenTasks !== nextOpenTasks || prevSameProp.tasksCount !== next.tasksCount) {
      changes.push(
        `Operational Tasks: ${prevOpenTasks} → ${nextOpenTasks} open (${next.tasksCount} total)`
      );
    }

    if (
      (prevSameProp.staffCommsCount ?? 0) !== (next.staffCommsCount ?? 0) ||
      (prevSameProp.staffCommsOpenCount ?? 0) !== (next.staffCommsOpenCount ?? 0)
    ) {
      changes.push(
        `Staff Communication Log: ${prevSameProp.staffCommsOpenCount ?? 0} → ${
          next.staffCommsOpenCount ?? 0
        } open (${next.staffCommsCount ?? 0} total)`
      );
    }

    if (
      (prevSameProp.maintenanceLogCount ?? 0) !== (next.maintenanceLogCount ?? 0) ||
      (prevSameProp.maintenanceOpenCount ?? 0) !== (next.maintenanceOpenCount ?? 0)
    ) {
      changes.push(
        `Maintenance Log: ${prevSameProp.maintenanceOpenCount ?? 0} → ${
          next.maintenanceOpenCount ?? 0
        } open (${next.maintenanceLogCount ?? 0} total)`
      );
    }

    if (
      prevSameProp.briefingGeneratedAt !== next.briefingGeneratedAt &&
      next.briefingGeneratedAt
    ) {
      changes.push(
        `AI Daily Report Briefing refreshed for ${next.briefingDate ?? 'today'} (${
          (next.sourceReportNames ?? []).length
        } latest reports)`
      );
    }
  } else if (!prevSameProp && next && (importedFiles.length > 0 || discoveredFilesCount > 0 || params.uploadedFileName)) {
    const nextPowered = (next.guests ?? []).filter(isPoweredOrUnpoweredEntry);
    const nextAnnual = (next.guests ?? []).filter(
      (g) => !isWaitlistEntry(g) && Boolean(g.isAnnual)
    );
    const puStats = summarizeGuestList(nextPowered);
    const annStats = summarizeGuestList(nextAnnual);
    changes.push(
      `Loaded ${puStats.bookings} Powered & Unpowered sites (${puStats.guests} guests) and ${annStats.bookings} Annual sites (${annStats.guests} guests)`
    );
  }

  const hasDataChanges = changes.length > 0;

  if (params.syncWarning) {
    changes.unshift(`Gmail status: ${params.syncWarning}`);
  }

  if (!hasDataChanges) {
    if (next) {
      const nextPowered = (next.guests ?? []).filter(isPoweredOrUnpoweredEntry);
      const nextAnnual = (next.guests ?? []).filter(
        (g) => !isWaitlistEntry(g) && Boolean(g.isAnnual)
      );
      const puStats = summarizeGuestList(nextPowered);
      const annStats = summarizeGuestList(nextAnnual);
      const waitlistCount =
        next.waitlistBookingsExcludedCount ??
        (next.guests ?? []).filter(isWaitlistEntry).length;
      const checkedSources = [
        params.checkedGmail ? 'Gmail (07:00 / 12:00 / 16:00 reports)' : null,
        params.checkedDirectory ? 'Reports Directory' : null,
        'Live Operational Context',
      ]
        .filter(Boolean)
        .join(' · ');

      if (!params.syncWarning) {
        changes.push(`No new changes since previous check — verified against ${checkedSources}`);
      }
      changes.push(
        `Powered & Unpowered Sites onsite: ${puStats.bookings} ${
          puStats.bookings === 1 ? 'site' : 'sites'
        } (${puStats.guests} ${puStats.guests === 1 ? 'guest' : 'guests'})`
      );
      changes.push(
        `Annual Sites onsite: ${annStats.bookings} ${
          annStats.bookings === 1 ? 'site' : 'sites'
        } (${annStats.guests} ${
          annStats.guests === 1 ? 'guest' : 'guests'
        } · ${waitlistCount} Waitlist excluded)`
      );
      if (next.stayingListSourceName) {
        const contactRefSuffix =
          next.stayingListContactReferenceName && !next.stayingListUsingFallback
            ? ` · Contacts cross-ref: ${next.stayingListContactReferenceName}`
            : '';
        changes.push(
          `Active Email Stay List: ${next.stayingListSourceName}${
            next.stayingListReportDate ? ` (${next.stayingListReportDate})` : ''
          }${contactRefSuffix}`
        );
      } else {
        changes.push(
          'Active Email Stay List: None saved yet — click Update (with Gmail connected) or Pull Gmail Reports to import the latest Staying_List.pdf'
        );
      }
    } else {
      changes.push('Checked live operational context — no daily reports loaded yet for this property.');
    }
  }

  const headline = hasDataChanges
    ? `${params.trigger === 'auto' ? 'Auto-update' : 'Update'} completed — ${changes.length} ${
        changes.length === 1 ? 'change' : 'changes'
      } recorded`
    : params.syncWarning
    ? 'Update completed with a temporary Gmail rate-limit notice'
    : 'Update completed — all guest & operational lists are already up to date';

  return {
    id: `upd-${Date.now()}`,
    propertyId: params.propertyId,
    completedAt,
    trigger: params.trigger,
    hasDataChanges,
    headline,
    changes,
    importedFiles,
    discoveredFilesCount,
    syncWarning: params.syncWarning,
  };
}
