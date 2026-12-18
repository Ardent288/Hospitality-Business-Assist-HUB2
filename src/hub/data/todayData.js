import { getPropertyById } from '../domain/parks.js';
import { getOperationalDate } from '../domain/dateHelpers.js';
import {
  SYNTHETIC_NEWBOOK_DATASET, syntheticAttentionItems, syntheticBookings, syntheticGuests, syntheticSites, syntheticTasks
} from './newbook/syntheticNewBookData.js';
import {
  mapSyntheticNewBookAttentionToHBAAttention, mapSyntheticNewBookBookingToHBABooking,
  mapSyntheticNewBookSiteToHBASite, mapSyntheticNewBookTaskToHBATask
} from './newbook/newBookTodayMapper.js';

/**
 * Property-scoped Today selectors (SyntheticNewBookDataProvider access point).
 * Every retrieval requires a PropertyContext that matches the registered property and the dataset.
 * @typedef {import('../domain/parks.js').PropertyContext} PropertyContext
 * @typedef {'ok' | 'limited' | 'error'} TodayState
 */

const EMPTY = Object.freeze({ bookings: [], arrivals: [], departures: [], inHouse: [], tasks: [], attentionItems: [], sites: [] });

/** @param {PropertyContext | null | undefined} context */
export function resolveTodayContext(context) {
  if (!context || !context.propertyId) return { state: 'error', reason: 'missing_property', message: 'No property is selected. No operational data is shown.' };
  const property = getPropertyById(context.propertyId);
  if (!property) return { state: 'error', reason: 'unknown_property', message: 'The selected property is not recognised. No operational data is shown.' };
  if (property.organisationId !== context.organisationId || property.pmsProvider !== context.pmsProvider) {
    return { state: 'error', reason: 'context_mismatch', message: 'The property context does not match the registered property. No operational data is shown.' };
  }
  if (property.pmsProvider === 'newbook' && property.id === SYNTHETIC_NEWBOOK_DATASET.propertyId && property.organisationId === SYNTHETIC_NEWBOOK_DATASET.organisationId) {
    return { state: 'ok', reason: null, property };
  }
  if (property.pmsProvider === 'rms') {
    return { state: 'limited', reason: 'rms_limited', property, message: 'RMS Today operations are not part of V0.5. This property is a synthetic property-isolation test and has no operational records.' };
  }
  return { state: 'error', reason: 'unsupported_provider', property, message: 'No synthetic Today dataset exists for this PMS provider and property.' };
}

function buildNewBookModel(property) {
  const scope = { organisationId: property.organisationId, propertyId: property.id, pmsProvider: property.pmsProvider };
  const operationalDate = getOperationalDate(property.timezone);
  const attentionReferences = new Set(syntheticAttentionItems.map((item) => item.linkedBookingReference));
  const lookups = { guests: syntheticGuests, sites: syntheticSites, attentionReferences, operationalDate };

  const bookings = syntheticBookings.map((raw) => mapSyntheticNewBookBookingToHBABooking(raw, scope, lookups));
  const bookingIds = new Set(bookings.map((item) => item.id));
  const arrivals = bookings.filter((item) => item.arrivalDate === operationalDate);
  const departures = bookings.filter((item) => item.departureDate === operationalDate);
  const inHouse = bookings.filter((item) => item.arrivalDate < operationalDate && item.departureDate > operationalDate);
  const sites = syntheticSites.map((site) => mapSyntheticNewBookSiteToHBASite(site, scope));
  const tasks = syntheticTasks.map((raw) => mapSyntheticNewBookTaskToHBATask(raw, scope, bookingIds));
  const attentionItems = syntheticAttentionItems.map((raw) => mapSyntheticNewBookAttentionToHBAAttention(raw, scope));
  const occupiedSites = sites.filter((site) => site.occupancyStatus === 'Occupied').length;
  const todayBookings = [...arrivals, ...departures, ...inHouse];
  const shortStaySitesList = sites.filter((site) => !site.category || !site.category.toLowerCase().includes('annual'));
  const shortStayTotalCount = shortStaySitesList.length > 0 ? shortStaySitesList.length : 135;
  const shortStayBookedCount = todayBookings.filter((b) => !b.accommodationCategory || !b.accommodationCategory.toLowerCase().includes('annual')).length;
  const shortStayOccupancyPercent = shortStayTotalCount > 0 ? Math.round((shortStayBookedCount / shortStayTotalCount) * 100) : 0;

  return {
    operationalDate, bookings, arrivals, departures, inHouse, tasks, attentionItems, sites,
    summary: {
      operationalDate,
      arrivalsCount: arrivals.length,
      departuresCount: departures.length,
      inHouseCount: inHouse.length,
      occupiedSites,
      totalAvailableSites: sites.length,
      occupancyPercentage: sites.length ? Math.round((occupiedSites / sites.length) * 100) : 0,
      shortStayTotalCount,
      shortStayBookedCount,
      shortStayOccupancyPercent,
      outstandingBalanceCount: todayBookings.filter((item) => item.hasBalance).length,
      openTaskCount: tasks.filter((task) => task.status !== 'Complete').length,
      attentionItemCount: attentionItems.filter((item) => item.status === 'Open').length
    }
  };
}

/** @param {PropertyContext} context */
export function getTodayDataForProperty(context) {
  const resolved = resolveTodayContext(context);
  const base = { state: resolved.state, reason: resolved.reason, message: resolved.message || '', property: resolved.property || null };
  if (resolved.state !== 'ok') return { ...base, operationalDate: null, summary: null, ...EMPTY };
  return { ...base, ...buildNewBookModel(resolved.property) };
}

/** Single definition of the Today summary cards, shared by Today and Dashboard. @param {ReturnType<typeof getTodayDataForProperty>} data */
export function getTodaySummaryCards(data) {
  const { summary } = data;
  if (!summary) return [];
  return [
    ['Arrivals', summary.arrivalsCount, `${data.arrivals.filter((b) => b.checkInStatus === 'Checked in').length} checked in`],
    ['Departures', summary.departuresCount, `${data.departures.filter((b) => b.bookingStatus === 'Departing').length} still in site`],
    ['In house', summary.inHouseCount, 'Staying beyond today'],
    ['Occupancy', `${summary.occupancyPercentage}%`, `${summary.occupiedSites} of ${summary.totalAvailableSites} sites occupied`],
    ['Short stay sites', `${summary.shortStayBookedCount} booked`, `${summary.shortStayBookedCount} of ${summary.shortStayTotalCount} short stay sites (${summary.shortStayOccupancyPercent}%)`],
    ['Outstanding balances', summary.outstandingBalanceCount, 'Require staff review'],
    ['Open tasks', summary.openTaskCount, `${summary.attentionItemCount} attention items`]
  ];
}

const pick = (context, key) => getTodayDataForProperty(context)[key];

/** @param {PropertyContext} context */
export const getArrivalsForProperty = (context) => pick(context, 'arrivals');
/** @param {PropertyContext} context */
export const getDeparturesForProperty = (context) => pick(context, 'departures');
/** @param {PropertyContext} context */
export const getInHouseForProperty = (context) => pick(context, 'inHouse');
/** @param {PropertyContext} context */
export const getTasksForProperty = (context) => pick(context, 'tasks');
/** @param {PropertyContext} context */
export const getAttentionItemsForProperty = (context) => pick(context, 'attentionItems');
