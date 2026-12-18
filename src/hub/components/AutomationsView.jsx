import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, GitBranch, X } from 'lucide-react';
import { getConnectionStatusName, getProviderName } from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getAutomationsForProperty } from '../data/automationsData.js';
import { canAccessModule, filterAutomationRecords } from '../domain/accessControl.js';

const ALL = 'all';

function AutomationContext({ property, operationalDate }) {
  return (
    <section className="panel automationContext" aria-labelledby="automation-context-title">
      <div>
        <span className="reportEyebrow">Planning foundation · not executing</span>
        <h2 id="automation-context-title">Automation Centre</h2>
        <p>HBA-derived recommendations for {property.name}. V0.9 explains future automation opportunities; it does not enable, schedule or run them.</p>
      </div>
      <dl>
        <div><dt>Property</dt><dd>{property.name}</dd></div>
        <div><dt>PMS context</dt><dd>{getProviderName(property.pmsProvider)}</dd></div>
        <div><dt>Operational date</dt><dd>{operationalDate ? formatAuDate(operationalDate) : 'Unavailable'}</dd></div>
        <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
        <div><dt>Execution</dt><dd>Not available</dd></div>
      </dl>
    </section>
  );
}

function readinessTone(readiness) {
  return readiness === 'Needs integration' ? 'warn' : readiness === 'Needs approval' ? 'urgent' : '';
}

function FilterSelect({ id, label, value, onChange, options }) {
  return (
    <div className="selectField">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option value={option} key={option}>{option === ALL ? 'All' : option}</option>)}
      </select>
    </div>
  );
}

function SupportingRecordButton({ record, callbacks }) {
  const open = () => {
    if (record.module === 'Guests' && record.entityId) callbacks.onOpenGuest(record.entityId);
    else if (record.module === 'Enquiries' && record.entityId) callbacks.onOpenEnquiry(record.entityId);
    else if (record.module === 'Tasks' && record.entityId) callbacks.onOpenTask(record.entityId);
    else callbacks.onOpenModule(record.module);
  };
  return (
    <button type="button" className="rowAction" onClick={open} aria-label={`Open ${record.type} ${record.id}: ${record.title}`}>
      Open {record.module} <ArrowRight size={13} />
    </button>
  );
}

function AutomationDetail({ recommendation, onClose, panelRef, callbacks, currentUser }) {
  const supportingRecords = filterAutomationRecords(currentUser, recommendation.supportingRecords);
  return (
    <section className="panel detailPanel automationDetail" tabIndex={-1} ref={panelRef} aria-labelledby="automation-detail-title">
      <div className="panelhead">
        <div>
          <h3 id="automation-detail-title">{recommendation.title}</h3>
          <p>{recommendation.category} · {recommendation.readiness}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close automation recommendation">
          <X size={16} /> Close
        </button>
      </div>
      <dl className="settingsGrid">
        <div><dt>Current state</dt><dd><span className={`pill statusPill ${readinessTone(recommendation.readiness)}`}>{recommendation.readiness}</span></dd></div>
        <div><dt>Supporting records</dt><dd>{recommendation.supportingCount}</dd></div>
        <div><dt>Evidence source</dt><dd>{recommendation.sourceModule}</dd></div>
        <div><dt>Integration requirement</dt><dd>{recommendation.integrationRequirement}</dd></div>
        <div><dt>Approval requirement</dt><dd>{recommendation.approvalRequirement}</dd></div>
      </dl>
      <section className="automationExplanation">
        <h4>Current HBA behaviour</h4>
        <p>{recommendation.problem}</p>
        <h5>Detection condition</h5>
        <p>{recommendation.trigger}</p>
      </section>
      <section className="automationExplanation futureCapability">
        <h4>Future automation</h4>
        <p>{recommendation.futureAction}</p>
        <p><b>Planning only:</b> this future capability is not enabled, scheduled or running.</p>
      </section>
      <section className="automationEvidence" aria-labelledby="automation-evidence-title">
        <h4 id="automation-evidence-title">Supporting HBA records ({supportingRecords.length} visible of {recommendation.supportingCount})</h4>
        <div className="automationRecordList">
          {supportingRecords.map((record) => (
            <article key={`${record.type}-${record.id}`}>
              <div>
                <b>{record.title}</b>
                <span>{record.type} · {record.detail}</span>
              </div>
              <SupportingRecordButton record={record} callbacks={callbacks} />
            </article>
          ))}
          {!supportingRecords.length && <p className="muted">No supporting records are visible for this user's module permissions.</p>}
        </div>
      </section>
      <section className="automationLimitations">
        <h4>Limitations</h4>
        <p>{recommendation.limitations}</p>
      </section>
      <p className="readOnlyNote">Read-only automation planning recommendation. HBA V0.9 cannot run, enable, schedule, approve or execute this workflow.</p>
    </section>
  );
}

export function AutomationsView({
  property,
  propertyContext,
  operationalDate,
  initialAutomationId,
  onSelectionChange,
  onOpenModule,
  onOpenGuest,
  onOpenEnquiry,
  onOpenTask,
  currentUser,
}) {
  const data = useMemo(
    () => getAutomationsForProperty(propertyContext),
    [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]
  );
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  const [readiness, setReadiness] = useState(ALL);
  const [source, setSource] = useState(ALL);
  const [selectedId, setSelectedId] = useState(initialAutomationId || null);
  const panelRef = useRef(null);
  const triggerRef = useRef(null);
  const callbacks = { onOpenModule, onOpenGuest, onOpenEnquiry, onOpenTask };
  const recommendations = useMemo(
    () => (data.recommendations || []).filter((item) =>
      canAccessModule(currentUser, item.sourceModule) &&
      item.supportingRecords.every((record) => canAccessModule(currentUser, record.module))
    ),
    [data.recommendations, currentUser]
  );
  const selected = recommendations.find((item) => item.id === selectedId) || null;
  const visibleSummary = {
    recommendationCount: recommendations.length,
    supportingRecordCount: recommendations.reduce((total, item) => total + filterAutomationRecords(currentUser, item.supportingRecords).length, 0),
    candidateCount: recommendations.filter((item) => item.readiness === 'Candidate').length,
    integrationCount: recommendations.filter((item) => item.readiness === 'Needs integration').length,
    approvalCount: recommendations.filter((item) => item.readiness === 'Needs approval').length,
  };

  useEffect(() => {
    setSelectedId(initialAutomationId || null);
  }, [initialAutomationId, propertyContext?.propertyId]);

  useEffect(() => {
    if (selected && panelRef.current) panelRef.current.focus();
  }, [selectedId]);

  if (data.state === 'limited' || data.state === 'error') {
    return (
      <div className="content automationsPage">
        <AutomationContext property={property} operationalDate={operationalDate} />
        <section className="panel emptyState" role="status">
          <h2>Automation planning unavailable</h2>
          <p>{data.message}</p>
          <p>No automation recommendations are carried across from another property.</p>
        </section>
      </div>
    );
  }

  if (!recommendations.length) {
    return (
      <div className="content automationsPage">
        <AutomationContext property={property} operationalDate={data.operationalDate || operationalDate} />
        <section className="panel emptyState" role="status">
          <h2>No automation recommendations available</h2>
          <p>No recommendations are available for your current access.</p>
        </section>
      </div>
    );
  }

  const categoryOptions = [ALL, ...new Set(recommendations.map((item) => item.category))];
  const readinessOptions = [ALL, ...new Set(recommendations.map((item) => item.readiness))];
  const sourceOptions = [ALL, ...new Set(recommendations.map((item) => item.sourceModule))];
  const term = query.trim().toLowerCase();
  const rows = recommendations.filter((item) =>
    (category === ALL || item.category === category) &&
    (readiness === ALL || item.readiness === readiness) &&
    (source === ALL || item.sourceModule === source) &&
    (!term || [item.title, item.category, item.problem, item.trigger, item.sourceModule]
      .some((value) => value.toLowerCase().includes(term)))
  );
  const filtered = category !== ALL || readiness !== ALL || source !== ALL || Boolean(term);
  const clearFilters = () => { setQuery(''); setCategory(ALL); setReadiness(ALL); setSource(ALL); onSelectionChange?.(null); setSelectedId(null); };
  const open = (item, trigger) => { triggerRef.current = trigger; onSelectionChange?.(item.id); setSelectedId(item.id); };
  const close = () => { onSelectionChange?.(null); setSelectedId(null); const trigger = triggerRef.current; if (trigger?.isConnected) trigger.focus(); };

  return (
    <div className="content automationsPage">
      <AutomationContext property={property} operationalDate={data.operationalDate || operationalDate} />
      <p className="automationSafetyNote">
        <GitBranch size={15} /> Derived from authorized HBA modules. Recommendations describe possible future workflows; none are active, scheduled or executable in V0.9.
      </p>
      <section className="cards automationCards" aria-label="Automation planning summary">
        <article><span>Recommendations</span><strong>{visibleSummary.recommendationCount}</strong><small>Reusable concepts with current evidence</small></article>
        <article><span>Supporting records</span><strong>{visibleSummary.supportingRecordCount}</strong><small>Current HBA records across recommendations</small></article>
        <article><span>Candidates</span><strong>{visibleSummary.candidateCount}</strong><small>Plan-ready with existing operational data</small></article>
        <article><span>Needs integration</span><strong>{visibleSummary.integrationCount}</strong><small>Future PMS or communication dependency</small></article>
        <article><span>Needs approval</span><strong>{visibleSummary.approvalCount}</strong><small>Explicit future approval class</small></article>
      </section>

      <section className="panel automationControls" aria-label="Automation recommendation search and filters">
        <div className="searchField">
          <label htmlFor="automation-search">Search recommendations</label>
          <input id="automation-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. arrival, enquiry, task" />
        </div>
        <div className="selectRow">
          <FilterSelect id="automation-category" label="Category" value={category} onChange={setCategory} options={categoryOptions} />
          <FilterSelect id="automation-readiness" label="Readiness" value={readiness} onChange={setReadiness} options={readinessOptions} />
          <FilterSelect id="automation-source" label="Source" value={source} onChange={setSource} options={sourceOptions} />
        </div>
        <p className="filterStatus" role="status">
          {filtered ? `Showing ${rows.length} of ${recommendations.length} recommendations.` : `Showing all ${recommendations.length} recommendations.`}{' '}
          {filtered && <button type="button" className="clearFilters" onClick={clearFilters}>Clear filters</button>}
        </p>
      </section>

      <div className={`automationLayout${selected ? ' hasDetail' : ''}`}>
        <section className="panel automationList" aria-labelledby="automation-list-title">
          <div className="panelhead"><div><h3 id="automation-list-title">Recommendations ({rows.length})</h3><p>Planning only · no automation execution</p></div></div>
          {!rows.length ? <p className="emptyTable">No automation recommendations match the current filters.</p> : (
            <div className="automationRecommendationList">
              {rows.map((item) => (
                <article key={item.id} className={item.id === selectedId ? 'selected' : ''}>
                  <div className="automationRecommendationTop">
                    <div>
                      <span>{item.category}</span>
                      <h4>{item.title}</h4>
                    </div>
                    <span className={`pill statusPill ${readinessTone(item.readiness)}`}>{item.readiness}</span>
                  </div>
                  <p>{item.problem}</p>
                  <dl>
                    <div><dt>Evidence</dt><dd>{item.supportingCount} current record{item.supportingCount === 1 ? '' : 's'}</dd></div>
                    <div><dt>Source</dt><dd>{item.sourceModule}</dd></div>
                    <div><dt>Future action</dt><dd>{item.futureAction}</dd></div>
                  </dl>
                  <button type="button" className="rowAction" onClick={(event) => open(item, event.currentTarget)} aria-label={`View automation recommendation ${item.id}: ${item.title}`}>View recommendation <ArrowRight size={13} /></button>
                </article>
              ))}
            </div>
          )}
        </section>
        {selected && <AutomationDetail recommendation={selected} onClose={close} panelRef={panelRef} callbacks={callbacks} currentUser={currentUser} />}
      </div>
    </div>
  );
}
