import { capabilitiesByProvider } from '../../../domain/pmsCapabilities.js';
import { createUnavailableAdapter } from '../PMSAdapter.js';

// Placeholder only: no credentials, HTTP requests, or live RMS information.
export const rmsAdapter = createUnavailableAdapter('rms', capabilitiesByProvider.rms);