import React, { useMemo } from 'react';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { getConnectionStatusName, getEnvironmentName, getProviderName } from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getReportsForProperty } from '../data/reportsData.js';
import { canAccessModule } from '../domain/accessControl.js';

function ReportContext({ property, operationalDate }) {
  return (
    <section className="panel reportContext" aria-labelledby="report-context-title">
      <div>
        <span className="reportEyebrow" id="report-context-title">Operational snapshot</span>
        <h2>{property.name}{property.isSynthetic ? ' (Demonstration)' : ''}</h2>
        <p>HBA-derived synthetic management report for the selected property. This is not a native {getProviderName(property.pmsProvider)} report.</p>
      </div>
      <dl>
        <div><dt>Operational date</dt><dd>{operationalDate ? formatAuDate(operationalDate) : 'Unavailable'}</dd></div>
        <div><dt>Reporting period</dt><dd>Today's position only</dd></div>
        <div><dt>Environment</dt><dd>{getEnvironmentName(property.connectionEnvironment)}</dd></div>
        <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
        <div><dt>Data</dt><dd>Synthetic only</dd></div>
      </dl>
    </section>
  );
}

function MetricCards({ label, items }) {
  return (
    <div className="cards reportMetrics" aria-label={label}>
      {items.map(([title, value, detail]) => (
        <article key={title}>
          <span>{title}</span>
          <strong>{value}</strong>
          <small>{detail}</small>
        </article>
      ))}
    </div>
  );
}

function DrillDown({ moduleName, onOpen, currentUser }) {
  if (!canAccessModule(currentUser, moduleName)) return null;
  return (
    <button type="button" className="reportDrilldown" onClick={() => onOpen(moduleName)} aria-label={`Open ${moduleName} module`}>
      Open {moduleName} <ArrowRight size={14} />
    </button>
  );
}

function Breakdown({ title, items, note }) {
  const maximum = Math.max(...items.map(([, value]) => value), 1);
  return (
    <section className="reportBreakdown" aria-label={title}>
      <div className="reportBreakdownHead"><h4>{title}</h4>{note && <span>{note}</span>}</div>
      <div className="reportBars">
        {items.map(([label, value]) => (
          <div className="reportBar" key={label}>
            <div><span>{label}</span><b>{value}</b></div>
            <div className="reportBarTrack" aria-hidden="true"><span style={{ width: `${(value / maximum) * 100}%` }} /></div>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReportSection({ id, title, subtitle, moduleName, onOpen, metrics, children, currentUser }) {
  return (
    <section className="panel reportSection" aria-labelledby={id}>
      <div className="panelhead">
        <div><h3 id={id}>{title}</h3><p>{subtitle}</p></div>
        <DrillDown moduleName={moduleName} onOpen={onOpen} currentUser={currentUser} />
      </div>
      <MetricCards label={`${title} metrics`} items={metrics} />
      {children}
    </section>
  );
}

export function ReportsView({ property, propertyContext, onOpenModule, currentUser }) {
  const data = useMemo(
    () => getReportsForProperty(propertyContext),
    [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]
  );

  if (data.state === 'limited' || data.state === 'error') {
    return (
      <div className="content reportsPage">
        <ReportContext property={property} operationalDate={data.operationalDate} />
        <section className="panel emptyState" role="status">
          <h2>Operational report unavailable</h2>
          <p>{data.message}</p>
          <p>No report metrics are carried across from another property.</p>
        </section>
      </div>
    );
  }

  const { operations, guests, enquiries, tasks, attention } = data.metrics;
  const sources = data.sources.join(', ');

  return (
    <div className="content reportsPage">
      <ReportContext property={property} operationalDate={data.operationalDate} />
      <p className="reportSourceNote">
        Derived read-only from {sources}. The dataset supports today's operational position and current synthetic records; it does not support historical trends.
      </p>

      <ReportSection
        id="report-operations-title"
        title="Today's operations"
        subtitle="Current movement, occupancy and arrival readiness"
        moduleName="Today"
        onOpen={onOpenModule}
        currentUser={currentUser}
        metrics={[
          ['Arrivals', operations.arrivals, `${operations.readyArrivals} sites ready; ${operations.arrivalsNotReady} not ready`],
          ['Departures', operations.departures, `${operations.departuresStillInSite} still in site`],
          ['In house', operations.inHouse, 'Staying beyond today'],
          ['Occupancy', `${operations.occupancyPercentage}%`, `${operations.occupiedSites} of ${operations.totalSites} sites`],
          ['Outstanding balances', operations.outstandingBalances, `${operations.arrivalBalances} relate to arrivals`],
          ['Attention items', operations.attentionItems, 'Open Today attention records'],
        ]}
      />

      <ReportSection
        id="report-guests-title"
        title="Guests"
        subtitle="Established guest records and current stay position"
        moduleName="Guests"
        onOpen={onOpenModule}
        currentUser={currentUser}
        metrics={[
          ['Guest records', guests.total, 'Prospects excluded'],
          ['Arriving today', guests.arriving, 'Scheduled arrivals'],
          ['Currently in house', guests.inHouse, 'Existing guest stays'],
          ['Departing today', guests.departing, 'Due-out guest stays'],
          ['Repeat / first stay', `${guests.repeat} / ${guests.firstStay}`, 'Repeat guests / first stay'],
          ['Open enquiry guests', guests.withOpenEnquiries, `${guests.requiringAttention} require attention`],
        ]}
      />

      <ReportSection
        id="report-enquiries-title"
        title="Enquiries"
        subtitle="Current enquiry workload across synthetic channels"
        moduleName="Enquiries"
        onOpen={onOpenModule}
        currentUser={currentUser}
        metrics={[
          ['Total enquiries', enquiries.total, 'All recorded enquiries'],
          ['Open enquiries', enquiries.open, 'Excludes resolved records'],
          ['Resolved', enquiries.resolved, 'No further action recorded'],
          ['Requires reply', enquiries.requiresReply, 'Communication follow-up'],
          ['Escalated', enquiries.escalated, 'Manager involvement'],
          ['Manager review', enquiries.managerReview, 'Review flag present'],
          ['Awaiting staff', enquiries.awaitingStaff, 'Staff-facing status'],
        ]}
      >
        <Breakdown title="Enquiries by category" items={enquiries.byCategory} note="Recorded categories, not trend data" />
      </ReportSection>

      <ReportSection
        id="report-tasks-title"
        title="Tasks & follow-ups"
        subtitle="Derived V0.6 workload for this property"
        moduleName="Tasks"
        onOpen={onOpenModule}
        currentUser={currentUser}
        metrics={[
          ['Derived tasks', tasks.total, 'All deduplicated tasks'],
          ['Actionable', tasks.actionable, 'Work not marked complete'],
          ['Completed', tasks.completed, 'No further action needed'],
          ['High urgency', tasks.highUrgency, 'Actionable high-priority work'],
          ['Enquiry follow-ups', tasks.enquiryFollowUps, 'Tasks derived from enquiries'],
          ['Operational / attention', `${tasks.operational} / ${tasks.attention}`, 'Operational tasks / standalone attention'],
        ]}
      />

      {canAccessModule(currentUser, 'Today') && (
        <section className="panel reportAttention" aria-labelledby="report-attention-title">
          <div className="panelhead">
            <div><h3 id="report-attention-title"><TriangleAlert size={18} /> Operational attention ({attention.length})</h3><p>Existing Today attention records requiring management awareness</p></div>
            <DrillDown moduleName="Today" onOpen={onOpenModule} currentUser={currentUser} />
          </div>
          <div className="reportAttentionList">
            {attention.map((item) => (
              <article key={item.id}>
                <span className={`reportSeverity severity${item.severity}`}>{item.severity}</span>
                <div><h4>{item.title}</h4><p>{item.type} · {item.status}{item.linkedBookingReference ? ` · ${item.linkedBookingReference}` : ''}</p></div>
              </article>
            ))}
          </div>
        </section>
      )}
      <p className="readOnlyNote">Read-only V0.7 operational report. No report, booking, guest, enquiry or task data can be edited or exported from this view.</p>
    </div>
  );
}
