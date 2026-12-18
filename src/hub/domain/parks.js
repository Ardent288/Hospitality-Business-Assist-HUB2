import { hbaBrand } from '../config/brand.js';

/**
 * @typedef {'newbook' | 'rms' | 'none'} PMSProvider
 * @typedef {'active' | 'inactive' | 'setup'} ParkStatus
 * @typedef {'demonstration' | 'sandbox' | 'production'} ConnectionEnvironment
 * @typedef {'not_configured' | 'disconnected' | 'connected' | 'degraded' | 'error'} ConnectionStatus
 * @typedef {{id: string, organisationId: string, name: string, shortName: string, propertyType: string, pmsProvider: PMSProvider, timezone: string, status: ParkStatus, connectionEnvironment: ConnectionEnvironment, connectionStatus: ConnectionStatus}} Property
 * @typedef {Property} Park
 * @typedef {{readBookings: boolean, readArrivals: boolean, readDepartures: boolean, readOccupancy: boolean, readGuests: boolean, readBalances: boolean, sendGuestMessage: boolean, createBooking: boolean, updateBooking: boolean, cancelBooking: boolean, processPayment: boolean, issueRefund: boolean}} PMSCapabilities
 * @typedef {{organisationId: string, propertyId: string, pmsProvider: PMSProvider}} PropertyContext
 * @typedef {PropertyContext} ParkContext
 */

export const ORGANISATION = {
  id: 'hospitality-business-assist',
  name: hbaBrand.organisationName
};

/** @type {Property[]} */
export const properties = [
  {
    id: 'bridport-seaside',
    organisationId: ORGANISATION.id,
    name: 'Bridport Seaside Caravan Park',
    shortName: 'BSCP',
    propertyType: 'caravan_park',
    pmsProvider: 'newbook',
    timezone: 'Australia/Hobart',
    status: 'active',
    connectionEnvironment: 'demonstration',
    connectionStatus: 'not_configured'
  },
  {
    id: 'demo-rms-park',
    organisationId: ORGANISATION.id,
    name: 'Demo RMS Holiday Park',
    shortName: 'DRHP',
    propertyType: 'holiday_park',
    pmsProvider: 'rms',
    timezone: 'Australia/Hobart',
    status: 'active',
    connectionEnvironment: 'demonstration',
    connectionStatus: 'not_configured',
    isSynthetic: true
  }
];

export const parks = properties;

/** @param {string} provider */
export function getProviderName(provider) {
  return ({ newbook: 'NewBook', rms: 'RMS', none: 'None' })[provider] || 'Unknown';
}

/** @param {string} environment */
export function getEnvironmentName(environment) {
  return ({ demonstration: 'Demonstration', sandbox: 'Sandbox', production: 'Production' })[environment] || 'Unknown';
}

/** @param {string} status */
export function getConnectionStatusName(status) {
  return ({ not_configured: 'Not configured', disconnected: 'Disconnected', connected: 'Connected', degraded: 'Degraded', error: 'Error' })[status] || 'Unknown';
}

/** @param {string} propertyId */
export function getPropertyById(propertyId) {
  return properties.find((property) => property.id === propertyId) || null;
}

/** @param {string} parkId */
export function getParkById(parkId) {
  return getPropertyById(parkId);
}