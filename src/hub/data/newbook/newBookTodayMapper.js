import { addDays, formatAud } from '../../domain/dateHelpers.js';

/**
 * Demonstration mapper: synthetic NewBook-aligned records -> HBA normalised Today model.
 * Not a live NewBook payload mapper; it exists to show the UI depends only on the normalised model.
 */

const siteStatusText = (site) => {
  if (site.operationalStatus !== 'Available') return site.operationalStatus;
  if (site.cleanStatus !== 'Ready') return site.cleanStatus;
  return site.occupancyStatus === 'Occupied' ? 'Occupied' : 'Ready';
};

/** @param {object} site */
export function mapSyntheticNewBookSiteToHBASite(site, scope) {
  return {
    ...scope,
    id: site.id,
    externalReference: site.id,
    siteNumber: site.siteNumber,
    displayName: site.displayName,
    category: site.category,
    occupancyStatus: site.occupancyStatus,
    cleanStatus: site.cleanStatus,
    operationalStatus: site.operationalStatus,
    statusText: siteStatusText(site),
    isReadyForArrival: site.occupancyStatus === 'Vacant' && site.cleanStatus === 'Ready' && site.operationalStatus === 'Available'
  };
}

/** @param {object} raw @param {{guests: object[], sites: object[], attentionReferences: Set<string>, operationalDate: string}} lookups */
export function mapSyntheticNewBookBookingToHBABooking(raw, scope, lookups) {
  const guest = lookups.guests.find((item) => item.id === raw.guestId);
  const site = lookups.sites.find((item) => item.id === raw.siteId);
  const hbaSite = site ? mapSyntheticNewBookSiteToHBASite(site, scope) : null;

  return {
    ...scope,
    id: raw.reference,
    externalReference: raw.reference,
    guestId: raw.guestId,
    guestDisplayName: guest ? guest.displayName : 'Unknown guest',
    accommodationId: raw.siteId,
    accommodationName: hbaSite ? hbaSite.displayName : 'Unknown site',
    accommodationCategory: hbaSite ? hbaSite.category : '',
    arrivalDate: addDays(lookups.operationalDate, raw.arrivalOffset),
    departureDate: addDays(lookups.operationalDate, raw.departureOffset),
    estimatedArrivalTime: raw.etaTime,
    dueOutTime: raw.dueOutTime,
    bookingStatus: raw.status,
    checkInStatus: raw.checkInStatus,
    adultCount: raw.adults,
    childCount: raw.children,
    infantCount: raw.infants,
    vehicleCount: raw.vehicles,
    balanceAmount: raw.balanceCents / 100,
    balanceDisplay: formatAud(raw.balanceCents),
    balanceStatus: raw.balanceCents > 0 ? 'Balance requires staff review' : 'Paid / no balance',
    hasBalance: raw.balanceCents > 0,
    bookingSource: raw.source,
    specialRequirements: raw.requirements,
    operationalNotes: raw.notes,
    isLateArrival: raw.isLateArrival,
    requiresAttention: lookups.attentionReferences.has(raw.reference),
    siteStatusText: hbaSite ? hbaSite.statusText : 'Unknown',
    siteReady: hbaSite ? hbaSite.isReadyForArrival : false
  };
}

export function mapSyntheticNewBookTaskToHBATask(raw, scope, bookingIdByReference) {
  return {
    ...scope,
    id: raw.id,
    linkedBookingId: bookingIdByReference.has(raw.linkedBookingReference) ? raw.linkedBookingReference : null,
    category: raw.category,
    title: raw.title,
    priority: raw.priority,
    status: raw.status,
    dueTime: raw.dueTime,
    assignedRole: raw.assignedRole,
    notes: raw.notes
  };
}

export function mapSyntheticNewBookAttentionToHBAAttention(raw, scope) {
  return {
    ...scope,
    id: raw.id,
    linkedBookingId: raw.linkedBookingReference,
    type: raw.type,
    severity: raw.severity,
    title: raw.title,
    description: raw.description,
    recommendedReview: raw.recommendedReview,
    status: raw.status
  };
}
