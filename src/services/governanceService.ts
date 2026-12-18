import type { AuditLogEntry } from '../types/hba';
import { buildAuthHeaders } from './authHeaders';

export const governanceService = {
  async listAuditLogs(params: {
    userId: string;
    propertyId: string;
    limit?: number;
  }): Promise<AuditLogEntry[]> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      limit: String(params.limit ?? 60),
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/audit-logs?${search.toString()}`, { headers });
    const data = (await res.json()) as { entries?: AuditLogEntry[]; error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to load governance audit log.');
    }
    return data.entries ?? [];
  },
};
