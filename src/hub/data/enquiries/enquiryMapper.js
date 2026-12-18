import { addDays, formatAuDate } from '../../domain/dateHelpers.js';

/**
 * Demonstration mapper: synthetic NewBook-aligned enquiry records -> HBA normalised enquiry model.
 * The UI depends only on the normalised model. Category, priority, assigned role and review flags are HBA operational
 * fields; they are not presented as native NewBook fields.
 */

export const ENQUIRY_STATUSES = ['New', 'In review', 'Awaiting guest', 'Awaiting staff', 'Escalated', 'Resolved'];
export const ENQUIRY_PRIORITIES = ['Normal', 'High', 'Urgent'];
export const ENQUIRY_CATEGORIES = ['New booking', 'Availability', 'Existing booking', 'Cancellation', 'Park rules', 'Accessibility', 'Group booking', 'Local information', 'Accounts', 'General'];

const CHANNELS = { email: 'Email', phone: 'Phone', website: 'Website', social: 'Social media', in_person: 'In person' };
const CATEGORY_BY_CODE = {
  new_booking: 'New booking', availability: 'Availability', existing_booking: 'Existing booking', cancellation: 'Cancellation',
  park_rules: 'Park rules', accessibility: 'Accessibility', group_booking: 'Group booking', local_information: 'Local information',
  accounts: 'Accounts', general: 'General'
};
const STATUS_BY_CODE = { new: 'New', in_review: 'In review', awaiting_guest: 'Awaiting guest', awaiting_staff: 'Awaiting staff', resolved: 'Resolved', escalated: 'Escalated' };
const PRIORITY_BY_CODE = { normal: 'Normal', high: 'High', urgent: 'Urgent' };
const THREAD_LABELS = {
  guest: 'Guest message',
  'staff-note': 'Internal staff note',
  'historical-reply': 'Synthetic historical reply (demonstration only)',
  draft: 'Draft (not sent)'
};

const stamp = (operationalDate, dayOffset, time) => {
  const date = addDays(operationalDate, dayOffset);
  return { date, time, sortKey: `${date}T${time}`, display: `${formatAuDate(date)} ${time}` };
};

/** @param {object} raw @param {{guests: object[], bookingsByReference: Map<string, object>, operationalDate: string}} lookups */
export function mapSyntheticEnquiryToHBAEnquiry(raw, scope, lookups) {
  const guest = raw.guestId ? lookups.guests.find((item) => item.id === raw.guestId) || null : null;
  const received = stamp(lookups.operationalDate, raw.receivedDayOffset, raw.receivedTime);
  const thread = raw.thread.map((entry, index) => {
    const when = stamp(lookups.operationalDate, entry.dayOffset, entry.time);
    return { id: `${raw.id}-T${index + 1}`, type: entry.type, typeLabel: THREAD_LABELS[entry.type] || entry.type, channel: entry.channel, sortKey: when.sortKey, timestampDisplay: when.display, body: entry.body };
  });
  const lastActivity = thread.reduce((latest, entry) => (entry.sortKey > latest ? entry.sortKey : latest), received.sortKey);
  const lastEntry = thread.find((entry) => entry.sortKey === lastActivity);
  const category = CATEGORY_BY_CODE[raw.categoryCode] || 'General';

  let guestDisplayName;
  if (raw.guestId) guestDisplayName = guest ? guest.displayName : 'Guest record unavailable';
  else guestDisplayName = raw.prospectName || 'Unnamed prospective guest';

  const contact = guest ? { mobileMasked: guest.mobileMasked, emailMasked: guest.emailMasked } : raw.prospectContact;

  let linkedBooking = { state: 'none', reference: null, booking: null };
  if (raw.linkedBookingReference) {
    const booking = lookups.bookingsByReference.get(raw.linkedBookingReference) || null;
    linkedBooking = booking ? { state: 'found', reference: raw.linkedBookingReference, booking } : { state: 'unavailable', reference: raw.linkedBookingReference, booking: null };
  }

  return {
    ...scope,
    id: raw.id,
    channel: CHANNELS[raw.channelCode] || 'Unknown',
    category,
    subject: raw.subject,
    messageBody: raw.messageBody,
    messagePreview: raw.messageBody.length > 90 ? `${raw.messageBody.slice(0, 87).trimEnd()}...` : raw.messageBody,
    guestId: raw.guestId,
    guestDisplayName,
    isProspectiveGuest: !raw.guestId,
    guestRecordMissing: Boolean(raw.guestId) && !guest,
    contactMasked: contact || null,
    linkedBookingReference: raw.linkedBookingReference,
    linkedBooking,
    receivedAt: received.sortKey,
    receivedDisplay: received.display,
    lastActivityAt: lastActivity,
    lastActivityDisplay: lastEntry ? lastEntry.timestampDisplay : received.display,
    priority: PRIORITY_BY_CODE[raw.priorityCode] || 'Normal',
    status: STATUS_BY_CODE[raw.statusCode] || 'New',
    assignedRole: raw.assignedRole,
    requiresReply: raw.requiresReply,
    requiresManagerReview: raw.requiresManagerReview,
    requiresPmsCheck: raw.requiresPmsCheck,
    communicationPreference: guest ? guest.communicationPreference : raw.communicationPreference,
    tags: raw.tags,
    thread,
    draftReplyId: `DRAFT-TPL-${raw.categoryCode}`
  };
}
