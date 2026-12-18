/** @typedef {import('./parks.js').PMSCapabilities} PMSCapabilities */

// HBA V0.2 demonstration settings only; these do not verify vendor access or subscription entitlements.
const demonstrationReadCapabilities = {
  readBookings: true,
  readArrivals: true,
  readDepartures: true,
  readOccupancy: true,
  readGuests: true,
  readBalances: true,
  sendGuestMessage: false,
  createBooking: false,
  updateBooking: false,
  cancelBooking: false,
  processPayment: false,
  issueRefund: false
};

/** @type {Record<'newbook' | 'rms', PMSCapabilities>} */
export const capabilitiesByProvider = {
  newbook: { ...demonstrationReadCapabilities },
  rms: { ...demonstrationReadCapabilities }
};