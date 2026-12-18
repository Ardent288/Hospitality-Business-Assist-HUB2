/**
 * Deterministic V0.8 operational assistant.
 *
 * Every answer is derived from existing property-scoped HBA selectors.
 * No LLM, network service, raw synthetic dataset or persistent conversation
 * storage is used.
 */

import { getConnectionStatusName, getEnvironmentName, getProviderName } from '../domain/parks.js';
import { matchAssistantIntent } from '../domain/assistantQueries.js';
import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { getGuestsForProperty } from './guestData.js';
import { getEnquiriesForProperty } from './enquiryData.js';
import { getTasksForProperty } from './tasksData.js';
import { getReportsForProperty } from './reportsData.js';

function baseAnswer(question, intent, models, details) {
  return {
    question,
    intent,
    state: 'ok',
    operationalDate: models.today?.operationalDate || models.reports?.operationalDate || null,
    sources: [],
    count: 0,
    records: [],
    actions: [],
    ...details,
  };
}

function bookingRecord(booking) {
  return {
    id: booking.externalReference,
    title: `${booking.guestDisplayName} · ${booking.accommodationName}`,
    detail: `${booking.externalReference} · ETA ${booking.estimatedArrivalTime || 'not recorded'}`,
    context: booking.hasBalance ? `${booking.balanceDisplay} balance review` : booking.siteReady ? 'Site ready' : `Site status: ${booking.siteStatusText}`,
    navigation: { module: 'Today', label: 'Open Today' },
  };
}

function departureRecord(booking) {
  return {
    id: booking.externalReference,
    title: `${booking.guestDisplayName} · ${booking.accommodationName}`,
    detail: `${booking.externalReference} · Due out ${booking.dueOutTime || 'not recorded'}`,
    context: `${booking.bookingStatus} · ${booking.balanceStatus}`,
    navigation: { module: 'Today', label: 'Open Today' },
  };
}

function guestRecord(guest) {
  return {
    id: guest.id,
    title: guest.displayName,
    detail: `${guest.id} · ${guest.currentSiteOrAccommodation || 'No active site'}`,
    context: guest.attentionReasons.length ? guest.attentionReasons.join(', ') : `${guest.openEnquiries.length} open enquiries`,
    navigation: { module: 'Guests', entityId: guest.id, label: 'View guest' },
  };
}

function enquiryRecord(enquiry) {
  return {
    id: enquiry.id,
    title: enquiry.subject,
    detail: `${enquiry.id} · ${enquiry.guestDisplayName}`,
    context: `${enquiry.status} · ${enquiry.category}${enquiry.requiresManagerReview ? ' · Manager review' : ''}`,
    navigation: { module: 'Enquiries', entityId: enquiry.id, label: 'View enquiry' },
  };
}

function taskRecord(task) {
  return {
    id: task.id,
    title: task.title,
    detail: task.guestDisplayName ? `${task.id} · ${task.guestDisplayName}` : task.id,
    context: `${task.status} · ${task.priority}${task.dueTime ? ` · Due ${task.dueTime}` : ''}`,
    navigation: { module: 'Tasks', entityId: task.id, label: 'View task' },
  };
}

function unsupported(question, intent) {
  return {
    question,
    intent,
    state: 'unsupported',
    operationalDate: null,
    headline: 'That question is outside the V0.8 operational question set.',
    summary: 'This V0.8 assistant uses deterministic HBA query matching. No AI model is connected, so it does not answer general knowledge questions or perform actions.',
    count: 0,
    records: [],
    sources: [],
    actions: [],
  };
}

function limitedAnswer(question, intent, property) {
  return {
    question,
    intent,
    state: 'limited',
    operationalDate: null,
    headline: `No operational data is available for ${property.name}.`,
    summary: `The Assistant has no ${getProviderName(property.pmsProvider)} operational records for this demonstration property and has not reused another property's data.`,
    count: 0,
    records: [],
    sources: [],
    actions: [],
  };
}

function buildModels(scope) {
  return {
    today: getTodayDataForProperty(scope),
    guests: getGuestsForProperty(scope),
    enquiries: getEnquiriesForProperty(scope),
    tasks: getTasksForProperty(scope),
    reports: getReportsForProperty(scope),
  };
}

function answerSupported(question, intent, property, models) {
  const today = models.today;
  const guests = models.guests;
  const enquiries = models.enquiries;
  const tasks = models.tasks;
  const reports = models.reports;

  if (intent === 'property_status') {
    return baseAnswer(question, intent, models, {
      headline: property.name,
      summary: `${getProviderName(property.pmsProvider)} demonstration property · ${getEnvironmentName(property.connectionEnvironment)} · Connection: ${getConnectionStatusName(property.connectionStatus)}.`,
      count: 1,
      sources: [],
      actions: [{ module: 'Reports', label: 'Open Reports' }],
    });
  }

  if (intent === 'attention_today') {
    const records = today.attentionItems.filter((item) => item.status === 'Open');
    return baseAnswer(question, intent, models, {
      headline: `${records.length} operational attention items are open today.`,
      summary: 'These are the existing Today attention records for this property.',
      count: records.length,
      sources: ['Today'],
      actions: [{ module: 'Today', label: 'Open Today' }],
      records: records.map((item) => ({
        id: item.id,
        title: item.title,
        detail: `${item.id} · ${item.type}`,
        context: `${item.severity} severity${item.linkedBookingId ? ` · ${item.linkedBookingId}` : ''}`,
        navigation: { module: 'Today', label: 'Open Today' },
      })),
    });
  }

  if (intent === 'arrival_balances') {
    const records = today.arrivals.filter((booking) => booking.hasBalance);
    return baseAnswer(question, intent, models, {
      headline: `${records.length} of ${today.arrivals.length} arrivals have an outstanding balance.`,
      summary: 'Balances require staff review; no payment action is available in HBA.',
      count: records.length,
      sources: ['Today'],
      actions: [{ module: 'Today', label: 'Open Today' }],
      records: records.map(bookingRecord),
    });
  }

  if (intent === 'arrivals_not_ready') {
    const records = today.arrivals.filter((booking) => !booking.siteReady);
    return baseAnswer(question, intent, models, {
      headline: `${records.length} arrival site${records.length === 1 ? ' is' : 's are'} not ready.`,
      summary: records.length ? 'Readiness is based on the current HBA-normalised site status.' : 'All recorded arrival sites are currently ready.',
      count: records.length,
      sources: ['Today'],
      actions: [{ module: 'Today', label: 'Open Today' }],
      records: records.map(bookingRecord),
    });
  }

  if (intent === 'departures') {
    return baseAnswer(question, intent, models, {
      headline: `${today.departures.length} guests are departing today.`,
      summary: `${today.departures.filter((booking) => booking.bookingStatus === 'Departing').length} are still recorded in site.`,
      count: today.departures.length,
      sources: ['Today'],
      actions: [{ module: 'Today', label: 'Open Today' }],
      records: today.departures.map(departureRecord),
    });
  }

  if (intent === 'guests_attention') {
    const records = guests.guests.filter((guest) => guest.requiresAttention);
    return baseAnswer(question, intent, models, {
      headline: `${records.length} established guests require attention.`,
      summary: 'Prospective enquiry guests are not included in Guest Context.',
      count: records.length,
      sources: ['Guests'],
      actions: [{ module: 'Guests', label: 'Open Guests' }],
      records: records.map(guestRecord),
    });
  }

  if (intent === 'guests_open_enquiries') {
    const records = guests.guests.filter((guest) => guest.openEnquiries.length > 0);
    return baseAnswer(question, intent, models, {
      headline: `${records.length} established guests have open enquiries.`,
      summary: 'These links come from existing Guest and Enquiry relationships.',
      count: records.length,
      sources: ['Guests', 'Enquiries'],
      actions: [{ module: 'Guests', label: 'Open Guests' }],
      records: records.map(guestRecord),
    });
  }

  if (intent === 'manager_review') {
    const records = enquiries.enquiries.filter((enquiry) => enquiry.requiresManagerReview && enquiry.status !== 'Resolved');
    return baseAnswer(question, intent, models, {
      headline: `${records.length} enquiries require manager review.`,
      summary: 'The list uses the existing manager-review flag on unresolved enquiries.',
      count: records.length,
      sources: ['Enquiries'],
      actions: [{ module: 'Enquiries', label: 'Open Enquiries' }],
      records: records.map(enquiryRecord),
    });
  }

  if (intent === 'open_enquiries') {
    const records = enquiries.enquiries.filter((enquiry) => enquiry.status !== 'Resolved');
    return baseAnswer(question, intent, models, {
      headline: `${records.length} enquiries are open.`,
      summary: `${enquiries.summary.requiresReplyCount} enquiries require a reply and ${enquiries.summary.escalatedCount} is escalated.`,
      count: records.length,
      sources: ['Enquiries'],
      actions: [{ module: 'Enquiries', label: 'Open Enquiries' }],
      records: records.map(enquiryRecord),
    });
  }

  if (intent === 'high_urgency_tasks') {
    const records = tasks.tasks.filter((task) => task.status !== 'Complete' && task.urgency === 'high');
    return baseAnswer(question, intent, models, {
      headline: `${records.length} high-urgency tasks are actionable.`,
      summary: 'Completed tasks are excluded from this operational work list.',
      count: records.length,
      sources: ['Tasks'],
      actions: [{ module: 'Tasks', label: 'Open Tasks' }],
      records: records.map(taskRecord),
    });
  }

  if (intent === 'task_workload') {
    return baseAnswer(question, intent, models, {
      headline: `${tasks.summary.actionableCount} tasks are outstanding.`,
      summary: `${tasks.summary.totalTasks} total · ${tasks.summary.completedCount} completed · ${tasks.summary.highUrgencyCount} high urgency.`,
      count: tasks.summary.actionableCount,
      sources: ['Tasks'],
      actions: [{ module: 'Tasks', label: 'Open Tasks' }],
    });
  }

  if (intent === 'operational_snapshot') {
    const metric = reports.metrics;
    return baseAnswer(question, intent, models, {
      headline: `${metric.operations.arrivals} arrivals, ${metric.operations.departures} departures and ${metric.operations.inHouse} in-house bookings.`,
      summary: `Occupancy ${metric.operations.occupancyPercentage}% · ${metric.guests.total} guests · ${metric.enquiries.open} open enquiries · ${metric.tasks.actionable} actionable tasks.`,
      count: 1,
      sources: ['Today', 'Guests', 'Enquiries', 'Tasks', 'Reports'],
      actions: [
        { module: 'Reports', label: 'Open Reports' },
        { module: 'Tasks', label: 'Open Tasks' },
      ],
    });
  }

  return unsupported(question, intent);
}

export function askAssistantForProperty(context, question) {
  const intent = matchAssistantIntent(question);
  if (intent === 'empty' || intent === 'unsupported') return unsupported(question, intent);

  const resolved = resolveTodayContext(context);
  if (resolved.state !== 'ok' && intent !== 'property_status') {
    if (resolved.property) return limitedAnswer(question, intent, resolved.property);
    return unsupported(question, intent);
  }
  if (!resolved.property) return unsupported(question, intent);

  const scope = {
    organisationId: resolved.property.organisationId,
    propertyId: resolved.property.id,
    pmsProvider: resolved.property.pmsProvider,
  };
  const models = buildModels(scope);
  const states = [models.today.state, models.guests.state, models.enquiries.state, models.tasks.state, models.reports.state];
  if (intent !== 'property_status' && states.some((state) => state !== 'ok')) {
    return limitedAnswer(question, intent, resolved.property);
  }
  return answerSupported(question, intent, resolved.property, models);
}
