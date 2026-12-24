import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BRIDPORT_ALL_GCPS,
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_FEATURES,
  BRIDPORT_SITE_GCPS,
  latLngToMapGraphicPercent,
  mapGraphicPercentToLatLng,
} from '../src/data/bridportParkGeoref.ts';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
} from '../src/data/bridportPlumbingMains.ts';
import { toHubPropertyId } from '../src/hub/hubContextAdapter.ts';
import {
  AUTHORITATIVE_HBA_CAPABILITIES,
  reconcileIdentitySources,
} from '../src/integration/identityReconciliation.ts';
import {
  MAINTENANCE_DATA_SOURCES,
  detectPotentialMaintenanceDuplicates,
} from '../src/integration/maintenanceInventory.ts';
import {
  MAINTENANCE_STUDIO_CONTRACT_VERSION,
  MAINTENANCE_STUDIO_INTEGRATION_CONFIG,
  assertMaintenanceStudioIntegrationDisabled,
  buildIntegrationPropertyReference,
  isMaintenanceStudioIntegrationEnabled,
  validateFaultSubmission,
} from '../src/integration/maintenanceStudioContracts.ts';
import {
  areEquivalentPropertyIds,
  createPropertyIdentifierRegistry,
  getPropertyIdentifierRecord,
  isPropertyAuthorized,
  resolveCanonicalPropertyId,
  toHubSlugPropertyId,
} from '../src/integration/propertyIdentifierRegistry.ts';
import {
  BRIDPORT_MAP_SOURCE_VERSION,
  SPATIAL_CATALOGUE_SCHEMA_VERSION,
  buildReadOnlySpatialCatalogue,
} from '../src/integration/spatialCatalogueContract.ts';
import type { AuthorizedUserRecord } from '../src/types/hba.ts';
import type { ParkFeatureOverride, ParkWorksFeature } from '../src/services/parkPlanningService.ts';

describe('Phase A: Firestore rules static security invariants', () => {
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');

  it('includes all 15 defined HbaCapability values in isValidCapabilityList', () => {
    for (const cap of AUTHORITATIVE_HBA_CAPABILITIES) {
      expect(rulesText).toContain(`'${cap}'`);
    }
    expect(AUTHORITATIVE_HBA_CAPABILITIES).toHaveLength(15);
  });

  it('removes over-permissive propertyId in [BSCP, DEMO-RMS] list bypass on operational collections', () => {
    const operationalCollections = [
      'parkWorksFeatures',
      'parkWorksNotes',
      'parkFeatureOverrides',
      'fieldNotes',
      'dailyDashboardReports',
      'parkPlumbingItems',
      'parkMapLayers',
    ];
    for (const col of operationalCollections) {
      const idx = rulesText.indexOf(`match /${col}/`);
      expect(idx).toBeGreaterThan(-1);
      const section = rulesText.slice(idx, idx + 450);
      expect(section).toContain('allow list: if isVerifiedUser() &&');
      expect(section).toContain('hasAssignedProperty(existing().propertyId)');
      expect(section).not.toContain("existing().propertyId in ['BSCP', 'DEMO-RMS']");
    }
  });

  it('checks active user status in hasActiveUserProfile while remaining backward compatible', () => {
    expect(rulesText).toContain('function isUserActive(u)');
    expect(rulesText).toContain("!('active' in u) || u.active == true");
    expect(rulesText).toContain('function hasActiveUserProfile()');
    expect(rulesText).toContain('isUserActive(get(/databases/$(database)/documents/users/$(request.auth.uid)).data)');
  });
});

describe('Phase B: Identity reconciliation (dry-run only)', () => {
  it('detects role, property, capability, active, and unlinked profile conflicts without mutating input', () => {
    const directoryUsers: AuthorizedUserRecord[] = [
      {
        id: 'USR-ADMIN-PHIL',
        email: 'phils.it@gmail.com',
        displayName: 'Phil',
        role: 'admin',
        assignedProperties: ['BSCP', 'DEMO-RMS'],
        capabilities: [...AUTHORITATIVE_HBA_CAPABILITIES],
        active: true,
        isPrimaryAdmin: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'USR-MGR-1',
        email: 'manager@example.test',
        displayName: 'Park Manager',
        role: 'manager',
        assignedProperties: ['BSCP'],
        capabilities: ['today.view', 'tasks.view', 'mapping.view'],
        active: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'USR-PENDING-1',
        email: 'pending@example.test',
        displayName: 'Pending Staff',
        role: 'viewer',
        assignedProperties: ['BSCP'],
        capabilities: ['today.view'],
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const report = reconcileIdentitySources({
      directoryUsers,
      firestoreProfiles: [
        {
          uid: 'uid-phil',
          email: 'phils.it@gmail.com',
          displayName: 'Phil',
          role: 'admin',
          assignedProperties: ['BSCP', 'DEMO-RMS'],
          capabilities: [...AUTHORITATIVE_HBA_CAPABILITIES],
          active: true,
        },
        {
          uid: 'uid-mgr',
          email: 'manager@example.test',
          displayName: 'Park Manager',
          role: 'viewer',
          assignedProperties: ['BSCP', 'DEMO-RMS'],
          capabilities: ['today.view'],
          active: true,
        },
        {
          uid: 'uid-orphan',
          email: 'selfsignup@example.test',
          displayName: 'Self Signup',
          role: 'viewer',
          assignedProperties: ['BSCP'],
          capabilities: ['today.view'],
        },
      ],
    });

    expect(report.dryRunOnly).toBe(true);
    expect(report.summary.matchedCount).toBe(1);
    expect(report.summary.directoryOnlyCount).toBe(1);
    expect(report.summary.firestoreOnlyCount).toBe(1);
    expect(report.summary.conflictUserCount).toBe(1);

    const conflictKinds = new Set(report.conflicts.map((c) => c.kind));
    expect(conflictKinds.has('ROLE_MISMATCH')).toBe(true);
    expect(conflictKinds.has('PROPERTY_ASSIGNMENT_MISMATCH')).toBe(true);
    expect(conflictKinds.has('CAPABILITY_MISMATCH')).toBe(true);
    expect(conflictKinds.has('ACTIVE_STATUS_MISMATCH')).toBe(true);
    expect(conflictKinds.has('MISSING_FIREBASE_UID')).toBe(true);
    expect(conflictKinds.has('UNLINKED_FIRESTORE_PROFILE')).toBe(true);
  });
});

describe('Phase C: Canonical property identifier mapping', () => {
  it('maps BSCP, DEMO-RMS, bridport-seaside, and demo-rms-park losslessly and matches hubContextAdapter', () => {
    expect(resolveCanonicalPropertyId('BSCP')).toBe('BSCP');
    expect(resolveCanonicalPropertyId('bridport-seaside')).toBe('BSCP');
    expect(resolveCanonicalPropertyId('DEMO-RMS')).toBe('DEMO-RMS');
    expect(resolveCanonicalPropertyId('demo-rms-park')).toBe('DEMO-RMS');
    expect(resolveCanonicalPropertyId('unknown-prop')).toBeNull();

    expect(toHubSlugPropertyId('BSCP')).toBe(toHubPropertyId('BSCP'));
    expect(toHubSlugPropertyId('DEMO-RMS')).toBe(toHubPropertyId('DEMO-RMS'));
    expect(areEquivalentPropertyIds('BSCP', 'bridport-seaside')).toBe(true);
    expect(areEquivalentPropertyIds('DEMO-RMS', 'demo-rms-park')).toBe(true);
    expect(areEquivalentPropertyIds('BSCP', 'DEMO-RMS')).toBe(false);

    expect(isPropertyAuthorized('bridport-seaside', ['BSCP'])).toBe(true);
    expect(isPropertyAuthorized('DEMO-RMS', ['BSCP'])).toBe(false);
    expect(getPropertyIdentifierRecord('BSCP')?.hasAuthoritativeMapCatalog).toBe(true);
    expect(getPropertyIdentifierRecord('DEMO-RMS')?.hasAuthoritativeMapCatalog).toBe(false);
  });

  it('supports isolated multi-client dynamic property registration and rejects alias collisions', () => {
    const registry = createPropertyIdentifierRegistry([
      {
        canonicalId: 'COAST-PARK-01',
        clientId: 'CLI-EXTERNAL-01',
        organisationId: 'external-org-01',
        hubSlugId: 'coast-park-01',
        shortCode: 'CP01',
        displayName: 'Coastal Holiday Park',
        pmsProvider: 'NewBook',
        timezone: 'Australia/Hobart',
      },
    ]);
    expect(registry.resolve('CP01')?.canonicalId).toBe('COAST-PARK-01');
    expect(registry.listByClient('CLI-EXTERNAL-01')).toHaveLength(1);
    expect(resolveCanonicalPropertyId('COAST-PARK-01')).toBeNull(); // static defaults untouched

    expect(() =>
      createPropertyIdentifierRegistry([
        {
          canonicalId: 'COLLISION',
          clientId: 'CLI-2',
          organisationId: 'org-2',
          hubSlugId: 'bridport-seaside',
          shortCode: 'COL',
          displayName: 'Collision Test',
          pmsProvider: 'None',
          timezone: 'Australia/Hobart',
        },
      ])
    ).toThrow('Property alias collision');
  });
});

describe('Phase D: Park Planning Map preservation & read-only spatial catalogue', () => {
  it('preserves authoritative Bridport georeferencing data, GCPs, and TPS inverse consistency', () => {
    expect(BRIDPORT_ENTRANCE_GCPS).toHaveLength(6);
    expect(BRIDPORT_SITE_GCPS).toHaveLength(61);
    expect(BRIDPORT_ALL_GCPS).toHaveLength(67);
    expect(BRIDPORT_PARK_FEATURES).toHaveLength(224);
    expect(BRIDPORT_PLUMBING_VALVES).toHaveLength(49);
    expect(BRIDPORT_PLUMBING_PIPES).toHaveLength(26);

    // Round-trip TPS georeferencing check on a central point (no transformation changes)
    const geo = mapGraphicPercentToLatLng(50, 50);
    const back = latLngToMapGraphicPercent(geo.lat, geo.lng);
    expect(Math.abs(back.xPct - 50)).toBeLessThan(0.5);
    expect(Math.abs(back.yPct - 50)).toBeLessThan(0.5);
  });

  it('builds a versioned WGS84 read-only catalogue without inventing site boundary polygons', () => {
    const overrides: ParkFeatureOverride[] = [
      {
        id: 'ovr-14',
        propertyId: 'BSCP',
        baseFeatureId: 'site-14',
        code: '14',
        label: 'Site 14',
        category: 'Powered Site',
        status: 'In Progress',
        priority: 'High',
        lat: -40.992,
        lng: 147.389,
        dms: `40°59'31.20"S 147°23'20.40"E`,
        precinct: 'Entrance 5 Precinct',
        notes: 'Pedestal upgrade',
        deleted: false,
        startDate: '',
        endDate: '',
        updatedByUid: 'uid-1',
        updatedByName: 'Manager',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    ];
    const customFeatures: ParkWorksFeature[] = [
      {
        id: 'custom-zone-1',
        propertyId: 'BSCP',
        code: 'WZ-01',
        label: 'Drainage Works Zone',
        featureType: 'Works Zone',
        status: 'Planned',
        priority: 'Medium',
        lat: -40.995,
        lng: 147.391,
        dms: `40°59'42.00"S 147°23'27.60"E`,
        precinct: 'Entrance 2 Precinct',
        notes: 'Explicitly authored polygon',
        geometryType: 'area',
        polygon: [
          { lat: -40.995, lng: 147.391 },
          { lat: -40.9951, lng: 147.3912 },
          { lat: -40.9952, lng: 147.391 },
        ],
        startDate: '',
        endDate: '',
        createdByUid: 'uid-1',
        createdByName: 'Manager',
        updatedByUid: 'uid-1',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    ];

    const catalogue = buildReadOnlySpatialCatalogue({
      propertyId: 'bridport-seaside', // alias must resolve to BSCP
      overrides,
      customFeatures,
      includePlumbing: true,
    });

    expect(catalogue.schemaVersion).toBe(SPATIAL_CATALOGUE_SCHEMA_VERSION);
    expect(catalogue.readOnly).toBe(true);
    expect(catalogue.propertyId).toBe('BSCP');
    expect(catalogue.coordinateReference.crs).toBe('EPSG:4326');
    expect(catalogue.maintenanceZonePolicy).toBe('SEPARATELY_MANAGED_BY_MAINTENANCE_STUDIO');
    expect(catalogue.sourceDataVersion).toContain(BRIDPORT_MAP_SOURCE_VERSION);
    expect(catalogue.featureCount).toBe(224 + 1 + 49 + 26);

    const builtInSite14 = catalogue.features.find((f) => f.featureId === 'site-14');
    expect(builtInSite14?.featureStatus).toBe('In Progress');
    expect(builtInSite14?.geometry.type).toBe('Point');
    expect(builtInSite14?.hasBoundaryPolygon).toBe(false);

    const customPoly = catalogue.features.find((f) => f.featureId === 'custom-zone-1');
    expect(customPoly?.geometry.type).toBe('Polygon');
    expect(customPoly?.hasBoundaryPolygon).toBe(true);

    // Property isolation: DEMO-RMS must NOT leak Bridport features
    const rmsCatalogue = buildReadOnlySpatialCatalogue({ propertyId: 'DEMO-RMS' });
    expect(rmsCatalogue.hasAuthoritativeBaseCatalog).toBe(false);
    expect(rmsCatalogue.featureCount).toBe(0);
  });
});

describe('Phase E: Maintenance data inventory & read-only duplicate detection', () => {
  it('documents all 5 existing maintenance data sources', () => {
    expect(MAINTENANCE_DATA_SOURCES.map((s) => s.key)).toEqual([
      'maintenance_communication_log',
      'park_planning_works_notes',
      'daily_briefing_tasks',
      'notes_workspace_reminders',
      'bscp_navigator_maintenance',
    ]);
  });

  it('detects explicit pushedToMapNoteId links and cross-source site+keyword duplicates without mutating records', () => {
    const matches = detectPotentialMaintenanceDuplicates([
      {
        source: 'notes_workspace_reminders',
        recordId: 'rem-1',
        propertyId: 'BSCP',
        siteHint: 'Site 14',
        title: 'Replace tripped power pedestal breaker',
        description: 'Guest reported power loss on pedestal',
        dateIso: '2026-12-20',
        status: 'Open',
        linkedMapNoteId: 'map-note-14',
      },
      {
        source: 'park_planning_works_notes',
        recordId: 'map-note-14',
        propertyId: 'BSCP',
        siteHint: '14',
        title: 'Power pedestal breaker tripped',
        description: 'Electrical inspection required',
        dateIso: '2026-12-20',
        status: 'Open',
      },
      {
        source: 'maintenance_communication_log',
        recordId: 'maint-99',
        propertyId: 'BSCP',
        siteHint: 'Powered Site 014',
        title: 'Power pedestal breaker tripped',
        description: 'Electrical inspection required on pedestal',
        dateIso: '2026-12-21',
        status: 'Open',
      },
      {
        source: 'maintenance_communication_log',
        recordId: 'maint-rms-1',
        propertyId: 'DEMO-RMS',
        siteHint: 'Site 14',
        title: 'Power pedestal breaker tripped',
        description: 'Different property must not cross-match',
        dateIso: '2026-12-20',
        status: 'Open',
      },
    ]);

    expect(matches.some((m) => m.matchKind === 'EXPLICIT_MAP_LINK')).toBe(true);
    expect(matches.some((m) => m.matchKind === 'SITE_AND_TITLE_SIMILARITY')).toBe(true);
    expect(matches.some((m) => m.recordA.recordId === 'maint-rms-1' || m.recordB.recordId === 'maint-rms-1')).toBe(false);
  });
});

describe('Phase F: Maintenance Studio integration contracts & disabled gate', () => {
  it('keeps integration strictly disabled', () => {
    expect(MAINTENANCE_STUDIO_INTEGRATION_CONFIG.enabled).toBe(false);
    expect(isMaintenanceStudioIntegrationEnabled()).toBe(false);
    expect(() => assertMaintenanceStudioIntegrationDisabled()).not.toThrow();
  });

  it('validates structured fault submissions and rejects inline base64 attachments or cross-property mismatches', () => {
    const property = buildIntegrationPropertyReference('BSCP')!;
    expect(property.propertyId).toBe('BSCP');
    expect(property.hubSlugId).toBe('bridport-seaside');

    const valid = validateFaultSubmission({
      contractVersion: MAINTENANCE_STUDIO_CONTRACT_VERSION,
      submissionId: 'SUB-001',
      idempotencyKey: 'idem-001',
      property,
      site: {
        propertyId: 'BSCP',
        featureId: 'site-14',
        siteCode: '14',
        siteCategory: 'Powered Site',
        label: 'Site 14',
      },
      mapFeature: {
        propertyId: 'BSCP',
        featureId: 'site-14',
        featureCategory: 'Powered Site',
        siteCode: '14',
        latitude: -40.992,
        longitude: 147.389,
        coordinateReference: {
          crs: 'EPSG:4326',
          datum: 'WGS84',
          units: 'decimal_degrees',
          geoJsonAxisOrder: 'longitude_latitude',
        },
        sourceDataVersion: BRIDPORT_MAP_SOURCE_VERSION,
      },
      title: 'Tripped RCBO on Site 14 pedestal',
      description: 'Outlet 2 trips immediately under load.',
      category: 'Electrical / Power',
      priority: 'High',
      reportedBy: {
        firebaseUid: 'uid-staff-1',
        email: 'staff@example.test',
        displayName: 'Staff Member',
      },
      reportedAt: '2026-12-23T00:00:00.000Z',
      attachments: [
        {
          mediaId: 'med-1',
          filename: 'pedestal.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 245000,
          storageUri: 'gs://ffjrthyf.firebasestorage.app/faults/SUB-001/pedestal.jpg',
          capturedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      sourceModule: 'park_planning_map',
      sourceRecordId: 'site-14',
    });
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);

    const invalid = validateFaultSubmission({
      contractVersion: MAINTENANCE_STUDIO_CONTRACT_VERSION,
      submissionId: 'SUB-002',
      idempotencyKey: 'idem-002',
      property,
      mapFeature: {
        propertyId: 'DEMO-RMS', // mismatch!
        featureId: 'site-14',
        featureCategory: 'Powered Site',
        siteCode: '14',
        latitude: -40.992,
        longitude: 147.389,
        coordinateReference: {
          crs: 'EPSG:4326',
          datum: 'WGS84',
          units: 'decimal_degrees',
          geoJsonAxisOrder: 'longitude_latitude',
        },
        sourceDataVersion: BRIDPORT_MAP_SOURCE_VERSION,
      },
      title: 'Invalid submission',
      description: 'Has base64 attachment and cross-property feature',
      category: 'Electrical / Power',
      priority: 'Medium',
      reportedBy: {
        firebaseUid: 'uid-staff-1',
        email: 'staff@example.test',
        displayName: 'Staff Member',
      },
      reportedAt: '2026-12-23T00:00:00.000Z',
      attachments: [
        {
          mediaId: 'med-inline',
          filename: 'inline.png',
          mimeType: 'image/png',
          sizeBytes: 500,
          storageUri: 'data:image/png;base64,AAAA',
          capturedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      sourceModule: 'park_planning_map',
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.some((e) => e.includes('propertyId must match'))).toBe(true);
    expect(invalid.errors.some((e) => e.includes('Cloud Storage URI'))).toBe(true);
  });
});
