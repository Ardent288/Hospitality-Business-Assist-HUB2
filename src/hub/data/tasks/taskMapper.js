/**
 * Derives the V0.6 work list from existing normalised Today and Enquiry records.
 * Source records remain authoritative; tasks contain relationship IDs and the
 * display fields needed by the Tasks workspace.
 */

export const TASK_SOURCE_OPERATIONAL = 'Operational task';
export const TASK_SOURCE_ATTENTION = 'Attention item';
export const TASK_SOURCE_ENQUIRY = 'Enquiry follow-up';

const COMPLETE_STATUSES = new Set(['Complete', 'Resolved']);
const ACTIONABLE_ENQUIRY_STATUSES = new Set(['New', 'In review', 'Awaiting staff']);
const MERGE_SUBJECTS = new Map([
  ['Maintenance\0Maintenance', true],
  ['Housekeeping\0Site not ready', true],
  ['Guest follow-up\0Balance', true],
  ['Reception\0Late arrival', true],
  ['Reception\0Departure still in site', true],
]);
const URGENCY_BY_PRIORITY = { Urgent: 'high', High: 'high', Normal: 'low', Low: 'low' };
const URGENCY_BY_SEVERITY = { High: 'high', Medium: 'medium', Low: 'low' };
const URGENCY_RANK = { high: 0, medium: 1, low: 2, none: 3 };

function urgencyFor(record) {
  if (record.severity && URGENCY_BY_SEVERITY[record.severity]) return URGENCY_BY_SEVERITY[record.severity];
  if (record.priority && URGENCY_BY_PRIORITY[record.priority]) return URGENCY_BY_PRIORITY[record.priority];
  return null;
}

function bookingSite(booking, sitesById) {
  if (!booking) return null;
  const site = sitesById.get(booking.accommodationId);
  return site ? { id: site.id, siteNumber: site.siteNumber, displayName: site.displayName, category: site.category } : null;
}

function relationshipFields(linkedBookingId, lookups) {
  const booking = lookups.bookingsByReference.get(linkedBookingId) || null;
  const guest = booking ? lookups.guestsById.get(booking.guestId) || null : null;
  return {
    linkedBookingId: booking ? booking.externalReference : linkedBookingId || null,
    linkedBookingReference: booking ? booking.externalReference : linkedBookingId || null,
    guestId: guest ? guest.id : null,
    guestDisplayName: guest ? guest.displayName : null,
    site: bookingSite(booking, lookups.sitesById),
  };
}

function canMerge(task, attention) {
  // Exact booking plus compatible normalised work subject distinguishes the
  // same issue without merging different actions that merely share a site.
  return (
    !COMPLETE_STATUSES.has(task.status) &&
    !COMPLETE_STATUSES.has(attention.status) &&
    task.linkedBookingId &&
    task.linkedBookingId === attention.linkedBookingId &&
    MERGE_SUBJECTS.has(`${task.category}\0${attention.type}`)
  );
}

function deriveOperationalTasks(operationalTasks, attentionItems, lookups) {
  const tasks = operationalTasks.map((raw) => ({
    ...lookups.scope,
    id: raw.id,
    source: TASK_SOURCE_OPERATIONAL,
    sourceId: raw.id,
    category: raw.category,
    title: raw.title,
    status: raw.status,
    priority: raw.priority,
    urgency: urgencyFor({ priority: raw.priority }),
    dueTime: raw.dueTime || null,
    sortTime: raw.dueTime ? `${lookups.operationalDate}T${raw.dueTime}` : null,
    assignedRole: raw.assignedRole || null,
    notes: raw.notes || null,
    ...relationshipFields(raw.linkedBookingId, lookups),
    enquiryId: null,
    attentionContext: null,
    dateTime: raw.dueTime ? `Due ${raw.dueTime}` : null,
    dateTimeLabel: raw.dueTime ? `Due ${raw.dueTime}` : 'No due time recorded',
  }));

  for (const attention of attentionItems) {
    const task = tasks.find((candidate) => canMerge(candidate, attention));
    if (!task) continue;
    task.attentionContext = {
      id: attention.id,
      type: attention.type,
      severity: attention.severity,
      title: attention.title,
      description: attention.description,
      recommendedReview: attention.recommendedReview,
      status: attention.status,
    };
  }

  return tasks;
}

function deriveAttentionTasks(attentionItems, mergedAttentionIds, lookups) {
  return attentionItems
    .filter((item) => !mergedAttentionIds.has(item.id))
    .map((item) => ({
      ...lookups.scope,
      id: item.id,
      source: TASK_SOURCE_ATTENTION,
      sourceId: item.id,
      category: item.type,
      title: item.title,
      status: item.status,
      priority: item.severity || 'Normal',
      urgency: urgencyFor({ severity: item.severity }),
      dueTime: null,
      sortTime: null,
      assignedRole: null,
      notes: item.description || null,
      ...relationshipFields(item.linkedBookingId, lookups),
      enquiryId: null,
      attentionContext: null,
      dateTime: item.recommendedReview ? `Review: ${item.recommendedReview}` : null,
      dateTimeLabel: 'No due time recorded',
    }));
}

function deriveEnquiryTasks(enquiries, lookups) {
  return enquiries
    .filter((enquiry) =>
      enquiry.status !== 'Resolved' &&
      (enquiry.requiresReply ||
        enquiry.requiresManagerReview ||
        ACTIONABLE_ENQUIRY_STATUSES.has(enquiry.status))
    )
    .map((enquiry) => {
      const relationships = relationshipFields(enquiry.linkedBookingReference, lookups);
      const guest = enquiry.guestId ? lookups.guestsById.get(enquiry.guestId) || null : null;
      return {
        ...lookups.scope,
        id: enquiry.id,
        source: TASK_SOURCE_ENQUIRY,
        sourceId: enquiry.id,
        category: enquiry.category,
        title: enquiry.subject,
        status: enquiry.status,
        priority: enquiry.priority,
        urgency: urgencyFor({ priority: enquiry.priority }),
        dueTime: null,
        sortTime: null,
        assignedRole: enquiry.assignedRole || null,
        notes: enquiry.messagePreview || null,
        ...relationships,
        guestId: guest ? guest.id : null,
        guestDisplayName: guest ? guest.displayName : enquiry.guestDisplayName || null,
        isProspectiveGuest: enquiry.isProspectiveGuest,
        enquiryId: enquiry.id,
        attentionContext: null,
        dateTime: enquiry.receivedDisplay || null,
        dateTimeLabel: enquiry.receivedDisplay ? `Received ${enquiry.receivedDisplay}` : 'No date recorded',
      };
    });
}

function compareTasks(a, b) {
  const aComplete = COMPLETE_STATUSES.has(a.status);
  const bComplete = COMPLETE_STATUSES.has(b.status);
  if (aComplete !== bComplete) return aComplete ? 1 : -1;

  const urgencyDifference =
    URGENCY_RANK[a.urgency || 'none'] - URGENCY_RANK[b.urgency || 'none'];
  if (urgencyDifference) return urgencyDifference;

  if (a.sortTime !== b.sortTime) {
    if (!a.sortTime) return 1;
    if (!b.sortTime) return -1;
    return a.sortTime.localeCompare(b.sortTime);
  }

  return a.sourceId.localeCompare(b.sourceId);
}

export function deriveTasksForProperty(
  property,
  operationalTasks,
  attentionItems,
  enquiries,
  bookings,
  guests,
  sites,
  operationalDate
) {
  const scope = {
    organisationId: property.organisationId,
    propertyId: property.id,
    pmsProvider: property.pmsProvider,
  };
  const lookups = {
    scope,
    operationalDate,
    bookingsByReference: new Map(bookings.map((booking) => [booking.externalReference, booking])),
    guestsById: new Map(guests.map((guest) => [guest.id, guest])),
    sitesById: new Map(sites.map((site) => [site.id, site])),
  };

  const operational = deriveOperationalTasks(operationalTasks, attentionItems, lookups);
  const mergedAttentionIds = new Set(
    operational.filter((task) => task.attentionContext).map((task) => task.attentionContext.id)
  );
  const attention = deriveAttentionTasks(attentionItems, mergedAttentionIds, lookups);
  const enquiry = deriveEnquiryTasks(enquiries, lookups);

  return [...operational, ...attention, ...enquiry].sort(compareTasks);
}
