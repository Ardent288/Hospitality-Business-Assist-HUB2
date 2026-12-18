import { formatAuDate, formatAud } from '../../domain/dateHelpers.js';

/**
 * Maps one existing synthetic guest and its existing HBA-normalised relationships to Guest Context.
 * [NB] Guest/booking/contact concepts are NewBook-aligned only; exact API parity is not claimed.
 * [HBA] Stay categories, flags, balances, enquiry groups and the activity timeline are HBA views.
 * [SYN] Every source value is fictional and remains masked where it contains contact information.
 */

const BOOKING_GROUPS = {
  current: new Set(['in_house', 'departing']),
  future: new Set(['arriving', 'future'])
};

/** @param {object} booking @param {string} operationalDate */
export function categoriseGuestBooking(booking, operationalDate) {
  if (booking.bookingStatus === 'Departed' || booking.departureDate < operationalDate) return 'previous';
  if (booking.arrivalDate > operationalDate) return 'future';
  if (booking.arrivalDate === operationalDate && booking.checkInStatus !== 'Checked in') return 'arriving';
  if (booking.departureDate === operationalDate && booking.bookingStatus === 'Departing') return 'departing';
  if (booking.arrivalDate <= operationalDate && booking.departureDate >= operationalDate && booking.checkInStatus === 'Checked in') return 'in_house';
  return 'no_active';
}

const byDateThenReference = (a, b) => a.arrivalDate.localeCompare(b.arrivalDate) || a.externalReference.localeCompare(b.externalReference);

function timelineEvent({ id, sourceType, sourceId, sortKey, timestampDisplay, title, description }) {
  return { id, sourceType, sourceId, sortKey, timestampDisplay, title, description };
}

function bookingTimeline(booking, operationalDate) {
  const arrivalScheduled = booking.arrivalDate > operationalDate || (booking.arrivalDate === operationalDate && booking.checkInStatus !== 'Checked in');
  const departureScheduled = booking.departureDate >= operationalDate && booking.bookingStatus !== 'Departed';
  const arrivalTime = booking.estimatedArrivalTime || '';
  const departureTime = booking.dueOutTime || '';
  return [
    timelineEvent({
      id: `${booking.id}-arrival`, sourceType: 'Booking arrival', sourceId: booking.externalReference,
      sortKey: `${booking.arrivalDate}T${arrivalTime || '00:00'}`,
      timestampDisplay: `${formatAuDate(booking.arrivalDate)}${arrivalTime ? ` ${arrivalTime}` : ''}`,
      title: `${arrivalScheduled ? 'Scheduled arrival' : 'Arrival'} · ${booking.accommodationName}`,
      description: `${booking.externalReference} · ${booking.bookingStatus}`
    }),
    timelineEvent({
      id: `${booking.id}-departure`, sourceType: 'Booking departure', sourceId: booking.externalReference,
      sortKey: `${booking.departureDate}T${departureTime || '23:59'}`,
      timestampDisplay: `${formatAuDate(booking.departureDate)}${departureTime ? ` ${departureTime}` : ''}`,
      title: `${departureScheduled ? 'Scheduled departure' : 'Departure'} · ${booking.accommodationName}`,
      description: `${booking.externalReference} · ${booking.bookingStatus}`
    })
  ];
}

function enquiryTimeline(enquiry) {
  const received = timelineEvent({
    id: `${enquiry.id}-received`, sourceType: 'Enquiry received', sourceId: enquiry.id,
    sortKey: enquiry.receivedAt, timestampDisplay: enquiry.receivedDisplay,
    title: enquiry.subject,
    description: `${enquiry.id} · ${enquiry.category} · ${enquiry.status} · ${enquiry.priority} priority`
  });
  // The first thread entry is the received message already represented above.
  const activity = enquiry.thread.slice(1).map((entry) => timelineEvent({
    id: `${enquiry.id}-${entry.id}`, sourceType: 'Enquiry activity', sourceId: enquiry.id,
    sortKey: entry.sortKey, timestampDisplay: entry.timestampDisplay,
    title: enquiry.subject,
    description: `${enquiry.id} · ${entry.typeLabel} · ${enquiry.status}`
  }));
  return [received, ...activity];
}

function buildActivityTimeline(bookings, enquiries, tasks, operationalDate) {
  const events = bookings.flatMap((booking) => bookingTimeline(booking, operationalDate));
  enquiries.forEach((enquiry) => events.push(...enquiryTimeline(enquiry)));
  tasks.filter((task) => task.status !== 'Complete').forEach((task) => events.push(timelineEvent({
    id: task.id, sourceType: 'Operational task', sourceId: task.id,
    sortKey: `${operationalDate}T${task.dueTime || '23:59'}`,
    timestampDisplay: `${formatAuDate(operationalDate)}${task.dueTime ? ` ${task.dueTime}` : ''}`,
    title: task.title,
    description: `${task.category} · ${task.status} · ${task.assignedRole}`
  })));
  return events.sort((a, b) => b.sortKey.localeCompare(a.sortKey) || a.id.localeCompare(b.id));
}

function primaryStayStatus(currentBookings, futureBookings, previousBookings, operationalDate) {
  const category = (booking) => categoriseGuestBooking(booking, operationalDate);
  if (currentBookings.some((booking) => category(booking) === 'in_house')) return 'in_house';
  if (currentBookings.some((booking) => category(booking) === 'departing')) return 'departing';
  if (futureBookings.some((booking) => category(booking) === 'arriving')) return 'arriving';
  if (futureBookings.length) return 'future';
  if (previousBookings.length) return 'previous';
  return 'no_active';
}

/**
 * @param {object} rawGuest Existing V0.3 synthetic guest, never a prospect.
 * @param {{organisationId: string, propertyId: string, pmsProvider: string}} scope
 * @param {{bookings: object[], enquiries: object[], tasks: object[], attentionItems: object[], operationalDate: string}} relationships
 */
export function mapSyntheticGuestToHBAGuestContext(rawGuest, scope, relationships) {
  const inScope = (record) => record.organisationId === scope.organisationId && record.propertyId === scope.propertyId && record.pmsProvider === scope.pmsProvider;
  const bookings = relationships.bookings
    .filter((booking) => booking.guestId === rawGuest.id && inScope(booking))
    .sort(byDateThenReference);
  const categoryFor = (booking) => categoriseGuestBooking(booking, relationships.operationalDate);
  const enquiries = relationships.enquiries
    .filter((enquiry) => enquiry.guestId === rawGuest.id && !enquiry.isProspectiveGuest && inScope(enquiry))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

  // These arrays group the existing normalised booking objects; no booking records are constructed here.
  const currentBookings = bookings.filter((booking) => BOOKING_GROUPS.current.has(categoryFor(booking)));
  const futureBookings = bookings.filter((booking) => BOOKING_GROUPS.future.has(categoryFor(booking)));
  const previousBookings = bookings.filter((booking) => categoryFor(booking) === 'previous').sort((a, b) => b.departureDate.localeCompare(a.departureDate));
  const bookingReferences = new Set(bookings.map((booking) => booking.externalReference));
  const operationalTasks = relationships.tasks.filter((task) => task.linkedBookingId && bookingReferences.has(task.linkedBookingId) && inScope(task));
  const attentionItems = relationships.attentionItems.filter((item) => bookingReferences.has(item.linkedBookingId) && inScope(item));
  const openEnquiries = enquiries.filter((enquiry) => enquiry.status !== 'Resolved');
  const resolvedEnquiries = enquiries.filter((enquiry) => enquiry.status === 'Resolved');
  const escalatedEnquiries = enquiries.filter((enquiry) => enquiry.status === 'Escalated');
  const balanceBookings = [...currentBookings, ...futureBookings].filter((booking) => booking.hasBalance);
  const balanceAmount = balanceBookings.reduce((total, booking) => total + booking.balanceAmount, 0);
  const currentOrNextBooking = [...currentBookings, ...futureBookings].sort((a, b) => {
    const priority = { in_house: 0, departing: 1, arriving: 2, future: 3 };
    return priority[categoryFor(a)] - priority[categoryFor(b)] || byDateThenReference(a, b);
  })[0] || null;

  const operationalFlags = [];
  const attentionReasons = [];
  const addFlag = (label, requiresAttention = false) => {
    if (!operationalFlags.includes(label)) operationalFlags.push(label);
    if (requiresAttention && !attentionReasons.includes(label)) attentionReasons.push(label);
  };
  const stayStatus = primaryStayStatus(currentBookings, futureBookings, previousBookings, relationships.operationalDate);
  if (stayStatus === 'arriving') addFlag('Arriving today');
  if (stayStatus === 'in_house') addFlag('In house');
  if (stayStatus === 'departing') addFlag('Departing today');
  if (balanceBookings.length) addFlag('Balance review', true);
  if (openEnquiries.length) addFlag('Open enquiry');
  if (escalatedEnquiries.length) addFlag('Escalated enquiry', true);
  if (openEnquiries.some((enquiry) => enquiry.requiresReply)) addFlag('Enquiry reply required', true);
  if (openEnquiries.some((enquiry) => enquiry.requiresManagerReview)) addFlag('Manager review', true);
  if (rawGuest.accessibilityNotesPresent) addFlag('Accessibility note');
  if (operationalTasks.some((task) => task.category === 'Maintenance' && task.status !== 'Complete')) addFlag('Maintenance linked to booking', true);
  // Maintenance attention is already represented by the linked-maintenance flag above.
  attentionItems.filter((item) => item.status === 'Open' && item.type !== 'Maintenance').forEach((item) => addFlag(item.type, true));

  const currentBalanceSummary = {
    amount: balanceAmount,
    display: formatAud(Math.round(balanceAmount * 100)),
    hasBalance: balanceBookings.length > 0,
    status: balanceBookings.length ? 'Balance review' : 'Paid / no balance',
    bookingReferences: balanceBookings.map((booking) => booking.externalReference)
  };
  const activityTimeline = buildActivityTimeline(bookings, enquiries, operationalTasks, relationships.operationalDate);

  return {
    ...scope,
    id: rawGuest.id,
    externalReference: rawGuest.id,
    displayName: rawGuest.displayName,
    mobileMasked: rawGuest.mobileMasked,
    emailMasked: rawGuest.emailMasked,
    repeatGuest: rawGuest.repeatGuest,
    communicationPreference: rawGuest.communicationPreference,
    accessibilityNotesPresent: rawGuest.accessibilityNotesPresent,
    isSynthetic: true,
    bookings,
    currentBookings,
    futureBookings,
    previousBookings,
    currentOrNextBooking,
    stayStatus,
    currentSiteOrAccommodation: currentOrNextBooking ? currentOrNextBooking.accommodationName : null,
    enquiries,
    openEnquiries,
    resolvedEnquiries,
    escalatedEnquiries,
    currentBalanceSummary,
    operationalTasks,
    attentionItems,
    operationalFlags,
    attentionReasons,
    requiresAttention: attentionReasons.length > 0,
    activityTimeline
  };
}
