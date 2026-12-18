import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getConnectionStatusName, getEnvironmentName, getProviderName } from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getEnquiriesForProperty, getEnquirySummaryCards } from '../data/enquiryData.js';
import { ENQUIRY_CATEGORIES, ENQUIRY_PRIORITIES, ENQUIRY_STATUSES } from '../data/enquiries/enquiryMapper.js';
import { buildSuggestedDraft } from '../data/enquiries/draftTemplates.js';

const ACTION_FILTERS = [
  ['all', 'All', () => true],
  ['reply', 'Requires reply', (e) => e.requiresReply],
  ['manager', 'Manager review', (e) => e.requiresManagerReview],
  ['pms', 'PMS check', (e) => e.requiresPmsCheck]
];

const priorityTone = (priority) => (priority === 'Urgent' ? 'urgent' : priority === 'High' ? 'warn' : '');
const statusTone = (status) => (status === 'Escalated' ? 'urgent' : status === 'Resolved' ? '' : 'warn');

function ContextStrip({ property }) {
  return <section className="panel todayContext" aria-label="Property and data context">
    <dl>
      <div><dt>Property</dt><dd>{property.name}{property.isSynthetic ? ' (Demonstration)' : ''}</dd></div>
      <div><dt>PMS</dt><dd>{getProviderName(property.pmsProvider)}</dd></div>
      <div><dt>Environment</dt><dd>{getEnvironmentName(property.connectionEnvironment)}</dd></div>
      <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
      <div><dt>Data</dt><dd>Synthetic only</dd></div>
      <div><dt>Communications</dt><dd>Not connected</dd></div>
    </dl>
    <p>Synthetic reception workspace. No email, phone, website, social media or Microsoft 365 service is connected.</p>
  </section>;
}

function Pill({ children, tone }) {
  return <span className={`pill statusPill ${tone || ''}`}>{children}</span>;
}

function LinkedBooking({ linked }) {
  if (linked.state === 'none') {
    return <section className="linkedBooking" aria-labelledby="linked-booking-title"><h4 id="linked-booking-title">Linked booking</h4><p>No booking is linked. This enquiry is not attached to an existing synthetic booking.</p></section>;
  }
  if (linked.state === 'unavailable') {
    return <section className="linkedBooking" aria-labelledby="linked-booking-title"><h4 id="linked-booking-title">Linked booking</h4><p role="status"><b>Linked booking unavailable.</b> Reference {linked.reference} was not found for this property.</p></section>;
  }
  const b = linked.booking;
  return <section className="linkedBooking" aria-labelledby="linked-booking-title">
    <h4 id="linked-booking-title">Linked booking</h4>
    <dl className="settingsGrid">
      <dt>Synthetic booking reference</dt><dd>{b.externalReference}</dd>
      <dt>Site / accommodation</dt><dd>{b.accommodationName} ({b.accommodationCategory})</dd>
      <dt>Arrival</dt><dd>{formatAuDate(b.arrivalDate)}</dd>
      <dt>Departure</dt><dd>{formatAuDate(b.departureDate)}</dd>
      <dt>Booking status</dt><dd>{b.bookingStatus}</dd>
      <dt>Balance</dt><dd>{b.balanceDisplay} · {b.balanceStatus}</dd>
    </dl>
    <p className="muted">Read-only. Booking details come from the Today synthetic data.</p>
  </section>;
}

function DraftReply({ enquiry, value, defaultValue, onChange, onReset, pmsName }) {
  const edited = value !== defaultValue;
  return <section className="draftReply" aria-labelledby="draft-title">
    <h4 id="draft-title">Draft Reply</h4>
    <p className="draftLabel"><b>Suggested Draft</b> · Synthetic / Template-generated. No AI service is connected.</p>
    <label htmlFor="draft-text">Draft reply text (editable here only; not saved and not sent)</label>
    <textarea id="draft-text" rows={12} value={value} onChange={(event) => onChange(event.target.value)} />
    <div className="draftActions">
      <button type="button" onClick={onReset} disabled={!edited}>Reset draft</button>
      <button type="button" disabled aria-describedby="send-note">Send</button>
    </div>
    <p id="send-note" className="muted">Send is disabled. Sending is unavailable in V0.5 because no communications service is connected. Edits stay in this browser tab only.</p>
    {enquiry.requiresPmsCheck && <p className="pmsCheck"><b>PMS check required.</b> <button type="button" disabled aria-describedby="pms-note">Verify in {pmsName}</button><span id="pms-note" className="muted"> Not available in V0.5. HBA does not open or call {pmsName}, and does not state availability or pricing.</span></p>}
    {enquiry.requiresManagerReview && <p className="pmsCheck"><b>Manager review required</b> before any reply is sent. This is an HBA workflow flag.</p>}
  </section>;
}

function EnquiryDetail({ enquiry, panelRef, onClose, draftValue, defaultDraft, onDraftChange, onDraftReset, pmsName, onViewGuest }) {
  const requirements = [enquiry.requiresReply && 'Reply required', enquiry.requiresManagerReview && 'Manager review', enquiry.requiresPmsCheck && 'PMS check'].filter(Boolean);
  return <section className="panel detailPanel enquiryDetail" tabIndex={-1} ref={panelRef} aria-labelledby="enquiry-detail-title">
    <div className="panelhead">
      <div><h3 id="enquiry-detail-title">Enquiry {enquiry.id}</h3><p><b>Synthetic demonstration enquiry</b></p></div>
      <button type="button" onClick={onClose} aria-label="Close enquiry detail"><X size={16} /> Close</button>
    </div>
    <h4 className="detailSubject">{enquiry.subject}</h4>
    <dl className="settingsGrid">
      <dt>Guest</dt><dd>{enquiry.guestDisplayName}{enquiry.isProspectiveGuest ? ' (prospective guest, no guest record)' : ''}</dd>
      <dt>Contact (masked)</dt><dd>{enquiry.contactMasked ? `${enquiry.contactMasked.mobileMasked} · ${enquiry.contactMasked.emailMasked}` : 'Not recorded'}</dd>
      <dt>Preferred contact</dt><dd>{enquiry.communicationPreference}</dd>
      <dt>Channel</dt><dd>{enquiry.channel} (synthetic)</dd>
      <dt>Category</dt><dd>{enquiry.category}</dd>
      <dt>Status</dt><dd><Pill tone={statusTone(enquiry.status)}>{enquiry.status}</Pill></dd>
      <dt>Priority</dt><dd><Pill tone={priorityTone(enquiry.priority)}>{enquiry.priority}</Pill></dd>
      <dt>Received</dt><dd>{enquiry.receivedDisplay}</dd>
      <dt>Last activity</dt><dd>{enquiry.lastActivityDisplay}</dd>
      <dt>Assigned role</dt><dd>{enquiry.assignedRole}</dd>
      <dt>Action requirements</dt><dd>{requirements.length ? requirements.join(', ') : 'None'}</dd>
      <dt>Tags</dt><dd>{enquiry.tags.length ? enquiry.tags.join(', ') : 'None'}</dd>
    </dl>
    <div className="settingsSection guestNavigation">
      {enquiry.guestId && !enquiry.guestRecordMissing && onViewGuest
        ? <button type="button" className="rowAction" onClick={() => onViewGuest(enquiry.guestId)} aria-label={`View guest ${enquiry.guestDisplayName}, ${enquiry.guestId}`}>View guest</button>
        : enquiry.isProspectiveGuest
          ? <p><b>Prospective guest — no guest record exists.</b><br /><span className="muted">This prospect remains in Enquiries and has not been added to Guests.</span></p>
          : <p className="muted">Guest record unavailable for this property. No Guest Context link is available.</p>}
    </div>
    <section className="enquiryText" aria-labelledby="enquiry-text-title"><h4 id="enquiry-text-title">Enquiry text</h4><p>{enquiry.messageBody}</p></section>
    <LinkedBooking linked={enquiry.linkedBooking} />
    <section className="thread" aria-labelledby="thread-title">
      <h4 id="thread-title">Synthetic thread ({enquiry.thread.length})</h4>
      <ol>{enquiry.thread.map((entry) => <li key={entry.id} className={`threadItem ${entry.type}`}><b>{entry.typeLabel}</b><span>{entry.channel} · {entry.timestampDisplay}</span><p>{entry.body}</p></li>)}</ol>
    </section>
    <DraftReply enquiry={enquiry} value={draftValue} defaultValue={defaultDraft} onChange={onDraftChange} onReset={onDraftReset} pmsName={pmsName} />
  </section>;
}

export function EnquiriesView({ property, propertyContext, initialEnquiryId, onViewGuest, onSelectionChange }) {
  const data = useMemo(() => getEnquiriesForProperty(propertyContext), [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const [category, setCategory] = useState('All');
  const [priority, setPriority] = useState('All');
  const [action, setAction] = useState('all');
  const [selectedId, setSelectedId] = useState(initialEnquiryId || null);
  const [drafts, setDrafts] = useState({});
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  const selected = data.enquiries.find((item) => item.id === selectedId) || null;
  useEffect(() => {
    setSelectedId(initialEnquiryId || null);
  }, [initialEnquiryId, propertyContext?.propertyId]);
  useEffect(() => { if (selected && panelRef.current) panelRef.current.focus(); }, [selectedId]);
  useEffect(() => {
    if (!selectedId) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (data.state === 'error') {
    return <div className="content"><section className="panel emptyState" role="status"><h2>Enquiries are unavailable</h2><p>{data.message}</p></section></div>;
  }
  if (data.state === 'limited') {
    return <div className="content"><ContextStrip property={property} /><section className="panel emptyState" role="status"><h2>{property.name}</h2><p>{data.message}</p><p><b>Synthetic data only. Connection: {getConnectionStatusName(property.connectionStatus)}.</b></p></section></div>;
  }

  const pmsName = getProviderName(property.pmsProvider);
  const term = query.trim().toLowerCase();
  const actionFilter = ACTION_FILTERS.find(([key]) => key === action);
  const rows = data.enquiries.filter((e) =>
    (status === 'All' || e.status === status) && (category === 'All' || e.category === category) && (priority === 'All' || e.priority === priority) && actionFilter[2](e) &&
    (!term || [e.guestDisplayName, e.subject, e.category, e.id, e.linkedBookingReference || ''].some((v) => v.toLowerCase().includes(term))));
  const filtered = term || status !== 'All' || category !== 'All' || priority !== 'All' || action !== 'all';
  const clearFilters = () => { setQuery(''); setStatus('All'); setCategory('All'); setPriority('All'); setAction('all'); };
  const cards = getEnquirySummaryCards(data.summary);

  const defaultDraft = selected ? buildSuggestedDraft(selected, { propertyName: property.name, pmsProviderName: pmsName }) : '';
  const draftValue = selected ? (drafts[selected.id] ?? defaultDraft) : '';
  const open = (enquiry, trigger) => { triggerRef.current = trigger; onSelectionChange?.(enquiry.id); setSelectedId(enquiry.id); };
  const close = () => { onSelectionChange?.(null); setSelectedId(null); const t = triggerRef.current; if (t && t.isConnected) t.focus(); };
  const select = (id, label, value, setter, options) => <div className="selectField"><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={(e) => setter(e.target.value)}>{options}</select></div>;

  return <div className="content todayPage">
    <ContextStrip property={property} />
    <p className="syntheticBanner" role="note"><b>Synthetic demonstration dataset.</b> All enquiries, guests, messages and contact details are fictional. Nothing is read from or sent to NewBook, Outlook or any other service.</p>

    <section className="cards todayCards" aria-label="Enquiry summary">
      {cards.map(([label, value, detail]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}
    </section>

    <section className="panel todayControls" aria-label="Enquiry search and filters">
      <div className="searchField"><label htmlFor="enquiry-search">Search enquiries (guest, subject, category, enquiry ID or booking reference)</label><input id="enquiry-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Morgan, ENQ-DEMO-5001, NB-DEMO-1004" /></div>
      <div className="selectRow">
        {select('filter-status', 'Status', status, setStatus, ['All', ...ENQUIRY_STATUSES].map((v) => <option key={v}>{v}</option>))}
        {select('filter-category', 'Category', category, setCategory, ['All', ...ENQUIRY_CATEGORIES].map((v) => <option key={v}>{v}</option>))}
        {select('filter-priority', 'Priority', priority, setPriority, ['All', ...ENQUIRY_PRIORITIES].map((v) => <option key={v}>{v}</option>))}
        {select('filter-action', 'Requires action', action, setAction, ACTION_FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>))}
      </div>
      <p className="filterStatus" role="status">{filtered ? `Showing ${rows.length} of ${data.enquiries.length} enquiries.` : `Showing all ${data.enquiries.length} enquiries.`} {filtered && <button type="button" onClick={clearFilters}>Clear filters</button>}</p>
    </section>

    <div className={`enqLayout${selected ? ' hasDetail' : ''}`}>
      <section className="panel tablepanel" aria-labelledby="enquiry-list-title">
        <div className="panelhead"><div><h3 id="enquiry-list-title">Enquiries ({rows.length})</h3><p>Newest first · read-only</p></div></div>
        {!data.enquiries.length ? <p className="emptyTable">No enquiries are recorded for this property.</p>
          : !rows.length ? <p className="emptyTable">No enquiries match the current filters.</p>
          : <table><caption className="srOnly">Enquiries</caption><thead><tr><th scope="col">Guest</th><th scope="col">Subject</th><th scope="col">Category</th><th scope="col">Channel</th><th scope="col">Received</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Booking</th><th scope="col">Assigned</th><th scope="col">Reply</th><th scope="col">Action</th></tr></thead>
            <tbody>{rows.map((e) => <tr key={e.id} className={e.id === selectedId ? 'rowSelected' : ''} aria-current={e.id === selectedId ? 'true' : undefined}>
              <td>{e.guestDisplayName}</td>
              <td>{e.subject}<br /><small>{e.id}</small><br /><small>{e.messagePreview}</small></td>
              <td>{e.category}</td><td>{e.channel}</td><td>{e.receivedDisplay}</td>
              <td><Pill tone={statusTone(e.status)}>{e.status}</Pill></td>
              <td><Pill tone={priorityTone(e.priority)}>{e.priority}</Pill></td>
              <td>{e.linkedBooking.state === 'found' ? `Linked: ${e.linkedBooking.reference}` : e.linkedBooking.state === 'unavailable' ? 'Linked booking unavailable' : 'No booking'}</td>
              <td>{e.assignedRole}</td><td>{e.requiresReply ? 'Reply needed' : 'No reply needed'}</td>
              <td><button type="button" className="rowAction" aria-label={`View enquiry ${e.id} from ${e.guestDisplayName}: ${e.subject}`} onClick={(ev) => open(e, ev.currentTarget)}>View</button></td>
            </tr>)}</tbody></table>}
      </section>
      {selected && <EnquiryDetail enquiry={selected} panelRef={panelRef} onClose={close} draftValue={draftValue} defaultDraft={defaultDraft} pmsName={pmsName}
        onDraftChange={(text) => setDrafts((d) => ({ ...d, [selected.id]: text }))} onDraftReset={() => setDrafts((d) => { const n = { ...d }; delete n[selected.id]; return n; })} onViewGuest={onViewGuest} />}
    </div>
  </div>;
}
