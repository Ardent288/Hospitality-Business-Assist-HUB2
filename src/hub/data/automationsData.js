/**
 * HBA V0.9 Automation Centre - property-scoped planning recommendations.
 *
 * Recommendations are derived from existing HBA selector models. This module
 * does not execute work, create tasks, contact guests or write to a PMS.
 *
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 */

import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { getEnquiriesForProperty } from './enquiryData.js';
import { getTasksForProperty } from './tasksData.js';
import { getReportsForProperty } from './reportsData.js';

function todayRecord(booking) {
  return {
    id: booking.externalReference,
    type: 'Booking',
    title: `${booking.guestDisplayName} · ${booking.accommodationName}`,
    detail: `${booking.externalReference} · ${booking.bookingStatus}`,
    module: 'Today',
  };
}

function enquiryRecord(enquiry) {
  return {
    id: enquiry.id,
    entityId: enquiry.id,
    type: 'Enquiry',
    title: enquiry.subject,
    detail: `${enquiry.id} · ${enquiry.guestDisplayName}`,
    module: 'Enquiries',
  };
}

function taskRecord(task) {
  return {
    id: task.id,
    entityId: task.id,
    type: 'Task',
    title: task.title,
    detail: `${task.id} · ${task.status}`,
    module: 'Tasks',
  };
}

function attentionRecord(item) {
  return {
    id: item.id,
    type: 'Attention item',
    title: item.title,
    detail: `${item.id} · ${item.type}`,
    module: 'Today',
  };
}

function recommendation(fields) {
  return {
    ...fields,
    supportingRecords: fields.supportingRecords || [],
    supportingCount: (fields.supportingRecords || []).length,
  };
}

function deriveRecommendations(today, enquiries, tasks) {
  const arrivalBalances = today.arrivals.filter((booking) => booking.hasBalance);
  const arrivalsNotReady = today.arrivals.filter((booking) => !booking.siteReady);
  const replyEnquiries = enquiries.enquiries.filter((enquiry) =>
    enquiry.status !== 'Resolved' && enquiry.requiresReply
  );
  const managerReviews = enquiries.enquiries.filter((enquiry) =>
    enquiry.status !== 'Resolved' && enquiry.requiresManagerReview
  );
  const highUrgencyTasks = tasks.tasks.filter((task) =>
    task.status !== 'Complete' && task.urgency === 'high'
  );
  const specialRequirements = today.attentionItems.filter((item) =>
    item.type === 'Special requirements' && item.status === 'Open'
  );

  const candidates = [
    recommendation({
      id: 'AUTO-REC-ARRIVAL-BALANCE',
      title: 'Arrival balance review workflow',
      category: 'Reception follow-up',
      readiness: 'Needs integration',
      sourceModule: 'Today',
      problem: 'Arrivals with outstanding balances require repeat manual reception review.',
      trigger: 'A same-day arrival is present in Today with a balance requiring staff review.',
      futureAction: 'An approved future workflow could prepare a balance-review reminder or reception queue item for staff.',
      integrationRequirement: 'PMS balance access and, if communication is later added, an approved communication service.',
      approvalRequirement: 'Reception process owner and property manager approval before any future connection or outreach.',
      limitations: 'This recommendation does not calculate, collect, process or request payment.',
      supportingRecords: arrivalBalances.map(todayRecord),
    }),
    recommendation({
      id: 'AUTO-REC-ARRIVAL-READINESS',
      title: 'Arrival site-readiness preparation',
      category: 'Arrival preparation',
      readiness: 'Candidate',
      sourceModule: 'Today',
      problem: 'Same-day arrivals can require manual checks when an allocated site is not ready.',
      trigger: 'A same-day arrival has a current HBA site-readiness flag indicating that the site is not ready.',
      futureAction: 'A future approved workflow could place the readiness check into an internal reception or housekeeping review queue.',
      integrationRequirement: 'No live integration is required to identify the condition; future system updates would require an approved PMS/property integration.',
      approvalRequirement: 'Reception and housekeeping process approval.',
      limitations: 'HBA does not change the booking, site status or assigned accommodation.',
      supportingRecords: arrivalsNotReady.map(todayRecord),
    }),
    recommendation({
      id: 'AUTO-REC-ENQUIRY-REPLY',
      title: 'Guest enquiry reply preparation',
      category: 'Guest communication',
      readiness: 'Needs integration',
      sourceModule: 'Enquiries',
      problem: 'Open enquiries can repeatedly require staff to identify that a guest reply is needed.',
      trigger: 'An unresolved enquiry has an existing requires-reply flag.',
      futureAction: 'A future approved communication integration could prepare a staff review queue or draft for human approval.',
      integrationRequirement: 'Approved communications service such as email or SMS, plus property-defined templates.',
      approvalRequirement: 'Communication approval and human review before any future message is sent.',
      limitations: 'V0.9 does not compose, send, queue or draft a live guest message.',
      supportingRecords: replyEnquiries.map(enquiryRecord),
    }),
    recommendation({
      id: 'AUTO-REC-MANAGER-REVIEW',
      title: 'Manager-review enquiry routing',
      category: 'Manager review',
      readiness: 'Candidate',
      sourceModule: 'Enquiries',
      problem: 'Manager-review enquiries can be spread across several enquiry categories and statuses.',
      trigger: 'An unresolved enquiry has an existing manager-review flag.',
      futureAction: 'A future approved internal workflow could group these records for a manager review queue.',
      integrationRequirement: 'No live integration is required for detection; future notification routing would require an approved internal service.',
      approvalRequirement: 'Property manager approval of routing rules and review ownership.',
      limitations: 'The recommendation does not assign, escalate, notify or resolve the enquiry.',
      supportingRecords: managerReviews.map(enquiryRecord),
    }),
    recommendation({
      id: 'AUTO-REC-HIGH-URGENCY',
      title: 'High-urgency task review queue',
      category: 'Operational workload',
      readiness: 'Candidate',
      sourceModule: 'Tasks',
      problem: 'High-urgency work is derived from operational tasks, attention items and enquiries but requires manual prioritisation.',
      trigger: 'A derived task is actionable and has high urgency.',
      futureAction: 'A future approved internal workflow could present a prioritised review queue without changing ownership or status.',
      integrationRequirement: 'No live integration is required to identify current high-urgency tasks.',
      approvalRequirement: 'Operations manager approval of prioritisation and notification rules.',
      limitations: 'The recommendation cannot complete, assign, reprioritise or update any task.',
      supportingRecords: highUrgencyTasks.map(taskRecord),
    }),
    recommendation({
      id: 'AUTO-REC-SPECIAL-REQUIREMENTS',
      title: 'Special-requirement arrival preparation',
      category: 'Arrival preparation',
      readiness: 'Needs approval',
      sourceModule: 'Today',
      problem: 'Special arrival requirements need coordinated checks before the guest arrives.',
      trigger: 'Today contains an open special-requirements attention item linked to a booking.',
      futureAction: 'A future approved internal workflow could assemble the relevant checks for reception and operations review.',
      integrationRequirement: 'No live integration is required for planning; future cross-team notifications would require an approved internal service.',
      approvalRequirement: 'Property manager and accessibility/process owner approval.',
      limitations: 'HBA does not make accessibility promises, change a booking or send guest communications.',
      supportingRecords: specialRequirements.map(attentionRecord),
    }),
  ];

  return candidates.filter((item) => item.supportingCount > 0);
}

function categoriesFor(recommendations) {
  return Object.entries(recommendations.reduce((counts, item) => {
    counts[item.category] = (counts[item.category] || 0) + 1;
    return counts;
  }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** @param {PropertyContext | null | undefined} context */
export function resolveAutomationsContext(context) {
  const resolved = resolveTodayContext(context);
  if (resolved.state === 'limited') {
    return {
      state: 'limited',
      reason: 'rms_limited',
      property: resolved.property,
      message: 'No operational automation recommendations are available for this demonstration property. V0.9 does not reuse another property’s evidence or invent RMS opportunities.',
    };
  }
  if (resolved.state !== 'ok') {
    return {
      state: 'error',
      reason: resolved.reason,
      property: resolved.property || null,
      message: (resolved.message || 'The selected property context is invalid. No automation recommendations are shown.').replace('operational data', 'automation data'),
    };
  }
  return { state: 'ok', reason: null, property: resolved.property, message: '' };
}

/** @param {PropertyContext} context */
export function getAutomationsForProperty(context) {
  const resolved = resolveAutomationsContext(context);
  const base = {
    state: resolved.state,
    reason: resolved.reason,
    message: resolved.message,
    property: resolved.property || null,
  };
  if (resolved.state !== 'ok') {
    return { ...base, operationalDate: null, recommendations: [], summary: null, sources: [] };
  }

  const scope = {
    organisationId: resolved.property.organisationId,
    propertyId: resolved.property.id,
    pmsProvider: resolved.property.pmsProvider,
  };
  const today = getTodayDataForProperty(scope);
  const enquiries = getEnquiriesForProperty(scope);
  const tasks = getTasksForProperty(scope);
  const reports = getReportsForProperty(scope);
  if ([today.state, enquiries.state, tasks.state, reports.state].some((state) => state !== 'ok')) {
    return {
      ...base,
      state: 'error',
      reason: 'source_unavailable',
      message: 'An existing property-scoped operational source is unavailable. No partial automation plan is shown.',
      operationalDate: today.operationalDate,
      recommendations: [],
      summary: null,
      sources: [],
    };
  }

  const recommendations = deriveRecommendations(today, enquiries, tasks);
  return {
    ...base,
    operationalDate: today.operationalDate,
    recommendations,
    summary: {
      recommendationCount: recommendations.length,
      supportingRecordCount: recommendations.reduce((total, item) => total + item.supportingCount, 0),
      candidateCount: recommendations.filter((item) => item.readiness === 'Candidate').length,
      integrationCount: recommendations.filter((item) => item.readiness === 'Needs integration').length,
      approvalCount: recommendations.filter((item) => item.readiness === 'Needs approval').length,
      categories: categoriesFor(recommendations),
    },
    sources: ['Today', 'Enquiries', 'Tasks', 'Reports'],
  };
}
