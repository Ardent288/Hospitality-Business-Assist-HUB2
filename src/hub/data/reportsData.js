/**
 * HBA V0.7 Operational Reports - property-scoped management snapshot.
 *
 * Reports are derived from the existing Today, Guests, Enquiries and Tasks
 * selectors. No raw synthetic dataset is imported and no source records are
 * duplicated here.
 *
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 */

import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { getGuestsForProperty } from './guestData.js';
import { getEnquiriesForProperty } from './enquiryData.js';
import { getTasksForProperty } from './tasksData.js';

function countBy(items, key) {
  return Object.entries(items.reduce((counts, item) => {
    const label = item[key] || 'Other';
    counts[label] = (counts[label] || 0) + 1;
    return counts;
  }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function reportMetrics(today, guests, enquiries, tasks) {
  const openEnquiries = enquiries.enquiries.filter((item) => item.status !== 'Resolved');
  const readyArrivals = today.arrivals.filter((item) => item.siteReady).length;
  const arrivalsWithBalance = today.arrivals.filter((item) => item.hasBalance).length;
  const stillInSite = today.departures.filter((item) => item.bookingStatus === 'Departing').length;

  return {
    operations: {
      arrivals: today.arrivals.length,
      departures: today.departures.length,
      inHouse: today.inHouse.length,
      occupancyPercentage: today.summary.occupancyPercentage,
      occupiedSites: today.summary.occupiedSites,
      totalSites: today.summary.totalAvailableSites,
      readyArrivals,
      arrivalsNotReady: today.arrivals.length - readyArrivals,
      outstandingBalances: today.summary.outstandingBalanceCount,
      arrivalBalances: arrivalsWithBalance,
      departuresStillInSite: stillInSite,
      attentionItems: today.attentionItems.length,
    },
    guests: {
      total: guests.guests.length,
      arriving: guests.guests.filter((item) => item.stayStatus === 'arriving').length,
      inHouse: guests.summary.inHouseCount,
      departing: guests.guests.filter((item) => item.stayStatus === 'departing').length,
      repeat: guests.guests.filter((item) => item.repeatGuest).length,
      firstStay: guests.guests.filter((item) => !item.repeatGuest).length,
      requiringAttention: guests.summary.attentionGuestCount,
      withOpenEnquiries: guests.summary.openEnquiryGuestCount,
    },
    enquiries: {
      total: enquiries.enquiries.length,
      open: openEnquiries.length,
      resolved: enquiries.summary.resolvedCount,
      requiresReply: enquiries.summary.requiresReplyCount,
      escalated: enquiries.summary.escalatedCount,
      managerReview: enquiries.summary.managerReviewCount,
      awaitingStaff: enquiries.summary.awaitingStaffCount,
      byCategory: countBy(enquiries.enquiries, 'category'),
    },
    tasks: {
      total: tasks.tasks.length,
      actionable: tasks.summary.actionableCount,
      completed: tasks.summary.completedCount,
      highUrgency: tasks.summary.highUrgencyCount,
      enquiryFollowUps: tasks.summary.enquiryCount,
      operational: tasks.summary.operationalCount,
      attention: tasks.summary.attentionCount,
    },
    attention: today.attentionItems.map((item) => ({
      id: item.id,
      title: item.title,
      type: item.type,
      severity: item.severity,
      linkedBookingReference: item.linkedBookingId,
      status: item.status,
    })),
  };
}

/** @param {PropertyContext | null | undefined} context */
export function resolveReportsContext(context) {
  const resolved = resolveTodayContext(context);
  if (resolved.state === 'limited') {
    return {
      state: 'limited',
      reason: 'rms_limited',
      property: resolved.property,
      message: 'No operational reporting data is available for this demonstration property. V0.7 Reports remains safely empty for RMS and does not reuse NewBook records.',
    };
  }
  if (resolved.state !== 'ok') {
    return {
      state: 'error',
      reason: resolved.reason,
      property: resolved.property || null,
      message: (resolved.message || 'The selected property context is invalid. No report is shown.').replace('operational data', 'report data'),
    };
  }
  return { state: 'ok', reason: null, property: resolved.property, message: '' };
}

/** @param {PropertyContext} context */
export function getReportsForProperty(context) {
  const resolved = resolveReportsContext(context);
  const base = {
    state: resolved.state,
    reason: resolved.reason,
    message: resolved.message,
    property: resolved.property || null,
  };
  if (resolved.state !== 'ok') {
    return { ...base, operationalDate: null, metrics: null, sources: [] };
  }

  const scope = {
    organisationId: resolved.property.organisationId,
    propertyId: resolved.property.id,
    pmsProvider: resolved.property.pmsProvider,
  };
  const today = getTodayDataForProperty(scope);
  const guests = getGuestsForProperty(scope);
  const enquiries = getEnquiriesForProperty(scope);
  const tasks = getTasksForProperty(scope);
  const sourceStates = [today.state, guests.state, enquiries.state, tasks.state];
  if (sourceStates.some((state) => state !== 'ok')) {
    return {
      ...base,
      state: 'error',
      reason: 'source_unavailable',
      message: 'One or more property-scoped operational sources is unavailable. No partial report is shown.',
      operationalDate: today.operationalDate,
      metrics: null,
      sources: [],
    };
  }

  return {
    ...base,
    operationalDate: today.operationalDate,
    metrics: reportMetrics(today, guests, enquiries, tasks),
    sources: ['Today', 'Guests', 'Enquiries', 'Tasks'],
  };
}
