import React from 'react';
import { Lock } from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';

export const OperationalContextView: React.FC = () => {
  const {
    activeIdentity,
    activeProperty,
    authorized,
    denialReason,
    operationalContext,
    hasCapability,
  } = useSecurityContext();

  if (!authorized || !operationalContext) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Operational Context Unavailable</span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ?? 'Access denied by HBA property and capability rules.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-studio-ink">
              Operational Context — {operationalContext.propertyName}
            </h1>
            <p className="text-xs text-studio-ink-secondary mt-0.5">
              Controlled synthetic baseline operational data (export live reports from NewBook in
              the <span className="font-semibold text-studio-ink">NewBook &amp; Reports</span> tab
              for real-world AI grounding). Filtered for{' '}
              <span className="font-semibold text-studio-ink">{activeIdentity.name}</span>.
            </p>
          </div>
          <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
            {operationalContext.dataSourceLabel ??
              `Demonstration Data · Use NewBook & Reports for ${activeProperty?.shortCode ?? 'property'} exports`}
          </div>
        </div>

        {/* Baseline Count Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Arrivals</div>
            <div className="mt-1 text-lg font-bold text-studio-ink tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.arrivalsCount
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Checked In</div>
            <div className="mt-1 text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.checkedInCount ?? 0
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Departures</div>
            <div className="mt-1 text-lg font-bold text-studio-ink tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.departuresCount
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Checked Out</div>
            <div className="mt-1 text-lg font-bold text-studio-accent-ink tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.checkedOutCount ?? 0
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">In-House Guests</div>
            <div className="mt-1 text-lg font-bold text-studio-ink tabular-nums">
              {hasCapability('guests.view') || hasCapability('reports.view')
                ? operationalContext.guestsCount
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
              Staying List minus annuals
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Potential Total Guests</div>
            <div className="mt-1 text-lg font-bold text-studio-accent-ink tabular-nums">
              {hasCapability('guests.view') || hasCapability('reports.view')
                ? operationalContext.potentialTotalGuestsCount ??
                  operationalContext.totalGuestsCount ??
                  '—'
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-studio-ink-muted tabular-nums">
              All on Staying List
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Enquiries</div>
            <div className="mt-1 text-lg font-bold text-studio-ink tabular-nums">
              {hasCapability('enquiries.view') || hasCapability('reports.view')
                ? operationalContext.enquiriesCount
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">Tasks</div>
            <div className="mt-1 text-lg font-bold text-studio-ink tabular-nums">
              {hasCapability('tasks.view') || hasCapability('reports.view')
                ? operationalContext.tasksCount
                : '—'}
            </div>
          </div>
          <div className="bg-studio-surface border border-studio-border rounded-md px-3.5 py-3">
            <div className="text-[11px] text-studio-ink-muted">High Urgency</div>
            <div className="mt-1 text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {hasCapability('tasks.view') ||
              hasCapability('today.view') ||
              hasCapability('reports.view')
                ? operationalContext.highUrgencyCount
                : '—'}
            </div>
          </div>
        </div>

        {/* Permitted Entity Sections */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Today Arrivals */}
          <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-studio-ink">Today — Arrivals</h2>
              <span className="font-mono text-[11px] text-studio-ink-muted">today.view</span>
            </div>
            {hasCapability('today.view') ? (
              <div className="divide-y divide-studio-border">
                {operationalContext.arrivals.map((a) => (
                  <div key={a.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink">
                        {a.guestName} · {a.site}
                      </span>
                      <span className="font-mono text-studio-ink-secondary tabular-nums">
                        {a.arrivalTime}
                      </span>
                    </div>
                    <div className="mt-0.5 text-studio-ink-secondary">{a.status}</div>
                    <div className="mt-0.5 text-studio-ink-muted">{a.note}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-studio-ink-muted">
                Denied: identity lacks <span className="font-mono">today.view</span>.
              </p>
            )}
          </section>

          {/* Tasks */}
          <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-studio-ink">Operational Tasks</h2>
              <span className="font-mono text-[11px] text-studio-ink-muted">tasks.view</span>
            </div>
            {hasCapability('tasks.view') ? (
              <div className="divide-y divide-studio-border">
                {operationalContext.tasks.map((t) => (
                  <div key={t.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink">{t.title}</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          t.urgency === 'High' ? 'text-red-700 dark:text-red-400' : 'text-studio-ink-secondary'
                        }`}
                      >
                        {t.urgency}
                      </span>
                    </div>
                    <div className="mt-0.5 text-studio-ink-secondary">
                      <span className="font-mono">{t.id}</span> · {t.area} · {t.status}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-studio-ink-muted">
                Denied: identity lacks <span className="font-mono">tasks.view</span>.
              </p>
            )}
          </section>

          {/* Guests */}
          <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-studio-ink">
                Guests (In-House: {operationalContext.guestsCount} · Potential Total:{' '}
                {operationalContext.potentialTotalGuestsCount ??
                  operationalContext.totalGuestsCount ??
                  operationalContext.guestsCount})
              </h2>
              <span className="font-mono text-[11px] text-studio-ink-muted">guests.view</span>
            </div>
            {hasCapability('guests.view') ? (
              <div className="divide-y divide-studio-border max-h-72 overflow-y-auto">
                {operationalContext.guests.map((g) => (
                  <div key={g.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink">
                        {g.name} · {g.site}
                      </span>
                      <span className="text-studio-ink-secondary tabular-nums">{g.stayDates}</span>
                    </div>
                    <div className="mt-0.5 text-studio-ink-secondary">{g.note}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-studio-ink-muted">
                Denied: identity lacks <span className="font-mono">guests.view</span>.
              </p>
            )}
          </section>

          {/* Enquiries */}
          <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-studio-ink">Enquiries</h2>
              <span className="font-mono text-[11px] text-studio-ink-muted">enquiries.view</span>
            </div>
            {hasCapability('enquiries.view') ? (
              <div className="divide-y divide-studio-border">
                {operationalContext.enquiries.map((q) => (
                  <div key={q.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink">
                        {q.contactName} — {q.topic}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          q.priority === 'High' ? 'text-amber-700 dark:text-amber-400' : 'text-studio-ink-secondary'
                        }`}
                      >
                        {q.priority}
                      </span>
                    </div>
                    <div className="mt-0.5 text-studio-ink-secondary">{q.summary}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-studio-ink-muted">
                Denied: identity lacks <span className="font-mono">enquiries.view</span>.
              </p>
            )}
          </section>
        </div>

        {/* Automation Recommendations (Planning/Read-Only, NO Execute Buttons) */}
        <section className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-studio-ink">
                Automation Recommendations (Planning & Read-Only)
              </h2>
              <p className="text-xs text-studio-ink-muted">
                Filtered by both <span className="font-mono">automations.view</span> and
                source-module permission. No Run, Enable, or Execute controls exist.
              </p>
            </div>
            <span className="font-mono text-xs text-studio-ink-secondary tabular-nums">
              {operationalContext.automationRecommendationsCount} permitted ·{' '}
              {operationalContext.automationSupportingRecordsCount} supporting records
            </span>
          </div>

          {hasCapability('automations.view') ? (
            operationalContext.automations.length > 0 ? (
              <div className="divide-y divide-studio-border">
                {operationalContext.automations.map((aut) => (
                  <div key={aut.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink">
                        {aut.id} — {aut.title}
                      </span>
                      <span className="font-mono text-studio-ink-muted tabular-nums">
                        Source: {aut.requiredModule} · {aut.supportingRecords} records
                      </span>
                    </div>
                    <div className="text-studio-ink-secondary">
                      <span className="font-medium text-studio-ink">Current: </span>
                      {aut.currentBehaviour}
                    </div>
                    <div className="text-studio-ink-secondary">
                      <span className="font-medium text-studio-ink">Recommended: </span>
                      {aut.proposedBehaviour}
                    </div>
                    <div className="text-studio-ink-muted">{aut.evidenceNote}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-studio-ink-muted">
                No automation recommendations are visible because your identity lacks access to
                their supporting source modules (Today, Guests, Enquiries, Tasks, Reports).
              </p>
            )
          ) : (
            <p className="text-xs text-studio-ink-muted">
              Denied: identity lacks <span className="font-mono">automations.view</span>.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
