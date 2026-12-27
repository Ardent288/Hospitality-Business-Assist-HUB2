import type { HbaIdentity, HbaProperty, OperationalSummary } from '../types/hba';
import { buildAuthHeaders } from './authHeaders';

export interface OperationalContextResult {
  authorized: boolean;
  denialReason: string | null;
  identity: HbaIdentity;
  property: HbaProperty | null;
  operational: OperationalSummary | null;
}

export const hbaContextService = {
  async fetchOperationalContext(
    userId: string,
    propertyId: string
  ): Promise<OperationalContextResult> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/hba/context', {
      method: 'POST',
      headers,
      body: JSON.stringify({ userId, propertyId }),
    });
    const data = (await res.json()) as OperationalContextResult;
    return data;
  },

  async restoreOperationalSnapshot(
    userId: string,
    propertyId: string,
    snapshot: Record<string, unknown>
  ): Promise<{ restored: boolean; reason?: string | null; operational?: OperationalSummary | null }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/briefing/restore-snapshot', {
      method: 'POST',
      headers,
      body: JSON.stringify({ userId, propertyId, snapshot }),
    });
    if (!res.ok) {
      return { restored: false, reason: `http-${res.status}` };
    }
    return (await res.json()) as {
      restored: boolean;
      reason?: string | null;
      operational?: OperationalSummary | null;
    };
  },
};
