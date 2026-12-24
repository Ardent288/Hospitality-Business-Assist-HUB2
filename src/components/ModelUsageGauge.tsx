import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, RefreshCw, X } from 'lucide-react';
import { resolveAssistantAgent } from '../config/assistantAgents';
import { useSecurityContext } from '../context/SecurityContextProvider';
import {
  getGmailUsageSnapshot,
  HBA_USAGE_UPDATED_EVENT,
  type GmailUsageSnapshot,
} from '../services/googleWorkspaceService';
import {
  modelUsageService,
  type ModelQuotaTier,
  type ModelUsageEntrySnapshot,
  type ModelUsageSnapshot,
} from '../services/modelUsageService';
import type { AssistantAgentId } from '../types/hba';

interface ModelUsageGaugeProps {
  variant: 'header' | 'sidebar' | 'panel';
  selectedAgentId?: AssistantAgentId;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (n >= 10_000) {
    return `${Math.round(n / 1_000)}k`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1)}k`;
  }
  return n.toLocaleString();
}

function formatMinuteCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDailyCountdown(remainingMs: number, includeSeconds = false): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours <= 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  if (includeSeconds) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function getRemainingBarColor(pct: number, isRateLimited: boolean): {
  barClass: string;
  textClass: string;
  statusLabel: string;
} {
  if (isRateLimited || pct <= 0) {
    return {
      barClass: 'bg-red-600',
      textClass: 'text-red-700 dark:text-red-400',
      statusLabel: 'Cooldown',
    };
  }
  if (pct <= 15) {
    return {
      barClass: 'bg-red-600',
      textClass: 'text-red-700 dark:text-red-400',
      statusLabel: 'Low',
    };
  }
  if (pct <= 35) {
    return {
      barClass: 'bg-amber-600',
      textClass: 'text-amber-700 dark:text-amber-400',
      statusLabel: 'Moderate',
    };
  }
  return {
    barClass: 'bg-emerald-600',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    statusLabel: 'Healthy',
  };
}

function useLiveQuotaMonitor() {
  const [snapshot, setSnapshot] = useState<ModelUsageSnapshot | null>(null);
  const [gmailUsage, setGmailUsage] = useState<GmailUsageSnapshot>(() => getGmailUsageSnapshot());
  const [clockSkewMs, setClockSkewMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [savingTier, setSavingTier] = useState(false);
  const prevMinuteResetPassedRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await modelUsageService.fetchUsage();
      const clientNow = Date.now();
      setClockSkewMs(data.serverTimeMs - clientNow);
      setSnapshot(data);
      setGmailUsage(getGmailUsageSnapshot(clientNow));
      prevMinuteResetPassedRef.current = false;
    } catch {
      setGmailUsage(getGmailUsageSnapshot(Date.now()));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();

    const handleUpdated = () => {
      setGmailUsage(getGmailUsageSnapshot(Date.now()));
      void refresh();
    };
    window.addEventListener(HBA_USAGE_UPDATED_EVENT, handleUpdated);

    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    }, 15_000);

    const tickId = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      setGmailUsage(getGmailUsageSnapshot(t));
    }, 1_000);

    return () => {
      window.removeEventListener(HBA_USAGE_UPDATED_EVENT, handleUpdated);
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [refresh]);

  // Automatically re-fetch once a 60s server window expires so remaining counts return to full
  const alignedServerNowMs = nowMs + clockSkewMs;
  useEffect(() => {
    const minReset = snapshot?.totals.minuteWindowResetsAtMs;
    if (
      minReset &&
      alignedServerNowMs >= minReset &&
      !prevMinuteResetPassedRef.current
    ) {
      prevMinuteResetPassedRef.current = true;
      void refresh();
    }
  }, [alignedServerNowMs, refresh, snapshot?.totals.minuteWindowResetsAtMs]);

  return {
    snapshot,
    gmailUsage,
    nowMs,
    alignedServerNowMs,
    loading,
    savingTier,
    setSavingTier,
    setSnapshot,
    refresh,
  };
}

export const ModelUsageGauge: React.FC<ModelUsageGaugeProps> = ({
  variant,
  selectedAgentId,
}) => {
  const { activeIdentity, activePropertyId, authorized, workspaceConnected } =
    useSecurityContext();
  const {
    snapshot,
    gmailUsage,
    nowMs,
    alignedServerNowMs,
    loading,
    savingTier,
    setSavingTier,
    setSnapshot,
    refresh,
  } = useLiveQuotaMonitor();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [popoverOpen]);

  const targetModelId = useMemo(() => {
    if (selectedAgentId) {
      return resolveAssistantAgent(selectedAgentId).modelId;
    }
    return snapshot?.primaryModelId ?? 'gemini-4-hydrogen';
  }, [selectedAgentId, snapshot?.primaryModelId]);

  const activeModel: ModelUsageEntrySnapshot | null = useMemo(() => {
    if (!snapshot || snapshot.models.length === 0) return null;
    return (
      snapshot.models.find((m) => m.modelId === targetModelId) ??
      snapshot.models.find((m) => m.modelId === 'gemini-4-hydrogen') ??
      snapshot.models[0]
    );
  }, [snapshot, targetModelId]);

  const handleChangeTier = async (nextTier: ModelQuotaTier) => {
    if (!authorized || savingTier || snapshot?.quotaTier === nextTier) return;
    setSavingTier(true);
    try {
      const updated = await modelUsageService.setQuotaTier({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        quotaTier: nextTier,
      });
      setSnapshot(updated);
    } catch {
      // Ignore if unauthorized
    } finally {
      setSavingTier(false);
    }
  };

  const dailyRemainingMs = snapshot
    ? Math.max(0, snapshot.dailyResetsAtMs - alignedServerNowMs)
    : 0;

  const modelMinuteRemainingMs =
    activeModel?.minuteWindowResetsAtMs && activeModel.minuteWindowResetsAtMs > alignedServerNowMs
      ? activeModel.minuteWindowResetsAtMs - alignedServerNowMs
      : 0;

  const modelCooldownRemainingMs =
    activeModel?.rateLimitedUntilMs && activeModel.rateLimitedUntilMs > alignedServerNowMs
      ? activeModel.rateLimitedUntilMs - alignedServerNowMs
      : 0;

  const gmailRemainingMs =
    gmailUsage.resetsAtMs && gmailUsage.resetsAtMs > nowMs
      ? gmailUsage.resetsAtMs - nowMs
      : 0;

  const effectivePct = activeModel?.effectiveRemainingPercent ?? 100;
  const isModelRateLimited = Boolean(activeModel?.isRateLimited && modelCooldownRemainingMs > 0);
  const modelTone = getRemainingBarColor(effectivePct, isModelRateLimited);
  const gmailTone = getRemainingBarColor(gmailUsage.remainingPercent, gmailUsage.isRateLimited);

  const primaryResetShortLabel = isModelRateLimited
    ? `Resets in ${
        modelCooldownRemainingMs > 3_600_000
          ? formatDailyCountdown(modelCooldownRemainingMs)
          : formatMinuteCountdown(modelCooldownRemainingMs)
      }`
    : modelMinuteRemainingMs > 0
    ? `1m resets in ${formatMinuteCountdown(modelMinuteRemainingMs)}`
    : dailyRemainingMs > 0
    ? `Resets in ${formatDailyCountdown(dailyRemainingMs)}`
    : 'Ready';

  const renderDetailedBody = (showCloseButton: boolean) => (
    <div className="space-y-3.5 text-xs text-studio-ink">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-studio-border">
        <div>
          <div className="font-bold text-sm text-studio-ink">
            Model &amp; API Usage Left
          </div>
          <div className="text-[11px] text-studio-ink-muted">
            Live rolling 60s rate window &amp; daily Midnight PT quota reset
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            title="Refresh live usage counters"
            className="h-7 px-2 rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-medium text-studio-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {showCloseButton && (
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              aria-label="Close usage details"
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Quota Tier Selector */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-studio-ink-secondary">
          API Key Quota Tier
        </span>
        <div className="inline-flex items-center gap-1 p-0.5 bg-studio-muted rounded-md">
          <button
            type="button"
            disabled={!authorized || savingTier}
            onClick={() => void handleChangeTier('free')}
            aria-pressed={snapshot?.quotaTier !== 'paid_tier_1'}
            className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              snapshot?.quotaTier !== 'paid_tier_1'
                ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                : 'text-studio-ink-secondary hover:text-studio-ink'
            }`}
          >
            Free Tier
          </button>
          <button
            type="button"
            disabled={!authorized || savingTier}
            onClick={() => void handleChangeTier('paid_tier_1')}
            aria-pressed={snapshot?.quotaTier === 'paid_tier_1'}
            className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              snapshot?.quotaTier === 'paid_tier_1'
                ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                : 'text-studio-ink-secondary hover:text-studio-ink'
            }`}
          >
            Paid Tier 1
          </button>
        </div>
      </div>

      {/* Primary Active AI Model Gauge */}
      {activeModel && (
        <div className="rounded-md border border-studio-border bg-studio-muted/50 p-3 space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-studio-ink truncate">
                {activeModel.label}
              </div>
              <div className="text-[11px] text-studio-ink-muted font-mono truncate">
                {activeModel.modelId}
              </div>
            </div>
            <div className="text-right shrink-0 tabular-nums">
              <span className={`font-mono text-base font-bold ${modelTone.textClass}`}>
                {effectivePct}% left
              </span>
              <div className="text-[10px] text-studio-ink-muted">{modelTone.statusLabel}</div>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label={`${activeModel.label} remaining model usage`}
            aria-valuenow={effectivePct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full rounded bg-studio-border overflow-hidden"
          >
            <svg
              viewBox="0 0 100 8"
              preserveAspectRatio="none"
              className="w-full h-full block"
              aria-hidden="true"
            >
              <rect
                x="0"
                y="0"
                width={Math.max(2, effectivePct)}
                height="8"
                className={
                  modelTone.barClass === 'bg-red-600'
                    ? 'fill-red-500'
                    : modelTone.barClass === 'bg-amber-600'
                    ? 'fill-amber-500'
                    : 'fill-emerald-500'
                }
              />
            </svg>
          </div>

          {activeModel.lastQuotaError && isModelRateLimited && (
            <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
              {activeModel.lastQuotaError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-studio-border tabular-nums text-[11px]">
            <div>
              <div className="text-studio-ink-muted">Per-Minute Window (RPM)</div>
              <div className="font-mono font-semibold text-studio-ink">
                {activeModel.requestsRemainingMinute} / {activeModel.rpmLimit} req left
              </div>
              <div className="text-studio-ink-secondary">
                {modelMinuteRemainingMs > 0
                  ? `Resets in ${formatMinuteCountdown(modelMinuteRemainingMs)}`
                  : 'Full (60s window clear)'}
              </div>
            </div>
            <div>
              <div className="text-studio-ink-muted">Daily Budget (RPD)</div>
              <div className="font-mono font-semibold text-studio-ink">
                {activeModel.requestsRemainingToday.toLocaleString()} /{' '}
                {activeModel.rpdLimit.toLocaleString()} req left
              </div>
              <div className="text-studio-ink-secondary">
                Resets in {formatDailyCountdown(dailyRemainingMs, true)} (Midnight PT)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-studio-border text-[11px] text-studio-ink-secondary tabular-nums">
            <span>
              Tokens this min:{' '}
              <strong className="font-mono text-studio-ink">
                {formatCompactCount(activeModel.tokensLastMinute)}
              </strong>{' '}
              / {formatCompactCount(activeModel.tpmLimit)}
            </span>
            <span>·</span>
            <span>
              Tokens today:{' '}
              <strong className="font-mono text-studio-ink">
                {formatCompactCount(activeModel.tokensToday)}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Gmail Per-Minute Query Unit Gauge */}
      <div className="rounded-md border border-studio-border bg-studio-muted/50 p-3 space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <div className="font-semibold text-studio-ink">
              Gmail Sync Query Budget
            </div>
            <div className="text-[11px] text-studio-ink-muted">
              {workspaceConnected
                ? 'Per-user 60-second query unit limit'
                : 'Connect Gmail & Drive to sync emailed reports'}
            </div>
          </div>
          <div className="text-right shrink-0 tabular-nums">
            <span className={`font-mono text-sm font-bold ${gmailTone.textClass}`}>
              {gmailUsage.remainingPercent}% left
            </span>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label="Gmail per-minute query units remaining"
          aria-valuenow={gmailUsage.remainingPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-full rounded bg-studio-border overflow-hidden"
        >
          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="w-full h-full block"
            aria-hidden="true"
          >
            <rect
              x="0"
              y="0"
              width={Math.max(2, gmailUsage.remainingPercent)}
              height="6"
              className={
                gmailTone.barClass === 'bg-red-600'
                  ? 'fill-red-500'
                  : gmailTone.barClass === 'bg-amber-600'
                  ? 'fill-amber-500'
                  : 'fill-emerald-500'
              }
            />
          </svg>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-secondary tabular-nums">
          <span>
            <strong className="font-mono text-studio-ink">
              {gmailUsage.unitsRemainingMinute.toLocaleString()}
            </strong>{' '}
            / {gmailUsage.unitsLimitPerMinute.toLocaleString()} units left (
            {gmailUsage.requestsLastMinute} calls/min)
          </span>
          <span className="font-mono font-medium text-studio-ink">
            {gmailRemainingMs > 0
              ? `Resets in ${formatMinuteCountdown(gmailRemainingMs)}`
              : 'Full (60s window clear)'}
          </span>
        </div>
      </div>

      {/* All HBA Models Compact Breakdown */}
      {snapshot && snapshot.models.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-studio-ink-muted">
            All HBA Models (Remaining Today &amp; Per-Minute)
          </div>
          <div className="border border-studio-border rounded-md overflow-hidden divide-y divide-studio-border bg-studio-surface">
            {snapshot.models.slice(0, 6).map((m) => {
              const mCooldown =
                m.rateLimitedUntilMs && m.rateLimitedUntilMs > alignedServerNowMs
                  ? m.rateLimitedUntilMs - alignedServerNowMs
                  : 0;
              const mMinRem =
                m.minuteWindowResetsAtMs && m.minuteWindowResetsAtMs > alignedServerNowMs
                  ? m.minuteWindowResetsAtMs - alignedServerNowMs
                  : 0;
              const tone = getRemainingBarColor(
                m.effectiveRemainingPercent,
                Boolean(m.isRateLimited && mCooldown > 0)
              );
              return (
                <div
                  key={m.modelId}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-medium text-studio-ink">{m.label}</span>
                    {m.requiresPaidKey && snapshot.quotaTier === 'free' && (
                      <span className="text-studio-ink-muted"> · Paid key</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 font-mono">
                    <span className="text-studio-ink-muted">
                      {m.requestsRemainingMinute}/{m.rpmLimit}m
                    </span>
                    <span className="text-studio-ink-muted">·</span>
                    <span className="text-studio-ink-secondary">
                      {m.requestsRemainingToday}/{m.rpdLimit}d
                    </span>
                    <span className={`font-bold w-9 text-right ${tone.textClass}`}>
                      {m.effectiveRemainingPercent}%
                    </span>
                    {mCooldown > 0 ? (
                      <span className="text-red-600 dark:text-red-400 w-12 text-right">
                        {formatMinuteCountdown(mCooldown)}
                      </span>
                    ) : mMinRem > 0 ? (
                      <span className="text-studio-accent-ink w-12 text-right">
                        {formatMinuteCountdown(mMinRem)}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  if (variant === 'header') {
    const showGmailAlert = gmailUsage.isRateLimited || gmailUsage.remainingPercent <= 25;
    const displayPct = showGmailAlert ? gmailUsage.remainingPercent : effectivePct;
    const displayTone = showGmailAlert ? gmailTone : modelTone;
    const displayReset = showGmailAlert && gmailRemainingMs > 0
      ? formatMinuteCountdown(gmailRemainingMs)
      : isModelRateLimited
      ? formatMinuteCountdown(modelCooldownRemainingMs)
      : modelMinuteRemainingMs > 0
      ? formatMinuteCountdown(modelMinuteRemainingMs)
      : dailyRemainingMs > 0
      ? formatDailyCountdown(dailyRemainingMs)
      : 'Ready';

    return (
      <div ref={containerRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setPopoverOpen((prev) => !prev)}
          aria-expanded={popoverOpen}
          aria-haspopup="dialog"
          title={`Model & API Usage: ${effectivePct}% left (${primaryResetShortLabel}) — Click for live breakdown & reset timers`}
          className="h-8 px-2.5 rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-xs text-studio-ink inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors tabular-nums"
        >
          <Gauge className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
          <span className="font-medium hidden md:inline">
            {showGmailAlert ? 'Gmail' : 'Model'}
          </span>
          <span className={`font-mono font-bold ${displayTone.textClass}`}>
            {displayPct}%
          </span>
          <span className="hidden sm:inline-block w-8 h-1.5 rounded bg-studio-border overflow-hidden shrink-0">
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="w-full h-full block"
              aria-hidden="true"
            >
              <rect
                x="0"
                y="0"
                width={Math.max(4, displayPct)}
                height="6"
                className={
                  displayTone.barClass === 'bg-red-600'
                    ? 'fill-red-500'
                    : displayTone.barClass === 'bg-amber-600'
                    ? 'fill-amber-500'
                    : 'fill-emerald-500'
                }
              />
            </svg>
          </span>
          <span className="hidden lg:inline text-studio-ink-muted" aria-hidden="true">
            ·
          </span>
          <span className="hidden lg:inline font-mono text-[11px] text-studio-ink-secondary">
            {displayReset}
          </span>
        </button>

        {popoverOpen && (
          <div
            role="dialog"
            aria-label="Model and API Quota Usage"
            className="absolute right-0 mt-1.5 w-[340px] sm:w-[400px] max-w-[calc(100vw-1.5rem)] z-50 rounded-lg border border-studio-border-strong bg-studio-surface text-studio-ink shadow-xl p-4"
          >
            {renderDetailedBody(true)}
          </div>
        )}
      </div>
    );
  }

  if (variant === 'sidebar') {
    return (
      <div className="p-3 bg-studio-shell border-t border-studio-border space-y-2 text-[11px] text-studio-ink-secondary">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-studio-ink">
            <Gauge className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            <span>Model Usage Left</span>
          </span>
          <button
            type="button"
            onClick={() => setSidebarExpanded((prev) => !prev)}
            className="text-[11px] font-medium text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
          >
            {sidebarExpanded ? 'Less' : 'Breakdown'}
          </button>
        </div>

        {/* AI Model Remaining Bar */}
        <div className="space-y-1 tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-studio-ink font-medium">
              {activeModel?.label ?? 'Everyday Ops (Hydrogen)'}
            </span>
            <span className={`font-mono font-bold shrink-0 ${modelTone.textClass}`}>
              {effectivePct}% left
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Remaining AI model usage"
            aria-valuenow={effectivePct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 w-full rounded bg-studio-border overflow-hidden"
          >
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="w-full h-full block"
              aria-hidden="true"
            >
              <rect
                x="0"
                y="0"
                width={Math.max(3, effectivePct)}
                height="6"
                className={
                  modelTone.barClass === 'bg-red-600'
                    ? 'fill-red-500'
                    : modelTone.barClass === 'bg-amber-600'
                    ? 'fill-amber-500'
                    : 'fill-emerald-500'
                }
              />
            </svg>
          </div>
          <div className="flex items-center justify-between gap-1 text-[10px] text-studio-ink-muted font-mono">
            <span>
              {activeModel
                ? `${activeModel.requestsRemainingMinute}/${activeModel.rpmLimit}m · ${activeModel.requestsRemainingToday}/${activeModel.rpdLimit}d`
                : '—'}
            </span>
            <span className="text-studio-ink font-medium">{primaryResetShortLabel}</span>
          </div>
          {modelMinuteRemainingMs > 0 && dailyRemainingMs > 0 && (
            <div className="flex items-center justify-between gap-1 text-[10px] text-studio-ink-muted font-mono">
              <span>Daily reset (PT)</span>
              <span>{formatDailyCountdown(dailyRemainingMs)}</span>
            </div>
          )}
        </div>

        {/* Gmail Sync Quota Bar */}
        {(workspaceConnected || gmailUsage.requestsLastMinute > 0 || gmailUsage.isRateLimited) && (
          <div className="pt-1.5 border-t border-studio-border space-y-1 tabular-nums">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-studio-ink font-medium">Gmail Sync Quota</span>
              <span className={`font-mono font-bold ${gmailTone.textClass}`}>
                {gmailUsage.remainingPercent}% left
              </span>
            </div>
            <div className="h-1.5 w-full rounded bg-studio-border overflow-hidden">
              <svg
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                className="w-full h-full block"
                aria-hidden="true"
              >
                <rect
                  x="0"
                  y="0"
                  width={Math.max(3, gmailUsage.remainingPercent)}
                  height="6"
                  className={
                    gmailTone.barClass === 'bg-red-600'
                      ? 'fill-red-500'
                      : gmailTone.barClass === 'bg-amber-600'
                      ? 'fill-amber-500'
                      : 'fill-emerald-500'
                  }
                />
              </svg>
            </div>
            <div className="flex items-center justify-between gap-1 text-[10px] text-studio-ink-muted font-mono">
              <span>{gmailUsage.requestsLastMinute} calls/min</span>
              <span className="text-studio-ink font-medium">
                {gmailRemainingMs > 0
                  ? `Resets in ${formatMinuteCountdown(gmailRemainingMs)}`
                  : 'Window clear'}
              </span>
            </div>
          </div>
        )}

        {sidebarExpanded && (
          <div className="pt-2 border-t border-studio-border space-y-2">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] text-studio-ink-muted">Quota tier</span>
              <div className="inline-flex items-center gap-1 p-0.5 bg-studio-muted rounded">
                <button
                  type="button"
                  disabled={!authorized || savingTier}
                  onClick={() => void handleChangeTier('free')}
                  className={`px-1.5 py-0.5 text-[10px] rounded whitespace-nowrap ${
                    snapshot?.quotaTier !== 'paid_tier_1'
                      ? 'bg-studio-surface text-studio-accent-ink font-semibold'
                      : 'text-studio-ink-secondary'
                  }`}
                >
                  Free
                </button>
                <button
                  type="button"
                  disabled={!authorized || savingTier}
                  onClick={() => void handleChangeTier('paid_tier_1')}
                  className={`px-1.5 py-0.5 text-[10px] rounded whitespace-nowrap ${
                    snapshot?.quotaTier === 'paid_tier_1'
                      ? 'bg-studio-surface text-studio-accent-ink font-semibold'
                      : 'text-studio-ink-secondary'
                  }`}
                >
                  Paid Tier 1
                </button>
              </div>
            </div>
            {snapshot && (
              <div className="space-y-1 font-mono text-[10px] tabular-nums">
                <div className="flex justify-between">
                  <span className="font-sans text-studio-ink-muted">Total calls today</span>
                  <span className="text-studio-ink font-semibold">
                    {snapshot.totals.requestsToday.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-studio-ink-muted">Tokens today</span>
                  <span className="text-studio-ink font-semibold">
                    {formatCompactCount(snapshot.totals.tokensToday)}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Full panel variant for Settings & Status
  return (
    <section className="bg-studio-surface border border-studio-border rounded-lg p-5">
      {renderDetailedBody(false)}
    </section>
  );
};
