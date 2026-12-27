import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Link2Off,
  PlayCircle,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  getStage8bIntegrationStatusSnapshot,
  runSyntheticIntegrationDiagnostics,
  type SyntheticIntegrationDiagnosticsReport,
} from '../integration';

function formatCheckTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Stage 8B Phase 8 — Read-only Maintenance Studio Integration Status Panel.
 *
 * Embedded inside the existing HBA Hub Settings & System Status view.
 * Reports exact canonical contract metadata, verification provenance, adapter readiness,
 * disabled live-integration state, local synthetic self-test results, and remaining blockers.
 * Never attempts live connectivity or displays fabricated connection success.
 */
export const MaintenanceIntegrationStatusPanel: React.FC = () => {
  const status = useMemo(() => getStage8bIntegrationStatusSnapshot(), []);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [lastSyntheticReport, setLastSyntheticReport] =
    useState<SyntheticIntegrationDiagnosticsReport | null>(null);

  const handleRunSyntheticCheck = async () => {
    setRunningDiagnostics(true);
    try {
      const report = await runSyntheticIntegrationDiagnostics();
      setLastSyntheticReport(report);
    } finally {
      setRunningDiagnostics(false);
    }
  };

  return (
    <section
      aria-labelledby="stage8b-integration-status-heading"
      className="bg-studio-surface border border-studio-border rounded-md overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-studio-border flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="stage8b-integration-status-heading"
            className="text-sm font-bold text-studio-ink inline-flex items-center gap-1.5"
          >
            <Link2Off className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
            <span>Maintenance Studio Integration Status (Stage 8B)</span>
          </h2>
          <p className="text-xs text-studio-ink-muted mt-0.5">
            Shared canonical contract adoption and adapter readiness between HBA Hub ({status.hbaHubFirebaseProjectId}) and HBA Maintenance Studio ({status.maintenanceStudioFirebaseProjectId}). Live integration remains disabled.
          </p>
        </div>

        <button
          type="button"
          disabled={runningDiagnostics}
          onClick={() => void handleRunSyntheticCheck()}
          className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {runningDiagnostics
              ? 'Running synthetic check...'
              : 'Run local synthetic test'}
          </span>
        </button>
      </div>

      <div className="p-5 space-y-4">
        {/* Core Status Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded border border-studio-border bg-studio-muted/60">
            <div className="text-studio-ink-muted">Contract Package Version</div>
            <div className="font-mono font-semibold text-studio-ink mt-0.5">
              {status.packageName}@{status.contractVersion}
            </div>
            <div className="text-[11px] text-studio-ink-muted mt-0.5">
              Expected tag {status.expectedGitTag} ({status.verifiedFileCount}/{status.expectedFileCount} files)
            </div>
          </div>

          <div className="p-3 rounded border border-studio-border bg-studio-muted/60">
            <div className="text-studio-ink-muted">Contract Verification</div>
            <div className="font-semibold text-amber-700 dark:text-amber-400 mt-0.5 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Local Archive Verified</span>
            </div>
            <div className="text-[11px] text-studio-ink-muted mt-0.5">
              {status.remoteGitHubCommitVerifiedInRuntime
                ? 'Private GitHub commit verified'
                : 'Private GitHub remote unverified in AI Studio'}
            </div>
          </div>

          <div className="p-3 rounded border border-studio-border bg-studio-muted/60">
            <div className="text-studio-ink-muted">Adapter Readiness</div>
            <div className="font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
              {status.adapterReady && status.transportInterfacePrepared
                ? 'Ready (Transport Stubbed)'
                : 'Not Ready'}
            </div>
            <div className="text-[11px] font-mono text-studio-ink-muted mt-0.5 truncate">
              {status.transportId}
            </div>
          </div>

          <div className="p-3 rounded border border-studio-border bg-studio-muted/60">
            <div className="text-studio-ink-muted">Live Integration Status</div>
            <div className="font-semibold text-studio-ink mt-0.5">
              {status.liveIntegrationEnabled ? 'Enabled' : 'Disabled (Default)'}
            </div>
            <div className="text-[11px] text-studio-ink-muted mt-0.5">
              Zero live network calls · Projects separate
            </div>
          </div>
        </div>

        {/* Last Synthetic Test Result */}
        <div className="rounded border border-studio-border bg-studio-muted/40 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-studio-ink">
              Last Synthetic Verification Result
            </div>
            {lastSyntheticReport ? (
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  lastSyntheticReport.allPassed
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {lastSyntheticReport.allPassed ? (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {lastSyntheticReport.passedCount}/{lastSyntheticReport.totalCount} synthetic checks passed ({formatCheckTime(lastSyntheticReport.executedAt)})
                </span>
              </span>
            ) : (
              <span className="text-studio-ink-muted">
                Not run in this browser session yet
              </span>
            )}
          </div>

          <p className="text-[11px] text-studio-ink-muted">
            Synthetic local check only — validates contract schemas, tenant isolation, idempotency, error sanitization, and disabled transport gates in memory without contacting Maintenance Studio.
          </p>

          {lastSyntheticReport && (
            <div className="divide-y divide-studio-border border border-studio-border rounded bg-studio-surface">
              {lastSyntheticReport.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="px-3 py-2 flex items-start justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-studio-ink">{chk.name}</div>
                    <div className="text-[11px] text-studio-ink-secondary mt-0.5">
                      {chk.detail}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                      chk.passed
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {chk.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{chk.passed ? 'Pass' : 'Fail'}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Outstanding Integration Blockers */}
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5">
            <AlertTriangle
              className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <span>Outstanding Blockers Before Live Integration (Stage 8C+)</span>
          </div>
          <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-5">
            {status.outstandingBlockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
          <div className="text-[11px] font-mono text-studio-ink-muted pt-1 break-all">
            Archive SHA-256: {status.sourceArchiveSha256} · Target commit: {status.expectedGitCommit}
          </div>
        </div>
      </div>
    </section>
  );
};
