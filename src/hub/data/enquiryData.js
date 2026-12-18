import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { syntheticGuests } from './newbook/syntheticNewBookData.js';
import { SYNTHETIC_ENQUIRY_DATASET, syntheticEnquiries } from './enquiries/syntheticEnquiries.js';
import { mapSyntheticEnquiryToHBAEnquiry } from './enquiries/enquiryMapper.js';

/**
 * Property-scoped Enquiries selectors (V0.4). Components use only these selectors.
 * Context is validated (organisation, property, PMS provider) by the same registry check used for Today. Invalid or
 * unsupported contexts return a safe empty state and never fall back to another property.
 * Linked bookings are resolved against the V0.3 normalised booking model rather than copied.
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 */

const EMPTY_SUMMARY = null;

/** @param {PropertyContext | null | undefined} context */
function resolveEnquiryContext(context) {
  const resolved = resolveTodayContext(context);
  if (resolved.state === 'ok') {
    const property = resolved.property;
    if (property.organisationId === SYNTHETIC_ENQUIRY_DATASET.organisationId && property.id === SYNTHETIC_ENQUIRY_DATASET.propertyId && property.pmsProvider === SYNTHETIC_ENQUIRY_DATASET.pmsProvider) {
      return { state: 'ok', reason: null, message: '', property };
    }
    return { state: 'error', reason: 'unsupported_provider', message: 'No synthetic enquiry dataset exists for this property.', property };
  }
  if (resolved.state === 'limited') {
    return { state: 'limited', reason: 'rms_limited', message: 'RMS enquiries are not part of V0.5. This property is a synthetic property-isolation test and has no enquiry records.', property: resolved.property };
  }
  return { state: 'error', reason: resolved.reason, message: resolved.message.replace('operational data is', 'enquiry data is'), property: resolved.property || null };
}

function summarise(enquiries) {
  const count = (status) => enquiries.filter((item) => item.status === status).length;
  return {
    total: enquiries.length,
    newCount: count('New'),
    inReviewCount: count('In review'),
    awaitingGuestCount: count('Awaiting guest'),
    awaitingStaffCount: count('Awaiting staff'),
    escalatedCount: count('Escalated'),
    resolvedCount: count('Resolved'),
    requiresReplyCount: enquiries.filter((item) => item.requiresReply).length,
    managerReviewCount: enquiries.filter((item) => item.requiresManagerReview).length,
    pmsCheckCount: enquiries.filter((item) => item.requiresPmsCheck).length
  };
}

function buildNewBookEnquiryModel(property) {
  const scope = { organisationId: property.organisationId, propertyId: property.id, pmsProvider: property.pmsProvider };
  const today = getTodayDataForProperty({ organisationId: property.organisationId, propertyId: property.id, pmsProvider: property.pmsProvider });
  const bookingsByReference = new Map(today.bookings.map((booking) => [booking.externalReference, booking]));
  const lookups = { guests: syntheticGuests, bookingsByReference, operationalDate: today.operationalDate };
  const enquiries = syntheticEnquiries
    .map((raw) => mapSyntheticEnquiryToHBAEnquiry(raw, scope, lookups))
    .sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : a.receivedAt > b.receivedAt ? -1 : 0));
  return { enquiries, summary: summarise(enquiries), operationalDate: today.operationalDate };
}

/** @param {PropertyContext} context */
export function getEnquiriesForProperty(context) {
  const resolved = resolveEnquiryContext(context);
  const base = { state: resolved.state, reason: resolved.reason, message: resolved.message, property: resolved.property || null };
  if (resolved.state !== 'ok') return { ...base, enquiries: [], summary: EMPTY_SUMMARY, operationalDate: null };
  return { ...base, ...buildNewBookEnquiryModel(resolved.property) };
}

/** @param {PropertyContext} context */
export function getEnquirySummaryForProperty(context) {
  return getEnquiriesForProperty(context).summary;
}

/** @param {PropertyContext} context @param {string} enquiryId */
export function getEnquiryById(context, enquiryId) {
  const data = getEnquiriesForProperty(context);
  if (data.state !== 'ok') return { state: data.state, reason: data.reason, message: data.message, enquiry: null };
  const enquiry = data.enquiries.find((item) => item.id === enquiryId) || null;
  return enquiry
    ? { state: 'ok', reason: null, message: '', enquiry }
    : { state: 'error', reason: 'enquiry_not_found', message: 'The selected enquiry is not available for this property.', enquiry: null };
}

/** Single definition of the enquiry summary cards, shared by Enquiries and the Dashboard. @param {ReturnType<typeof summarise> | null} summary */
export function getEnquirySummaryCards(summary) {
  if (!summary) return [];
  return [
    ['New', summary.newCount, 'Not yet reviewed'],
    ['In review', summary.inReviewCount, 'Being looked at'],
    ['Awaiting guest', summary.awaitingGuestCount, 'Waiting for the guest'],
    ['Awaiting staff', summary.awaitingStaffCount, 'Staff action needed'],
    ['Escalated', summary.escalatedCount, 'With a manager'],
    ['Requires reply', summary.requiresReplyCount, 'Reply needed']
  ];
}
