import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { getEnquiriesForProperty } from './enquiryData.js';
import { SYNTHETIC_NEWBOOK_DATASET, syntheticGuests } from './newbook/syntheticNewBookData.js';
import { mapSyntheticGuestToHBAGuestContext } from './guests/guestContextMapper.js';

/**
 * Property-scoped Guests selectors (V0.5).
 * Only established V0.3 synthetic guest records enter this pipeline. Enquiry prospects are never converted.
 * Bookings and enquiries are obtained from their existing HBA-normalised property selectors, not copied.
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 */

const EMPTY_RELATIONSHIPS = Object.freeze({
  bookings: [], currentBookings: [], futureBookings: [], previousBookings: [],
  enquiries: [], openEnquiries: [], resolvedEnquiries: [], escalatedEnquiries: []
});

/** @param {PropertyContext | null | undefined} context */
export function resolveGuestContext(context) {
  const resolved = resolveTodayContext(context);
  if (resolved.state === 'ok') {
    const property = resolved.property;
    const matchesDataset = property.organisationId === SYNTHETIC_NEWBOOK_DATASET.organisationId
      && property.id === SYNTHETIC_NEWBOOK_DATASET.propertyId
      && property.pmsProvider === SYNTHETIC_NEWBOOK_DATASET.pmsProvider;
    return matchesDataset
      ? { state: 'ok', reason: null, message: '', property }
      : { state: 'error', reason: 'unsupported_provider', message: 'No synthetic guest dataset exists for this property.', property };
  }
  if (resolved.state === 'limited') {
    return {
      state: 'limited', reason: 'rms_limited', property: resolved.property,
      message: 'No guest records are available for this demonstration property. RMS Guests are not part of V0.5; this safe empty state supports property-isolation testing.'
    };
  }
  return {
    state: 'error', reason: resolved.reason, property: resolved.property || null,
    message: (resolved.message || 'The property context is invalid. No guest data is shown.').replace('operational data', 'guest data')
  };
}

function summarise(guests) {
  return {
    totalGuests: guests.length,
    inHouseCount: guests.filter((guest) => guest.stayStatus === 'in_house').length,
    arrivingTodayCount: guests.filter((guest) => guest.stayStatus === 'arriving').length,
    openEnquiryGuestCount: guests.filter((guest) => guest.openEnquiries.length > 0).length,
    attentionGuestCount: guests.filter((guest) => guest.requiresAttention).length
  };
}

function buildNewBookGuestModel(property) {
  const scope = { organisationId: property.organisationId, propertyId: property.id, pmsProvider: property.pmsProvider };
  const today = getTodayDataForProperty(scope);
  const enquiryData = getEnquiriesForProperty(scope);
  const relationships = {
    bookings: today.bookings,
    enquiries: enquiryData.enquiries,
    tasks: today.tasks,
    attentionItems: today.attentionItems,
    operationalDate: today.operationalDate
  };
  const guests = syntheticGuests
    .map((guest) => mapSyntheticGuestToHBAGuestContext(guest, scope, relationships))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return { guests, summary: summarise(guests), operationalDate: today.operationalDate };
}

/** @param {PropertyContext} context */
export function getGuestsForProperty(context) {
  const resolved = resolveGuestContext(context);
  const base = { state: resolved.state, reason: resolved.reason, message: resolved.message, property: resolved.property || null };
  if (resolved.state !== 'ok') return { ...base, guests: [], summary: null, operationalDate: null };
  return { ...base, ...buildNewBookGuestModel(resolved.property) };
}

/** @param {PropertyContext} context @param {string} guestId */
export function getGuestContextForProperty(context, guestId) {
  const data = getGuestsForProperty(context);
  if (data.state !== 'ok') return { state: data.state, reason: data.reason, message: data.message, guest: null, ...EMPTY_RELATIONSHIPS };
  const guest = data.guests.find((item) => item.id === guestId) || null;
  return guest
    ? { state: 'ok', reason: null, message: '', guest, operationalDate: data.operationalDate }
    : { state: 'error', reason: 'guest_not_found', message: 'The selected guest is not available for this property.', guest: null, ...EMPTY_RELATIONSHIPS };
}

/** @param {PropertyContext} context @param {string} guestId */
export function getGuestById(context, guestId) {
  return getGuestContextForProperty(context, guestId);
}

/** @param {PropertyContext} context @param {string} guestId */
export function getGuestBookings(context, guestId) {
  const result = getGuestContextForProperty(context, guestId);
  if (!result.guest) return { ...result, ...EMPTY_RELATIONSHIPS };
  const { bookings, currentBookings, futureBookings, previousBookings, currentOrNextBooking } = result.guest;
  return { state: 'ok', reason: null, message: '', bookings, currentBookings, futureBookings, previousBookings, currentOrNextBooking };
}

/** @param {PropertyContext} context @param {string} guestId */
export function getGuestEnquiries(context, guestId) {
  const result = getGuestContextForProperty(context, guestId);
  if (!result.guest) return { ...result, ...EMPTY_RELATIONSHIPS };
  const { enquiries, openEnquiries, resolvedEnquiries, escalatedEnquiries } = result.guest;
  return { state: 'ok', reason: null, message: '', enquiries, openEnquiries, resolvedEnquiries, escalatedEnquiries };
}

/** Shared summary-card definition for the Guests workspace. */
export function getGuestSummaryCards(data) {
  if (!data?.summary) return [];
  const { summary } = data;
  return [
    ['Guests in dataset', summary.totalGuests, 'Established guest records only'],
    ['Currently in house', summary.inHouseCount, 'Staying beyond today'],
    ['Arriving today', summary.arrivingTodayCount, 'Shared Today arrivals'],
    ['Guests with open enquiries', summary.openEnquiryGuestCount, 'Resolved enquiries excluded'],
    ['Guests requiring attention', summary.attentionGuestCount, 'Derived operational flags']
  ];
}

