import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  getConnectionStatusName,
  getEnvironmentName,
  getProviderName,
} from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getTasksForProperty, getTaskSummaryCards } from '../data/tasksData.js';

const STATUS_FILTERS = [
  ['all', 'All', () => true],
  ['open', 'Open', (task) => task.status === 'Open'],
  ['in_progress', 'In progress', (task) => task.status === 'In progress'],
  ['complete', 'Complete', (task) => task.status === 'Complete'],
  ['new', 'New', (task) => task.status === 'New'],
  ['in_review', 'In review', (task) => task.status === 'In review'],
  ['awaiting_staff', 'Awaiting staff', (task) => task.status === 'Awaiting staff'],
  ['escalated', 'Escalated', (task) => task.status === 'Escalated'],
  ['awaiting_guest', 'Awaiting guest', (task) => task.status === 'Awaiting guest'],
];
const SOURCE_FILTERS = [
  ['all', 'All', () => true],
  ['operational', 'Operational task', (task) => task.source === 'Operational task'],
  ['attention', 'Attention item', (task) => task.source === 'Attention item'],
  ['enquiry', 'Enquiry follow-up', (task) => task.source === 'Enquiry follow-up'],
];
const URGENCY_FILTERS = [
  ['all', 'All', () => true],
  ['high', 'High urgency', (task) => task.urgency === 'high'],
  ['medium', 'Medium urgency', (task) => task.urgency === 'medium'],
  ['low', 'Low urgency', (task) => task.urgency === 'low'],
  ['none', 'Not rated', (task) => task.urgency === null],
];

function statusTone(status) {
  return status === 'Escalated' ? 'urgent' : status === 'Complete' || status === 'Resolved' ? '' : 'warn';
}

function urgencyTone(urgency) {
  return urgency === 'high' ? 'urgent' : urgency === 'medium' ? 'warn' : '';
}

function Pill({ children, tone }) {
  return <span className={`pill statusPill ${tone || ''}`}>{children}</span>;
}

function TaskSelect({ id, label, value, onChange, options }) {
  return (
    <div className="selectField">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
      </select>
    </div>
  );
}

function ContextStrip({ property, operationalDate }) {
  return (
    <section className="panel todayContext" aria-label="Property and task data context">
      <dl>
        <div><dt>Property</dt><dd>{property.name}{property.isSynthetic ? ' (Demonstration)' : ''}</dd></div>
        <div><dt>PMS</dt><dd>{getProviderName(property.pmsProvider)}</dd></div>
        <div><dt>Environment</dt><dd>{getEnvironmentName(property.connectionEnvironment)}</dd></div>
        <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
        <div><dt>Data</dt><dd>Synthetic only</dd></div>
        <div><dt>Operational date</dt><dd>{operationalDate ? formatAuDate(operationalDate) : 'Unavailable'}</dd></div>
      </dl>
      <p>Tasks and follow-ups are derived from existing synthetic HBA records for this property. No live PMS connection exists.</p>
    </section>
  );
}

function TaskDetail({ task, property, onClose, panelRef, onViewGuest, onViewEnquiry }) {
  return (
    <section
      className="panel detailPanel taskDetail"
      tabIndex={-1}
      ref={panelRef}
      aria-labelledby="task-detail-title"
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
    >
      <div className="panelhead">
        <div>
          <h3 id="task-detail-title">Task detail: {task.title}</h3>
          <p>{task.source} · {task.category}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close task detail"><X size={16} /> Close</button>
      </div>
      <dl className="settingsGrid">
        <div><dt>Source</dt><dd>{task.source}</dd></div>
        <div><dt>Category</dt><dd>{task.category}</dd></div>
        <div><dt>Status</dt><dd><Pill tone={statusTone(task.status)}>{task.status}</Pill></dd></div>
        <div><dt>Priority</dt><dd>{task.priority}</dd></div>
        {task.urgency && <div><dt>Urgency</dt><dd><Pill tone={urgencyTone(task.urgency)}>{task.urgency[0].toUpperCase() + task.urgency.slice(1)}</Pill></dd></div>}
        <div><dt>Due time</dt><dd>{task.dueTime || 'None recorded'}</dd></div>
        <div><dt>Assigned role</dt><dd>{task.assignedRole || 'None recorded'}</dd></div>
        <div><dt>Property</dt><dd>{property.name}</dd></div>
        <div><dt>Site</dt><dd>{task.site ? task.site.displayName : 'No site linked'}</dd></div>
        <div>
          <dt>Guest</dt>
          <dd>
            {task.guestId ? (
              <button type="button" className="rowAction" onClick={() => onViewGuest(task.guestId)} aria-label={`View guest ${task.guestDisplayName}`}>
                View guest: {task.guestDisplayName}
              </button>
            ) : 'No guest linked'}
          </dd>
        </div>
        <div><dt>Booking</dt><dd>{task.linkedBookingReference || 'No booking linked'}</dd></div>
        <div>
          <dt>Enquiry</dt>
          <dd>
            {task.enquiryId ? (
              <button type="button" className="rowAction" onClick={() => onViewEnquiry(task.enquiryId)} aria-label={`View enquiry ${task.enquiryId}`}>
                View linked enquiry: {task.enquiryId}
              </button>
            ) : 'No enquiry linked'}
          </dd>
        </div>
      </dl>
      <section className="guestContextSection">
        <h4>Operational context</h4>
        <p>
          {task.source === 'Enquiry follow-up'
            ? `${task.dateTimeLabel}.`
            : task.source === 'Attention item'
              ? `Today attention item: ${task.notes || task.title}.`
              : `Operational task from Today's task list for ${property.shortName}.`}
        </p>
        {task.attentionContext && (
          <p>
            Also recorded as a Today attention item: <b>{task.attentionContext.title}</b> ({task.attentionContext.type}, {task.attentionContext.severity} severity). {task.attentionContext.recommendedReview}
          </p>
        )}
        {task.notes && task.source === 'Operational task' && <p><b>Task notes:</b> {task.notes}</p>}
      </section>
      <p className="readOnlyNote">
        Read-only HBA operational view. This task is derived from existing synthetic demonstration records for {property.shortName}; it is not a record from the property's PMS and no action can be taken from here.
      </p>
    </section>
  );
}

function tasksMatch(task, statusMatcher, sourceMatcher, urgencyMatcher, query) {
  if (!statusMatcher(task) || !sourceMatcher(task) || !urgencyMatcher(task)) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    task.title,
    task.category,
    task.source,
    task.status,
    task.priority,
    task.guestDisplayName,
    task.linkedBookingReference,
    task.enquiryId,
    task.site?.displayName,
    task.site?.siteNumber,
    task.assignedRole,
    task.notes,
    task.dateTime,
  ].filter(Boolean).join(' ').toLowerCase().includes(q);
}

export function TasksView({ property, propertyContext, operationalDate, openGuest, openEnquiry, initialTaskId, onSelectionChange }) {
  const data = useMemo(
    () => getTasksForProperty(propertyContext),
    [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]
  );
  const tasks = data.state === 'ok' ? data.tasks : [];
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [urgencyFilter, setUrgencyFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(initialTaskId || null);
  const panelRef = useRef(null);
  const triggerRef = useRef(null);
  const selected = tasks.find((task) => task.id === selectedId) || null;

  useEffect(() => {
    setSelectedId(initialTaskId || null);
  }, [initialTaskId, propertyContext?.propertyId]);

  const rows = useMemo(() => {
    const statusMatcher = STATUS_FILTERS.find(([key]) => key === statusFilter)[2];
    const sourceMatcher = SOURCE_FILTERS.find(([key]) => key === sourceFilter)[2];
    const urgencyMatcher = URGENCY_FILTERS.find(([key]) => key === urgencyFilter)[2];
    return tasks.filter((task) => tasksMatch(task, statusMatcher, sourceMatcher, urgencyMatcher, query));
  }, [tasks, statusFilter, sourceFilter, urgencyFilter, query]);

  const filtered = statusFilter !== 'all' || sourceFilter !== 'all' || urgencyFilter !== 'all' || query.trim() !== '';

  useEffect(() => {
    if (selected && panelRef.current) panelRef.current.focus();
  }, [selectedId]);

  function clearFilters() {
    setStatusFilter('all');
    setSourceFilter('all');
    setUrgencyFilter('all');
    setQuery('');
  }

  function openTaskDetail(task, trigger) {
    triggerRef.current = trigger;
    onSelectionChange?.(task.id);
    setSelectedId(task.id);
  }

  function closeDetail() {
    onSelectionChange?.(null);
    setSelectedId(null);
    const trigger = triggerRef.current;
    if (trigger?.isConnected) trigger.focus();
  }

  if (data.state === 'limited') {
    return (
      <div className="content tasksPage">
        <ContextStrip property={property} operationalDate={operationalDate} />
        <section className="panel placeholder">
          <h2>Tasks</h2>
          <p>{data.message}</p>
          <p>Switch to Bridport Seaside Caravan Park to see its derived task and follow-up list.</p>
        </section>
      </div>
    );
  }

  if (data.state !== 'ok') {
    return <div className="content tasksPage"><section className="panel placeholder"><h2>Tasks</h2><p>{data.message || 'Tasks are unavailable for the selected property.'}</p></section></div>;
  }

  const cards = getTaskSummaryCards(data);

  return (
    <div className="content tasksPage">
      <ContextStrip property={property} operationalDate={data.operationalDate || operationalDate} />
      <section className="cards taskCards" aria-label="Task summary">
        {cards.map(([label, value, detail]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}
      </section>
      <section className="panel taskControls" aria-label="Task search and filters">
        <div className="searchField">
          <label htmlFor="task-search">Search tasks (title, guest, booking, enquiry, site)</label>
          <input id="task-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. Morgan, G06, NB-DEMO-1012, ENQ-DEMO-5001" />
        </div>
        <div className="selectRow">
          <TaskSelect id="filter-status" label="Status" value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS} />
          <TaskSelect id="filter-source" label="Source" value={sourceFilter} onChange={setSourceFilter} options={SOURCE_FILTERS} />
          <TaskSelect id="filter-urgency" label="Urgency" value={urgencyFilter} onChange={setUrgencyFilter} options={URGENCY_FILTERS} />
        </div>
        <p className="filterStatus" role="status">
          {filtered ? `Showing ${rows.length} of ${tasks.length} tasks.` : `Showing all ${tasks.length} tasks.`}{' '}
          {filtered && <button type="button" className="clearFilters" onClick={clearFilters}>Clear filters</button>}
        </p>
      </section>
      <div className={`taskLayout${selected ? ' hasDetail' : ''}`}>
        <section className="panel tablepanel taskList" aria-labelledby="task-list-title">
          <div className="panelhead">
            <div><h3 id="task-list-title">Tasks ({rows.length})</h3><p>Urgency first · read-only</p></div>
          </div>
          {!tasks.length ? (
            <p className="emptyTable">No tasks are recorded for this property.</p>
          ) : !rows.length ? (
            <p className="emptyTable">No tasks match the current filters. Use Clear filters to return to all tasks.</p>
          ) : (
            <table className="taskTable">
              <caption className="srOnly">Derived tasks and follow-ups for the selected property</caption>
              <thead><tr><th scope="col">Task</th><th scope="col">Guest</th><th scope="col">Booking</th><th scope="col">Site</th><th scope="col">Enquiry</th><th scope="col">Status</th><th scope="col">Due</th><th scope="col">Action</th></tr></thead>
              <tbody>
                {rows.map((task) => (
                  <tr key={task.id} className={task.id === selectedId ? 'rowSelected' : ''} aria-current={task.id === selectedId ? 'true' : undefined}>
                    <td data-label="Task">{task.title}<br /><small>{task.id} · {task.source}</small></td>
                    <td data-label="Guest">{task.guestDisplayName || '—'}</td>
                    <td data-label="Booking">{task.linkedBookingReference || '—'}</td>
                    <td data-label="Site">{task.site ? task.site.displayName : '—'}</td>
                    <td data-label="Enquiry">{task.enquiryId || '—'}</td>
                    <td data-label="Status"><Pill tone={statusTone(task.status)}>{task.status}</Pill></td>
                    <td data-label="Due">{task.dateTime || '—'}</td>
                    <td data-label="Action">
                      <button type="button" className="rowAction" onClick={(event) => openTaskDetail(task, event.currentTarget)} aria-label={`View task ${task.id}: ${task.title}`}>View</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {selected && <TaskDetail task={selected} property={property} onClose={closeDetail} panelRef={panelRef} onViewGuest={openGuest} onViewEnquiry={openEnquiry} />}
      </div>
    </div>
  );
}
