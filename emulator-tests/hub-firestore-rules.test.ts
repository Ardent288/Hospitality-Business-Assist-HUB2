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

function parkWorksFeatureDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', createdByUid = 'user-bscp-viewer') {
  return {
    id,
    propertyId,
    code: 'WZ-1',
    label: 'Synthetic Works Zone',
    featureType: 'Works Zone',
    status: 'Active',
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

function parkWorksNoteDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', createdByUid = 'user-bscp-viewer') {
  return {
    id,
    propertyId,
    featureId: 'site-14',
    featureCode: '14',
    featureLabel: 'Site 14',
    title: 'Synthetic Maintenance Note',
    body: 'Check pedestal breaker.',
    workType: 'Maintenance',
    status: 'Open',
    priority: 'Medium',
    targetDate: '2026-12-30',
    createdByUid,
    createdByName: 'Synthetic Staff',
    updatedByUid: createdByUid,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function parkFeatureOverrideDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', updatedByUid = 'user-bscp-viewer') {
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

function fieldNoteDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', ownerUid = 'user-bscp-viewer') {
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

function dailyDashboardReportDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', updatedByUid = 'user-bscp-viewer') {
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

function parkPlumbingItemDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', updatedByUid = 'user-bscp-viewer') {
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

function parkMapLayerDoc(id: string, propertyId: 'BSCP' | 'DEMO-RMS', createdByUid = 'user-bscp-viewer') {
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

function knowledgeSourceDoc(id: string, propertyScope: 'Organisation-wide' | 'BSCP' | 'DEMO-RMS', ownerUid = 'user-admin') {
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

function operationalSnapshotDoc(propertyId: 'BSCP' | 'DEMO-RMS', updatedByUid = 'user-bscp-viewer') {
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
      setDoc(doc(db, 'users', 'user-bscp-viewer'), userProfileDoc('user-bscp-viewer', {
        role: 'viewer',
        assignedProperties: ['BSCP'],
        capabilities: ['today.view', 'knowledge.view', 'mapping.view', 'capture.view'],
      })),
      setDoc(doc(db, 'users', 'user-rms-viewer'), userProfileDoc('user-rms-viewer', {
        role: 'viewer',
        assignedProperties: ['DEMO-RMS'],
      })),
      setDoc(doc(db, 'users', 'user-bscp-manager'), userProfileDoc('user-bscp-manager', {
        role: 'manager',
        assignedProperties: ['BSCP'],
        capabilities: ['today.view', 'tasks.view', 'knowledge.view', 'knowledge.manage', 'marketing.view', 'mapping.view'],
      })),
      setDoc(doc(db, 'users', 'user-inactive'), userProfileDoc('user-inactive', {
        role: 'manager',
        assignedProperties: ['BSCP', 'DEMO-RMS'],
        active: false,
      })),
      setDoc(doc(db, 'users', 'user-revoked'), userProfileDoc('user-revoked', {
        role: 'viewer',
        assignedProperties: ['DEMO-RMS'],
      })),
      setDoc(doc(db, 'users', 'user-granted-admin'), userProfileDoc('user-granted-admin', {
        role: 'admin',
        assignedProperties: ['BSCP', 'DEMO-RMS'],
        capabilities: [
          'dashboard.view', 'today.view', 'guests.view', 'enquiries.view',
          'tasks.view', 'reports.view', 'assistant.view', 'automations.view',
          'settings.view', 'knowledge.view', 'knowledge.manage',
          'marketing.view', 'mapping.view', 'capture.view', 'capture.manage',
        ],
      })),
      setDoc(doc(db, 'admins', 'user-granted-admin'), {
        uid: 'user-granted-admin',
        email: 'user-granted-admin@example.test',
        grantedBy: 'bootstrapped-admin',
        createdAt: Timestamp.now(),
      }),
      // Seed BSCP & DEMO-RMS operational documents
      setDoc(doc(db, 'parkWorksFeatures', 'feat-bscp-1'), parkWorksFeatureDoc('feat-bscp-1', 'BSCP', 'user-revoked')),
      setDoc(doc(db, 'parkWorksFeatures', 'feat-rms-1'), parkWorksFeatureDoc('feat-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'parkWorksNotes', 'note-bscp-1'), parkWorksNoteDoc('note-bscp-1', 'BSCP')),
      setDoc(doc(db, 'parkWorksNotes', 'note-rms-1'), parkWorksNoteDoc('note-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'parkFeatureOverrides', 'ovr-bscp-1'), parkFeatureOverrideDoc('ovr-bscp-1', 'BSCP')),
      setDoc(doc(db, 'parkFeatureOverrides', 'ovr-rms-1'), parkFeatureOverrideDoc('ovr-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'fieldNotes', 'fn-bscp-1'), fieldNoteDoc('fn-bscp-1', 'BSCP')),
      setDoc(doc(db, 'fieldNotes', 'fn-rms-1'), fieldNoteDoc('fn-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'dailyDashboardReports', 'rep-bscp-1'), dailyDashboardReportDoc('rep-bscp-1', 'BSCP')),
      setDoc(doc(db, 'dailyDashboardReports', 'rep-rms-1'), dailyDashboardReportDoc('rep-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'parkPlumbingItems', 'plumb-bscp-1'), parkPlumbingItemDoc('plumb-bscp-1', 'BSCP')),
      setDoc(doc(db, 'parkPlumbingItems', 'plumb-rms-1'), parkPlumbingItemDoc('plumb-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'parkMapLayers', 'layer-bscp-1'), parkMapLayerDoc('layer-bscp-1', 'BSCP')),
      setDoc(doc(db, 'parkMapLayers', 'layer-rms-1'), parkMapLayerDoc('layer-rms-1', 'DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'operationalSnapshots', 'BSCP'), operationalSnapshotDoc('BSCP')),
      setDoc(doc(db, 'operationalSnapshots', 'DEMO-RMS'), operationalSnapshotDoc('DEMO-RMS', 'user-rms-viewer')),
      setDoc(doc(db, 'knowledgeSources', 'kb-org-1'), knowledgeSourceDoc('kb-org-1', 'Organisation-wide')),
      setDoc(doc(db, 'knowledgeSources', 'kb-bscp-1'), knowledgeSourceDoc('kb-bscp-1', 'BSCP')),
      setDoc(doc(db, 'knowledgeSources', 'kb-rms-1'), knowledgeSourceDoc('kb-rms-1', 'DEMO-RMS')),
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

describe('HBA Hub Firestore Security Rules', () => {
  it('1. denies unauthenticated and unverified-email access across all collections', async () => {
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

  it('2. allows property-scoped get and filtered list for authorised properties', async () => {
    const bscpDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    for (const [col, bscpDoc] of PROPERTY_SCOPED_COLLECTIONS) {
      await assertSucceeds(getDoc(doc(bscpDb, col, bscpDoc)));
      await assertSucceeds(getDocs(query(collection(bscpDb, col), where('propertyId', '==', 'BSCP'))));
    }

    await assertSucceeds(getDoc(doc(bscpDb, 'propertyIntegrations', 'BSCP')));
    await assertSucceeds(getDocs(query(collection(bscpDb, 'propertyIntegrations'), where('propertyId', '==', 'BSCP'))));
    await assertSucceeds(getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'Organisation-wide'))));
    await assertSucceeds(getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'BSCP'))));
  });

  it('3. denies unauthorised property get, list, create, update, and delete', async () => {
    const bscpDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    for (const [col, , rmsDoc] of PROPERTY_SCOPED_COLLECTIONS) {
      await assertFails(getDoc(doc(bscpDb, col, rmsDoc)));
      await assertFails(getDocs(query(collection(bscpDb, col), where('propertyId', '==', 'DEMO-RMS'))));
    }

    await assertFails(getDoc(doc(bscpDb, 'propertyIntegrations', 'DEMO-RMS')));
    await assertFails(getDocs(query(collection(bscpDb, 'propertyIntegrations'), where('propertyId', '==', 'DEMO-RMS'))));
    await assertFails(getDoc(doc(bscpDb, 'knowledgeSources', 'kb-rms-1')));
    await assertFails(getDocs(query(collection(bscpDb, 'knowledgeSources'), where('propertyScope', '==', 'DEMO-RMS'))));

    // Attempt to create a parkWorksFeature inside unauthorised property DEMO-RMS
    await assertFails(setDoc(doc(bscpDb, 'parkWorksFeatures', 'unauth-rms'), {
      ...parkWorksFeatureDoc('unauth-rms', 'DEMO-RMS', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Deactivated user is denied even on previously assigned properties
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();
    await assertFails(getDoc(doc(inactiveDb, 'parkWorksFeatures', 'feat-bscp-1')));
    await assertFails(getDocs(query(collection(inactiveDb, 'parkWorksFeatures'), where('propertyId', '==', 'BSCP'))));
  });

  it('4. blocks role escalation, self-granted capabilities, and admin spoofing', async () => {
    const viewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    // Viewer cannot escalate own role, properties, capabilities, or active flag
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), {
      assignedProperties: ['BSCP', 'DEMO-RMS'],
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), {
      capabilities: ['knowledge.manage'],
      updatedAt: serverTimestamp(),
    }));

    // Viewer can update own displayName only
    await assertSucceeds(updateDoc(doc(viewerDb, 'users', 'user-bscp-viewer'), {
      displayName: 'Updated Display Name',
      updatedAt: serverTimestamp(),
    }));

    // New user cannot self-create with manager/admin role or DEMO-RMS access
    const newcomerDb = testEnv.authenticatedContext('newcomer-uid', {
      ...VERIFIED_TOKEN,
      email: 'newcomer@example.test',
    }).firestore();
    await assertFails(setDoc(doc(newcomerDb, 'users', 'newcomer-uid'), {
      uid: 'newcomer-uid',
      displayName: 'Newcomer',
      email: 'newcomer@example.test',
      role: 'manager',
      assignedProperties: ['BSCP'],
      capabilities: ['today.view'],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(newcomerDb, 'users', 'newcomer-uid'), {
      uid: 'newcomer-uid',
      displayName: 'Newcomer',
      email: 'newcomer@example.test',
      role: 'viewer',
      assignedProperties: ['BSCP', 'DEMO-RMS'],
      capabilities: ['today.view'],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Viewer cannot mint /admins/{uid} grant
    await assertFails(setDoc(doc(viewerDb, 'admins', 'user-bscp-viewer'), {
      uid: 'user-bscp-viewer',
      email: 'user-bscp-viewer@example.test',
      grantedBy: 'user-bscp-viewer',
      createdAt: serverTimestamp(),
    }));
  });

  it('5. denies cross-property queries, unfiltered collection scans, and revoked-property creator access', async () => {
    const bscpDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    for (const [col] of PROPERTY_SCOPED_COLLECTIONS) {
      // Unfiltered list must fail — Firestore cannot rely on frontend filtering
      await assertFails(getDocs(collection(bscpDb, col)));
      // Multi-property `in` query spanning unauthorised property must fail
      await assertFails(getDocs(query(collection(bscpDb, col), where('propertyId', 'in', ['BSCP', 'DEMO-RMS']))));
    }

    // Revoked user who previously created feat-bscp-1 loses get/update/delete access once removed from BSCP
    const revokedDb = testEnv.authenticatedContext('user-revoked', {
      ...VERIFIED_TOKEN,
      email: 'user-revoked@example.test',
    }).firestore();
    await assertFails(getDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1')));
    await assertFails(updateDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1'), {
      notes: 'Should fail after revocation',
      updatedByUid: 'user-revoked',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(revokedDb, 'parkWorksFeatures', 'feat-bscp-1')));
  });

  it('6. grants administrative access across properties and supports all 15 defined capabilities', async () => {
    const bootstrappedAdminDb = testEnv.authenticatedContext('bootstrapped-admin', {
      ...VERIFIED_TOKEN,
      email: 'admin.hbahub@gmail.com',
    }).firestore();

    const grantedAdminDb = testEnv.authenticatedContext('user-granted-admin', {
      ...VERIFIED_TOKEN,
      email: 'user-granted-admin@example.test',
    }).firestore();

    for (const adminDb of [bootstrappedAdminDb, grantedAdminDb]) {
      await assertSucceeds(getDocs(collection(adminDb, 'users')));
      await assertSucceeds(getDocs(collection(adminDb, 'parkWorksFeatures')));
      await assertSucceeds(getDocs(collection(adminDb, 'parkWorksNotes')));
      await assertSucceeds(getDocs(collection(adminDb, 'knowledgeSources')));
    }

    // Admin can grant all 15 capabilities including marketing.view, mapping.view, capture.view, capture.manage
    await assertSucceeds(updateDoc(doc(bootstrappedAdminDb, 'users', 'user-bscp-manager'), {
      capabilities: [
        'dashboard.view', 'today.view', 'guests.view', 'enquiries.view',
        'tasks.view', 'reports.view', 'assistant.view', 'automations.view',
        'settings.view', 'knowledge.view', 'knowledge.manage',
        'marketing.view', 'mapping.view', 'capture.view', 'capture.manage',
      ],
      updatedAt: serverTimestamp(),
    }));

    // Admin cannot delete own admin grant or own user profile
    await assertFails(deleteDoc(doc(grantedAdminDb, 'users', 'user-granted-admin')));
    await assertFails(deleteDoc(doc(grantedAdminDb, 'admins', 'user-granted-admin')));
  });

  it('7. allows authorised property-scoped create, update, and delete across operational collections without hitting expression limits', async () => {
    const bscpManagerDb = testEnv.authenticatedContext('user-bscp-manager', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-manager@example.test',
    }).firestore();

    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();

    // 7a. parkWorksFeatures create, update (by creator and by property manager), delete
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'parkWorksFeatures', 'feat-bscp-new'), {
      ...parkWorksFeatureDoc('feat-bscp-new', 'BSCP', 'user-bscp-viewer'),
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
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'parkWorksFeatures', 'feat-bscp-new'), {
      notes: 'Updated by creator',
      status: 'In Progress',
      updatedByUid: 'user-bscp-viewer',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-new'), {
      notes: 'Updated by BSCP manager',
      status: 'Completed',
      updatedByUid: 'user-bscp-manager',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'parkWorksFeatures', 'feat-bscp-new')));

    // 7b. parkWorksNotes create, update, delete
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'parkWorksNotes', 'note-bscp-new'), {
      ...parkWorksNoteDoc('note-bscp-new', 'BSCP', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'parkWorksNotes', 'note-bscp-new'), {
      body: 'Updated pedestal breaker note',
      status: 'In Progress',
      updatedByUid: 'user-bscp-viewer',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpViewerDb, 'parkWorksNotes', 'note-bscp-new')));

    // 7c. parkFeatureOverrides create, update, delete
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'parkFeatureOverrides', 'BSCP_site-22'), {
      ...parkFeatureOverrideDoc('BSCP_site-22', 'BSCP', 'user-bscp-viewer'),
      baseFeatureId: 'site-22',
      code: '22',
      label: 'Site 22',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'parkFeatureOverrides', 'BSCP_site-22'), {
      notes: 'Updated site 22 override',
      updatedByUid: 'user-bscp-viewer',
      updatedByName: 'Synthetic Staff',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpViewerDb, 'parkFeatureOverrides', 'BSCP_site-22')));

    // 7d. fieldNotes create and update with full structured fields (memories, reminders, speakerSegments)
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'fieldNotes', 'fn-bscp-new'), {
      ...fieldNoteDoc('fn-bscp-new', 'BSCP', 'user-bscp-viewer'),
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
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'fieldNotes', 'fn-bscp-new'), {
      textContent: 'Updated inspection notes.',
      pinned: true,
      updatedByUid: 'user-bscp-viewer',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpViewerDb, 'fieldNotes', 'fn-bscp-new')));

    // 7e. dailyDashboardReports create & update
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'dailyDashboardReports', 'BSCP_2026-12-24'), {
      ...dailyDashboardReportDoc('BSCP_2026-12-24', 'BSCP', 'user-bscp-viewer'),
      reportDate: '2026-12-24',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'dailyDashboardReports', 'BSCP_2026-12-24'), {
      latestSlot: '12:00',
      updatedByUid: 'user-bscp-viewer',
      updatedByName: 'Synthetic Staff',
      updatedAt: serverTimestamp(),
    }));

    // 7f. parkPlumbingItems create, update, delete
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'parkPlumbingItems', 'plumb-bscp-new'), {
      ...parkPlumbingItemDoc('plumb-bscp-new', 'BSCP', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'parkPlumbingItems', 'plumb-bscp-new'), {
      notes: 'Valve exercised',
      updatedByUid: 'user-bscp-viewer',
      updatedByName: 'Synthetic Staff',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpViewerDb, 'parkPlumbingItems', 'plumb-bscp-new')));

    // 7g. parkMapLayers create, update, delete
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'parkMapLayers', 'layer-bscp-new'), {
      ...parkMapLayerDoc('layer-bscp-new', 'BSCP', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'parkMapLayers', 'layer-bscp-new'), {
      opacity: 0.6,
      visible: false,
      updatedByUid: 'user-bscp-viewer',
      updatedByName: 'Synthetic Staff',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(bscpViewerDb, 'parkMapLayers', 'layer-bscp-new')));

    // 7h. operationalSnapshots update, manager delete + re-create, and cross-property/schema rejections
    await assertSucceeds(updateDoc(doc(bscpViewerDb, 'operationalSnapshots', 'BSCP'), {
      guestsCount: 90,
      contentSignature: 'BSCP-2026-12-26-v2',
      updatedByUid: 'user-bscp-viewer',
      updatedByName: 'Synthetic Staff',
      updatedAt: serverTimestamp(),
    }));
    // Viewer cannot delete operationalSnapshots; property manager can
    await assertFails(deleteDoc(doc(bscpViewerDb, 'operationalSnapshots', 'BSCP')));
    await assertSucceeds(deleteDoc(doc(bscpManagerDb, 'operationalSnapshots', 'BSCP')));
    // Authorised property user can re-create operationalSnapshots/BSCP
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'operationalSnapshots', 'BSCP'), {
      ...operationalSnapshotDoc('BSCP', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    // Reject mismatched snapshotId / propertyId and unauthorised property writes
    await assertFails(setDoc(doc(bscpViewerDb, 'operationalSnapshots', 'DEMO-RMS'), {
      ...operationalSnapshotDoc('DEMO-RMS', 'user-bscp-viewer'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(bscpViewerDb, 'operationalSnapshots', 'OTHER-ID'), {
      ...operationalSnapshotDoc('BSCP', 'user-bscp-viewer'),
      id: 'OTHER-ID',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('8. supports pre-upsert getDoc on non-existent docs for active authorised users while denying inactive and unauthenticated callers', async () => {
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
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // Matches parkPlanningService.upsertFeatureOverride, parkPlumbingService.upsertBuiltInOverride,
    // dashboardHistoryService.upsertFirestoreDailyReport, and firebaseCloudService.upsertKnowledgeDocument
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'parkFeatureOverrides', 'BSCP_nonexistent-site')));
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'parkPlumbingItems', 'BSCP_nonexistent-valve')));
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'dailyDashboardReports', 'BSCP_2099-01-01')));
    await assertSucceeds(getDoc(doc(bscpViewerDb, 'parkMapLayers', 'layer_nonexistent')));
    await assertSucceeds(getDoc(doc(bscpManagerDb, 'knowledgeSources', 'KB-NONEXISTENT-1')));

    // Inactive and unauthenticated callers cannot even probe non-existent documents
    for (const deniedDb of [inactiveDb, anonDb]) {
      await assertFails(getDoc(doc(deniedDb, 'parkFeatureOverrides', 'BSCP_nonexistent-site')));
      await assertFails(getDoc(doc(deniedDb, 'parkPlumbingItems', 'BSCP_nonexistent-valve')));
      await assertFails(getDoc(doc(deniedDb, 'dailyDashboardReports', 'BSCP_2099-01-01')));
      await assertFails(getDoc(doc(deniedDb, 'parkMapLayers', 'layer_nonexistent')));
      await assertFails(getDoc(doc(deniedDb, 'knowledgeSources', 'KB-NONEXISTENT-1')));
    }
  });

  it('9. rejects invalid capability strings, blocks inactive user writes, and enforces auditLogs scoping', async () => {
    const bootstrappedAdminDb = testEnv.authenticatedContext('bootstrapped-admin', {
      ...VERIFIED_TOKEN,
      email: 'admin.hbahub@gmail.com',
    }).firestore();
    const bscpViewerDb = testEnv.authenticatedContext('user-bscp-viewer', {
      ...VERIFIED_TOKEN,
      email: 'user-bscp-viewer@example.test',
    }).firestore();
    const inactiveDb = testEnv.authenticatedContext('user-inactive', {
      ...VERIFIED_TOKEN,
      email: 'user-inactive@example.test',
    }).firestore();

    // Unknown or stale capability strings must be rejected even for admins
    await assertFails(updateDoc(doc(bootstrappedAdminDb, 'users', 'user-bscp-viewer'), {
      capabilities: ['today.view', 'capture.sync'],
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(bootstrappedAdminDb, 'users', 'user-bscp-viewer'), {
      capabilities: ['today.view', 'admin.super'],
      updatedAt: serverTimestamp(),
    }));

    // Inactive user cannot create, update, or delete operational documents
    await assertFails(setDoc(doc(inactiveDb, 'parkWorksFeatures', 'feat-inactive-1'), {
      ...parkWorksFeatureDoc('feat-inactive-1', 'BSCP', 'user-inactive'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(inactiveDb, 'parkWorksNotes', 'note-bscp-1'), {
      body: 'Inactive edit attempt',
      updatedByUid: 'user-inactive',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(inactiveDb, 'parkWorksNotes', 'note-bscp-1')));

    // auditLogs: actor can create own log and list own logs, cannot list all logs or forge another actorUid
    await assertSucceeds(setDoc(doc(bscpViewerDb, 'auditLogs', 'AUD-TEST-1'), {
      id: 'AUD-TEST-1',
      action: 'auth.signin',
      actorUid: 'user-bscp-viewer',
      actorName: 'Synthetic Viewer',
      propertyId: 'BSCP',
      targetId: 'SYSTEM',
      targetTitle: 'Sign In',
      detail: 'Signed in for emulator test',
      createdAt: serverTimestamp(),
    }));
    await assertSucceeds(getDocs(query(collection(bscpViewerDb, 'auditLogs'), where('actorUid', '==', 'user-bscp-viewer'))));
    await assertFails(getDocs(collection(bscpViewerDb, 'auditLogs')));
    await assertSucceeds(getDocs(collection(bootstrappedAdminDb, 'auditLogs')));
  });
});

