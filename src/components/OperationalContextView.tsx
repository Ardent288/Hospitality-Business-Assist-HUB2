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
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
        <div className="max-w-2xl mx-auto bg-white border border-[#FECACA] rounded-md p-6">
          <div className="flex items-center gap-2 text-[#B91C1C] font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Operational Context Unavailable</span>
          </div>
          <p className="mt-2 text-sm text-[#434E72]">
            {denialReason ?? 'Access denied by HBA property and capability rules.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F4F5FA]">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1B2340]">
              Operational Context — {operationalContext.propertyName}
            </h1>
            <p className="text-xs text-[#434E72] mt-0.5">
              Controlled synthetic baseline operational data (export live reports from NewBook in
              the <span className="font-semibold text-[#1B2340]">NewBook &amp; Reports</span> tab
              for real-world AI grounding). Filtered for{' '}
              <span className="font-semibold text-[#1B2340]">{activeIdentity.name}</span>.
            </p>
          </div>
          <div className="text-xs font-medium text-[#B45309]">
            {operationalContext.dataSourceLabel ??
              `Demonstration Data · Use NewBook & Reports for ${activeProperty?.shortCode ?? 'property'} exports`}
          </div>
        </div>

        {/* Baseline Count Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Arrivals</div>
            <div className="mt-1 text-lg font-bold text-[#1B2340] tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.arrivalsCount
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Checked In</div>
            <div className="mt-1 text-lg font-bold text-[#15803D] tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.checkedInCount ?? 0
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Departures</div>
            <div className="mt-1 text-lg font-bold text-[#1B2340] tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.departuresCount
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Checked Out</div>
            <div className="mt-1 text-lg font-bold text-[#2F3B69] tabular-nums">
              {hasCapability('today.view') || hasCapability('reports.view')
                ? operationalContext.checkedOutCount ?? 0
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">In-House Guests</div>
            <div className="mt-1 text-lg font-bold text-[#1B2340] tabular-nums">
              {hasCapability('guests.view') || hasCapability('reports.view')
                ? operationalContext.guestsCount
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#5E698E] tabular-nums">
              Staying List minus annuals
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Potential Total Guests</div>
            <div className="mt-1 text-lg font-bold text-[#2F3B69] tabular-nums">
              {hasCapability('guests.view') || hasCapability('reports.view')
                ? operationalContext.potentialTotalGuestsCount ??
                  operationalContext.totalGuestsCount ??
                  '—'
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#5E698E] tabular-nums">
              All on Staying List
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Enquiries</div>
            <div className="mt-1 text-lg font-bold text-[#1B2340] tabular-nums">
              {hasCapability('enquiries.view') || hasCapability('reports.view')
                ? operationalContext.enquiriesCount
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">Tasks</div>
            <div className="mt-1 text-lg font-bold text-[#1B2340] tabular-nums">
              {hasCapability('tasks.view') || hasCapability('reports.view')
                ? operationalContext.tasksCount
                : '—'}
            </div>
          </div>
          <div className="bg-white border border-[#D9DDEC] rounded-md px-3.5 py-3">
            <div className="text-[11px] text-[#5E698E]">High Urgency</div>
            <div className="mt-1 text-lg font-bold text-[#B45309] tabular-nums">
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
          <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#1B2340]">Today — Arrivals</h2>
              <span className="font-mono text-[11px] text-[#5E698E]">today.view</span>
            </div>
            {hasCapability('today.view') ? (
              <div className="divide-y divide-[#E5E8F3]">
                {operationalContext.arrivals.map((a) => (
                  <div key={a.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2340]">
                        {a.guestName} · {a.site}
                      </span>
                      <span className="font-mono text-[#434E72] tabular-nums">
                        {a.arrivalTime}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[#434E72]">{a.status}</div>
                    <div className="mt-0.5 text-[#5E698E]">{a.note}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#5E698E]">
                Denied: identity lacks <span className="font-mono">today.view</span>.
              </p>
            )}
          </section>

          {/* Tasks */}
          <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#1B2340]">Operational Tasks</h2>
              <span className="font-mono text-[11px] text-[#5E698E]">tasks.view</span>
            </div>
            {hasCapability('tasks.view') ? (
              <div className="divide-y divide-[#E5E8F3]">
                {operationalContext.tasks.map((t) => (
                  <div key={t.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2340]">{t.title}</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          t.urgency === 'High' ? 'text-[#B91C1C]' : 'text-[#434E72]'
                        }`}
                      >
                        {t.urgency}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[#434E72]">
                      <span className="font-mono">{t.id}</span> · {t.area} · {t.status}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#5E698E]">
                Denied: identity lacks <span className="font-mono">tasks.view</span>.
              </p>
            )}
          </section>

          {/* Guests */}
          <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1B2340]">
                Guests (In-House: {operationalContext.guestsCount} · Potential Total:{' '}
                {operationalContext.potentialTotalGuestsCount ??
                  operationalContext.totalGuestsCount ??
                  operationalContext.guestsCount})
              </h2>
              <span className="font-mono text-[11px] text-[#5E698E]">guests.view</span>
            </div>
            {hasCapability('guests.view') ? (
              <div className="divide-y divide-[#E5E8F3] max-h-72 overflow-y-auto">
                {operationalContext.guests.map((g) => (
                  <div key={g.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2340]">
                        {g.name} · {g.site}
                      </span>
                      <span className="text-[#434E72] tabular-nums">{g.stayDates}</span>
                    </div>
                    <div className="mt-0.5 text-[#434E72]">{g.note}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#5E698E]">
                Denied: identity lacks <span className="font-mono">guests.view</span>.
              </p>
            )}
          </section>

          {/* Enquiries */}
          <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#1B2340]">Enquiries</h2>
              <span className="font-mono text-[11px] text-[#5E698E]">enquiries.view</span>
            </div>
            {hasCapability('enquiries.view') ? (
              <div className="divide-y divide-[#E5E8F3]">
                {operationalContext.enquiries.map((q) => (
                  <div key={q.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2340]">
                        {q.contactName} — {q.topic}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          q.priority === 'High' ? 'text-[#B45309]' : 'text-[#434E72]'
                        }`}
                      >
                        {q.priority}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[#434E72]">{q.summary}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#5E698E]">
                Denied: identity lacks <span className="font-mono">enquiries.view</span>.
              </p>
            )}
          </section>
        </div>

        {/* Automation Recommendations (Planning/Read-Only, NO Execute Buttons) */}
        <section className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                Automation Recommendations (Planning & Read-Only)
              </h2>
              <p className="text-xs text-[#5E698E]">
                Filtered by both <span className="font-mono">automations.view</span> and
                source-module permission. No Run, Enable, or Execute controls exist.
              </p>
            </div>
            <span className="font-mono text-xs text-[#434E72] tabular-nums">
              {operationalContext.automationRecommendationsCount} permitted ·{' '}
              {operationalContext.automationSupportingRecordsCount} supporting records
            </span>
          </div>

          {hasCapability('automations.view') ? (
            operationalContext.automations.length > 0 ? (
              <div className="divide-y divide-[#E5E8F3]">
                {operationalContext.automations.map((aut) => (
                  <div key={aut.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2340]">
                        {aut.id} — {aut.title}
                      </span>
                      <span className="font-mono text-[#5E698E] tabular-nums">
                        Source: {aut.requiredModule} · {aut.supportingRecords} records
                      </span>
                    </div>
                    <div className="text-[#434E72]">
                      <span className="font-medium text-[#1B2340]">Current: </span>
                      {aut.currentBehaviour}
                    </div>
                    <div className="text-[#434E72]">
                      <span className="font-medium text-[#1B2340]">Recommended: </span>
                      {aut.proposedBehaviour}
                    </div>
                    <div className="text-[#5E698E]">{aut.evidenceNote}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#5E698E]">
                No automation recommendations are visible because your identity lacks access to
                their supporting source modules (Today, Guests, Enquiries, Tasks, Reports).
              </p>
            )
          ) : (
            <p className="text-xs text-[#5E698E]">
              Denied: identity lacks <span className="font-mono">automations.view</span>.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
