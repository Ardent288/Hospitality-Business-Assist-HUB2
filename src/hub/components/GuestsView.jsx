import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getConnectionStatusName, getEnvironmentName, getProviderName } from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getGuestsForProperty, getGuestSummaryCards } from '../data/guestData.js';

const STAY_FILTERS = [
  ['all', 'All'], ['arriving', 'Arriving'], ['in_house', 'In house'], ['departing', 'Departing today'],
  ['future', 'Future'], ['previous', 'Departed / previous'], ['no_active', 'No active booking']
];
const TYPE_FILTERS = [['all', 'All'], ['first', 'First stay'], ['repeat', 'Repeat guest']];
const ACTION_FILTERS = [
  ['all', 'All', () => true],
  ['open', 'Open enquiry', (guest) => guest.openEnquiries.length > 0],
  ['attention', 'Requires attention', (guest) => guest.requiresAttention],
  ['balance', 'Balance review', (guest) => guest.currentBalanceSummary.hasBalance],
  ['accessibility', 'Accessibility note', (guest) => guest.accessibilityNotesPresent]
];
const STAY_LABELS = {
  arriving: 'Arriving today', in_house: 'In house', departing: 'Departing today', future: 'Future',
  previous: 'Departed / previous', no_active: 'No active booking'
};

function ContextStrip({ property, operationalDate }) {
  return <section className="panel todayContext" aria-label="Property and guest data context">
    <dl>
      <div><dt>Property</dt><dd>{property.name}{property.isSynthetic ? ' (Demonstration)' : ''}</dd></div>
      <div><dt>PMS</dt><dd>{getProviderName(property.pmsProvider)}</dd></div>
      <div><dt>Environment</dt><dd>{getEnvironmentName(property.connectionEnvironment)}</dd></div>
      <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
      <div><dt>Data</dt><dd>Synthetic only</dd></div>
      <div><dt>Operational date</dt><dd>{operationalDate ? formatAuDate(operationalDate) : 'Unavailable'}</dd></div>
    </dl>
    <p>Established synthetic guest records only. Prospects remain in Enquiries and are not converted into guests. No live PMS connection exists.</p>
  </section>;
}

function Pill({ children, tone }) {
  return <span className={`pill statusPill ${tone || ''}`}>{children}</span>;
}

const statusTone = (status) => status === 'Escalated' ? 'urgent' : status === 'Resolved' || status === 'Departed' ? '' : 'warn';

function BookingCard({ booking, title }) {
  const party = `${booking.adultCount} adult${booking.adultCount === 1 ? '' : 's'}, ${booking.childCount} child${booking.childCount === 1 ? '' : 'ren'}, ${booking.infantCount} infant${booking.infantCount === 1 ? '' : 's'}`;
  return <article className="guestBookingCard">
    <div className="guestCardHeading"><h4>{title}</h4><Pill tone={statusTone(booking.bookingStatus)}>{booking.bookingStatus}</Pill></div>
    <dl className="settingsGrid">
      <dt>Synthetic booking reference</dt><dd>{booking.externalReference}</dd>
      <dt>Site / accommodation</dt><dd>{booking.accommodationName} ({booking.accommodationCategory})</dd>
      <dt>Arrival</dt><dd>{formatAuDate(booking.arrivalDate)}</dd>
      <dt>Departure</dt><dd>{formatAuDate(booking.departureDate)}</dd>
      <dt>Check-in status</dt><dd>{booking.checkInStatus}</dd>
      <dt>Balance status</dt><dd>{booking.balanceDisplay} · {booking.balanceStatus}</dd>
      <dt>Party size</dt><dd>{booking.adultCount + booking.childCount + booking.infantCount} guests · {party}</dd>
      <dt>Special requirements</dt><dd>{booking.specialRequirements ? 'Recorded' : 'None recorded'}</dd>
    </dl>
    <p className="muted">Read-only booking context from the shared synthetic Today model.</p>
  </article>;
}

function EnquiryGroup({ title, enquiries, onViewEnquiry }) {
  if (!enquiries.length) return null;
  return <div className="guestEnquiryGroup">
    <h4>{title} ({enquiries.length})</h4>
    <div className="guestEnquiryList">{enquiries.map((enquiry) => <article key={enquiry.id}>
      <div className="guestCardHeading"><b>{enquiry.id}</b><Pill tone={statusTone(enquiry.status)}>{enquiry.status}</Pill></div>
      <h5>{enquiry.subject}</h5>
      <p>{enquiry.category} · {enquiry.priority} priority · Received {enquiry.receivedDisplay}</p>
      <button type="button" className="rowAction" onClick={() => onViewEnquiry(enquiry.id)} aria-label={`View enquiry ${enquiry.id}: ${enquiry.subject}`}>View enquiry</button>
    </article>)}</div>
  </div>;
}

function GuestDetail({ guest, panelRef, onClose, onViewEnquiry }) {
  const currentBooking = guest.currentOrNextBooking;
  const currentTitle = currentBooking && guest.currentBookings.includes(currentBooking) ? 'Current booking' : 'Next booking';
  const currentTasks = guest.operationalTasks.filter((task) => task.status !== 'Complete');
  return <section className="panel detailPanel guestDetail" tabIndex={-1} ref={panelRef} aria-labelledby="guest-detail-title" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
    <div className="panelhead">
      <div><h3 id="guest-detail-title">{guest.displayName}</h3><p><b>Synthetic demonstration guest</b> · Read-only Guest Context</p></div>
      <button type="button" onClick={onClose} aria-label={`Close guest context for ${guest.displayName}`}><X size={16} /> Close</button>
    </div>
    <dl className="settingsGrid guestIdentity">
      <dt>Synthetic guest reference</dt><dd>{guest.externalReference}</dd>
      <dt>Guest type</dt><dd>{guest.repeatGuest ? 'Repeat guest' : 'First stay'}</dd>
      <dt>Communication preference</dt><dd>{guest.communicationPreference}</dd>
      <dt>Masked mobile</dt><dd>{guest.mobileMasked}</dd>
      <dt>Masked email</dt><dd>{guest.emailMasked}</dd>
      <dt>Current balance summary</dt><dd>{guest.currentBalanceSummary.display} · {guest.currentBalanceSummary.status}</dd>
    </dl>

    <section className="guestContextSection" aria-labelledby="guest-current-booking">
      <h4 id="guest-current-booking">CURRENT / NEXT BOOKING</h4>
      {currentBooking ? <BookingCard booking={currentBooking} title={currentTitle} /> : <p className="emptyTable">No current or future booking is linked to this guest.</p>}
    </section>

    <section className="guestContextSection" aria-labelledby="guest-booking-history">
      <h4 id="guest-booking-history">BOOKING HISTORY</h4>
      {guest.previousBookings.length
        ? guest.previousBookings.map((booking) => <BookingCard key={booking.id} booking={booking} title="Previous / departed booking" />)
        : <p className="emptyTable">No previous bookings are recorded in the shared synthetic dataset.</p>}
    </section>

    <section className="guestContextSection" aria-labelledby="guest-enquiries">
      <h4 id="guest-enquiries">ENQUIRIES</h4>
      {!guest.enquiries.length ? <p className="emptyTable">No enquiries are linked to this established guest. Prospects are not included.</p> : <>
        <EnquiryGroup title="Open enquiries" enquiries={guest.openEnquiries} onViewEnquiry={onViewEnquiry} />
        <EnquiryGroup title="Resolved enquiries" enquiries={guest.resolvedEnquiries} onViewEnquiry={onViewEnquiry} />
      </>}
    </section>

    <section className="guestContextSection" aria-labelledby="guest-operational-notes">
      <h4 id="guest-operational-notes">OPERATIONAL NOTES / FLAGS</h4>
      {guest.operationalFlags.length
        ? <div className="guestFlags" aria-label="Operational flags">{guest.operationalFlags.map((flag) => <Pill key={flag} tone={guest.attentionReasons.includes(flag) ? 'warn' : ''}>{flag}</Pill>)}</div>
        : <p className="emptyTable">No operational flags are derived from the current synthetic records.</p>}
      {guest.accessibilityNotesPresent && <p className="accessibilityFact"><b>Accessibility information recorded</b></p>}
      {currentTasks.length ? <div className="guestTasks"><h5>Current linked tasks</h5><ul>{currentTasks.map((task) => <li key={task.id}><b>{task.title}</b><span>{task.category} · {task.status} · Due {task.dueTime || 'time not recorded'}</span></li>)}</ul></div>
        : <p className="muted">No open operational tasks are linked to this guest’s bookings.</p>}
    </section>

    <section className="guestContextSection guestTimeline" aria-labelledby="guest-timeline">
      <h4 id="guest-timeline">ACTIVITY TIMELINE</h4>
      <p className="muted">HBA-derived operational view from shared synthetic bookings, enquiries and linked tasks. This is not a native NewBook activity history.</p>
      {guest.activityTimeline.length ? <ol>{guest.activityTimeline.map((event) => <li key={event.id}>
        <span className="timelineSource">{event.sourceType}</span>
        <b>{event.title}</b>
        <time>{event.timestampDisplay}</time>
        <p>{event.description}</p>
      </li>)}</ol> : <p className="emptyTable">No timeline events can be derived from the current synthetic records.</p>}
    </section>
    <p className="readOnlyNote">Read-only V0.5 context. Guest, booking, payment and communication changes are unavailable.</p>
  </section>;
}

function GuestSelect({ id, label, value, onChange, options }) {
  return <div className="selectField"><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([key, text]) => <option value={key} key={key}>{text}</option>)}</select></div>;
}

export function GuestsView({ property, propertyContext, initialGuestId, onViewEnquiry, onSelectionChange }) {
  const data = useMemo(() => getGuestsForProperty(propertyContext), [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]);
  const [query, setQuery] = useState('');
  const [stay, setStay] = useState('all');
  const [guestType, setGuestType] = useState('all');
  const [action, setAction] = useState('all');
  const [selectedId, setSelectedId] = useState(initialGuestId || null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const selected = data.guests.find((guest) => guest.id === selectedId) || null;

  useEffect(() => {
    setSelectedId(initialGuestId || null);
  }, [initialGuestId, propertyContext?.propertyId]);

  useEffect(() => {
    if (selected && panelRef.current) {
      panelRef.current.focus({ preventScroll: true });
      panelRef.current.scrollIntoView({ block: 'start' });
    }
  }, [selectedId]);
  useEffect(() => {
    if (!selectedId) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (data.state === 'error') {
    return <div className="content"><section className="panel emptyState" role="status"><h2>Guests are unavailable</h2><p>{data.message}</p></section></div>;
  }
  if (data.state === 'limited') {
    return <div className="content todayPage"><ContextStrip property={property} operationalDate={null} /><section className="panel emptyState" role="status"><h2>{property.name}</h2><p>{data.message}</p><p><b>Synthetic data only. Connection: {getConnectionStatusName(property.connectionStatus)}.</b></p></section></div>;
  }

  const term = query.trim().toLowerCase();
  const actionFilter = ACTION_FILTERS.find(([key]) => key === action);
  const rows = data.guests.filter((guest) => {
    const stayMatches = stay === 'all' || (stay === 'no_active' ? !guest.currentOrNextBooking : guest.stayStatus === stay);
    const typeMatches = guestType === 'all' || (guestType === 'repeat' ? guest.repeatGuest : !guest.repeatGuest);
    const searchValues = [guest.displayName, guest.id, guest.externalReference, guest.currentSiteOrAccommodation || '']
      .concat(guest.bookings.flatMap((booking) => [booking.externalReference, booking.accommodationName]))
      .concat(guest.enquiries.map((enquiry) => enquiry.subject));
    return stayMatches && typeMatches && actionFilter[2](guest) && (!term || searchValues.some((value) => value.toLowerCase().includes(term)));
  }).sort((a, b) => Number(b.requiresAttention) - Number(a.requiresAttention) || a.displayName.localeCompare(b.displayName));
  const filtered = Boolean(term) || stay !== 'all' || guestType !== 'all' || action !== 'all';
  const clearFilters = () => { setQuery(''); setStay('all'); setGuestType('all'); setAction('all'); };
  const open = (guest, trigger) => { triggerRef.current = trigger; onSelectionChange?.(guest.id); setSelectedId(guest.id); };
  const close = () => { onSelectionChange?.(null); setSelectedId(null); const trigger = triggerRef.current; if (trigger && trigger.isConnected) trigger.focus(); };

  return <div className="content todayPage guestsPage">
    <ContextStrip property={property} operationalDate={data.operationalDate} />
    <p className="syntheticBanner" role="note"><b>Synthetic demonstration dataset.</b> Guest Context is an HBA-normalised, read-only view over the existing V0.3 guests and bookings and V0.4 enquiries. Contact details remain masked.</p>

    <section className="cards todayCards guestCards" aria-label="Guest summary">
      {getGuestSummaryCards(data).map(([label, value, detail]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}
    </section>

    <section className="panel todayControls" aria-label="Guest search and filters">
      <div className="searchField"><label htmlFor="guest-search">Search this property (guest, guest ID, booking reference, site or enquiry subject)</label><input id="guest-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. Morgan, NBG-DEMO-2005, NB-DEMO-1005, E02" /></div>
      <div className="selectRow guestFilters">
        <GuestSelect id="guest-stay-filter" label="Stay status" value={stay} onChange={setStay} options={STAY_FILTERS} />
        <GuestSelect id="guest-type-filter" label="Guest type" value={guestType} onChange={setGuestType} options={TYPE_FILTERS} />
        <GuestSelect id="guest-action-filter" label="Action" value={action} onChange={setAction} options={ACTION_FILTERS.map(([key, label]) => [key, label])} />
      </div>
      <p className="filterStatus" role="status">Showing {rows.length} of {data.guests.length} established guests. <button type="button" className="clearFilters" onClick={clearFilters} disabled={!filtered}>Clear filters</button></p>
    </section>

    <div className={`guestLayout${selected || selectedId ? ' hasDetail' : ''}`}>
      <section className="panel tablepanel guestList" aria-labelledby="guest-list-title">
        <div className="panelhead"><div><h3 id="guest-list-title">Guests ({rows.length})</h3><p>Operational attention first · read-only</p></div></div>
        {!data.guests.length ? <p className="emptyTable">No guests are recorded for this property.</p>
          : !rows.length ? <p className="emptyTable">No guests match the current search or filters. Use Clear filters to return to all guests.</p>
          : <table className="guestTable"><caption className="srOnly">Established synthetic guests for the selected property</caption><thead><tr><th scope="col">Guest</th><th scope="col">Guest type</th><th scope="col">Current / next booking</th><th scope="col">Site / accommodation</th><th scope="col">Booking status</th><th scope="col">Balance status</th><th scope="col">Open enquiries</th><th scope="col">Attention</th><th scope="col">Action</th></tr></thead>
            <tbody>{rows.map((guest) => {
              const current = guest.currentOrNextBooking;
              const statusBooking = current || guest.previousBookings[0] || null;
              return <tr key={guest.id} className={guest.id === selectedId ? 'rowSelected' : ''} aria-current={guest.id === selectedId ? 'true' : undefined}>
                <td data-label="Guest"><b>{guest.displayName}</b><br /><small>{guest.id}</small></td>
                <td data-label="Guest type">{guest.repeatGuest ? 'Repeat guest' : 'First stay'}</td>
                <td data-label="Current / next booking">{current ? <span>{current.externalReference}<br /><small>{STAY_LABELS[guest.stayStatus]}</small></span> : 'No active booking'}</td>
                <td data-label="Site / accommodation">{guest.currentSiteOrAccommodation || 'No active site'}</td>
                <td data-label="Booking status">{statusBooking ? <Pill tone={statusTone(statusBooking.bookingStatus)}>{statusBooking.bookingStatus}</Pill> : 'No booking'}</td>
                <td data-label="Balance status"><span className={guest.currentBalanceSummary.hasBalance ? 'balanceReview' : ''}>{guest.currentBalanceSummary.display}<br /><small>{guest.currentBalanceSummary.status}</small></span></td>
                <td data-label="Open enquiries">{guest.openEnquiries.length}{guest.escalatedEnquiries.length ? ` (${guest.escalatedEnquiries.length} escalated)` : ''}</td>
                <td data-label="Attention">{guest.requiresAttention ? guest.attentionReasons.slice(0, 2).join(', ') : 'None'}</td>
                <td data-label="Action"><button type="button" className="rowAction" aria-label={`View guest ${guest.displayName}, ${guest.id}`} onClick={(event) => open(guest, event.currentTarget)}>View</button></td>
              </tr>;
            })}</tbody></table>}
      </section>
      {selected ? <GuestDetail guest={selected} panelRef={panelRef} onClose={close} onViewEnquiry={onViewEnquiry} />
        : selectedId ? <section className="panel emptyState" role="status"><h3>Guest unavailable</h3><p>The selected guest is not available for this property. No other property data has been loaded.</p><button type="button" className="rowAction" onClick={close}>Close guest context</button></section> : null}
    </div>
  </div>;
}

