import { buildAuthHeaders } from './authHeaders';
import { HBA_USAGE_UPDATED_EVENT } from './googleWorkspaceService';

export type ModelQuotaTier = 'free' | 'paid_tier_1';

export interface ModelUsageEntrySnapshot {
  modelId: string;
  label: string;
  rpmLimit: number;
  tpmLimit: number;
  rpdLimit: number;
  requiresPaidKey: boolean;
  requestsLastMinute: number;
  requestsRemainingMinute: number;
  tokensLastMinute: number;
  tokensRemainingMinute: number;
  requestsToday: number;
  requestsRemainingToday: number;
  tokensToday: number;
  errors429Today: number;
  minuteRemainingPercent: number;
  dailyRemainingPercent: number;
  effectiveRemainingPercent: number;
  limitingFactor: 'rate_limit_cooldown' | 'rpm' | 'tpm' | 'rpd';
  isRateLimited: boolean;
  rateLimitedUntilMs: number | null;
  lastQuotaError: string | null;
  nextMinuteSlotFreesAtMs: number | null;
  minuteWindowResetsAtMs: number | null;
  dailyResetsAtMs: number;
}

export interface ModelUsageSnapshot {
  serverTimeMs: number;
  configured: boolean;
  quotaTier: ModelQuotaTier;
  pacificDateKey: string;
  dailyResetsAtMs: number;
  dailyResetsAtIso: string;
  primaryModelId: string;
  totals: {
    requestsLastMinute: number;
    tokensLastMinute: number;
    requestsToday: number;
    tokensToday: number;
    minuteWindowResetsAtMs: number | null;
    nextMinuteSlotFreesAtMs: number | null;
  };
  models: ModelUsageEntrySnapshot[];
}

export function notifyModelUsageUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(HBA_USAGE_UPDATED_EVENT));
  }
}

export const modelUsageService = {
  async fetchUsage(): Promise<ModelUsageSnapshot> {
    const res = await fetch('/api/ai/usage', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Unable to fetch model usage (HTTP ${res.status}).`);
    }
    return (await res.json()) as ModelUsageSnapshot;
  },

  async setQuotaTier(params: {
    userId: string;
    propertyId: string;
    quotaTier: ModelQuotaTier;
  }): Promise<ModelUsageSnapshot> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/usage/tier', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as ModelUsageSnapshot & { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to update quota tier.');
    }
    notifyModelUsageUpdated();
    return data;
  },
};
