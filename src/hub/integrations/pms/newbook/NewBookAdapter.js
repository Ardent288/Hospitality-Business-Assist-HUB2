import { capabilitiesByProvider } from '../../../domain/pmsCapabilities.js';
import { createUnavailableAdapter } from '../PMSAdapter.js';

// Placeholder only: no credentials, HTTP requests, or live NewBook information.
export const newBookAdapter = createUnavailableAdapter('newbook', capabilitiesByProvider.newbook);