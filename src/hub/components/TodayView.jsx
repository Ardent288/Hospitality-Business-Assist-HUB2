import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import { getConnectionStatusName, getEnvironmentName, getProviderName } from '../domain/parks.js';
import { formatAuDate } from '../domain/dateHelpers.js';
import { getTodayDataForProperty, getTodaySummaryCards } from '../data/todayData.js';

const FILTERS = [
  ['all', 'All', () => true],
  ['attention', 'Requires attention', (b) => b.requiresAttention],
  ['balance', 'Balance outstanding', (b) => b.hasBalance],
  ['late', 'Late arrival', (b) => b.isLateArrival],
  ['checkedIn', 'Checked in', (b) => b.checkInStatus === 'Checked in'],
  ['notCheckedIn', 'Not checked in', (b) => b.checkInStatus !== 'Checked in'],
  ['siteReady', 'Site ready', (b) => b.siteReady],
  ['siteNotReady', 'Site not ready', (b) => !b.siteReady]
];

function ContextStrip({ property, operationalDate }) {
  return <section className="panel todayContext" aria-label="Property and data context">
    <dl>
      <div><dt>Property</dt><dd>{property.name}{property.isSynthetic ? ' (Demonstration)' : ''}</dd></div>
      <div><dt>PMS</dt><dd>{getProviderName(property.pmsProvider)}</dd></div>
      <div><dt>Environment</dt><dd>{getEnvironmentName(property.connectionEnvironment)}</dd></div>
      <div><dt>Connection</dt><dd>{getConnectionStatusName(property.connectionStatus)}</dd></div>
      <div><dt>Data</dt><dd>Synthetic only</dd></div>
      <div><dt>Operational date</dt><dd>{operationalDate ? formatAuDate(operationalDate) : 'Unavailable'}</dd></div>
    </dl>
    <p>Read-only synthetic NewBook-aligned demonstration. No live PMS connection exists.</p>
  </section>;
}

function Status({ children, tone }) {
  return <span className={`pill statusPill ${tone || ''}`}>{children}</span>;
}

function bookingTone(status) {
  return status === 'Departing' ? 'warn' : '';
}

function BookingDetail({ booking, onClose, panelRef, onViewGuest }) {
  const party = `${booking.adultCount} adult${booking.adultCount === 1 ? '' : 's'}, ${booking.childCount} child${booking.childCount === 1 ? '' : 'ren'}, ${booking.infantCount} infant${booking.infantCount === 1 ? '' : 's'}, ${booking.vehicleCount} vehicle${booking.vehicleCount === 1 ? '' : 's'}`;
  return <section className="panel detailPanel" tabIndex={-1} ref={panelRef} aria-labelledby="booking-detail-title" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
    <div className="panelhead">
      <div><h3 id="booking-detail-title">Booking summary: {booking.externalReference}</h3><p>Synthetic NewBook-aligned demonstration record</p></div>
      <button type="button" onClick={onClose} aria-label="Close booking summary"><X size={16} /> Close</button>
    </div>
    <dl className="settingsGrid">
      <dt>Synthetic NewBook reference</dt><dd>{booking.externalReference}</dd>
      <dt>Guest</dt><dd>{booking.guestDisplayName}</dd>
      <dt>Site / accommodation</dt><dd>{booking.accommodationName} ({booking.accommodationCategory})</dd>
      <dt>Arrival</dt><dd>{formatAuDate(booking.arrivalDate)}</dd>
      <dt>Departure</dt><dd>{formatAuDate(booking.departureDate)}</dd>
      <dt>ETA</dt><dd>{booking.estimatedArrivalTime || 'Not applicable'}</dd>
      <dt>Booking status</dt><dd>{booking.bookingStatus}</dd>
      <dt>Check-in status</dt><dd>{booking.checkInStatus}</dd>
      <dt>Party</dt><dd>{party}</dd>
      <dt>Balance</dt><dd>{booking.balanceDisplay} · {booking.balanceStatus}</dd>
      <dt>Booking source</dt><dd>{booking.bookingSource}</dd>
      <dt>Special requirements</dt><dd>{booking.specialRequirements || 'None recorded'}</dd>
      <dt>Operational notes</dt><dd>{booking.operationalNotes || 'None recorded'}</dd>
    </dl>
    <div className="settingsSection">
      {onViewGuest && booking.guestId && <p><button type="button" className="rowAction" onClick={() => onViewGuest(booking.guestId)} aria-label={`View guest ${booking.guestDisplayName}, ${booking.guestId}`}>View guest</button></p>}
      <p><button type="button" disabled aria-describedby="future-note">Edit / check-in / payment actions</button></p>
      <p id="future-note">Future capability: HBA Admin Hub V0.5 is read-only and cannot change bookings, process payments or contact guests.</p>
    </div>
  </section>;
}

function AttentionCell({ booking }) {
  const flags = [];
  if (booking.requiresAttention) flags.push('Review');
  if (booking.isLateArrival) flags.push('Late arrival');
  return flags.length ? <Status tone="warn">{flags.join(', ')}</Status> : <span className="muted">None</span>;
}

function BalanceCell({ booking }) {
  return booking.hasBalance
    ? <span><b>{booking.balanceDisplay}</b><br /><small>Balance requires staff review</small></span>
    : <span>{booking.balanceDisplay}<br /><small>Paid / no balance</small></span>;
}

function ViewButton({ booking, onView }) {
  return <button type="button" className="rowAction" onClick={(event) => onView(booking, event.currentTarget)} aria-label={`View booking ${booking.externalReference} for ${booking.guestDisplayName}`}>View</button>;
}

function BookingTable({ id, title, caption, rows, columns, empty, onView }) {
  return <section className="panel tablepanel" aria-labelledby={id}>
    <div className="panelhead"><div><h3 id={id}>{title} ({rows.length})</h3><p>{caption}</p></div></div>
    {rows.length ? <table><caption className="srOnly">{title}</caption><thead><tr>{columns.map((c) => <th scope="col" key={c.label}>{c.label}</th>)}<th scope="col">Action</th></tr></thead>
      <tbody>{rows.map((b) => <tr key={b.id}>{columns.map((c) => <td key={c.label}>{c.render(b)}</td>)}<td><ViewButton booking={b} onView={onView} /></td></tr>)}</tbody></table>
      : <p className="emptyTable">{empty}</p>}
  </section>;
}

const guestsText = (b) => `${b.adultCount + b.childCount + b.infantCount}`;

const arrivalColumns = [
  { label: 'Site / accommodation', render: (b) => <span>{b.accommodationName}<br /><small>{b.accommodationCategory}</small></span> },
  { label: 'Guest', render: (b) => b.guestDisplayName },
  { label: 'ETA', render: (b) => b.estimatedArrivalTime },
  { label: 'Booking status', render: (b) => <Status>{b.bookingStatus}</Status> },
  { label: 'Check-in status', render: (b) => b.checkInStatus },
  { label: 'Guests', render: guestsText },
  { label: 'Balance', render: (b) => <BalanceCell booking={b} /> },
  { label: 'Attention', render: (b) => <AttentionCell booking={b} /> }
];

const departureColumns = [
  { label: 'Site / accommodation', render: (b) => <span>{b.accommodationName}<br /><small>{b.accommodationCategory}</small></span> },
  { label: 'Guest', render: (b) => b.guestDisplayName },
  { label: 'Due out', render: (b) => b.dueOutTime },
  { label: 'Departure status', render: (b) => <Status tone={bookingTone(b.bookingStatus)}>{b.bookingStatus}</Status> },
  { label: 'Balance', render: (b) => <BalanceCell booking={b} /> },
  { label: 'Site status', render: (b) => b.siteStatusText },
  { label: 'Attention', render: (b) => <AttentionCell booking={b} /> }
];

const inHouseColumns = [
  { label: 'Site / accommodation', render: (b) => b.accommodationName },
  { label: 'Guest', render: (b) => b.guestDisplayName },
  { label: 'Departs', render: (b) => formatAuDate(b.departureDate) },
  { label: 'Booking status', render: (b) => <Status>{b.bookingStatus}</Status> },
  { label: 'Guests', render: guestsText },
  { label: 'Site status', render: (b) => b.siteStatusText }
];

export function TodayView({ property, propertyContext, onViewGuest }) {
  const data = useMemo(() => getTodayDataForProperty(propertyContext), [propertyContext?.organisationId, propertyContext?.propertyId, propertyContext?.pmsProvider]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  const allBookings = useMemo(() => [...data.arrivals, ...data.departures, ...data.inHouse], [data]);
  const selected = allBookings.find((b) => b.id === selectedId) || null;

  useEffect(() => { if (selected && panelRef.current) panelRef.current.focus(); }, [selectedId]);

  if (data.state === 'error') {
    return <div className="content"><section className="panel emptyState" role="status"><h2>Today is unavailable</h2><p>{data.message}</p></section></div>;
  }

  if (data.state === 'limited') {
    return <div className="content">
      <ContextStrip property={property} operationalDate={null} />
      <section className="panel emptyState" role="status"><h2>{property.name}</h2><p>{data.message}</p><p><b>Synthetic data only. Connection: {getConnectionStatusName(property.connectionStatus)}.</b></p></section>
    </div>;
  }

  const activeFilter = FILTERS.find(([key]) => key === filter);
  const term = query.trim().toLowerCase();
  const matches = (b) => activeFilter[2](b) && (!term || [b.guestDisplayName, b.accommodationName, b.externalReference].some((v) => v.toLowerCase().includes(term)));
  const arrivals = data.arrivals.filter(matches);
  const departures = data.departures.filter(matches);
  const inHouse = data.inHouse.filter(matches);
  const filtered = filter !== 'all' || term;
  const cards = getTodaySummaryCards(data);

  const openDetail = (booking, trigger) => { triggerRef.current = trigger; setSelectedId(booking.id); };
  const closeDetail = () => { setSelectedId(null); const trigger = triggerRef.current; if (trigger && trigger.isConnected) trigger.focus(); };

  return <div className="content todayPage">
    <ContextStrip property={property} operationalDate={data.operationalDate} />
    <p className="syntheticBanner" role="note"><b>Synthetic demonstration dataset.</b> All guests, bookings, sites, balances and tasks are fictional. Nothing is read from or written to NewBook.</p>

    <section className="cards todayCards" aria-label="Today summary">
      {cards.map(([label, value, detail]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}
    </section>

    <section className="panel attention" aria-labelledby="attention-title">
      <div className="panelhead"><h3 id="attention-title"><TriangleAlert size={19} />Attention required ({data.attentionItems.length})</h3></div>
      {data.attentionItems.length ? data.attentionItems.map((item) => <div className="attentionrow attentionDetail" key={item.id}>
        <b aria-label={`Severity ${item.severity}`}>{item.severity[0]}</b>
        <div><strong>{item.title}</strong><span>{item.type} · {item.severity} severity · {item.status}</span><span>{item.description} {item.recommendedReview}</span></div>
      </div>) : <p className="emptyTable">No attention items for this property today.</p>}
    </section>

    <section className="panel todayControls" aria-label="Filters and search">
      <div className="searchField"><label htmlFor="today-search">Search this property (guest, site or reference)</label><input id="today-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Morgan, B07, NB-DEMO-1002" /></div>
      <div role="group" aria-label="Filter bookings" className="filterGroup">
        {FILTERS.map(([key, label]) => <button type="button" key={key} aria-pressed={filter === key} className={filter === key ? 'filterOn' : ''} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      <p className="filterStatus" role="status">{filtered ? `Showing ${arrivals.length + departures.length + inHouse.length} matching booking rows.` : 'Showing all bookings.'} {filtered && <button type="button" onClick={() => { setFilter('all'); setQuery(''); }}>Clear filters (return to All)</button>}</p>
    </section>

    {selected && <BookingDetail booking={selected} onClose={closeDetail} panelRef={panelRef} onViewGuest={onViewGuest} />}

    <BookingTable id="arrivals-title" title="Arrivals" caption={`Due to arrive ${formatAuDate(data.operationalDate)}`} rows={arrivals} columns={arrivalColumns} empty={filtered ? 'No arrivals match the current filters.' : 'No arrivals today.'} onView={openDetail} />
    <BookingTable id="departures-title" title="Departures" caption={`Due to depart ${formatAuDate(data.operationalDate)}`} rows={departures} columns={departureColumns} empty={filtered ? 'No departures match the current filters.' : 'No departures today.'} onView={openDetail} />
    <BookingTable id="inhouse-title" title="Currently in house" caption="Guests staying beyond today" rows={inHouse} columns={inHouseColumns} empty={filtered ? 'No in-house bookings match the current filters.' : 'No other guests are in house.'} onView={openDetail} />

    <section className="panel tablepanel" aria-labelledby="tasks-title">
      <div className="panelhead"><div><h3 id="tasks-title">Daily tasks ({data.tasks.length})</h3><p>Read-only; tasks cannot be changed in V0.5</p></div></div>
      {data.tasks.length ? <table><caption className="srOnly">Daily tasks</caption><thead><tr><th scope="col">Task</th><th scope="col">Category</th><th scope="col">Priority</th><th scope="col">Due time</th><th scope="col">Assigned role</th><th scope="col">Status</th></tr></thead>
        <tbody>{data.tasks.map((t) => <tr key={t.id}><td>{t.title}<br /><small>{t.id}</small></td><td>{t.category}</td><td>{t.priority}</td><td>{t.dueTime}</td><td>{t.assignedRole}</td><td><Status tone={t.status === 'Complete' ? '' : 'warn'}>{t.status}</Status></td></tr>)}</tbody></table>
        : <p className="emptyTable">No tasks today.</p>}
    </section>
  </div>;
}
