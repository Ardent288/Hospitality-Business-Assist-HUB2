/**
 * HBA V0.6 Tasks & Follow-ups - property-scoped selectors.
 *
 * Builds the Tasks work list from existing HBA information through the task
 * derivation layer in src/data/tasks/taskMapper.js. It never copies guests,
 * bookings, sites or enquiries; it reuses the normalised Today records and the
 * normalised enquiries, and derives operational context from them.
 *
 * Context validation follows the same registry check used by Today, Guests and
 * Enquiries: invalid or unsupported contexts return a safe empty state and never
 * fall back to another property's data.
 *
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 */

import { getTodayDataForProperty, resolveTodayContext } from './todayData.js';
import { getEnquiriesForProperty } from './enquiryData.js';
import { SYNTHETIC_NEWBOOK_DATASET, syntheticGuests } from './newbook/syntheticNewBookData.js';
import { deriveTasksForProperty } from './tasks/taskMapper.js';

/**
 * @param {PropertyContext | null | undefined} context
 * @returns {{state: string, reason: string | null, message: string, property: object | null}}
 */
export function resolveTasksContext(context) {
  const resolved = resolveTodayContext(context);
  const base = { reason: resolved.reason, message: resolved.message || '', property: resolved.property || null };

  if (resolved.state === 'ok') {
    const property = resolved.property;
    const matchesDataset =
      property.organisationId === SYNTHETIC_NEWBOOK_DATASET.organisationId &&
      property.id === SYNTHETIC_NEWBOOK_DATASET.propertyId &&
      property.pmsProvider === SYNTHETIC_NEWBOOK_DATASET.pmsProvider;
    return matchesDataset
      ? { state: 'ok', reason: null, message: '', property }
      : { state: 'error', reason: 'unsupported_provider', message: 'No synthetic task dataset exists for this property.', property };
  }

  if (resolved.state === 'limited') {
    return {
      state: 'limited',
      reason: 'rms_limited',
      property: resolved.property,
      message: 'No operational task records are available for this demonstration property. RMS Tasks are not part of V0.6; this safe empty state supports property-isolation testing.',
    };
  }

  return {
    state: 'error',
    reason: resolved.reason,
    property: resolved.property || null,
    message: (resolved.message || 'The property context is invalid. No task data is shown.').replace('operational data', 'task data'),
  };
}

function summarise(tasks) {
  const actionable = tasks.filter((task) => task.status !== 'Complete').length;
  return {
    totalTasks: tasks.length,
    actionableCount: actionable,
    openCount: tasks.filter((task) => task.status === 'Open').length,
    inProgressCount: tasks.filter((task) => task.status === 'In progress').length,
    enquiryCount: tasks.filter((task) => task.source === 'Enquiry follow-up').length,
    operationalCount: tasks.filter((task) => task.source === 'Operational task').length,
    attentionCount: tasks.filter((task) => task.source === 'Attention item').length,
    highUrgencyCount: tasks.filter((task) => task.status !== 'Complete' && task.urgency === 'high').length,
    completedCount: tasks.length - actionable,
  };
}

/**
 * Single definition of the Tasks summary cards. @param {object} data
 * @returns {Array<[string, number, string]>}
 */
export function getTaskSummaryCards(data) {
  const { summary } = data;
  if (!summary) return [];
  return [
    ['Actionable items', summary.actionableCount, 'Open or in progress'],
    ['Enquiry follow-ups', summary.enquiryCount, 'Guest messages needing staff action'],
    ['Operational & site tasks', summary.operationalCount, 'Maintenance, housekeeping, reception'],
    ['High urgency', summary.highUrgencyCount, 'High priority or severity'],
    ['Completed', summary.completedCount, 'No further action needed'],
  ];
}

function buildTasksModel(property) {
  const scope = { organisationId: property.organisationId, propertyId: property.id, pmsProvider: property.pmsProvider };
  const today = getTodayDataForProperty(scope);
  const enquiryData = getEnquiriesForProperty(scope);
  const tasks = deriveTasksForProperty(
    property,
    today.tasks,
    today.attentionItems,
    enquiryData.enquiries,
    today.bookings,
    syntheticGuests,
    today.sites,
    today.operationalDate
  );
  return { tasks, summary: summarise(tasks), operationalDate: today.operationalDate };
}

/** @param {PropertyContext} context */
export function getTasksForProperty(context) {
  const resolved = resolveTasksContext(context);
  const base = { state: resolved.state, reason: resolved.reason, message: resolved.message, property: resolved.property || null };
  if (resolved.state !== 'ok') return { ...base, tasks: [], summary: null, operationalDate: null };
  return { ...base, ...buildTasksModel(resolved.property) };
}

/**
 * @param {PropertyContext} context
 * @param {string} taskId
 * @returns {{state: string, reason: string | null, message: string, task: object | null, operationalDate: string | null}}
 */
export function getTaskById(context, taskId) {
  const data = getTasksForProperty(context);
  if (data.state !== 'ok') return { state: data.state, reason: data.reason, message: data.message, task: null, operationalDate: null };
  const task = data.tasks.find((item) => item.id === taskId) || null;
  return task
    ? { state: 'ok', reason: null, message: '', task, operationalDate: data.operationalDate }
    : { state: 'error', reason: 'task_not_found', message: 'The selected task is not available for this property.', task: null, operationalDate: data.operationalDate };
}