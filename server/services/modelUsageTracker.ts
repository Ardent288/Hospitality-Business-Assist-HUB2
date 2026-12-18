import fs from 'node:fs';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';

export type ModelQuotaTier = 'free' | 'paid_tier_1';

export interface ModelQuotaLimits {
  rpm: number;
  tpm: number;
  rpd: number;
  requiresPaidKey?: boolean;
}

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

interface MinuteUsageEvent {
  timestampMs: number;
  modelId: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

interface DailyModelLedger {
  requests: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  errors429: number;
}

interface RateLimitCooldown {
  untilMs: number;
  scope: 'minute' | 'day';
  message: string;
}

interface PersistedUsageLedger {
  quotaTier: ModelQuotaTier;
  pacificDateKey: string;
  dailyByModel: Record<string, DailyModelLedger>;
  rateLimitedByModel: Record<string, RateLimitCooldown>;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEDGER_FILE = path.join(DATA_DIR, 'model-usage-ledger.json');
const MINUTE_WINDOW_MS = 60_000;

const KNOWN_MODELS: Array<{ modelId: string; label: string; requiresPaidKey?: boolean }> = [
  { modelId: 'gemini-4-hydrogen', label: 'Everyday Ops (Hydrogen)' },
  { modelId: 'gemini-3.1-flash-lite', label: 'Quick Ops (Flash Lite)' },
  { modelId: 'gemini-4-neon', label: 'Ops Analyst (Neon)', requiresPaidKey: true },
  { modelId: 'gemini-4-carbon', label: 'Deep Strategist (Carbon)', requiresPaidKey: true },
  { modelId: 'deep-research-preview-04-2026', label: 'Deep Research Agent', requiresPaidKey: true },
  { modelId: 'deep-research-max-preview-04-2026', label: 'Deep Research Max', requiresPaidKey: true },
  { modelId: 'gemini-3.8-flash-lite-tts', label: 'Voice Speech (TTS)' },
  { modelId: 'gemini-3.8-live', label: 'Live Voice Session' },
];

const TIER_LIMITS: Record<ModelQuotaTier, Record<string, ModelQuotaLimits>> = {
  free: {
    'gemini-4-hydrogen': { rpm: 15, tpm: 250_000, rpd: 500 },
    'gemini-3.1-flash-lite': { rpm: 30, tpm: 250_000, rpd: 1_500 },
    'gemini-4-neon': { rpm: 5, tpm: 250_000, rpd: 50, requiresPaidKey: true },
    'gemini-4-carbon': { rpm: 5, tpm: 250_000, rpd: 50, requiresPaidKey: true },
    'deep-research-preview-04-2026': { rpm: 5, tpm: 250_000, rpd: 25, requiresPaidKey: true },
    'deep-research-max-preview-04-2026': { rpm: 3, tpm: 250_000, rpd: 15, requiresPaidKey: true },
    'gemini-3.8-flash-lite-tts': { rpm: 15, tpm: 250_000, rpd: 500 },
    'gemini-3.8-live': { rpm: 10, tpm: 250_000, rpd: 250 },
  },
  paid_tier_1: {
    'gemini-4-hydrogen': { rpm: 1_000, tpm: 1_000_000, rpd: 10_000 },
    'gemini-3.1-flash-lite': { rpm: 2_000, tpm: 4_000_000, rpd: 20_000 },
    'gemini-4-neon': { rpm: 150, tpm: 1_000_000, rpd: 2_000, requiresPaidKey: true },
    'gemini-4-carbon': { rpm: 100, tpm: 1_000_000, rpd: 1_000, requiresPaidKey: true },
    'deep-research-preview-04-2026': { rpm: 30, tpm: 1_000_000, rpd: 500, requiresPaidKey: true },
    'deep-research-max-preview-04-2026': { rpm: 15, tpm: 1_000_000, rpd: 250, requiresPaidKey: true },
    'gemini-3.8-flash-lite-tts': { rpm: 500, tpm: 1_000_000, rpd: 10_000 },
    'gemini-3.8-live': { rpm: 100, tpm: 1_000_000, rpd: 2_000 },
  },
};

function getPacificDateParts(ms: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));

    const getNum = (type: string) =>
      Number.parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10) || 0;

    const year = getNum('year');
    const month = getNum('month');
    const day = getNum('day');
    const rawHour = getNum('hour');
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = getNum('minute');
    const second = getNum('second');

    if (year > 2000 && month >= 1 && day >= 1) {
      const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { year, month, day, hour, minute, second, dateKey };
    }
  } catch {
    // Fallback to UTC-8 approximation if Intl tz database is unavailable
  }

  const approxPt = new Date(ms - 8 * 3600_000);
  const year = approxPt.getUTCFullYear();
  const month = approxPt.getUTCMonth() + 1;
  const day = approxPt.getUTCDate();
  return {
    year,
    month,
    day,
    hour: approxPt.getUTCHours(),
    minute: approxPt.getUTCMinutes(),
    second: approxPt.getUTCSeconds(),
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/**
 * Gemini API daily quotas (RPD) reset at Midnight Pacific Time (America/Los_Angeles).
 * Computes the exact UTC epoch timestamp of the next 00:00:00 PT, handling PST/PDT transitions.
 */
export function getNextPacificMidnightMs(nowMs = Date.now()): number {
  const cur = getPacificDateParts(nowMs);
  const secondsSinceMidnight = cur.hour * 3600 + cur.minute * 60 + cur.second;
  const approxRemainingMs = (86_400 - secondsSinceMidnight) * 1000 - (nowMs % 1000);
  let candidateMs = nowMs + Math.max(1_000, approxRemainingMs);

  // Refine +/- up to 2 hours in case a DST boundary occurs tonight in America/Los_Angeles
  for (let step = 0; step < 4; step++) {
    const check = getPacificDateParts(candidateMs);
    if (check.dateKey === cur.dateKey) {
      // Still today in PT (e.g. fall-back gained an hour) -> advance to next midnight
      const secsLeft = (24 - check.hour) * 3600 - check.minute * 60 - check.second;
      candidateMs += Math.max(1_000, secsLeft * 1000);
    } else if (check.hour > 0 || check.minute > 0 || check.second > 1) {
      // Overshot midnight (e.g. spring-forward lost an hour) -> step back to 00:00:00
      const overshootSecs = check.hour * 3600 + check.minute * 60 + check.second;
      if (overshootSecs < 7_200) {
        candidateMs -= overshootSecs * 1000;
      }
      break;
    } else {
      break;
    }
  }

  return candidateMs;
}

const minuteEvents: MinuteUsageEvent[] = [];

function loadInitialLedger(): PersistedUsageLedger {
  const todayKey = getPacificDateParts(Date.now()).dateKey;
  try {
    if (fs.existsSync(LEDGER_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8')) as Partial<PersistedUsageLedger>;
      const tier: ModelQuotaTier = parsed.quotaTier === 'paid_tier_1' ? 'paid_tier_1' : 'free';
      if (parsed.pacificDateKey === todayKey && parsed.dailyByModel) {
        return {
          quotaTier: tier,
          pacificDateKey: todayKey,
          dailyByModel: parsed.dailyByModel,
          rateLimitedByModel: parsed.rateLimitedByModel ?? {},
          updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        };
      }
      return {
        quotaTier: tier,
        pacificDateKey: todayKey,
        dailyByModel: {},
        rateLimitedByModel: {},
        updatedAt: new Date().toISOString(),
      };
    }
  } catch {
    // Ignore corrupted ledger file
  }
  return {
    quotaTier: 'free',
    pacificDateKey: todayKey,
    dailyByModel: {},
    rateLimitedByModel: {},
    updatedAt: new Date().toISOString(),
  };
}

let ledger: PersistedUsageLedger = loadInitialLedger();

function persistLedger(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    ledger.updatedAt = new Date().toISOString();
    fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, null, 2), 'utf8');
  } catch {
    // Non-fatal if disk is read-only
  }
}

function ensureCurrentDayRollover(nowMs: number): string {
  const currentKey = getPacificDateParts(nowMs).dateKey;
  if (ledger.pacificDateKey !== currentKey) {
    ledger.pacificDateKey = currentKey;
    ledger.dailyByModel = {};
    for (const [m, cd] of Object.entries(ledger.rateLimitedByModel)) {
      if (cd.untilMs <= nowMs) {
        delete ledger.rateLimitedByModel[m];
      }
    }
    persistLedger();
  }
  return currentKey;
}

function pruneMinuteWindow(nowMs: number): void {
  const cutoff = nowMs - MINUTE_WINDOW_MS;
  while (minuteEvents.length > 0 && minuteEvents[0].timestampMs <= cutoff) {
    minuteEvents.shift();
  }
}

function normalizeModelId(rawModel: unknown): string {
  if (typeof rawModel !== 'string' || !rawModel.trim()) {
    return 'gemini-4-hydrogen';
  }
  return rawModel.trim().replace(/^models\//, '');
}

function getLimitsForModel(modelId: string, tier: ModelQuotaTier): ModelQuotaLimits {
  const table = TIER_LIMITS[tier];
  if (table[modelId]) return table[modelId];
  return tier === 'paid_tier_1'
    ? { rpm: 500, tpm: 1_000_000, rpd: 5_000 }
    : { rpm: 15, tpm: 250_000, rpd: 500 };
}

function ensureDailyEntry(modelId: string): DailyModelLedger {
  if (!ledger.dailyByModel[modelId]) {
    ledger.dailyByModel[modelId] = {
      requests: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      errors429: 0,
    };
  }
  return ledger.dailyByModel[modelId];
}

function extractUsageTokens(responseObj: unknown): {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  if (!responseObj || typeof responseObj !== 'object') {
    return { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  }
  const usage = (responseObj as { usageMetadata?: Record<string, unknown> }).usageMetadata;
  if (!usage || typeof usage !== 'object') {
    return { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  }
  const promptTokens = Number(usage.promptTokenCount ?? 0) || 0;
  const candTokens = Number(usage.candidatesTokenCount ?? 0) || 0;
  const thoughtTokens = Number(usage.thoughtsTokenCount ?? 0) || 0;
  const outputTokens = candTokens + thoughtTokens;
  const totalTokens = Number(usage.totalTokenCount ?? 0) || promptTokens + outputTokens;
  return { promptTokens, outputTokens, totalTokens };
}

export function recordGeminiRequestStart(rawModelId: unknown): MinuteUsageEvent {
  const nowMs = Date.now();
  ensureCurrentDayRollover(nowMs);
  pruneMinuteWindow(nowMs);

  const modelId = normalizeModelId(rawModelId);
  const event: MinuteUsageEvent = {
    timestampMs: nowMs,
    modelId,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
  minuteEvents.push(event);

  const daily = ensureDailyEntry(modelId);
  daily.requests += 1;
  persistLedger();
  return event;
}

export function recordGeminiRequestTokens(
  event: MinuteUsageEvent,
  tokens: { promptTokens: number; outputTokens: number; totalTokens: number }
): void {
  if (tokens.totalTokens <= 0 && tokens.promptTokens <= 0 && tokens.outputTokens <= 0) {
    return;
  }
  ensureCurrentDayRollover(Date.now());
  event.promptTokens = tokens.promptTokens;
  event.outputTokens = tokens.outputTokens;
  event.totalTokens = tokens.totalTokens || tokens.promptTokens + tokens.outputTokens;

  const daily = ensureDailyEntry(event.modelId);
  daily.promptTokens += event.promptTokens;
  daily.outputTokens += event.outputTokens;
  daily.totalTokens += event.totalTokens;

  // Clear expired minute cooldown if a call just succeeded
  const cd = ledger.rateLimitedByModel[event.modelId];
  if (cd && cd.untilMs <= Date.now()) {
    delete ledger.rateLimitedByModel[event.modelId];
  }
  persistLedger();
}

export function recordGeminiError(rawModelId: unknown, err: unknown): void {
  const nowMs = Date.now();
  ensureCurrentDayRollover(nowMs);
  const modelId = normalizeModelId(rawModelId);
  const rawMsg = err instanceof Error ? err.message : String(err ?? '');

  if (!/429|RESOURCE_EXHAUSTED|quota|rateLimit|Too Many Requests/i.test(rawMsg)) {
    return;
  }

  const daily = ensureDailyEntry(modelId);
  daily.errors429 += 1;

  const isDailyExhausted = /per\s*day|PerDay|Daily|GenerateRequestsPerDay/i.test(rawMsg);
  const retrySecMatch =
    rawMsg.match(/retry\s+in\s+([0-9]+(?:\.[0-9]+)?)\s*s/i) ??
    rawMsg.match(/"retryDelay"\s*:\s*"([0-9]+(?:\.[0-9]+)?)s"/i);

  let untilMs: number;
  if (isDailyExhausted) {
    untilMs = getNextPacificMidnightMs(nowMs);
  } else if (retrySecMatch?.[1]) {
    const secs = Math.min(Math.max(Number.parseFloat(retrySecMatch[1]), 5), 3_600);
    untilMs = nowMs + Math.ceil(secs * 1000);
  } else {
    untilMs = nowMs + MINUTE_WINDOW_MS;
  }

  ledger.rateLimitedByModel[modelId] = {
    untilMs,
    scope: isDailyExhausted ? 'day' : 'minute',
    message: isDailyExhausted
      ? 'Daily model request quota reached — resets at Midnight Pacific Time.'
      : 'Per-minute model rate limit reached — cooling down before reset.',
  };
  persistLedger();
}

export function setModelQuotaTier(tier: ModelQuotaTier): ModelQuotaTier {
  ledger.quotaTier = tier === 'paid_tier_1' ? 'paid_tier_1' : 'free';
  persistLedger();
  return ledger.quotaTier;
}

export function getModelUsageSnapshot(params?: {
  configured?: boolean;
  primaryModelId?: string;
}): ModelUsageSnapshot {
  const nowMs = Date.now();
  const pacificDateKey = ensureCurrentDayRollover(nowMs);
  pruneMinuteWindow(nowMs);
  const dailyResetsAtMs = getNextPacificMidnightMs(nowMs);

  const modelIdsSet = new Set<string>(KNOWN_MODELS.map((m) => m.modelId));
  for (const key of Object.keys(ledger.dailyByModel)) modelIdsSet.add(key);
  for (const ev of minuteEvents) modelIdsSet.add(ev.modelId);

  const models: ModelUsageEntrySnapshot[] = [];

  for (const modelId of modelIdsSet) {
    const knownMeta = KNOWN_MODELS.find((k) => k.modelId === modelId);
    const limits = getLimitsForModel(modelId, ledger.quotaTier);
    const modelMinuteEvents = minuteEvents.filter((e) => e.modelId === modelId);
    const requestsLastMinute = modelMinuteEvents.length;
    const tokensLastMinute = modelMinuteEvents.reduce((acc, e) => acc + e.totalTokens, 0);

    const daily = ledger.dailyByModel[modelId] ?? {
      requests: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      errors429: 0,
    };

    const cooldown = ledger.rateLimitedByModel[modelId];
    const isRateLimited = Boolean(cooldown && cooldown.untilMs > nowMs);
    if (cooldown && cooldown.untilMs <= nowMs) {
      delete ledger.rateLimitedByModel[modelId];
    }

    const requestsRemainingMinute = isRateLimited
      ? 0
      : Math.max(0, limits.rpm - requestsLastMinute);
    const tokensRemainingMinute = isRateLimited
      ? 0
      : Math.max(0, limits.tpm - tokensLastMinute);
    const requestsRemainingToday =
      isRateLimited && cooldown?.scope === 'day'
        ? 0
        : Math.max(0, limits.rpd - daily.requests);

    const rpmRemPct = Math.max(0, Math.min(100, ((limits.rpm - requestsLastMinute) / limits.rpm) * 100));
    const tpmRemPct = Math.max(0, Math.min(100, ((limits.tpm - tokensLastMinute) / limits.tpm) * 100));
    const rpdRemPct = Math.max(0, Math.min(100, ((limits.rpd - daily.requests) / limits.rpd) * 100));

    const minuteRemainingPercent = isRateLimited ? 0 : Math.round(Math.min(rpmRemPct, tpmRemPct));
    const dailyRemainingPercent =
      isRateLimited && cooldown?.scope === 'day' ? 0 : Math.round(rpdRemPct);

    let effectiveRemainingPercent = Math.min(minuteRemainingPercent, dailyRemainingPercent);
    let limitingFactor: ModelUsageEntrySnapshot['limitingFactor'] = 'rpd';
    if (isRateLimited) {
      effectiveRemainingPercent = 0;
      limitingFactor = 'rate_limit_cooldown';
    } else if (rpmRemPct <= tpmRemPct && rpmRemPct <= rpdRemPct) {
      limitingFactor = 'rpm';
    } else if (tpmRemPct <= rpmRemPct && tpmRemPct <= rpdRemPct) {
      limitingFactor = 'tpm';
    } else {
      limitingFactor = 'rpd';
    }

    const oldestMinuteMs =
      modelMinuteEvents.length > 0 ? modelMinuteEvents[0].timestampMs : null;
    const newestMinuteMs =
      modelMinuteEvents.length > 0
        ? modelMinuteEvents[modelMinuteEvents.length - 1].timestampMs
        : null;

    models.push({
      modelId,
      label: knownMeta?.label ?? modelId,
      rpmLimit: limits.rpm,
      tpmLimit: limits.tpm,
      rpdLimit: limits.rpd,
      requiresPaidKey: Boolean(knownMeta?.requiresPaidKey || limits.requiresPaidKey),
      requestsLastMinute,
      requestsRemainingMinute,
      tokensLastMinute,
      tokensRemainingMinute,
      requestsToday: daily.requests,
      requestsRemainingToday,
      tokensToday: daily.totalTokens,
      errors429Today: daily.errors429,
      minuteRemainingPercent,
      dailyRemainingPercent,
      effectiveRemainingPercent,
      limitingFactor,
      isRateLimited,
      rateLimitedUntilMs: isRateLimited && cooldown ? cooldown.untilMs : null,
      lastQuotaError: isRateLimited && cooldown ? cooldown.message : null,
      nextMinuteSlotFreesAtMs: oldestMinuteMs ? oldestMinuteMs + MINUTE_WINDOW_MS : null,
      minuteWindowResetsAtMs:
        isRateLimited && cooldown && cooldown.scope === 'minute'
          ? cooldown.untilMs
          : newestMinuteMs
          ? newestMinuteMs + MINUTE_WINDOW_MS
          : null,
      dailyResetsAtMs,
    });
  }

  const totalRequestsLastMin = minuteEvents.length;
  const totalTokensLastMin = minuteEvents.reduce((acc, e) => acc + e.totalTokens, 0);
  const totalRequestsToday = Object.values(ledger.dailyByModel).reduce(
    (acc, d) => acc + d.requests,
    0
  );
  const totalTokensToday = Object.values(ledger.dailyByModel).reduce(
    (acc, d) => acc + d.totalTokens,
    0
  );

  const globalOldestMs = minuteEvents.length > 0 ? minuteEvents[0].timestampMs : null;
  const globalNewestMs =
    minuteEvents.length > 0 ? minuteEvents[minuteEvents.length - 1].timestampMs : null;

  return {
    serverTimeMs: nowMs,
    configured: params?.configured ?? true,
    quotaTier: ledger.quotaTier,
    pacificDateKey,
    dailyResetsAtMs,
    dailyResetsAtIso: new Date(dailyResetsAtMs).toISOString(),
    primaryModelId: params?.primaryModelId ?? 'gemini-4-hydrogen',
    totals: {
      requestsLastMinute: totalRequestsLastMin,
      tokensLastMinute: totalTokensLastMin,
      requestsToday: totalRequestsToday,
      tokensToday: totalTokensToday,
      minuteWindowResetsAtMs: globalNewestMs ? globalNewestMs + MINUTE_WINDOW_MS : null,
      nextMinuteSlotFreesAtMs: globalOldestMs ? globalOldestMs + MINUTE_WINDOW_MS : null,
    },
    models,
  };
}

/**
 * Transparently instruments a GoogleGenAI SDK instance so every model, stream,
 * embedding, interaction, or Live session call updates real usage & reset timers.
 */
export function instrumentGeminiClient(rawClient: GoogleGenAI): GoogleGenAI {
  const modelsTarget = rawClient.models;
  const instrumentedModels = new Proxy(modelsTarget, {
    get(target, prop, receiver) {
      const orig = Reflect.get(target, prop, receiver);
      if (typeof orig !== 'function') return orig;

      if (prop === 'generateContent') {
        return async (params: Record<string, unknown>) => {
          const modelId = params?.model ?? 'gemini-4-hydrogen';
          const ev = recordGeminiRequestStart(modelId);
          try {
            const res = await orig.call(target, params);
            recordGeminiRequestTokens(ev, extractUsageTokens(res));
            return res;
          } catch (err) {
            recordGeminiError(modelId, err);
            throw err;
          }
        };
      }

      if (prop === 'generateContentStream') {
        return async (params: Record<string, unknown>) => {
          const modelId = params?.model ?? 'gemini-4-hydrogen';
          const ev = recordGeminiRequestStart(modelId);
          try {
            const rawStream = (await orig.call(target, params)) as AsyncIterable<unknown>;
            return (async function* () {
              let latestTokens = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
              try {
                for await (const chunk of rawStream) {
                  const extracted = extractUsageTokens(chunk);
                  if (extracted.totalTokens > 0 || extracted.promptTokens > 0) {
                    latestTokens = extracted;
                  }
                  yield chunk;
                }
                recordGeminiRequestTokens(ev, latestTokens);
              } catch (streamErr) {
                recordGeminiError(modelId, streamErr);
                throw streamErr;
              }
            })();
          } catch (err) {
            recordGeminiError(modelId, err);
            throw err;
          }
        };
      }

      if (prop === 'embedContent') {
        return async (params: Record<string, unknown>) => {
          const modelId = params?.model ?? 'gemini-embedding-2';
          recordGeminiRequestStart(modelId);
          try {
            return await orig.call(target, params);
          } catch (err) {
            recordGeminiError(modelId, err);
            throw err;
          }
        };
      }

      return orig.bind(target);
    },
  });

  const rawInteractions = (rawClient as unknown as { interactions?: Record<string, unknown> })
    .interactions;
  const instrumentedInteractions =
    rawInteractions && typeof rawInteractions === 'object'
      ? new Proxy(rawInteractions, {
          get(target, prop, receiver) {
            const orig = Reflect.get(target, prop, receiver);
            if (typeof orig !== 'function') return orig;
            if (prop === 'create') {
              return async (params: Record<string, unknown>) => {
                const agentOrModel =
                  params?.agent ?? params?.model ?? 'deep-research-preview-04-2026';
                recordGeminiRequestStart(agentOrModel);
                try {
                  return await orig.call(target, params);
                } catch (err) {
                  recordGeminiError(agentOrModel, err);
                  throw err;
                }
              };
            }
            return orig.bind(target);
          },
        })
      : rawInteractions;

  const rawLive = rawClient.live;
  const instrumentedLive =
    rawLive && typeof rawLive === 'object'
      ? new Proxy(rawLive, {
          get(target, prop, receiver) {
            const orig = Reflect.get(target, prop, receiver);
            if (typeof orig !== 'function') return orig;
            if (prop === 'connect') {
              return async (params: Record<string, unknown>) => {
                const modelId = params?.model ?? 'gemini-3.8-live';
                recordGeminiRequestStart(modelId);
                try {
                  return await orig.call(target, params);
                } catch (err) {
                  recordGeminiError(modelId, err);
                  throw err;
                }
              };
            }
            return orig.bind(target);
          },
        })
      : rawLive;

  return new Proxy(rawClient, {
    get(target, prop, receiver) {
      if (prop === 'models') return instrumentedModels;
      if (prop === 'interactions' && instrumentedInteractions) return instrumentedInteractions;
      if (prop === 'live' && instrumentedLive) return instrumentedLive;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}
