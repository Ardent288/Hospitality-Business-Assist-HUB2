import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { getBytes, ref, uploadBytes } from 'firebase/storage';

const PROJECT_ID = 'demo-hba-capture';
const ORG = 'synthetic-org';
const auth = { email_verified: true, firebase: { sign_in_provider: 'password' } } as const;
let environment: RulesTestEnvironment;

function grant(uid: string, overrides: Record<string, unknown> = {}) {
  const result = {
    uid,
    firebaseUid: uid,
    hbaUserId: `hba-${uid}`,
    organisationId: ORG,
    active: true,
    capabilities: ['capture.view', 'capture.manage'],
    assignedProperties: ['property-a'],
    organisationWideCaptureAccess: false,
    revision: 1,
    updatedAt: Timestamp.now(),
    updatedBy: 'synthetic-server',
    validUntil: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
    schemaVersion: 1,
    ...overrides,
  };
  const capabilities = result.capabilities;
  return {
    ...result,
    captureView: Array.isArray(capabilities) && capabilities.includes('capture.view'),
    captureManage: Array.isArray(capabilities) && capabilities.includes('capture.manage'),
    propertyIds: result.assignedProperties,
  };
}

function record(id: string, propertyId: string | null = 'property-a') {
  return {
    recordId: id,
    organisationId: ORG,
    propertyId,
    recordType: 'GENERAL_NOTE',
    title: 'Synthetic observation',
    timestamp: '2026-01-01T00:00:00.000Z',
    media: [],
    tags: [],
    relatedEntities: [],
    collectionMethod: 'MANUAL',
    verificationStatus: 'DRAFT',
    coordinateReferenceSystem: 'EPSG:4326',
    captureMetadata: {},
    schemaVersion: '1.0',
    createdBy: 'manager',
    updatedBy: 'manager',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    revision: 1,
  };
}

function recordPath(id: string) {
  return `organisations/${ORG}/captures/${id}`;
}

beforeAll(async () => {
  if (
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8187' ||
    process.env.FIREBASE_STORAGE_EMULATOR_HOST !== '127.0.0.1:9297'
  ) {
    throw new Error('Capture rules tests require the isolated demo emulators on loopback.');
  }
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8187,
      rules: readFileSync('security/capture.firestore.rules', 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9297,
      rules: readFileSync('security/capture.storage.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const grants = [
      grant('manager'),
      grant('viewer', { capabilities: ['capture.view'] }),
      grant('manage-only', { capabilities: ['capture.manage'] }),
      grant('property-b', { assignedProperties: ['property-b'] }),
      grant('orgwide', { organisationWideCaptureAccess: true }),
      grant('inactive', { active: false }),
      grant('expired', { validUntil: Timestamp.fromMillis(Date.now() - 60000) }),
      grant('other-org', { organisationId: 'other-org' }),
      { uid: 'incomplete', organisationId: ORG, active: true, capabilities: ['capture.view'] },
    ];
    await Promise.all(grants.map((item) => setDoc(doc(db, 'captureAuthorization', item.uid), item)));
    await setDoc(doc(db, recordPath('existing')), record('existing'));
    await setDoc(doc(db, recordPath('orgwide')), record('orgwide', null));
  });
});

afterAll(async () => {
  if (environment) await environment.cleanup();
});

describe('isolated Capture authorization rules', () => {
  it('denies unauthenticated, anonymous, missing, inactive, expired, incomplete and wrong-organization grants', async () => {
    await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), recordPath('existing'))));
    const anonymous = environment.authenticatedContext('manager', {
      email_verified: true,
      firebase: { sign_in_provider: 'anonymous' },
    }).firestore();
    await assertFails(getDoc(doc(anonymous, recordPath('existing'))));
    const unverified = environment.authenticatedContext('manager', {
      email_verified: false,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    await assertFails(getDoc(doc(unverified, recordPath('existing'))));
    for (const uid of ['missing', 'inactive', 'expired', 'incomplete', 'other-org']) {
      await assertFails(getDoc(doc(environment.authenticatedContext(uid, auth).firestore(), recordPath('existing'))));
    }
  });

  it('does not allow a client to read or change authorization projections', async () => {
    const db = environment.authenticatedContext('manager', auth).firestore();
    await assertFails(getDoc(doc(db, 'captureAuthorization', 'manager')));
    await assertFails(setDoc(doc(db, 'captureAuthorization', 'manager'), grant('manager')));
    await assertFails(updateDoc(doc(db, 'captureAuthorization', 'manager'), { active: true }));
  });

  it('requires explicit view and manage capabilities', async () => {
    const viewer = environment.authenticatedContext('viewer', auth).firestore();
    await assertSucceeds(getDoc(doc(viewer, recordPath('existing'))));
    await assertFails(setDoc(doc(viewer, recordPath('viewer-record')), record('viewer-record')));
    const manager = environment.authenticatedContext('manager', auth).firestore();
    await assertSucceeds(setDoc(doc(manager, recordPath('new')), record('new')));
    const manageOnly = environment.authenticatedContext('manage-only', auth).firestore();
    await assertFails(getDoc(doc(manageOnly, recordPath('existing'))));
  });

  it('isolates properties and requires explicit organization-wide access', async () => {
    const manager = environment.authenticatedContext('manager', auth).firestore();
    const otherProperty = environment.authenticatedContext('property-b', auth).firestore();
    const orgwide = environment.authenticatedContext('orgwide', auth).firestore();
    await assertFails(getDoc(doc(otherProperty, recordPath('existing'))));
    await assertFails(getDoc(doc(manager, recordPath('orgwide'))));
    await assertSucceeds(getDoc(doc(orgwide, recordPath('orgwide'))));
    await assertFails(setDoc(doc(manager, recordPath('wrong-property')), record('wrong-property', 'property-b')));
    await assertSucceeds(getDocs(query(
      collection(manager, 'organisations', ORG, 'captures'),
      where('propertyId', '==', 'property-a')
    )));
    await assertFails(getDocs(collection(manager, 'organisations', ORG, 'captures')));
  });

  it('denies identity spoofing, unsafe coordinates and verified phone GPS', async () => {
    const db = environment.authenticatedContext('manager', auth).firestore();
    await assertFails(setDoc(doc(db, recordPath('spoof')), { ...record('spoof'), createdBy: 'someone-else' }));
    await assertFails(setDoc(doc(db, recordPath('invalid')), { ...record('invalid'), latitude: 91, longitude: 0 }));
    await assertFails(setDoc(doc(db, recordPath('phone')), {
      ...record('phone'), collectionMethod: 'PHONE_GPS', verificationStatus: 'VERIFIED',
    }));
  });

  it('rejects duplicate creates and stale revisions without overwriting the first update', async () => {
    const db = environment.authenticatedContext('manager', auth).firestore();
    await assertFails(setDoc(doc(db, recordPath('existing')), record('existing')));
    const existing = doc(db, recordPath('existing'));
    await assertSucceeds(updateDoc(existing, {
      title: 'First update', revision: 2, updatedBy: 'manager', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(existing, {
      title: 'Stale update', revision: 2, updatedBy: 'manager', updatedAt: serverTimestamp(),
    }));
    expect((await getDoc(existing)).data()?.title).toBe('First update');
  });

  it('prevents clients from moving an existing record outside their allowed scope', async () => {
    const db = environment.authenticatedContext('manager', auth).firestore();
    await assertFails(updateDoc(doc(db, recordPath('existing')), {
      propertyId: 'property-b', revision: 2, updatedBy: 'manager', updatedAt: serverTimestamp(),
    }));
  });

  it('requires manage permission and property access to delete', async () => {
    const viewer = environment.authenticatedContext('viewer', auth).firestore();
    const otherProperty = environment.authenticatedContext('property-b', auth).firestore();
    const manager = environment.authenticatedContext('manager', auth).firestore();
    await assertFails(deleteDoc(doc(viewer, recordPath('existing'))));
    await assertFails(deleteDoc(doc(otherProperty, recordPath('existing'))));
    await assertSucceeds(deleteDoc(doc(manager, recordPath('existing'))));
  });

  it('keeps Storage reads and uploads disabled even for a synthetic authorized user', async () => {
    const objectPath = `organisations/${ORG}/captures/existing/media/photo`;
    await environment.withSecurityRulesDisabled(async (context) => {
      await uploadBytes(ref(context.storage(), objectPath), new Uint8Array([1, 2, 3]), {
        contentType: 'image/jpeg',
      });
    });
    const storage = environment.authenticatedContext('manager', auth).storage();
    const object = ref(storage, objectPath);
    await assertFails(getBytes(object));
    await assertFails(uploadBytes(object, new Uint8Array([1, 2, 3]), { contentType: 'image/jpeg' }));
  });
});
