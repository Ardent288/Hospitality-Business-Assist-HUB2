import { backendConnection } from '../config/microsoftIdentityConfig.js';

export const HBA_BACKEND_SERVICES = Object.freeze({
  copilot: 'copilot',
  workKnowledge: 'work-knowledge',
  microsoft365: 'microsoft-365',
  newBook: 'newbook',
  rms: 'rms',
  writes: 'future-hba-writes',
});

export function createProtectedBackendRequest({ service, operation, propertyId, payload = null }) {
  return {
    service,
    operation,
    propertyId: propertyId || null,
    payload,
    authentication: 'Provided by a trusted backend session boundary',
    authorization: 'Resolved by the HBA backend for the authenticated caller',
  };
}

export function getBackendBoundaryStatus() {
  return {
    connected: false,
    transport: 'NOT_IMPLEMENTED_IN_V1.2',
    configuredBaseUrl: backendConnection.baseUrl || null,
    status: backendConnection.status,
  };
}
