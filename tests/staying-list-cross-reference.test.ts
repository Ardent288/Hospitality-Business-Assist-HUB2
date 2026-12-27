import { describe, expect, it } from 'vitest';
import { normalizeReportSeriesKey } from '../server/services/reportDirectoryStore';
import {
  isBookingsStayingListReferenceReport,
  isCheckedInListReport,
  isCheckedOutListReport,
  isDueToDepartReport,
  isPendingArrivalsReport,
  isPrimaryStayingListReport,
  mergeMovementsIntoBriefing,
  mergeStayingListGuestsIntoBriefing,
  parseBookingsStayingListFromReports,
  parseDailyMovementsFromReports,
  parseMovementRecordsFromReports,
} from '../server/services/stayingListParser';
import {
  buildParkOperationalOverlay,
  extractNormalizedSiteKeys,
  getOperationalStatusSummaryLabel,
} from '../src/utils/parkOccupancyMatcher';
import { BRIDPORT_PARK_FEATURES } from '../src/data/bridportParkGeoref';
import type { OperationalSummary, SavedReportFile } from '../src/types/hba';

function makeReport(overrides: Partial<SavedReportFile>): SavedReportFile {
  return {
    id: overrides.id ?? 'RPT-TEST-1',
    propertyId: 'BSCP',
    fileName: overrides.fileName ?? 'Staying_List.pdf',
    title: overrides.title ?? 'Staying List',
    category: 'In-House Guests',
    sourceSystem: 'NewBook',
    reportDate: overrides.reportDate ?? '2026-12-27',
    mimeType: 'application/pdf',
    sizeBytes: 10240,
    aiEnabled: true,
    uploadedBy: 'Test',
    uploadedAt: '2026-12-27T01:00:00.000Z',
    updatedAt: '2026-12-27T01:00:00.000Z',
    sourceTimestamp: overrides.sourceTimestamp ?? '2026-12-27T01:00:00.000Z',
    contentText: overrides.contentText ?? '',
    ...overrides,
  };
}

describe('Staying List vs Bookings_Staying_List separation, Group Bookings & contact cross-reference', () => {
  it('assigns distinct report series keys so Staying_List.pdf and Bookings_Staying_List.pdf never supersede each other', () => {
    expect(normalizeReportSeriesKey('Staying_List.pdf')).toBe('staying list');
    expect(normalizeReportSeriesKey('Stay list.pdf')).toBe('staying list');
    expect(normalizeReportSeriesKey('Stay_List_2026-12-27.pdf')).toBe('staying list');
    expect(normalizeReportSeriesKey('Bookings_Staying_List.pdf')).toBe('bookings staying list');
    expect(normalizeReportSeriesKey('Bookings_Staying_List_2026-12-27.pdf')).toBe(
      'bookings staying list'
    );
    expect(normalizeReportSeriesKey('Staying_List.pdf')).not.toBe(
      normalizeReportSeriesKey('Bookings_Staying_List.pdf')
    );
  });

  it('classifies Staying_List as primary and Bookings_Staying_List as contact cross-reference only', () => {
    const stayingRep = makeReport({
      id: 'RPT-STAY',
      fileName: 'Staying_List.pdf',
      title: 'Staying List',
      contentText: 'Staying List\nFor 27 Dec 2026\nBooking #53889\nStay Information',
    });
    const contactRefRep = makeReport({
      id: 'RPT-BOOKINGS-STAY',
      fileName: 'Bookings_Staying_List.pdf',
      title: 'Bookings Staying List',
      contentText: 'Bookings Staying List\nFor 27 Dec 2026\nBooking #53889\nStay Information',
    });

    expect(isPrimaryStayingListReport(stayingRep)).toBe(true);
    expect(isBookingsStayingListReferenceReport(stayingRep)).toBe(false);

    expect(isPrimaryStayingListReport(contactRefRep)).toBe(false);
    expect(isBookingsStayingListReferenceReport(contactRefRep)).toBe(true);
  });

  it('parses multi-line wrapped rows, Group Bookings, special site suffixes, and Cabin from Staying_List.pdf and cross-references contacts from Bookings_Staying_List.pdf', () => {
    const stayingListReport = makeReport({
      id: 'RPT-STAY-1',
      fileName: 'Staying_List.pdf',
      title: 'Staying List',
      contentText: [
        'Bridport Seaside Caravan Park',
        'Staying List',
        'For 27 Dec 2026',
        'Printed 27 Dec 2026 12:00',
        'Booking Guest Site Arrival Departure Balance Status',
        '#53889 Stacey & Hayden',
        'Carpenter',
        'Powered Site 132 27 Dec 2026 12:00 5 Jan 2027 10:00 $288.00 DR Confirmed',
        '#56707 Anna Harper Unpowered Sites 52 -',
        'MH',
        '27 Dec 2026 12:00 29 Dec 2026 10:00 $6.00 DR Confirmed',
        '#52539 Fiona Austin Unpowered Sites 196 -',
        'walk to',
        '26 Dec 2026 14:00 10 Jan 2027 10:00 $0.00 CR Arrived',
        '#55123 Jane Smith The Cabin By The Sea Cabin 27 Dec 2026 12:00 30 Dec 2026 10:00 $0.00 CR Arrived',
        '#2741 Swain Dec/Jan 26/27 -',
        'Group',
        '2 Bookings 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
        '#52459 Louise Shepherd Unpowered Sites 141 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
        '#52458 David & Marlene Swain Unpowered Sites 147 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
        '#49001 Greg Annual Annual Site 014 01 Jul 2026 12:00 30 Jun 2027 10:00 $0.00 CR Arrived',
        '#49999 Cancelled Guest Powered Site 105 27 Dec 2026 12:00 29 Dec 2026 10:00 $0.00 CR Cancelled',
      ].join('\n'),
    });

    const bookingsStayingListContactRef = makeReport({
      id: 'RPT-CONTACT-REF-1',
      fileName: 'Bookings_Staying_List.pdf',
      title: 'Bookings Staying List',
      contentText: [
        'Bridport Seaside Caravan Park',
        'Bookings Staying List',
        'For 27 Dec 2026',
        'Powered Site (2)',
        'Booking #53889',
        'Site: Powered Site 132',
        'Arrival: 27 Dec 2026 12:00',
        'Departure: 5 Jan 2027 10:00',
        'Adults: 2',
        'Children (3-17): 2',
        'Booked On: 10 Nov 2026',
        'Stacey & Hayden',
        'Carpenter',
        'Mobile phone: 0411 222 333',
        'Home phone: 03 6356 1111',
        'Email: stacey.carpenter@example.com',
        'Car licence: TAS123',
        'Booking #99999',
        'Site: Powered Site 108',
        'Arrival: 27 Dec 2026 12:00',
        'Departure: 29 Dec 2026 10:00',
        'Adults: 2',
        'Booked On: 12 Nov 2026',
        'Extra Only In Contact Ref',
        'Mobile phone: 0499 888 777',
        'Unpowered Sites (2)',
        'Booking #52459',
        'Site: Unpowered Sites 141',
        'Arrival: 27 Dec 2026 12:00',
        'Departure: 10 Jan 2027 10:00',
        'Adults: 2',
        'Booked On: 10 Nov 2026',
        'Louise Shepherd',
        'Mobile phone: 0422 333 444',
        'Email: louise@example.com',
      ].join('\n'),
    });

    const parsed = parseBookingsStayingListFromReports([
      bookingsStayingListContactRef,
      stayingListReport,
    ]);

    expect(parsed).not.toBeNull();
    // Authoritative source MUST be Staying_List.pdf, NOT Bookings_Staying_List.pdf
    expect(parsed!.sourceFileName).toBe('Staying_List.pdf');
    expect(parsed!.contactReferenceSourceName).toBe('Bookings_Staying_List.pdf');
    expect(parsed!.usingFallbackBookingsStayingList).toBe(false);
    expect(parsed!.cancelledBookingsSkipped).toBe(1);

    // Must have all 7 active bookings from Staying_List.pdf (6 short-stay incl. 2 group members + 1 annual),
    // must NOT include the parent `#2741 ... 2 Bookings` wrapper as a fake site,
    // and must NOT inject `#99999 Extra Only In Contact Ref` from Bookings_Staying_List.pdf!
    expect(parsed!.stayingListBookingsCount).toBe(7);
    expect(parsed!.groupBookingsCount).toBe(2);
    expect(parsed!.guests.some((g) => g.bookingRef === '#2741')).toBe(false);
    expect(parsed!.guests.some((g) => g.bookingRef === '#99999')).toBe(false);

    // Verify wrapped guest name + contacts + pax enrichment from Bookings_Staying_List.pdf
    const carpenter = parsed!.guests.find((g) => g.bookingRef === '#53889');
    expect(carpenter).toBeDefined();
    expect(carpenter!.name).toBe('Stacey & Hayden Carpenter');
    expect(carpenter!.site).toBe('Powered Site 132');
    expect(carpenter!.mobilePhone).toBe('0411 222 333');
    expect(carpenter!.phone).toContain('03 6356 1111');
    expect(carpenter!.email).toBe('stacey.carpenter@example.com');
    expect(carpenter!.carRego).toBe('TAS123');
    expect(carpenter!.adults).toBe(2);
    expect(carpenter!.children).toBe(2);
    expect(carpenter!.guestsCount).toBe(4);

    // Verify wrapped sites with "- MH" and "- walk to"
    const harper = parsed!.guests.find((g) => g.bookingRef === '#56707');
    expect(harper?.site).toBe('Unpowered Sites 52 - MH');
    const austin = parsed!.guests.find((g) => g.bookingRef === '#52539');
    expect(austin?.site).toBe('Unpowered Sites 196 - walk to');

    // Verify Group Booking members are preserved, tagged with groupName, and cross-referenced for contacts
    const louise = parsed!.guests.find((g) => g.bookingRef === '#52459');
    expect(louise?.groupName).toBe('Swain Dec/Jan 26/27');
    expect(louise?.site).toBe('Unpowered Sites 141');
    expect(louise?.mobilePhone).toBe('0422 333 444');
    expect(louise?.email).toBe('louise@example.com');

    const swain = parsed!.guests.find((g) => g.bookingRef === '#52458');
    expect(swain?.groupName).toBe('Swain Dec/Jan 26/27');
    expect(swain?.site).toBe('Unpowered Sites 147');

    // Verify Park Planning Map matches EVERY short-stay site (including wrapped sites, Cabin, and Group members!)
    const mergedGuests = mergeStayingListGuestsIntoBriefing(parsed!, []);
    const opSummary = {
      propertyId: 'BSCP',
      propertyName: 'Bridport Seaside Caravan Park',
      isSynthetic: false,
      arrivalsCount: 0,
      checkedInCount: 0,
      departuresCount: 0,
      checkedOutCount: 0,
      guestsCount: parsed!.inHouseGuestsCount,
      enquiriesCount: 0,
      tasksCount: 0,
      highUrgencyCount: 0,
      automationRecommendationsCount: 0,
      automationSupportingRecordsCount: 0,
      arrivals: [],
      departures: [],
      guests: mergedGuests,
      enquiries: [],
      tasks: [],
      automations: [],
      surveyIssues: [],
      surveyPraises: [],
      deniedModules: [],
    } as OperationalSummary;

    const matchableFeatures = BRIDPORT_PARK_FEATURES.map((f) => ({
      id: f.id,
      code: f.code,
      label: f.label,
      categoryOrType: f.category,
    }));

    const overlay = buildParkOperationalOverlay(opSummary, matchableFeatures);
    // All 6 short-stay sites (132, 52, 196, Cabin, 141, 147) must map cleanly onto Bridport Park Planning Map
    expect(overlay.counts.shortStayOccupiedMapped).toBe(6);
    expect(overlay.unmappedShortStay).toHaveLength(0);

    // Check movement parser also handles wrapped rows and skips Group summary wrappers
    const moves = parseMovementRecordsFromReports([stayingListReport]);
    expect(moves.get('53889')?.guestName).toBe('Stacey & Hayden Carpenter');
    expect(moves.get('56707')?.site).toBe('Unpowered Sites 52 - MH');
    expect(moves.get('52459')?.guestName).toBe('Louise Shepherd');
    expect(moves.has('2741')).toBe(false);
  });

  it('uses Bookings_Staying_List only as a clearly flagged fallback when no Staying_List exists yet', () => {
    const contactRefOnly = makeReport({
      id: 'RPT-CONTACT-ONLY',
      fileName: 'Bookings_Staying_List.pdf',
      title: 'Bookings Staying List',
      contentText: [
        'Bookings Staying List',
        'For 27 Dec 2026',
        'Powered Site (1)',
        'Booking #53889',
        'Site: Powered Site 132',
        'Arrival: 27 Dec 2026 12:00',
        'Departure: 5 Jan 2027 10:00',
        'Adults: 2',
        'Booked On: 10 Nov 2026',
        'Stacey Carpenter',
        'Mobile phone: 0411 222 333',
      ].join('\n'),
    });

    const parsed = parseBookingsStayingListFromReports([contactRefOnly]);
    expect(parsed).not.toBeNull();
    expect(parsed!.usingFallbackBookingsStayingList).toBe(true);
    expect(parsed!.sourceFileName).toBe('Bookings_Staying_List.pdf');
    expect(parsed!.stayingListBookingsCount).toBe(1);
  });

  it('deterministically extracts all arrivals, departures, and same-day turnovers (including Sites 178 & 179) from NewBook movement PDFs', () => {
    const bookingsList = makeReport({
      id: 'RPT-ARR-1',
      fileName: 'Bookings_List.pdf',
      title: 'Bookings List',
      category: 'Arrivals & Departures',
      contentText: [
        '--- Page 1 of 1 ---',
        'Printed 27 Dec 2026 12:00 Bookings_List.pdf - Powered By Newbook Page 1 of 1',
        'Bookings List Bridport Seaside Caravan Park',
        'Bookings List For 27 Dec 2026 (5 Bookings Total)',
        'Booking ID Booking Name Site Arrival Departure Booking Client',
        'Account Balance',
        'Status',
        '#58434 Patrick Broderick Unpowered Sites 178 27 Dec 2026 12:00 28 Dec 2026 10:00 $0.00 CR Confirmed',
        '#58343 Maryanne Green Unpowered Sites 179 27 Dec 2026 12:00 29 Dec 2026 10:00 $48.00 DR Confirmed',
        '#56707 Anna Harper Unpowered Sites 52 -',
        'MH',
        '27 Dec 2026 12:00 29 Dec 2026 10:00 $6.00 DR Confirmed',
        '#2741 Swain Dec/Jan 26/27 -',
        'Group',
        '2 Bookings 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
        '#52459 Louise Shepherd Unpowered Sites 141 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
        '#52458 David & Marlene Swain Unpowered Sites 147 27 Dec 2026 12:00 10 Jan 2027 10:00 $0.00 CR Confirmed',
      ].join('\n'),
    });

    const checkedInList = makeReport({
      id: 'RPT-IN-1',
      fileName: 'Checked_In_List.pdf',
      title: 'Checked In List',
      category: 'Arrivals & Departures',
      contentText: [
        'Printed 27 Dec 2026 12:00 Checked_In_List.pdf - Powered By Newbook Page 1 of 1',
        'Checked In List Bridport Seaside Caravan Park',
        'Checked In List For 27 Dec 2026 (2 Bookings Total)',
        'Booking ID Booking Name Site Arrival Departure Booking Client Account Balance Status',
        '#56138 Louise Clark Unpowered Sites 181 27 Dec 2026 12:00 1 Jan 2027 10:00 $0.00 CR Arrived',
        '#2749 Austin 2026/2027',
        'Summer - Group',
        '1 Booking 26 Dec 2026 14:00 10 Jan 2027 10:00 $0.00 CR Arrived',
        '#52539 Fiona Austin Unpowered Sites 196 -',
        'walk to',
        '26 Dec 2026 14:00 10 Jan 2027 10:00 $0.00 CR Arrived',
      ].join('\n'),
    });

    const checkedOutList = makeReport({
      id: 'RPT-OUT-1',
      fileName: 'Checked_Out_List.pdf',
      title: 'Checked Out List',
      category: 'Arrivals & Departures',
      contentText: [
        'Printed 27 Dec 2026 12:00 Checked_Out_List.pdf - Powered By Newbook Page 1 of 1',
        'Checked Out List Bridport Seaside Caravan Park',
        'Checked Out List For 27 Dec 2026 (5 Bookings Total)',
        'Booking ID Booking Name Site Arrival Departure Booking Client Account Balance Status',
        '#52109 Jenny Rogers Unpowered Sites 179 24 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#52110 Ben & Jordan Rodgers -',
        'Gray',
        'Unpowered Sites 181 23 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#2719 Einkamerer 2026',
        'Summer - Group - Group',
        '2 Bookings 24 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#52307 No Guest Data Unpowered Sites 147 24 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#52305 No Guest Data Unpowered Sites 141 26 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#3329 Rodgers 2026 Summer -',
        'Split',
        '1 Booking 19 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
        '#58541 Melissa Rogers Unpowered Sites 178 20 Dec 2026 12:00 27 Dec 2026 10:00 $0.00 CR Departed',
      ].join('\n'),
    });

    const dueToDepartList = makeReport({
      id: 'RPT-DUE-1',
      fileName: 'Due_to_Depart_List.pdf',
      title: 'Due to Depart List',
      category: 'Arrivals & Departures',
      contentText: [
        'Printed 27 Dec 2026 12:00 Due_to_Depart_List.pdf - Powered By Newbook Page 1 of 1',
        'Due to Depart List Bridport Seaside Caravan Park',
        'Due to Depart List For 27 Dec 2026 (0 Bookings Total)',
        'Booking ID Booking Name Site Arrival Departure Booking Client Account Balance Status',
        'No Bookings were found with the specified parameters',
      ].join('\n'),
    });

    expect(isPendingArrivalsReport(bookingsList)).toBe(true);
    expect(isCheckedInListReport(checkedInList)).toBe(true);
    expect(isCheckedOutListReport(checkedOutList)).toBe(true);
    expect(isDueToDepartReport(dueToDepartList)).toBe(true);
    expect(isPendingArrivalsReport(checkedInList)).toBe(false);

    const parsed = parseDailyMovementsFromReports([
      bookingsList,
      checkedInList,
      checkedOutList,
      dueToDepartList,
    ]);

    expect(parsed).not.toBeNull();
    expect(parsed!.hasArrivalsSource).toBe(true);
    expect(parsed!.hasDeparturesSource).toBe(true);
    expect(parsed!.arrivals).toHaveLength(7);
    expect(parsed!.checkedInCount).toBe(2);
    expect(parsed!.pendingArrivalsCount).toBe(5);
    expect(parsed!.departures).toHaveLength(5);
    expect(parsed!.checkedOutCount).toBe(5);
    expect(parsed!.pendingDeparturesCount).toBe(0);

    // Enriched group label for "No Guest Data" rows
    const dep147 = parsed!.departures.find((d) => d.id === 'dep-52307');
    expect(dep147?.guestName).toBe('No Guest Data (Einkamerer 2026 Summer)');

    // Balance & Group notes on arrivals
    const arr179 = parsed!.arrivals.find((a) => a.id === 'arr-58343');
    expect(arr179?.note).toContain('Balance owing: $48.00');
    const arr147 = parsed!.arrivals.find((a) => a.id === 'arr-52458');
    expect(arr147?.note).toContain('Group: Swain Dec/Jan 26/27');

    // Manual staff check-in override is preserved during merge even when PDF still says Confirmed
    const merged = mergeMovementsIntoBriefing(
      parsed!,
      [
        {
          id: 'arr-56707',
          guestName: 'Anna Harper',
          site: 'Unpowered Sites 52 - MH',
          arrivalTime: '12:00',
          status: 'Checked In',
          note: 'Early arrival approved',
          checkedIn: true,
          checkedInAt: '2026-12-27T01:15:00Z',
          checkedInBy: 'Park Manager',
        },
      ],
      []
    );
    const merged52 = merged.arrivals.find((a) => a.id === 'arr-56707');
    expect(merged52?.checkedIn).toBe(true);
    expect(merged52?.checkedInBy).toBe('Park Manager');
    expect(merged52?.note).toContain('Early arrival approved');

    // Verify Bridport Park Planning Map overlay marks Sites 178, 179, 141, 147, and 181 as Turnovers
    const mapFeatures = BRIDPORT_PARK_FEATURES.map((f) => ({
      id: f.id,
      code: f.code,
      label: f.label,
      categoryOrType: f.category,
    }));

    const summary = {
      arrivals: parsed!.arrivals,
      departures: parsed!.departures,
      guests: [],
    } as unknown as OperationalSummary;

    const overlay = buildParkOperationalOverlay(summary, mapFeatures);
    expect(overlay.counts.turnoverSites).toBe(5);
    expect(overlay.unmappedArrivals).toHaveLength(0);
    expect(overlay.unmappedDepartures).toHaveLength(0);

    const site178 = overlay.byFeatureId.get('site-178');
    expect(site178?.isTurnover).toBe(true);
    expect(site178?.primaryStatus).toBe('turnover');
    expect(site178 && getOperationalStatusSummaryLabel(site178)).toBe(
      'Turnover · Out / Awaiting Arrival'
    );
    expect(site178?.arrivals[0]?.guestName).toBe('Patrick Broderick');
    expect(site178?.departures[0]?.guestName).toBe('Melissa Rogers');

    const site179 = overlay.byFeatureId.get('site-179');
    expect(site179?.isTurnover).toBe(true);
    expect(site179?.primaryStatus).toBe('turnover');
    expect(site179 && getOperationalStatusSummaryLabel(site179)).toBe(
      'Turnover · Out / Awaiting Arrival'
    );
    expect(site179?.arrivals[0]?.guestName).toBe('Maryanne Green');
    expect(site179?.departures[0]?.guestName).toBe('Jenny Rogers');

    const site181 = overlay.byFeatureId.get('site-181');
    expect(site181?.isTurnover).toBe(true);
    expect(site181 && getOperationalStatusSummaryLabel(site181)).toBe('Turnover · Checked In');
  });

  it('parses and maps space-separated A/B sub-sites (150 B, 185 A, 209 B, 220 A, 222 A) onto their own pins without colliding with main sites', () => {
    expect(extractNormalizedSiteKeys('Unpowered Sites 185 A')).toContain('185A');
    expect(extractNormalizedSiteKeys('Unpowered Sites 185 A')).not.toContain('185');
    expect(extractNormalizedSiteKeys('Unpowered Sites 209 B')).toContain('209B');
    expect(extractNormalizedSiteKeys('Unpowered Sites 209 B')).not.toContain('209');
    expect(extractNormalizedSiteKeys('Unpowered Sites 222 A')).toContain('222A');
    expect(extractNormalizedSiteKeys('Unpowered Sites 222 A')).not.toContain('222');
    expect(extractNormalizedSiteKeys('Unpowered Sites 52 - MH')).toContain('52');

    const tabularStaying = makeReport({
      id: 'RPT-AB-STAY',
      fileName: 'Staying_List.pdf',
      title: 'Staying List',
      contentText: [
        'Staying List',
        'For 27 Dec 2026',
        '#52161 Ken Hodgetts Powered Site 185 26 Dec 2026 12:00 2 Jan 2027 10:00 2/0/0 Arrived',
        '#52840 Alex Reid Unpowered Sites 185 A 26 Dec 2026 12:00 2 Jan 2027 10:00 2/0/0 Arrived',
        '#52502 Roseanne Lanham Unpowered Sites 209 26 Dec 2026 12:00 9 Jan 2027 10:00 2/0/0 Arrived',
        '#52518 Ms Brooke Austin Unpowered Sites 209 B 26 Dec 2026 12:00 9 Jan 2027 10:00 4/2/0 Arrived',
        '#52244 Carolyn Wrigley Unpowered Sites 220 26 Dec 2026 12:00 2 Jan 2027 10:00 2/0/0 Arrived',
        '#52100 Robert Wrigley Unpowered Sites 220 A 26 Dec 2026 12:00 2 Jan 2027 10:00 2/0/0 Arrived',
        '#52233 Jake Murfett Unpowered Sites 222 26 Dec 2026 12:00 9 Jan 2027 10:00 2/0/0 Arrived',
        '#52505 Katie Austin Unpowered Sites 222 A 26 Dec 2026 12:00 9 Jan 2027 10:00 2/3/0 Arrived',
        '#52150 Harold DeHaan Unpowered Sites 150 26 Dec 2026 12:00 9 Jan 2027 10:00 2/0/0 Arrived',
        '#52149 Tania DeHaan Unpowered Sites 150 B 26 Dec 2026 12:00 9 Jan 2027 10:00 2/0/0 Arrived',
      ].join('\n'),
    });

    const parsed = parseBookingsStayingListFromReports([tabularStaying]);
    expect(parsed).not.toBeNull();
    expect(parsed!.guests).toHaveLength(10);

    const mapFeatures = BRIDPORT_PARK_FEATURES.map((f) => ({
      id: f.id,
      code: f.code,
      label: f.label,
      categoryOrType: f.category,
    }));

    const overlay = buildParkOperationalOverlay(
      {
        guests: mergeStayingListGuestsIntoBriefing(parsed!, []),
        arrivals: [],
        departures: [],
      } as unknown as OperationalSummary,
      mapFeatures
    );

    expect(overlay.counts.shortStayOccupiedMapped).toBe(10);
    expect(overlay.unmappedShortStay).toHaveLength(0);
    expect(overlay.byFeatureId.get('site-185')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Ken Hodgetts',
    ]);
    expect(overlay.byFeatureId.get('site-185a')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Alex Reid',
    ]);
    expect(overlay.byFeatureId.get('site-209')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Roseanne Lanham',
    ]);
    expect(overlay.byFeatureId.get('site-209b')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Ms Brooke Austin',
    ]);
    expect(overlay.byFeatureId.get('site-220')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Carolyn Wrigley',
    ]);
    expect(overlay.byFeatureId.get('site-220b')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Robert Wrigley',
    ]);
    expect(overlay.byFeatureId.get('site-222')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Jake Murfett',
    ]);
    expect(overlay.byFeatureId.get('site-222a')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Katie Austin',
    ]);
    expect(overlay.byFeatureId.get('site-150')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Harold DeHaan',
    ]);
    expect(overlay.byFeatureId.get('site-150b')?.shortStayGuests.map((g) => g.name)).toEqual([
      'Tania DeHaan',
    ]);
  });
});
