import React, { useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  HardDrive,
  Loader2,
  Lock,
  Mail,
  MessagesSquare,
  Pause,
  Play,
  RefreshCw,
  ThumbsUp,
  Wrench,
} from 'lucide-react';
import { NewBookReportsView } from '../components/NewBookReportsView';
import { SurveyResultsView } from '../components/SurveyResultsView';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { dailyBriefingService } from '../services/dailyBriefingService';
import { dailyReportSyncService } from '../services/dailyReportSyncService';
import { WorkspaceAuthError } from '../services/googleWorkspaceService';
import type { ActiveWorkspaceView } from '../types/hba';

interface HubReportsCombinedViewProps {
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

export const HubReportsCombinedView: React.FC<HubReportsCombinedViewProps> = ({
  onNavigateView,
  onAskAssistant,
}) => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    operationalContext,
    workspaceAccessToken,
    workspaceConnected,
    signInWithGoogle,
    clearWorkspaceToken,
    refreshOperationalContext,
    triggerLiveUpdate,
    hasCapability,
  } = useSecurityContext();

  const [subTab, setSubTab] = useState<'newbook' | 'briefing' | 'surveys'>('newbook');
  const [busyAction, setBusyAction] = useState<'gmail' | 'drive' | 'brief' | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  if (!authorized || !hasCapability('reports.view')) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Reports &amp; NewBook Restricted</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ??
              `Account "${activeIdentity.name}" lacks the reports.view capability required to access operational reports and the Saved Reports Directory.`}
          </p>
        </div>
      </div>
    );
  }

  const runGmailSync = async () => {
    let token = workspaceAccessToken;
    if (!token) {
      token = await signInWithGoogle({ skipAutoPull: true });
      if (!token) return;
    }
    setBusyAction('gmail');
    setNotice(null);
    const beforeSnapshot = operationalContext;
    try {
      const result = await dailyReportSyncService.pullMorningGmailReportsAndBrief({
        accessToken: token,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        timezone: operationalContext?.briefingSchedule?.timezone ?? activeProperty?.timezone,
        daysBack: 7,
      });
      await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: false,
        rescanDirectory: false,
        importedFiles: result.importedFiles,
        beforeSnapshot,
      });
      setNotice({
        tone: result.importedFiles.length > 0 ? 'success' : 'error',
        text: result.summaryMessage,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) clearWorkspaceToken();
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to pull Gmail reports.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const toggleAutoSchedule = async () => {
    const enabled = operationalContext?.briefingSchedule?.enabled ?? true;
    try {
      const { schedule } = await dailyBriefingService.updateSchedule({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        enabled: !enabled,
      });
      await refreshOperationalContext();
      setNotice({
        tone: 'success',
        text: schedule.enabled
          ? `Automatic Briefing updates enabled at ${schedule.briefingTimes.join(', ')} (+${schedule.offsetMinutes}m after ${schedule.emailTimes.join(', ')} emails).`
          : 'Automatic Briefing updates paused.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update schedule.',
      });
    }
  };

  const runDriveSync = async () => {
    if (!workspaceAccessToken) {
      await signInWithGoogle();
      return;
    }
    setBusyAction('drive');
    setNotice(null);
    try {
      const result = await dailyReportSyncService.syncDriveReportsAndBrief({
        accessToken: workspaceAccessToken,
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        maxFiles: 8,
      });
      await refreshOperationalContext();
      setNotice({
        tone: result.importedFiles.length > 0 ? 'success' : 'error',
        text: result.summaryMessage,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) clearWorkspaceToken();
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync reports from Google Drive.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const runBuildBriefing = async () => {
    setBusyAction('brief');
    setNotice(null);
    try {
      const { briefing } = await dailyBriefingService.generateBriefing({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
      });
      await refreshOperationalContext();
      const excludedCount = briefing.excludedSupersededReportNames?.length ?? 0;
      const excludedNote =
        excludedCount > 0
          ? ` (${excludedCount} older superseded version${excludedCount === 1 ? '' : 's'} excluded)`
          : '';
      setNotice({
        tone: 'success',
        text: `AI Daily Report Briefing rebuilt for ${briefing.briefingDate} from ${briefing.sourceReportNames.length} verified latest report(s)${excludedNote}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate Daily Report Briefing.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas">
      {/* Sub-navigation bar switching between Saved Reports Directory & AI Daily Report Briefing */}
      <div className="bg-studio-surface border-b border-studio-border px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="inline-flex items-center gap-1 p-1 bg-studio-muted rounded">
          <button
            type="button"
            onClick={() => setSubTab('newbook')}
            aria-pressed={subTab === 'newbook'}
            className={`px-3 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              subTab === 'newbook'
                ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                : 'text-studio-ink-secondary hover:text-studio-ink'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reports Directory &amp; NewBook</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('briefing')}
            aria-pressed={subTab === 'briefing'}
            className={`px-3 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              subTab === 'briefing'
                ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                : 'text-studio-ink-secondary hover:text-studio-ink'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI Daily Report Briefing</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('surveys')}
            aria-pressed={subTab === 'surveys'}
            className={`px-3 py-1.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              subTab === 'surveys'
                ? 'bg-studio-surface text-studio-accent-ink shadow-xs'
                : 'text-studio-ink-secondary hover:text-studio-ink'
            }`}
          >
            <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Survey Results List</span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => void runGmailSync()}
            className="h-8 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {busyAction === 'gmail' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{workspaceConnected ? 'Pull Gmail Reports' : 'Connect Gmail'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => void runDriveSync()}
            className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {busyAction === 'drive' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-studio-accent-ink" aria-hidden="true" />
            ) : (
              <HardDrive className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            )}
            <span>Sync Drive</span>
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => void runBuildBriefing()}
            className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-50 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {busyAction === 'brief' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-studio-accent-ink" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            )}
            <span>Build Daily Briefing</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 sm:px-6 pt-2.5 shrink-0">
          <div
            className={`rounded border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
              notice.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {notice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{notice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {subTab === 'newbook' ? (
        <NewBookReportsView />
      ) : subTab === 'surveys' ? (
        <SurveyResultsView
          onAskAssistant={onAskAssistant}
          onNavigateView={onNavigateView}
        />
      ) : (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-5xl mx-auto space-y-4">
            <section className="bg-studio-surface border border-studio-border rounded-md p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-studio-ink">
                    AI Daily Report Briefing — {activeProperty?.name ?? activePropertyId}
                  </h2>
                  <p className="text-xs text-studio-ink-muted">
                    {operationalContext?.briefingGeneratedAt
                      ? `Briefing date: ${operationalContext.briefingDate} · Derived from ${(operationalContext.sourceReportNames ?? []).length} live report(s).`
                      : 'No Daily Report Briefing generated yet. Reports emailed at 07:00, 12:00 & 16:00 trigger automatic updates 15 minutes later (07:15, 12:15 & 16:15).'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView('dashboard')}
                  className="text-xs font-semibold text-studio-accent-ink hover:underline"
                >
                  Open Live Dashboard
                </button>
              </div>

              {/* Automatic 07:15 / 12:15 / 16:15 Schedule Strip */}
              <div className="rounded border border-studio-border bg-studio-muted/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-studio-ink-secondary">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-[11px] border ${
                      operationalContext?.briefingSchedule?.enabled !== false
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/70'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800/70'
                    }`}
                  >
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    <span>
                      {operationalContext?.briefingSchedule?.enabled !== false
                        ? 'Auto-Update Active'
                        : 'Auto-Update Paused'}
                    </span>
                  </span>
                  <span>
                    Emails:{' '}
                    <strong className="font-mono text-studio-ink">
                      {(operationalContext?.briefingSchedule?.emailTimes ?? [
                        '07:00',
                        '12:00',
                        '16:00',
                      ]).join(' · ')}
                    </strong>
                  </span>
                  <span>→</span>
                  <span>
                    Briefing (+{operationalContext?.briefingSchedule?.offsetMinutes ?? 15}m):{' '}
                    <strong className="font-mono text-studio-accent-ink">
                      {(operationalContext?.briefingSchedule?.briefingTimes ?? [
                        '07:15',
                        '12:15',
                        '16:15',
                      ]).join(' · ')}
                    </strong>
                  </span>
                  {operationalContext?.briefingSchedule?.nextBriefingAtLabel && (
                    <span className="text-[11px] text-studio-ink-muted">
                      · Next: <strong>{operationalContext.briefingSchedule.nextBriefingAtLabel}</strong>
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void toggleAutoSchedule()}
                  className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1 shrink-0"
                >
                  {operationalContext?.briefingSchedule?.enabled !== false ? (
                    <>
                      <Pause className="w-3 h-3 text-studio-ink-secondary" aria-hidden="true" />
                      <span>Pause Auto-Update</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                      <span>Resume Auto-Update</span>
                    </>
                  )}
                </button>
              </div>

              {operationalContext?.executiveSummary ? (
                <div className="space-y-3">
                  <p className="text-sm text-studio-ink leading-relaxed bg-studio-muted/60 border border-studio-border rounded p-4">
                    {operationalContext.executiveSummary}
                  </p>
                  {(operationalContext.sourceReportNames ?? []).length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-studio-ink-muted flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-studio-ink-secondary">Source reports:</span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          <span>Latest versions verified</span>
                        </span>
                        {(operationalContext.sourceReportNames ?? []).map((name) => (
                          <span
                            key={name}
                            className="font-mono px-2 py-0.5 rounded bg-studio-muted text-studio-accent-ink"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                      {(operationalContext.excludedSupersededReportNames ?? []).length > 0 && (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300 flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">Excluded older version(s):</span>
                          {(operationalContext.excludedSupersededReportNames ?? []).map((name) => (
                            <span
                              key={name}
                              className="font-mono px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/70"
                            >
                              {name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Arrivals</div>
                      <div className="text-xl font-bold text-studio-ink tabular-nums mt-0.5">
                        {operationalContext.arrivalsCount}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        Scheduled today
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Checked In</div>
                      <div
                        className={`text-xl font-bold tabular-nums mt-0.5 ${
                          (operationalContext.checkedInCount ?? 0) > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-studio-ink'
                        }`}
                      >
                        {operationalContext.checkedInCount ?? 0}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        {Math.max(
                          0,
                          operationalContext.arrivalsCount - (operationalContext.checkedInCount ?? 0)
                        )}{' '}
                        remaining
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Departures</div>
                      <div className="text-xl font-bold text-studio-ink tabular-nums mt-0.5">
                        {operationalContext.departuresCount}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        Scheduled today
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Checked Out</div>
                      <div
                        className={`text-xl font-bold tabular-nums mt-0.5 ${
                          (operationalContext.checkedOutCount ?? 0) > 0
                            ? 'text-studio-accent-ink'
                            : 'text-studio-ink'
                        }`}
                      >
                        {operationalContext.checkedOutCount ?? 0}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        {Math.max(
                          0,
                          operationalContext.departuresCount - (operationalContext.checkedOutCount ?? 0)
                        )}{' '}
                        remaining
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">In-House Guests</div>
                      <div className="text-xl font-bold text-studio-ink tabular-nums mt-0.5">
                        {operationalContext.guestsCount}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        {typeof (
                          operationalContext.potentialTotalGuestsCount ??
                          operationalContext.totalGuestsCount
                        ) === 'number' &&
                        typeof (
                          operationalContext.annualGuestsCount ??
                          operationalContext.annualSitesCount
                        ) === 'number'
                          ? `${
                              operationalContext.potentialTotalGuestsCount ??
                              operationalContext.totalGuestsCount
                            } list total − ${
                              operationalContext.annualGuestsCount ??
                              operationalContext.annualSitesCount
                            } annuals`
                          : 'Staying List minus annuals'}
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Potential Total Guests</div>
                      <div className="text-xl font-bold text-studio-accent-ink tabular-nums mt-0.5">
                        {operationalContext.potentialTotalGuestsCount ??
                          operationalContext.totalGuestsCount ??
                          '—'}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                        All on Staying List
                        {typeof operationalContext.stayingListBookingsCount === 'number'
                          ? ` · ${operationalContext.stayingListBookingsCount} bookings`
                          : ''}
                      </div>
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Booked % (Full Park)</div>
                      <div className="text-xl font-bold text-studio-ink tabular-nums mt-0.5">
                        {operationalContext.occupancyPercent != null
                          ? `${operationalContext.occupancyPercent}%`
                          : operationalContext.occupancyLabel ?? '—'}
                      </div>
                      {typeof operationalContext.bookedSitesCount === 'number' &&
                        typeof operationalContext.totalParkSites === 'number' && (
                          <div className="text-[11px] text-studio-ink-muted mt-0.5 tabular-nums">
                            {operationalContext.bookedSitesCount}/{operationalContext.totalParkSites} full park sites
                          </div>
                        )}
                    </div>
                    <div className="p-3 rounded bg-studio-muted/60">
                      <div className="text-studio-ink-muted">Revenue (Ex-GST)</div>
                      <div className="text-xl font-bold text-studio-ink tabular-nums mt-0.5 truncate">
                        {operationalContext.revenueLabel
                          ? operationalContext.revenueLabel.replace(/\s*\(Ex-GST\)/i, '')
                          : '—'}
                      </div>
                      <div className="text-[11px] text-studio-ink-muted mt-0.5">All financials Ex-GST</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-studio-ink-muted bg-studio-muted/60 border border-dashed border-studio-border-strong rounded p-5 leading-relaxed">
                  Reports emailed at <strong>07:00, 12:00 &amp; 16:00 daily</strong> trigger an automatic AI Briefing update <strong>15 minutes after each run (07:15, 12:15 &amp; 16:15)</strong>, or can be pulled directly from Gmail / <strong>Google Drive</strong> using the buttons above. You can also click <strong>Build Daily Briefing</strong> anytime to refresh immediately.
                </div>
              )}
            </section>

            {/* Staff Communication Log & Maintenance Log noted in Daily Briefing */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessagesSquare className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-studio-ink tabular-nums">
                      Staff Communication Log ({operationalContext?.staffCommsOpenCount ?? 0} open /{' '}
                      {operationalContext?.staffCommsCount ?? 0} total)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateView('communications')}
                    className="text-xs font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                  >
                    Open Tab →
                  </button>
                </div>
                {(operationalContext?.staffCommunications ?? []).filter(
                  (e) => e.resolutionStatus !== 'Done'
                ).length > 0 ? (
                  <div className="divide-y divide-studio-border text-xs">
                    {(operationalContext?.staffCommunications ?? [])
                      .filter((e) => e.resolutionStatus !== 'Done')
                      .slice(0, 4)
                      .map((item) => (
                        <div key={item.id} className="py-2 space-y-0.5">
                          <div className="font-semibold text-studio-ink">{item.subject}</div>
                          <div className="text-[11px] text-studio-ink-muted tabular-nums">
                            {item.date} · {item.staffMember} · {item.priority} Priority
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className="text-xs text-studio-ink-muted">
                    Upload <span className="font-mono">BSCP Office Communication Log 1.xlsx</span> or
                    log shift handover notes in the Staff Communication tab to include them in the
                    Daily Briefing.
                  </p>
                )}
              </section>

              <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-studio-ink tabular-nums">
                      Maintenance Log ({operationalContext?.maintenanceOpenCount ?? 0} open /{' '}
                      {operationalContext?.maintenanceLogCount ?? 0} total)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateView('maintenance')}
                    className="text-xs font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                  >
                    Open Tab →
                  </button>
                </div>
                {(operationalContext?.maintenanceLog ?? []).filter(
                  (e) => e.resolutionStatus !== 'Done'
                ).length > 0 ? (
                  <div className="divide-y divide-studio-border text-xs">
                    {(operationalContext?.maintenanceLog ?? [])
                      .filter((e) => e.resolutionStatus !== 'Done')
                      .slice(0, 4)
                      .map((item) => (
                        <div key={item.id} className="py-2 space-y-0.5">
                          <div className="font-semibold text-studio-ink">{item.issueTitle}</div>
                          <div className="text-[11px] text-studio-ink-muted tabular-nums">
                            {item.dateReported} · {item.locationOrSite} · {item.priority} Priority
                            {item.costExGst != null ? ` · $${item.costExGst.toFixed(2)} Ex-GST` : ''}
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className="text-xs text-studio-ink-muted">
                    Upload <span className="font-mono">BSCP Maintenance Log.xlsx</span> or log park
                    repairs in the Maintenance Log tab to include them in the Daily Briefing.
                  </p>
                )}
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
