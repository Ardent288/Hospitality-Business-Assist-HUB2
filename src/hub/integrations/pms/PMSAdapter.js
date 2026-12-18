/**
 * Provider-neutral, front-end-only PMS adapter contract.
 * Implementations are intentionally unavailable in HBA V0.2 and perform no network requests.
 * @typedef {import('../../domain/parks.js').PropertyContext} PropertyContext
 * @typedef {import('../../domain/pmsCapabilities.js').PMSCapabilities} PMSCapabilities
 * @typedef {{organisationId: string, propertyId: string, pmsProvider: string, date: string}} PropertyDateRequest
 * @typedef {{organisationId: string, propertyId: string, pmsProvider: string, startDate: string, endDate: string}} PropertyDateRangeRequest
 * @typedef {{status: 'not_implemented', message: string}} ConnectionResult
 * @typedef {{id: string, externalReference: string, propertyId: string}} Arrival
 * @typedef {Arrival} Departure
 * @typedef {{occupancy: number}} OccupancySummary
 * @typedef {{externalReference: string, propertyId: string}} Booking
 * @typedef {{id: string, propertyId: string}} GuestSummary
 * @typedef {{id: string, propertyId: string}} BalanceSummary
 * @typedef {object} PMSAdapter
 * @property {'newbook' | 'rms'} provider
 * @property {() => PMSCapabilities} getCapabilities
 * @property {() => Promise<ConnectionResult>} testConnection
 * @property {(request: PropertyDateRequest) => Promise<Arrival[]>} getArrivals
 * @property {(request: PropertyDateRequest) => Promise<Departure[]>} getDepartures
 * @property {(request: PropertyDateRangeRequest) => Promise<OccupancySummary | null>} getOccupancy
 * @property {(context: PropertyContext, externalReference: string) => Promise<Booking | null>} getBooking
 * @property {(context: PropertyContext, query: string) => Promise<GuestSummary[]>} searchGuests
 * @property {(request: PropertyDateRequest) => Promise<BalanceSummary[]>} getOutstandingBalances
 */

/** @param {'newbook' | 'rms'} provider @param {import('../../domain/pmsCapabilities.js').PMSCapabilities} capabilities */
export function createUnavailableAdapter(provider, capabilities) {
  const notImplemented = async () => [];

  return {
    provider,
    getCapabilities: () => ({ ...capabilities }),
    testConnection: async () => ({ status: 'not_implemented', message: 'Demonstration only; no connection is configured.' }),
    getArrivals: notImplemented,
    getDepartures: notImplemented,
    getOccupancy: async () => null,
    getBooking: async () => null,
    searchGuests: notImplemented,
    getOutstandingBalances: notImplemented
  };
}