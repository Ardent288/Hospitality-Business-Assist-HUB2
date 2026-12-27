import { afterEach, describe, expect, it } from 'vitest';
import {
  buildParkOperationalOverlay,
  extractNormalizedSiteKeys,
  type MatchableParkSite,
} from '../src/utils/parkOccupancyMatcher';
import {
  buildFirestoreOperationalSnapshotPayload,
  computeOperationalSnapshotSignature,
  hasPersistableOperationalStays,
  mergeFirestoreSnapshotIntoOperational,
  type OperationalStaysSnapshotRecord,
} from '../src/services/operationalSnapshotFirestore';
import {
  buildLiveOperationalSummary,
  clearPersistedOperationalSnapshotForTest,
  restorePersistedOperationalSnapshot,
  updateArrivalCheckInStatus,
  updateDepartureCheckOutStatus,
} from '../server/services/dailyBriefingStore';
import type { HbaProperty, OperationalSummary } from '../src/types/hba';
import type { ResolvedSecurityContext } from '../server/services/securityGate';

function makeEmptyOperational(overrides: Partial<OperationalSummary> = {}): OperationalSummary {
  return {
    propertyId: 'BSCP',
    propertyName: 'Bridport Seaside Caravan Park',
    isSynthetic: false,
    dataSourceLabel: 'Awaiting emailed reports (07:00, 12:00, 16:00)',
    briefingDate: null,
    briefingGeneratedAt: null,
    sourceReportNames: [],
    activeReportsCount: 0,
    occupancyLabel: null,
    occupancyPercent: null,
    bookedSitesCount: null,
    totalParkSites: 222,
    configuredFullParkSites: 222,
    revenueLabel: null,
    financialTaxBasis: 'Ex-GST',
    arrivalsCount: 0,
    checkedInCount: 0,
    departuresCount: 0,
    checkedOutCount: 0,
    guestsCount: 0,
    enquiriesCount: 0,
    tasksCount: 0,
    highUrgencyCount: 0,
    automationRecommendationsCount: 0,
    automationSupportingRecordsCount: 0,
    attentionItems: [],
    arrivals: [],
    departures: [],
    guests: [],
    enquiries: [],
    tasks: [],
    automations: [],
    surveyIssues: [],
    surveyPraises: [],
    deniedModules: [],
    ...overrides,
  };
}

describe('Park Planning Map Live Stays site matcher', () => {
  const sampleSites: MatchableParkSite[] = [
    { id: 'site-2', code: '2', label: 'Site 2', categoryOrType: 'Powered Site' },
    { id: 'site-14', code: '14', label: 'Site 14', categoryOrType: 'Powered Site' },
    { id: 'site-15', code: '15', label: 'Site 15', categoryOrType: 'Powered Site' },
    { id: 'site-103', code: '103', label: 'Site 103', categoryOrType: 'Camp Site' },
    { id: 'site-222A', code: '222A', label: 'Site 222A', categoryOrType: 'Powered Site' },
    { id: 'site-88', code: '88', label: 'Site 88', categoryOrType: 'Annual Site' },
    { id: 'cabin-1', code: 'C1', label: 'Cabin 1', categoryOrType: 'Cabin' },
    { id: 'cabin-2', code: 'C2', label: 'Cabin 2', categoryOrType: 'Cabin' },
  ];

  it('matches plural NewBook site labels and ignores non-site unit specs and dates', () => {
    const keys = extractNormalizedSiteKeys('2 Bedroom Powered Sites 14 (15 Amp) 25/12/2026');
    expect(keys).toContain('14');
    expect(keys).not.toContain('2');
    expect(keys).not.toContain('15');
    expect(keys).not.toContain('25');

    const op = makeEmptyOperational({
      guests: [
        {
          id: 'g1',
          name: 'Alex Morgan',
          site: 'Powered Sites 14 (15 Amp)',
          category: 'Powered Sites',
          siteGroup: 'powered_unpowered',
          guestsCount: 2,
          isAnnual: false,
          stayDates: '25/12/2026 - 29/12/2026',
          followUpNeeded: false,
          note: '',
        },
        {
          id: 'g2',
          name: 'Sam Taylor',
          site: 'Unpowered Sites 103',
          category: 'Unpowered Sites',
          siteGroup: 'powered_unpowered',
          guestsCount: 3,
          isAnnual: false,
          stayDates: '26/12/2026 - 28/12/2026',
          followUpNeeded: false,
          note: '',
        },
        {
          id: 'g3',
          name: 'Jordan Lee',
          site: 'Site 222A - Powered',
          category: 'Powered Sites',
          siteGroup: 'powered_unpowered',
          guestsCount: 2,
          isAnnual: false,
          stayDates: '26/12/2026 - 30/12/2026',
          followUpNeeded: false,
          note: '',
        },
      ],
    });

    const overlay = buildParkOperationalOverlay(op, sampleSites);
    expect(overlay.counts.shortStayOccupiedMapped).toBe(3);
    expect(overlay.byFeatureId.has('site-14')).toBe(true);
    expect(overlay.byFeatureId.has('site-15')).toBe(false);
    expect(overlay.byFeatureId.has('site-103')).toBe(true);
    expect(overlay.byFeatureId.has('site-222A')).toBe(true);
  });

  it('distinguishes multiple numbered cabins and supports Annual Site overrides as secondary fallback', () => {
    const op = makeEmptyOperational({
      guests: [
        {
          id: 'g-c1',
          name: 'Cabin One Guest',
          site: '2 Bedroom Deluxe Cabin 1',
          category: 'Cabins',
          guestsCount: 2,
          isAnnual: false,
          stayDates: '26/12/2026 - 28/12/2026',
          followUpNeeded: false,
          note: '',
        },
        {
          id: 'g-c2',
          name: 'Cabin Two Guest',
          site: '2 Bedroom Deluxe Cabin 2',
          category: 'Cabins',
          guestsCount: 4,
          isAnnual: false,
          stayDates: '26/12/2026 - 29/12/2026',
          followUpNeeded: false,
          note: '',
        },
      ],
      arrivals: [
        {
          id: 'a-88',
          guestName: 'Short Stay Override',
          site: 'Site 88',
          arrivalTime: '14:00',
          status: 'Expected',
          note: '',
          checkedIn: false,
        },
      ],
    });

    const overlay = buildParkOperationalOverlay(op, sampleSites);
    expect(overlay.byFeatureId.get('cabin-1')?.shortStayGuests[0]?.name).toBe('Cabin One Guest');
    expect(overlay.byFeatureId.get('cabin-2')?.shortStayGuests[0]?.name).toBe('Cabin Two Guest');
    expect(overlay.byFeatureId.has('site-2')).toBe(false);
    expect(overlay.byFeatureId.get('site-88')?.arrivals[0]?.guestName).toBe('Short Stay Override');
  });
});

describe('Cloud Operational Stays Snapshot persistence & merge', () => {
  it('builds sanitized Firestore payload, detects signature changes, and merges cleanly into empty server state', () => {
    const populated = makeEmptyOperational({
      briefingDate: '2026-12-26',
      stayingListReportDate: '2026-12-26',
      stayingListSourceName: 'Stay list.pdf',
      sourceReportNames: ['Stay list.pdf'],
      occupancyLabel: '68%',
      bookedSitesCount: 44,
      guestsCount: 6,
      inHouseBookingsCount: 2,
      potentialTotalGuestsCount: 10,
      stayingListBookingsCount: 3,
      annualGuestsCount: 4,
      annualSitesCount: 1,
      annualBookingsCount: 1,
      arrivalsCount: 1,
      checkedInCount: 0,
      departuresCount: 1,
      checkedOutCount: 0,
      guests: [
        {
          id: 'g1',
          name: 'Alex Morgan',
          site: 'Powered Sites 14',
          stayDates: '25/12/2026 - 29/12/2026',
          followUpNeeded: false,
          note: '',
          guestsCount: 2,
          isAnnual: false,
        },
      ],
      arrivals: [
        {
          id: 'arr-1',
          guestName: 'Pat Reid',
          site: 'Site 15',
          arrivalTime: '14:00',
          status: 'Expected',
          note: '',
          checkedIn: false,
        },
      ],
      departures: [
        {
          id: 'dep-1',
          guestName: 'Chris Bell',
          site: 'Site 103',
          departureTime: '10:00',
          status: 'Scheduled',
          checkedOut: false,
        },
      ],
    });

    expect(hasPersistableOperationalStays(populated)).toBe(true);
    expect(hasPersistableOperationalStays(makeEmptyOperational())).toBe(false);

    const sigBefore = computeOperationalSnapshotSignature(populated);
    const checkedInCopy = {
      ...populated,
      checkedInCount: 1,
      arrivals: [{ ...populated.arrivals[0], checkedIn: true, status: 'Checked In' }],
    };
    const sigAfter = computeOperationalSnapshotSignature(checkedInCopy);
    expect(sigAfter).not.toBe(sigBefore);

    const payload = buildFirestoreOperationalSnapshotPayload(populated, 'uid-test-1', 'Test Manager');
    expect(payload.id).toBe('BSCP');
    expect(payload.propertyId).toBe('BSCP');
    expect(payload.snapshotDate).toBe('2026-12-26');
    expect(payload.guests).toHaveLength(1);
    expect(payload.arrivals).toHaveLength(1);
    expect(payload.departures).toHaveLength(1);

    const cloudRecord: OperationalStaysSnapshotRecord = {
      ...payload,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    };

    // Hydrates empty server summary
    const hydrated = mergeFirestoreSnapshotIntoOperational(makeEmptyOperational(), cloudRecord);
    expect(hydrated.guests).toHaveLength(1);
    expect(hydrated.arrivals).toHaveLength(1);
    expect(hydrated.departures).toHaveLength(1);
    expect(hydrated.dataSourceLabel).toContain('Cloud Backup (2026-12-26)');

    // Respects deniedModules
    const restricted = mergeFirestoreSnapshotIntoOperational(
      makeEmptyOperational({ deniedModules: ['guests'] }),
      cloudRecord
    );
    expect(restricted.guests).toHaveLength(0);
    expect(restricted.arrivals).toHaveLength(1);

    // Never overwrites live non-empty server data
    const liveServer = makeEmptyOperational({
      guests: [
        {
          id: 'live-1',
          name: 'Fresh Live Guest',
          site: 'Site 2',
          stayDates: '26/12/2026 - 27/12/2026',
          followUpNeeded: false,
          note: '',
        },
      ],
    });
    const unchanged = mergeFirestoreSnapshotIntoOperational(liveServer, cloudRecord);
    expect(unchanged.guests[0].id).toBe('live-1');
  });
});

describe('Server persisted operational snapshot restore & check-in/out fallback', () => {
  const testProperty: HbaProperty = {
    id: 'TEST-PERSIST',
    name: 'Test Persist Park',
    shortCode: 'TP',
    pmsProvider: 'NewBook',
    pmsStatus: 'Live (Daily Reports)',
    location: 'Bridport, TAS',
    timezone: 'Australia/Hobart',
  };

  const testCtx: ResolvedSecurityContext = {
    authorized: true,
    propertyAccessGranted: true,
    denialReason: null,
    property: testProperty,
    identity: {
      id: 'fb:test-uid',
      uid: 'test-uid',
      email: 'test@example.com',
      role: 'manager',
      name: 'Test Manager',
      profileTitle: 'Manager',
      note: '',
      identityMode: 'Firebase Auth',
      assignedProperties: ['TEST-PERSIST'],
      capabilities: ['dashboard.view', 'today.view', 'guests.view', 'reports.view'],
    },
  };

  afterEach(() => {
    clearPersistedOperationalSnapshotForTest('TEST-PERSIST');
  });

  it('restores cloud snapshot into buildLiveOperationalSummary and supports check-in/check-out mutations', () => {
    const restored = restorePersistedOperationalSnapshot(testCtx, {
      propertyId: 'TEST-PERSIST',
      propertyName: 'Test Persist Park',
      snapshotDate: '2026-12-26',
      stayingListSourceName: 'Stay list.pdf',
      stayingListReportDate: '2026-12-26',
      sourceReportNames: ['Stay list.pdf'],
      guestsCount: 4,
      inHouseBookingsCount: 2,
      potentialTotalGuestsCount: 4,
      stayingListBookingsCount: 2,
      annualGuestsCount: 0,
      annualSitesCount: 0,
      annualBookingsCount: 0,
      arrivalsCount: 1,
      checkedInCount: 0,
      departuresCount: 1,
      checkedOutCount: 0,
      guests: [
        {
          id: 's1',
          name: 'Restored Guest',
          site: 'Powered Sites 14',
          stayDates: '25/12/2026 - 29/12/2026',
          followUpNeeded: false,
          note: '',
          guestsCount: 2,
          isAnnual: false,
        },
      ],
      arrivals: [
        {
          id: 'arr-restore-1',
          guestName: 'Arriving Guest',
          site: 'Site 15',
          arrivalTime: '14:00',
          status: 'Expected',
          note: '',
          checkedIn: false,
        },
      ],
      departures: [
        {
          id: 'dep-restore-1',
          guestName: 'Departing Guest',
          site: 'Site 103',
          departureTime: '10:00',
          status: 'Scheduled',
          checkedOut: false,
        },
      ],
    });

    expect(restored.restored).toBe(true);

    const summary = buildLiveOperationalSummary(testProperty, testCtx);
    expect(summary.guests).toHaveLength(1);
    expect(summary.guests[0].name).toBe('Restored Guest');
    expect(summary.arrivals).toHaveLength(1);
    expect(summary.departures).toHaveLength(1);
    expect(summary.dataSourceLabel).toContain('Cloud Backup (2026-12-26)');

    const checkInRes = updateArrivalCheckInStatus(testCtx, 'arr-restore-1', { checkedIn: true });
    expect(checkInRes.item.checkedIn).toBe(true);

    const checkOutRes = updateDepartureCheckOutStatus(testCtx, 'dep-restore-1', { checkedOut: true });
    expect(checkOutRes.item.checkedOut).toBe(true);

    const afterMutation = buildLiveOperationalSummary(testProperty, testCtx);
    expect(afterMutation.checkedInCount).toBe(1);
    expect(afterMutation.checkedOutCount).toBe(1);
  });
});
