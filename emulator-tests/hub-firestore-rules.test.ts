import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-hba-hub-rules';
const EMULATOR_HOST = '127.0.0.1';
const EMULATOR_PORT = 8188;

const VERIFIED_TOKEN = {
  email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
} as const;

let testEnv: RulesTestEnvironment;

function userProfileDoc(
  uid: string,
  overrides: Partial<{
    displayName: string;
    email: string;
    role: 'admin' | 'manager' | 'viewer';
    assignedProperties: string[];
    capabilities: string[];
    active: boolean;
  }> = {}
) {
  return {
    uid,
    displayName: overrides.displayName ?? `User ${uid}`,
    email: overrides.email ?? `${uid}@example.test`,
    role: overrides.role ?? 'viewer',
    assignedProperties: overrides.assignedProperties ?? ['BSCP'],
    capabilities: overrides.capabilities ?? ['today.view', 'knowledge.view', 'assistant.view'],
    ...(typeof overrides.active === 'boolean' ? { active: overrides.active } : {}),
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkWorksFeatureDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  createdByUid = 'user-bscp-manager',
  status: 'Active' | 'Planned' | 'In Progress' | 'On Hold' | 'Completed' = 'Active'
) {
  return {
    id,
    propertyId,
    code: 'WZ-1',
    label: 'Synthetic Works Zone',
    featureType: 'Works Zone',
    status,
    priority: 'Medium',
    lat: -40.9963,
    lng: 147.3912,
    dms: `40°59'46.68"S 147°23'28.32"E`,
    precinct: 'Entrance 1 & Reception Precinct',
    notes: 'Synthetic test feature',
    geometryType: 'point',
    createdByUid,
    createdByName: 'Synthetic Staff',
    updatedByUid: createdByUid,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkWorksNoteDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  createdByUid = 'user-bscp-manager',
  status: 'Open' | 'Planned' | 'In Progress' | 'On Hold' | 'Completed' = 'Open'
) {
  return {
    id,
    propertyId,
    featureId: 'site-14',
    featureCode: '14',
    featureLabel: 'Site 14',
    title: 'Synthetic Maintenance Note',
    body: 'Check pedestal breaker.',
    workType: 'Maintenance',
    status,
    priority: 'Medium',
    targetDate: '2026-12-30',
    createdByUid,
    createdByName: 'Synthetic Staff',
    updatedByUid: createdByUid,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkFeatureOverrideDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  updatedByUid = 'user-bscp-manager'
) {
  return {
    id,
    propertyId,
    baseFeatureId: 'site-14',
    code: '14',
    label: 'Site 14',
    category: 'Powered Site',
    status: 'Active',
    priority: 'Medium',
    lat: -40.992,
    lng: 147.389,
    dms: `40°59'31.20"S 147°23'20.40"E`,
    precinct: 'Entrance 5 Precinct',
    notes: 'Override note',
    deleted: false,
    updatedByUid,
    updatedByName: 'Synthetic Staff',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function fieldNoteDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  ownerUid = 'user-bscp-manager'
) {
  return {
    id,
    propertyId,
    title: 'Synthetic Field Note',
    category: 'Park Works',
    siteRef: 'Site 14',
    textContent: 'Inspection notes.',
    transcript: '',
    aiSummary: '',
    drawingImageDataUrl: '',
    paperStyle: 'ruled',
    pinned: false,
    ownerUid,
    createdByName: 'Synthetic Staff',
    updatedByUid: ownerUid,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function dailyDashboardReportDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  updatedByUid = 'user-bscp-manager'
) {
  return {
    id,
    propertyId,
    propertyName: propertyId === 'BSCP' ? 'Bridport Seaside Caravan Park' : 'Demo RMS Holiday Park',
    reportDate: '2026-12-23',
    timezone: 'Australia/Hobart',
    latestSlot: '07:00',
    updatedByUid,
    updatedByName: 'Synthetic Staff',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkPlumbingItemDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  updatedByUid = 'user-bscp-manager'
) {
  return {
    id,
    propertyId,
    itemKind: 'valve',
    baseItemId: '',
    deleted: false,
    code: 'SV-99',
    label: 'Synthetic Isolation Valve',
    subType: 'SV',
    diameterLabel: '50mm',
    color: '#2563EB',
    precinct: 'Entrance 1',
    lat: -40.9963,
    lng: 147.3912,
    points: [],
    affectedSites: ['14'],
    isolationProcedure: 'Close clockwise',
    notes: 'Synthetic test',
    sourceSheets: 'Sheet 1',
    updatedByUid,
    updatedByName: 'Synthetic Staff',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkMapLayerDoc(
  id: string,
  propertyId: 'BSCP' | 'DEMO-RMS',
  createdByUid = 'user-bscp-manager'
) {
  return {
    id,
    propertyId,
    name: 'Synthetic Layer',
    layerKind: 'vector',
    sourceFormat: 'geojson',
    fileName: 'synthetic.geojson',
    visible: true,
    opacity: 0.8,
    color: '#2F3B69',
    notes: 'Synthetic layer',
    bounds: { north: -40.99, south: -41.0, east: 147.4, west: 147.38 },
    imageDataUrl: '',
    imagePlacement: {
      centerLat: -40.9963,
      centerLng: 147.3912,
      widthMeters: 100,
      heightMeters: 100,
      rotationDeg: 0,
      lockAspect: true,
      naturalWidth: 100,
      naturalHeight: 100,
    },
    vectorItems: [],
    featureCount: 0,
    createdByUid,
    createdByName: 'Synthetic Staff',
    updatedByUid: createdByUid,
    updatedByName: 'Synthetic Staff',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function knowledgeSourceDoc(
  id: string,
  propertyScope: 'Organisation-wide' | 'BSCP' | 'DEMO-RMS',
  ownerUid = 'user-granted-admin'
) {
  return {
    id,
    title: `Knowledge ${id}`,
    category: 'Operations',
    authority: 'HBA Operations',
    sourceType: 'Policy',
    propertyScope,
    accessScope: ['knowledge.view', 'mapping.view', 'capture.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: '1.0',
    owner: 'Admin',
    ownerUid,
    retrievalStatus: 'Indexed',
    citationId: `CIT-${id}`,
    citationLabel: `Knowledge ${id}`,
    summary: 'Synthetic knowledge doc',
    contentText: 'Synthetic policy text',
    isDemonstrationSample: true,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function operationalSnapshotDoc(
  propertyId: 'BSCP' | 'DEMO-RMS',
  updatedByUid = 'user-bscp-manager'
) {
  return {
    id: propertyId,
    propertyId,
    propertyName: propertyId === 'BSCP' ? 'Bridport Seaside Caravan Park' : 'Demo RMS Park',
    snapshotDate: '2026-12-26',
    briefingGeneratedAt: '2026-12-26T07:15:00Z',
    stayingListSourceName: 'Stay list.pdf',
    stayingListReportDate: '2026-12-26',
    sourceReportNames: ['Stay list.pdf'],
    occupancyLabel: '74%',
    bookedSitesCount: 42,
    guestsCount: 84,
    inHouseBookingsCount: 30,
    potentialTotalGuestsCount: 112,
    stayingListBookingsCount: 42,
    annualGuestsCount: 28,
    annualSitesCount: 12,
    annualBookingsCount: 12,
    arrivalsCount: 5,
    checkedInCount: 1,
    departuresCount: 4,
    checkedOutCount: 2,
    guests: [
      {
        id: 'stay-1',
        bookingRef: 'NB-1001',
        name: 'Synthetic Guest',
        site: 'Powered Sites 14',
        category: 'Powered Sites',
        siteGroup: 'powered_unpowered',
        guestsCount: 2,
        isAnnual: false,
        isWaitlist: false,
        stayDates: '25/12/2026 - 29/12/2026',
        followUpNeeded: false,
        note: '',
      },
    ],
    arrivals: [
      {
        id: 'arr-1',
        guestName: 'Arriving Guest',
        site: 'Site 22',
        arrivalTime: '14:00',
        status: 'Expected',
        note: '',
        checkedIn: false,
      },
    ],
    departures: [
      {
        id: 'dep-1',
        guestName: 'Departing Guest',
        site: 'Site 7',
        departureTime: '10:00',
        status: 'Due Out',
        checkedOut: false,
      },
    ],
    contentSignature: `${propertyId}-2026-12-26-v1`,
    updatedByUid,
    updatedByName: 'Synthetic Staff',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function auditLogDoc(
  id: string,
  actorUid: string,
  propertyId: string,
  action = 'auth.signin'
) {
  return {
    id,
    action,
    actorUid,
    actorName: `Actor ${actorUid}`,
    propertyId,
    targetId: 'SYSTEM',
    targetTitle: 'Synthetic Audit Event',
    detail: 'Synthetic emulator test event',
    createdAt: serverTimestamp(),
  };
}

beforeAll(async () => {
  if (process.env.FIRESTORE_EMULATOR_HOST !== `${EMULATOR_HOST}:${EMULATOR_PORT}`) {
    throw new Error(
      `HBA Hub Firestore rules emulator tests require FIRESTORE_EMULATOR_HOST=${EMULATOR_HOST}:${EMULATOR_PORT}.`
    );
  }
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: EMULATOR_HOST,
      port: EMULATOR_PORT,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await Promise.all([
      setDoc(
        doc(db, 'users', 'user-bscp-viewer'),
        userProfileDoc('user-bscp-viewer', {
          role: 'viewer',
          assignedProperties: ['BSCP'],
          capabilities: ['today.view', 'knowledge.view', 'mapping.view', 'capture.view'],
        })
      ),
      setDoc(
        doc(db, 'users', 'user-rms-viewer'),
        userProfileDoc('user-rms-viewer', {
          role: 'viewer',
          assignedProperties: ['DEMO-RMS'],
        })
      ),
      setDoc(
        doc(db, 'users', 'user-bscp-manager'),
        userProfileDoc('user-bscp-manager', {
          role: 'manager',
          assignedProperties: ['BSCP'],
          capabilities: [
            'today.view',
            'tasks.view',
            'knowledge.view',
            'knowledge.manage',
            'marketing.view',
            'mapping.view',
          ],
        })
      ),
      setDoc(
        doc(db, 'users', 'user-rms-manager'),
        userProfileDoc('user-rms-manager', {
          role: 'manager',
          assignedProperties: ['DEMO-RMS'],
          capabilities: ['today.view', 'tasks.view', 'knowledge.view', 'knowledge.manage', 'mapping.view'],
        })
      ),
      setDoc(
        doc(db, 'users', 'user-inactive'),
        userProfileDoc('user-inactive', {
          role: 'manager',
          assignedProperties: ['BSCP', 'DEMO-RMS'],
          active: false,
        })
      ),
      setDoc(
        doc(db, 'users', 'user-revoked'),
        userProfileDoc('user-revoked', {
          role: 'manager',
          assignedProperties: ['DEMO-RMS'],
        })
      ),
      setDoc(
        doc(db, 'users', 'user-granted-admin'),
        userProfileDoc('user-granted-admin', {
          role: 'admin',
          assignedProperties: ['BSCP', 'DEMO-RMS'],
          capabilities: [
            'dashboard.view',
            'today.view',
            'guests.view',
            'enquiries.view',
            'tasks.view',
            'reports.view',
            'assistant.view',
            'automations.view',
            'settings.view',
            'knowledge.view',
            'knowledge.manage',
            'marketing.view',
            'mapping.view',
            'capture.view',
            'capture.manage',
          ],
        })
      ),
      setDoc(doc(db, 'admins', 'user-granted-admin'), {
        uid: 'user-granted-admin',
        email: 'user-granted-admin@example.test',
        grantedBy: 'bootstrapped-admin',
        createdAt: Timestamp.now(),
      }),
      // Seed BSCP & DEMO-RMS operational documents (including viewer-owned historical records to verify demoted-viewer lockout)
      setDoc(
        doc(db, 'parkWorksFeatures', 'feat-bscp-1'),
        parkWorksFeatureDoc('feat-bscp-1', 'BSCP', 'user-revoked')
      ),
      setDoc(
        doc(db, 'parkWorksFeatures', 'feat-bscp-viewer-owned'),
        parkWorksFeatureDoc('feat-bscp-viewer-owned', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'parkWorksFeatures', 'feat-bscp-completed'),
        parkWorksFeatureDoc('feat-bscp-completed', 'BSCP', 'user-granted-admin', 'Completed')
      ),
      setDoc(
        doc(db, 'parkWorksFeatures', 'feat-rms-1'),
        parkWorksFeatureDoc('feat-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'parkWorksNotes', 'note-bscp-1'),
        parkWorksNoteDoc('note-bscp-1', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'parkWorksNotes', 'note-rms-1'),
        parkWorksNoteDoc('note-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'parkFeatureOverrides', 'ovr-bscp-1'),
        parkFeatureOverrideDoc('ovr-bscp-1', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'parkFeatureOverrides', 'ovr-rms-1'),
        parkFeatureOverrideDoc('ovr-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'fieldNotes', 'fn-bscp-1'),
        fieldNoteDoc('fn-bscp-1', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'fieldNotes', 'fn-rms-1'),
        fieldNoteDoc('fn-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'dailyDashboardReports', 'rep-bscp-1'),
        dailyDashboardReportDoc('rep-bscp-1', 'BSCP', 'user-bscp-manager')
      ),
      setDoc(
        doc(db, 'dailyDashboardReports', 'rep-rms-1'),
        dailyDashboardReportDoc('rep-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'parkPlumbingItems', 'plumb-bscp-1'),
        parkPlumbingItemDoc('plumb-bscp-1', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'parkPlumbingItems', 'plumb-rms-1'),
        parkPlumbingItemDoc('plumb-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'parkMapLayers', 'layer-bscp-1'),
        parkMapLayerDoc('layer-bscp-1', 'BSCP', 'user-bscp-viewer')
      ),
      setDoc(
        doc(db, 'parkMapLayers', 'layer-rms-1'),
        parkMapLayerDoc('layer-rms-1', 'DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(
        doc(db, 'operationalSnapshots', 'BSCP'),
        operationalSnapshotDoc('BSCP', 'user-bscp-manager')
      ),
      setDoc(
        doc(db, 'operationalSnapshots', 'DEMO-RMS'),
        operationalSnapshotDoc('DEMO-RMS', 'user-rms-manager')
      ),
      setDoc(doc(db, 'knowledgeSources', 'kb-org-1'), knowledgeSourceDoc('kb-org-1', 'Organisation-wide')),
      setDoc(doc(db, 'knowledgeSources', 'kb-bscp-1'), knowledgeSourceDoc('kb-bscp-1', 'BSCP')),
      setDoc(doc(db, 'knowledgeSources', 'kb-rms-1'), knowledgeSourceDoc('kb-rms-1', 'DEMO-RMS')),
      setDoc(doc(db, 'auditLogs', 'AUD-SEED-BSCP'), {
        id: 'AUD-SEED-BSCP',
        action: 'auth.signin',
        actorUid: 'user-bscp-viewer',
        actorName: 'BSCP Viewer',
        propertyId: 'BSCP',
        targetId: 'SYSTEM',
        targetTitle: 'Seeded Sign-In',
        detail: 'Seeded log entry',
        createdAt: Timestamp.now(),
      }),
      setDoc(doc(db, 'propertyIntegrations', 'BSCP'), {
        propertyId: 'BSCP',
        pmsProvider: 'NewBook',
        siteCode: 'BSCP-SITE',
        syncMode: 'read-only',
        refreshIntervalMinutes: 30,
        updatedByUid: 'user-granted-admin',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      }),
      setDoc(doc(db, 'propertyIntegrations', 'DEMO-RMS'), {
        propertyId: 'DEMO-RMS',
        pmsProvider: 'RMS',
        siteCode: 'RMS-SITE',
        syncMode: 'synthetic-fallback',
        refreshIntervalMinutes: 60,
        updatedByUid: 'user-granted-admin',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      }),
    ]);
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

const PROPERTY_SCOPED_COLLECTIONS = [
  ['parkWorksFeatures', 'feat-bscp-1', 'feat-rms-1'],
  ['parkWorksNotes', 'note-bscp-1', 'note-rms-1'],
  ['parkFeatureOverrides', 'ovr-bscp-1', 'ovr-rms-1'],
  ['fieldNotes', 'fn-bscp-1', 'fn-rms-1'],
  ['dailyDashboardReports', 'rep-bscp-1', 'rep-rms-1'],
  ['parkPlumbingItems', 'plumb-bscp-1', 'plumb-rms-1'],
  ['parkMapLayers', 'layer-bscp-1', 'layer-rms-1'],
  ['operationalSnapshots', 'BSCP', 'DEMO-RMS'],
] as const;

describe('Stage 8C.1A — Test Group A: User Provisioning & Self-Privilege Lockout (Finding A)', () => {
  it('A1. blocks uninvited users from self-assigning BSCP, DEMO-RMS, capabilities, or active status', async () => {
    const uninvitedDb = testEnv.authenticatedContext('uninvited-uid', {
      ...VERIFIED_TOKEN,
      email: 'uninvited@example.test',
    }).firestore();

    // Cannot self-assign BSCP (previously vulnerable!)
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        assignedProperties: ['BSCP'],
        capabilities: ['today.view'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot self-assign BSCP even with active: false
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        active: false,
        assignedProperties: ['BSCP'],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot self-assign DEMO-RMS
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        active: false,
        assignedProperties: ['DEMO-RMS'],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot omit active or set active: true or grant capabilities
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        assignedProperties: [],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        active: true,
        assignedProperties: [],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Attacker',
        email: 'uninvited@example.test',
        role: 'viewer',
        active: false,
        assignedProperties: [],
        capabilities: ['today.view'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot self-promote to manager or admin on create
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Manager',
        email: 'uninvited@example.test',
        role: 'manager',
        active: false,
        assignedProperties: [],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Uninvited Admin',
        email: 'uninvited@example.test',
        role: 'admin',
        active: false,
        assignedProperties: [],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Safe pending self-profile (active: false, zero properties, zero capabilities) succeeds
    // AND still grants zero access to any operational collection or audit log
    await assertSucceeds(
      setDoc(doc(uninvitedDb, 'users', 'uninvited-uid'), {
        uid: 'uninvited-uid',
        displayName: 'Pending Newcomer',
        email: 'uninvited@example.test',
        role: 'viewer',
        active: false,
        assignedProperties: [],
        capabilities: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    for (const [col, bscpDoc] of PROPERTY_SCOPED_COLLECTIONS) {
      await assertFails(getDoc(doc(uninvitedDb, col, bscpDoc)));
      await assertFails(getDocs(query(collection(uninvitedDb, col), where('propertyId', '==', 'BSCP'))));
    }
    await assertFails(getDoc(doc(uninvitedDb, 'parkFeatureOverrides', 'BSCP_nonexistent')));
    await assertFails(setDoc(doc(uninvitedDb, 'auditLogs', 'AUD-PENDING-1'), auditLogDoc('AUD-PENDING-1', 'uninvited-uid', 'BSCP')));
  });

  it('A2. blocks role elevation, property modification, disabled self-reactivation, and preserves admin provisioning + existing user sign-in', async () => {
    const viewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();
    const adminDb = testEnv.authenticatedContext('bootstrapped-admin', {
      ...VERIFIED_TOKEN,
      email: 'admin.hbahub@gmail.com',
    }).firestore();

    // Viewer cannot self-promote to manager/admin or alter assignedProperties/capabilities
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), { role: 'manager', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), { role: 'admin', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), { assignedProperties: ['BSCP', 'DEMO-RMS'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), { capabilities: ['knowledge.manage'], updatedAt: serverTimestamp() }));

    // Active user can still read own profile and update own displayName
    await assertSucceeds(getDoc(doc(viewerDb, 'users', 'user-bscp-viewer')));
    await assertSucceeds(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), { displayName: 'Updated Viewer', updatedAt: serverTimestamp() }));

    // Disabled user cannot reactivate themselves or edit own profile
    await assertFails(updateDoc(doc(inactiveDb, 'users', 'user-inactive'), { active: true, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(inactiveDb, 'users', 'user-inactive'), { displayName: 'Self Edit While Disabled', updatedAt: serverTimestamp() }));

    // Viewer cannot mint /admins/{uid}
    await assertFails(
      setDoc(doc(viewerDb, 'admins', 'user-bscp-viewer'), {
        uid: 'user-bscp-viewer',
        email: 'user-bscp-viewer@example.test',
        grantedBy: 'user-bscp-viewer',
        createdAt: serverTimestamp(),
      })
    );

    // Authorised administrator CAN provision a new active property manager and activate existing users
    await assertSucceeds(
      setDoc(doc(adminDb, 'users', 'provisioned-staff-1'), {
        uid: 'provisioned-staff-1',
        displayName: 'Provisioned Manager',
        email: 'pm1@example.test',
        role: 'manager',
        active: true,
        assignedProperties: ['BSCP'],
        capabilities: ['today.view', 'mapping.view', 'knowledge.manage'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, 'users', 'user-inactive'), {
        active: true,
        updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('Stage 8C.1A — Test Group B: Operational Collection Write Enforcement (Finding B)', () => {
  it('B1. blocks read-only viewers, uninvited users, disabled managers, and cross-property managers from creating, updating, or deleting across all 8 operational collections', async () => {
    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const uninvitedDb = testEnv.authenticatedContext('uninvited-stranger', {
      ...VERIFIED_TOKEN,
      email: 'stranger@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();
    const rmsManagerDb = testEnv.authenticatedContext('user-rms-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-rms-manager@example.test',
    }).firestore();

    const deniedActors = [
      { uid: 'user-bscp-viewer', db: bscpViewerDb },
      { uid: 'uninvited-stranger', db: uninvitedDb },
      { uid: 'user-inactive', db: inactiveDb },
      { uid: 'user-rms-manager', db: rmsManagerDb },
    ];

    for (const { uid, db } of deniedActors) {
      // 1. parkWorksFeatures: create, update (including viewer-owned record), delete
      await assertFails(
        setDoc(doc(db, 'parkWorksFeatures', `deny-feat-${uid}`), {
          ...parkWorksFeatureDoc(`deny-feat-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'parkWorksFeatures', 'feat-bscp-viewer-owned'), {
          notes: `Denied edit by ${uid}`,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'parkWorksFeatures', 'feat-bscp-viewer-owned')));

      // 2. parkWorksNotes: create, update, delete
      await assertFails(
        setDoc(doc(db, 'parkWorksNotes', `deny-note-${uid}`), {
          ...parkWorksNoteDoc(`deny-note-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'parkWorksNotes', 'note-bscp-1'), {
          body: `Denied edit by ${uid}`,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'parkWorksNotes', 'note-bscp-1')));

      // 3. parkFeatureOverrides: create, update, delete
      await assertFails(
        setDoc(doc(db, 'parkFeatureOverrides', `deny-ovr-${uid}`), {
          ...parkFeatureOverrideDoc(`deny-ovr-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'parkFeatureOverrides', 'ovr-bscp-1'), {
          notes: `Denied override by ${uid}`,
          updatedByUid: uid,
          updatedByName: 'Denied',
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'parkFeatureOverrides', 'ovr-bscp-1')));

      // 4. fieldNotes: create, update, delete
      await assertFails(
        setDoc(doc(db, 'fieldNotes', `deny-fn-${uid}`), {
          ...fieldNoteDoc(`deny-fn-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'fieldNotes', 'fn-bscp-1'), {
          textContent: `Denied field note by ${uid}`,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'fieldNotes', 'fn-bscp-1')));

      // 5. dailyDashboardReports: create, update, delete
      await assertFails(
        setDoc(doc(db, 'dailyDashboardReports', `deny-rep-${uid}`), {
          ...dailyDashboardReportDoc(`deny-rep-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'dailyDashboardReports', 'rep-bscp-1'), {
          latestSlot: '12:00',
          updatedByUid: uid,
          updatedByName: 'Denied',
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'dailyDashboardReports', 'rep-bscp-1')));

      // 6. parkPlumbingItems: create, update, delete
      await assertFails(
        setDoc(doc(db, 'parkPlumbingItems', `deny-plumb-${uid}`), {
          ...parkPlumbingItemDoc(`deny-plumb-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'parkPlumbingItems', 'plumb-bscp-1'), {
          notes: `Denied plumbing edit by ${uid}`,
          updatedByUid: uid,
          updatedByName: 'Denied',
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'parkPlumbingItems', 'plumb-bscp-1')));

      // 7. parkMapLayers: create, update, delete
      await assertFails(
        setDoc(doc(db, 'parkMapLayers', `deny-layer-${uid}`), {
          ...parkMapLayerDoc(`deny-layer-${uid}`, 'BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(db, 'parkMapLayers', 'layer-bscp-1'), {
          opacity: 0.4,
          updatedByUid: uid,
          updatedByName: 'Denied',
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'parkMapLayers', 'layer-bscp-1')));

      // 8. operationalSnapshots: update, delete
      await assertFails(
        updateDoc(doc(db, 'operationalSnapshots', 'BSCP'), {
          guestsCount: 1,
          contentSignature: `tamper-${uid}`,
          updatedByUid: uid,
          updatedByName: 'Denied',
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(deleteDoc(doc(db, 'operationalSnapshots', 'BSCP')));
    }
  });

  it('B2. permits authorised property managers and administrators to create, update, and delete operational collections while rejecting invalid payloads and cross-property writes', async () => {
    const bscpManagerDb = testEnv.authenticatedContext('user-bscp-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-manager@example.test',
    }).firestore();
    const adminDb = testEnv.authenticatedContext('user-granted-admin', {
      ...VERIFIED_TOKEN,
      email: 'user-granted-admin@example.test',
    }).firestore();

    // 1. parkWorksFeatures create, update, Completed-status guard, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-new'), {
        ...parkWorksFeatureDoc('feat-bscp-new', 'BSCP', 'user-bscp-manager'),
        geometryType: 'area',
        polygon: [
          { lat: -40.996, lng: 147.391 },
          { lat: -40.996, lng: 147.392 },
          { lat: -40.997, lng: 147.392 },
        ],
        startDate: '2026-12-24',
        endDate: '2026-12-30',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-new'), {
        notes: 'Updated by BSCP manager',
        status: 'Completed',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    // Non-creator manager cannot overwrite someone else's Completed feature; admin can
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-completed'), {
        notes: 'Attempted manager edit on completed admin feature',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, 'parkWorksFeatures', 'feat-bscp-completed'), {
        notes: 'Admin update on completed feature',
        updatedByUid: 'user-granted-admin',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-new')));

    // 2. parkWorksNotes create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'parkWorksNotes', 'note-bscp-new'), {
        ...parkWorksNoteDoc('note-bscp-new', 'BSCP', 'user-bscp-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'parkWorksNotes', 'note-bscp-new'), {
        body: 'Updated pedestal breaker note',
        status: 'In Progress',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkWorksNotes', 'note-bscp-new')));

    // 3. parkFeatureOverrides create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'parkFeatureOverrides', 'BSCP_site-22'), {
        ...parkFeatureOverrideDoc('BSCP_site-22', 'BSCP', 'user-bscp-manager'),
        baseFeatureId: 'site-22',
        code: '22',
        label: 'Site 22',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'parkFeatureOverrides', 'BSCP_site-22'), {
        notes: 'Updated site 22 override',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkFeatureOverrides', 'BSCP_site-22')));

    // 4. fieldNotes create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'fieldNotes', 'fn-bscp-new'), {
        ...fieldNoteDoc('fn-bscp-new', 'BSCP', 'user-bscp-manager'),
        summaryTemplate: 'site_inspection',
        speakerSegments: [
          { id: 'seg-1', speaker: 'Staff', timestamp: '00:05', text: 'Site 14 valve inspected.' },
        ],
        memories: {
          keyDecisions: ['Replace valve washer'],
          peopleMentioned: ['Phil'],
          sitesMentioned: ['Site 14'],
          highlights: ['No active leak'],
        },
        reminders: [
          {
            id: 'rem-1',
            text: 'Order 50mm washer',
            dueDate: '2026-12-28',
            priority: 'Medium',
            siteRef: 'Site 14',
            assignee: 'Maintenance',
            completed: false,
            snoozedUntil: '',
            pushedToMapNoteId: '',
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'fieldNotes', 'fn-bscp-new'), {
        textContent: 'Updated inspection notes.',
        pinned: true,
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'fieldNotes', 'fn-bscp-new')));

    // 5. dailyDashboardReports create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'dailyDashboardReports', 'BSCP_2026-12-24'), {
        ...dailyDashboardReportDoc('BSCP_2026-12-24', 'BSCP', 'user-bscp-manager'),
        reportDate: '2026-12-24',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'dailyDashboardReports', 'BSCP_2026-12-24'), {
        latestSlot: '12:00',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'dailyDashboardReports', 'BSCP_2026-12-24')));

    // 6. parkPlumbingItems create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'parkPlumbingItems', 'plumb-bscp-new'), {
        ...parkPlumbingItemDoc('plumb-bscp-new', 'BSCP', 'user-bscp-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'parkPlumbingItems', 'plumb-bscp-new'), {
        notes: 'Valve exercised',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkPlumbingItems', 'plumb-bscp-new')));

    // 7. parkMapLayers create, update, delete
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'parkMapLayers', 'layer-bscp-new'), {
        ...parkMapLayerDoc('layer-bscp-new', 'BSCP', 'user-bscp-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'parkMapLayers', 'layer-bscp-new'), {
        opacity: 0.6,
        visible: false,
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkMapLayers', 'layer-bscp-new')));

    // 8. operationalSnapshots update, delete, re-create + cross-property & invalid payload rejections
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 90,
        contentSignature: 'BSCP-2026-12-26-v2',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP')));
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        ...operationalSnapshotDoc('BSCP', 'user-bscp-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // Reject cross-property & invalid payload writes even from a manager
    await assertFails(
      setDoc(doc(bscpManagerDb, 'operationalSnapshots', 'DEMO-RMS'), {
        ...operationalSnapshotDoc('DEMO-RMS', 'user-bscp-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(bscpManagerDb, 'operationalSnapshots', 'OTHER-ID'), {
        ...operationalSnapshotDoc('BSCP', 'user-bscp-manager'),
        id: 'OTHER-ID',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'bad-owner-feat'), {
        ...parkWorksFeatureDoc('bad-owner-feat', 'BSCP', 'user-granted-admin'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('B3. enforces operationalSnapshots immutability, schema, size limits, nested sample validation, role checks, and large-snapshot evaluation limit (Stage 8C.1A.1)', async () => {
    const bscpManagerDb = testEnv.authenticatedContext('user-bscp-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-manager@example.test',
    }).firestore();
    const rmsManagerDb = testEnv.authenticatedContext('user-rms-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-rms-manager@example.test',
    }).firestore();
    const adminDb = testEnv.authenticatedContext('user-granted-admin', {
      ...VERIFIED_TOKEN,
      email: 'user-granted-admin@example.test',
    }).firestore();
    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();
    const uninvitedDb = testEnv.authenticatedContext('uninvited-snap-user', {
      ...VERIFIED_TOKEN,
      email: 'uninvited-snap-user@example.test',
    }).firestore();

    // 1 & 2. Authorised manager can update and re-create a snapshot
    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 112,
        contentSignature: 'BSCP-2026-12-27-v2',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );

    // 3. Authorised administrator can update snapshot
    await assertSucceeds(
      updateDoc(doc(adminDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 115,
        contentSignature: 'BSCP-2026-12-27-admin',
        updatedByUid: 'user-granted-admin',
        updatedByName: 'Granted Admin',
        updatedAt: serverTimestamp(),
      })
    );

    // 4, 5, 6, 7. Viewer, uninvited, disabled manager, and cross-property manager cannot update or overwrite BSCP
    for (const [uid, db] of [
      ['user-bscp-viewer', bscpViewerDb],
      ['uninvited-snap-user', uninvitedDb],
      ['user-inactive', inactiveDb],
      ['user-rms-manager', rmsManagerDb],
    ] as const) {
      await assertFails(
        updateDoc(doc(db, 'operationalSnapshots', 'BSCP'), {
          guestsCount: 99,
          updatedByUid: uid,
          updatedByName: uid,
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        setDoc(doc(db, 'operationalSnapshots', 'BSCP'), {
          ...operationalSnapshotDoc('BSCP', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    // Clear DEMO-RMS so the following setDoc calls exercise allow create (not allow update)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'operationalSnapshots', 'DEMO-RMS'));
    });
    // Viewer, uninvited, disabled manager, and cross-property manager cannot create DEMO-RMS snapshot
    for (const [uid, db] of [
      ['user-bscp-viewer', bscpViewerDb],
      ['uninvited-snap-user', uninvitedDb],
      ['user-inactive', inactiveDb],
      ['user-bscp-manager', bscpManagerDb],
    ] as const) {
      await assertFails(
        setDoc(doc(db, 'operationalSnapshots', 'DEMO-RMS'), {
          ...operationalSnapshotDoc('DEMO-RMS', uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    // 8, 9, 10. Immutable fields: id, propertyId, createdAt cannot change on update
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        id: 'DEMO-RMS',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        propertyId: 'DEMO-RMS',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        createdAt: Timestamp.fromMillis(1700000000000),
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );

    // 11 & 12. updatedByUid must match caller; updatedAt must match request.time
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 116,
        updatedByUid: 'user-granted-admin',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 116,
        updatedByUid: 'user-bscp-manager',
        updatedAt: Timestamp.fromMillis(1700000000000),
      })
    );

    // 13. Unauthorised fields cannot be added on update or create
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        unexpectedField: 'injected',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(rmsManagerDb, 'operationalSnapshots', 'DEMO-RMS'), {
        ...operationalSnapshotDoc('DEMO-RMS', 'user-rms-manager'),
        unexpectedField: 'injected',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // Valid create on DEMO-RMS by authorised DEMO-RMS manager succeeds
    await assertSucceeds(
      setDoc(doc(rmsManagerDb, 'operationalSnapshots', 'DEMO-RMS'), {
        ...operationalSnapshotDoc('DEMO-RMS', 'user-rms-manager'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // 14. Invalid field types and formats are rejected
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: '120',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        snapshotDate: '27/12/2026',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guests: 'not-a-list',
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );

    // 15. Oversized fields & over-capacity arrays are rejected
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        propertyName: 'P'.repeat(161),
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guestsCount: 5001,
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        sourceReportNames: Array.from({ length: 31 }, (_, i) => `Report-${i}.xlsx`),
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guests: Array.from({ length: 401 }, (_, i) => ({
          id: `g-${i}`,
          name: `Guest ${i}`,
          site: `Site ${i}`,
        })),
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );

    // 16. Invalid nested data at element [0] is rejected (guaranteed by current sample rules)
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guests: [{ id: '', name: 'Blank Id Guest', site: 'Site 1' }],
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        guests: ['not-a-map'],
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        arrivals: [{ id: 'arr-bad', guestName: 'A'.repeat(161), site: 'Site 2' }],
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        departures: [{ id: 'dep-bad', guestName: 'Guest', site: 'S'.repeat(121) }],
        updatedByUid: 'user-bscp-manager',
        updatedAt: serverTimestamp(),
      })
    );

    // 17. Legitimate max-capacity large snapshot (400 guests, 150 arrivals, 150 departures, 30 source reports)
    // stays safely within Firestore's 1,000-expression evaluation limit on BOTH create and update
    const largeGuests = Array.from({ length: 400 }, (_, i) => ({
      id: `stay-${i + 1}`,
      bookingRef: `NB-${1000 + i}`,
      name: `Guest ${i + 1}`,
      site: `Powered Sites ${(i % 180) + 1}`,
      guestsCount: 2,
      stayDates: '27/12/2026 - 30/12/2026',
      followUpNeeded: false,
      note: '',
    }));
    const largeArrivals = Array.from({ length: 150 }, (_, i) => ({
      id: `arr-${i + 1}`,
      guestName: `Arriving Guest ${i + 1}`,
      site: `Site ${(i % 150) + 1}`,
      arrivalTime: '14:00',
      status: 'Expected',
      note: '',
      checkedIn: false,
    }));
    const largeDepartures = Array.from({ length: 150 }, (_, i) => ({
      id: `dep-${i + 1}`,
      guestName: `Departing Guest ${i + 1}`,
      site: `Site ${(i % 150) + 1}`,
      departureTime: '10:00',
      status: 'Due Out',
      checkedOut: false,
    }));
    const largeSourceReports = Array.from({ length: 30 }, (_, i) => `NewBook_Report_${i + 1}.xlsx`);

    await assertSucceeds(
      updateDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        sourceReportNames: largeSourceReports,
        bookedSitesCount: 180,
        guestsCount: 800,
        arrivalsCount: 150,
        departuresCount: 150,
        guests: largeGuests,
        arrivals: largeArrivals,
        departures: largeDepartures,
        contentSignature: 'BSCP-2026-12-27-large-update',
        updatedByUid: 'user-bscp-manager',
        updatedByName: 'BSCP Manager',
        updatedAt: serverTimestamp(),
      })
    );

    // Also verify large-snapshot create after delete
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP')));
    await assertSucceeds(
      setDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP'), {
        ...operationalSnapshotDoc('BSCP', 'user-bscp-manager'),
        sourceReportNames: largeSourceReports,
        bookedSitesCount: 180,
        guestsCount: 800,
        arrivalsCount: 150,
        departuresCount: 150,
        guests: largeGuests,
        arrivals: largeArrivals,
        departures: largeDepartures,
        contentSignature: 'BSCP-2026-12-27-large-create',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('Stage 8C.1A — Test Group C: Scoped & Immutable Audit Logs (Finding C)', () => {
  it('C1. rejects uninvited, disabled, cross-property, unprivileged-action, and mutable audit log operations while permitting scoped authorised logs', async () => {
    const uninvitedDb = testEnv.authenticatedContext('uninvited-auditor', {
      ...VERIFIED_TOKEN,
      email: 'uninvited-auditor@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();
    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const bscpManagerDb = testEnv.authenticatedContext('user-bscp-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-manager@example.test',
    }).firestore();
    const adminDb = testEnv.authenticatedContext('bootstrapped-admin', {
      ...VERIFIED_TOKEN,
      email: 'admin.hbahub@gmail.com',
    }).firestore();

    // Uninvited user cannot create audit logs
    await assertFails(
      setDoc(
        doc(uninvitedDb, 'auditLogs', 'AUD-UNINVITED-1'),
        auditLogDoc('AUD-UNINVITED-1', 'uninvited-auditor', 'BSCP', 'auth.signin')
      )
    );

    // Disabled user cannot create or list audit logs
    await assertFails(
      setDoc(
        doc(inactiveDb, 'auditLogs', 'AUD-INACTIVE-1'),
        auditLogDoc('AUD-INACTIVE-1', 'user-inactive', 'BSCP', 'auth.signin')
      )
    );
    await assertFails(
      getDocs(query(collection(inactiveDb, 'auditLogs'), where('actorUid', '==', 'user-inactive')))
    );

    // Cross-property and invalid propertyId audit creation rejected
    await assertFails(
      setDoc(
        doc(bscpViewerDb, 'auditLogs', 'AUD-XPROP-1'),
        auditLogDoc('AUD-XPROP-1', 'user-bscp-viewer', 'DEMO-RMS', 'auth.signin')
      )
    );
    await assertFails(
      setDoc(
        doc(bscpManagerDb, 'auditLogs', 'AUD-XPROP-2'),
        auditLogDoc('AUD-XPROP-2', 'user-bscp-manager', 'DEMO-RMS', 'knowledge.edit')
      )
    );
    await assertFails(
      setDoc(
        doc(bscpManagerDb, 'auditLogs', 'AUD-ORG-DENY'),
        auditLogDoc('AUD-ORG-DENY', 'user-bscp-manager', 'ORG', 'knowledge.edit')
      )
    );
    await assertFails(
      setDoc(
        doc(bscpManagerDb, 'auditLogs', 'AUD-FAKEPROP'),
        auditLogDoc('AUD-FAKEPROP', 'user-bscp-manager', 'FAKE-PARK', 'knowledge.edit')
      )
    );

    // Viewer cannot create privileged knowledge/PMS audit logs; manager cannot create admin-only PMS logs
    await assertFails(
      setDoc(
        doc(bscpViewerDb, 'auditLogs', 'AUD-VIEWER-PRIV'),
        auditLogDoc('AUD-VIEWER-PRIV', 'user-bscp-viewer', 'BSCP', 'knowledge.edit')
      )
    );
    await assertFails(
      setDoc(
        doc(bscpManagerDb, 'auditLogs', 'AUD-MGR-PMS'),
        auditLogDoc('AUD-MGR-PMS', 'user-bscp-manager', 'BSCP', 'pms.configure')
      )
    );

    // Authorised scoped creation accepted
    await assertSucceeds(
      setDoc(
        doc(bscpViewerDb, 'auditLogs', 'AUD-VIEWER-SIGNIN'),
        auditLogDoc('AUD-VIEWER-SIGNIN', 'user-bscp-viewer', 'BSCP', 'auth.signin')
      )
    );
    await assertSucceeds(
      setDoc(
        doc(bscpManagerDb, 'auditLogs', 'AUD-MGR-KB'),
        auditLogDoc('AUD-MGR-KB', 'user-bscp-manager', 'BSCP', 'knowledge.edit')
      )
    );
    await assertSucceeds(
      setDoc(
        doc(adminDb, 'auditLogs', 'AUD-ADMIN-ORG'),
        auditLogDoc('AUD-ADMIN-ORG', 'bootstrapped-admin', 'ORG', 'pms.configure')
      )
    );

    // Active viewer can read/list own logs, cannot list all logs
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'auditLogs', 'AUD-SEED-BSCP')));
    await assertSucceeds(
      getDocs(query(collection(bscpViewerDb, 'auditLogs'), where('actorUid', '==', 'user-bscp-viewer')))
    );
    await assertFails(getDocs(collection(bscpViewerDb, 'auditLogs')));
    await assertSucceeds(getDocs(collection(adminDb, 'auditLogs')));

    // Audit logs remain strictly immutable (update and delete rejected for ordinary users AND admins)
    for (const db of [bscpViewerDb, bscpManagerDb, adminDb]) {
      await assertFails(updateDoc(doc(db, 'auditLogs', 'AUD-SEED-BSCP'), { detail: 'Tampered' }));
      await assertFails(deleteDoc(doc(db, 'auditLogs', 'AUD-SEED-BSCP')));
    }
  });
});

describe('Stage 8C.1A — Test Group D: Baseline Access, Read Scope & Administrative Regression', () => {
  it('D1. denies unauthenticated and unverified-email access across all collections', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedDb = testEnv.authenticatedContext('user-bscp-viewer', {
      email: 'user-bscp-viewer@example.test',
      email_verified: false,
    }).firestore();

    for (const db of [anonDb, unverifiedDb]) {
      await assertFails(getDoc(doc(db, 'users', 'user-bscp-viewer')));
      await assertFails(getDocs(collection(db, 'users')));
      await assertFails(getDoc(doc(db, 'admins', 'user-granted-admin')));
      await assertFails(getDoc(doc(db, 'knowledgeSources', 'kb-org-1')));
      await assertFails(getDoc(doc(db, 'propertyIntegrations', 'BSCP')));
      for (const [col, bscpDoc] of PROPERTY_SCOPED_COLLECTIONS) {
        await assertFails(getDoc(doc(db, col, bscpDoc)));
        await assertFails(getDocs(query(collection(db, col), where('propertyId', '==', 'BSCP'))));
      }
    }
  });

  it('D2. preserves property-scoped read access for authorised viewers and denies cross-property/unfiltered scans and revoked creators', async () => {
    const bscpDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    for (const [col, bscpDoc, rmsDoc] of PROPERTY_SCOPED_COLLECTIONS) {
      await assertSucceeds(getDoc(doc(bscpDb, col, bscpDoc)));
      await assertSucceeds(getDocs(query(collection(bscpDb, col), where('propertyId', '==', 'BSCP'))));
      await assertFails(getDoc(doc(bscpDb, col, rmsDoc)));
      await assertFails(getDocs(query(collection(bscpDb, col), where('propertyId', '==', 'DEMO-RMS'))));
      await assertFails(getDocs(collection(bscpDb, col)));
      await assertFails(
        getDocs(query(collection(bscpDb, col), where('propertyId', 'in', ['BSCP', 'DEMO-RMS'])))
      );
    }

    await assertSucceeds(getDoc(doc(bscpDb, 'propertyIntegrations', 'BSCP')));
    await assertFails(getDoc(doc(bscpDb, 'propertyIntegrations', 'DEMO-RMS')));
    await assertSucceeds(
      getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'Organisation-wide')))
    );
    await assertSucceeds(
      getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'BSCP')))
    );
    await assertFails(
      getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'DEMO-RMS')))
    );

    // Revoked creator loses get/update/delete access to prior BSCP record
    const revokedDb = testEnv.authenticatedContext('user-revoked', {
      ...VERIFIED_TOKEN,
      email: 'user-revoked@example.test',
    }).firestore();
    await assertFails(getDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1')));
    await assertFails(
      updateDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1'), {
        notes: 'Should fail after revocation',
        updatedByUid: 'user-revoked',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(deleteDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1')));
  });

  it('D3. preserves admin cross-property access, 15 capabilities, pre-upsert getDoc for active users, and invalid capability rejection', async () => {
    const bootstrappedAdminDb = testEnv.authenticatedContext('bootstrapped-admin', {
      ...VERIFIED_TOKEN,
      email: 'admin.hbahub@gmail.com',
    }).firestore();
    const grantedAdminDb = testEnv.authenticatedContext('user-granted-admin', {
      ...VERIFIED_TOKEN,
      email: 'user-granted-admin@example.test',
    }).firestore();
    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const bscpManagerDb = testEnv.authenticatedContext('user-bscp-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-manager@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();

    for (const adminDb of [bootstrappedAdminDb, grantedAdminDb]) {
      await assertSucceeds(getDocs(collection(adminDb, 'users')));
      await assertSucceeds(getDocs(collection(adminDb, 'parkWorksFeatures')));
      await assertSucceeds(getDocs(collection(adminDb, 'parkWorksNotes')));
      await assertSucceeds(getDocs(collection(adminDb, 'knowledgeSources')));
    }

    await assertSucceeds(
      updateDoc(doc(bootstrappedAdminDb, 'users', 'user-bscp-manager'), {
        capabilities: [
          'dashboard.view',
          'today.view',
          'guests.view',
          'enquiries.view',
          'tasks.view',
          'reports.view',
          'assistant.view',
          'automations.view',
          'settings.view',
          'knowledge.view',
          'knowledge.manage',
          'marketing.view',
          'mapping.view',
          'capture.view',
          'capture.manage',
        ],
        updatedAt: serverTimestamp(),
      })
    );

    // Invalid capability strings rejected even for admin
    await assertFails(
      updateDoc(doc(bootstrappedAdminDb, 'users', 'user-bscp-viewer'), {
        capabilities: ['today.view', 'capture.sync'],
        updatedAt: serverTimestamp(),
      })
    );

    // Admin self-delete blocked
    await assertFails(deleteDoc(doc(grantedAdminDb, 'users', 'user-granted-admin')));
    await assertFails(deleteDoc(doc(grantedAdminDb, 'admins', 'user-granted-admin')));

    // Pre-upsert getDoc on non-existent docs works for active assigned users, fails for inactive
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'parkFeatureOverrides', 'BSCP_nonexistent-site')));
    await assertSucceeds(getDoc(doc(bscpManagerDb, 'parkPlumbingItems', 'BSCP_nonexistent-valve')));
    await assertSucceeds(getDoc(doc(bscpManagerDb, 'dailyDashboardReports', 'BSCP_2099-01-01')));
    await assertSucceeds(getDoc(doc(bscpManagerDb, 'parkMapLayers', 'layer_nonexistent')));
    await assertSucceeds(getDoc(doc(bscpManagerDb, 'knowledgeSources', 'KB-NONEXISTENT-1')));

    await assertFails(getDoc(doc(inactiveDb, 'parkFeatureOverrides', 'BSCP_nonexistent-site')));
    await assertFails(getDoc(doc(inactiveDb, 'parkPlumbingItems', 'BSCP_nonexistent-valve')));
    await assertFails(getDoc(doc(inactiveDb, 'dailyDashboardReports', 'BSCP_2099-01-01')));
    await assertFails(getDoc(doc(inactiveDb, 'parkMapLayers', 'layer_nonexistent')));
    await assertFails(getDoc(doc(inactiveDb, 'knowledgeSources', 'KB-NONEXISTENT-1')));
  });
});
