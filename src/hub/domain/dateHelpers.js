// Single date-control helper for V0.3. Dates are ISO (YYYY-MM-DD) calendar dates in the property timezone.

/** Operational date for a property timezone. Synthetic records are stored as day offsets from this date. */
export function getOperationalDate(timezone = 'Australia/Hobart') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** @param {string} isoDate @param {number} days */
export function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Australian date format, e.g. Mon 16/11/2026. */
export function formatAuDate(isoDate) {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

/** @param {number} cents */
export function formatAud(cents) {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100);
}
