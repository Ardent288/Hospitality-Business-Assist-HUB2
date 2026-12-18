import type {
  HbaIdentity,
  HbaProperty,
  SystemConnectionState,
} from '../types/hba';

export interface BootstrapResponse {
  properties: HbaProperty[];
  identities: HbaIdentity[];
  categories: string[];
}

export const securityContextService = {
  async fetchBootstrap(): Promise<BootstrapResponse> {
    const res = await fetch('/api/hba/bootstrap');
    if (!res.ok) {
      throw new Error('Unable to load HBA properties and demonstration profiles.');
    }
    return (await res.json()) as BootstrapResponse;
  },

  async fetchSystemStatus(): Promise<SystemConnectionState> {
    const res = await fetch('/api/status');
    if (!res.ok) {
      throw new Error('Unable to verify HBA AI service status.');
    }
    return (await res.json()) as SystemConnectionState;
  },
};
