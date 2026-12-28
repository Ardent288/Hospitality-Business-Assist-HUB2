/**
 * Stage 8C.1A — Local Static & Structural Security Regression Verification.
 *
 * Verifies in the Node/Vitest environment (without requiring Java/Firestore Emulator)
 * that:
 * 1. `firestore.rules` contains all three Stage 8C.1A security corrections (Findings A, B, C)
 *    and preserves default-deny, Capture isolation, and no live cross-project access.
 * 2. `vitest.capture-rules.config.ts` and `vitest.hub-rules.config.ts` target distinct
 *    emulator ports and test files without collision.
 * 3. `firebase.hub-rules-test.json` and `firebase.capture-test.json` bind strictly to
 *    loopback (`127.0.0.1`) emulator ports.
 * 4. Canonical `@hba/integration-contract@1.0.0` remains untouched and live integration
 *    remains disabled.
 *
 * NOTE: This test verifies static rule structure and configuration only.
 * Full runtime security verification of `firestore.rules` requires executing
 * `emulator-tests/hub-firestore-rules.test.ts` on a Java-enabled host (e.g., Windows 11).
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { HBA_CONTRACT_VERSION, HBA_FIREBASE_PROJECTS } from '@hba/integration-contract';

const rulesText = readFileSync('firestore.rules', 'utf8');
const captureRulesText = readFileSync('security/capture.firestore.rules', 'utf8');
const hubEmulatorConfig = JSON.parse(readFileSync('firebase.hub-rules-test.json', 'utf8'));
const captureEmulatorConfig = JSON.parse(readFileSync('firebase.capture-test.json', 'utf8'));
const captureVitestConfig = readFileSync('vitest.capture-rules.config.ts', 'utf8');
const hubVitestConfig = readFileSync('vitest.hub-rules.config.ts', 'utf8');
const cloudServiceText = readFileSync('src/services/firebaseCloudService.ts', 'utf8');

describe('Stage 8C.1A — Firestore Rules Static Structural Checks (Findings A, B, C)', () => {
  it('preserves global default-deny safety net', () => {
    expect(rulesText).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('Finding A: blocks self-assigned BSCP/property access and requires active == false + empty properties/capabilities on self-create', () => {
    const usersBlock = rulesText.slice(
      rulesText.indexOf('match /users/{userId}'),
      rulesText.indexOf('match /admins/{adminUid}')
    );
    expect(usersBlock).not.toContain("assignedProperties.hasOnly(['BSCP'])");
    expect(usersBlock).toContain("('active' in incoming() && incoming().active == false)");
    expect(usersBlock).toContain('incoming().assignedProperties.size() == 0');
    expect(usersBlock).toContain('incoming().capabilities.size() == 0');
    expect(usersBlock).toContain('isOwner(userId) && isUserActive(existing())');
    // Client fallback must not assign BSCP or capabilities to uninvited non-admins
    expect(cloudServiceText).toContain("const fallbackProperties: PropertyId[] = isAdminEmail ? ['BSCP', 'DEMO-RMS'] : [];");
    expect(cloudServiceText).toContain('active: isAdminEmail,');
  });

  it('Finding B: restricts writes on all 8 operational collections to admin or active property manager (read-only viewers denied)', () => {
    expect(rulesText).toContain("function isActiveManagerForProperty(u, propertyId)");
    expect(rulesText).toContain("u.role in ['admin', 'manager']");
    expect(rulesText).toContain('function hasPropertyWriteAccess(propertyId)');

    const affectedCollections = [
      'parkWorksFeatures',
      'parkWorksNotes',
      'parkFeatureOverrides',
      'fieldNotes',
      'dailyDashboardReports',
      'parkPlumbingItems',
      'parkMapLayers',
      'operationalSnapshots',
    ];

    for (const col of affectedCollections) {
      const start = rulesText.indexOf(`match /${col}/`);
      expect(start).toBeGreaterThan(-1);
      const nextMatch = rulesText.indexOf('\n    match /', start + 10);
      const block = nextMatch > -1 ? rulesText.slice(start, nextMatch) : rulesText.slice(start);
      expect(block).toContain('hasPropertyWriteAccess(incoming().propertyId)');
      // Must not allow generic property-assigned viewer writes on create/update
      const createIdx = block.indexOf('allow create:');
      const updateIdx = block.indexOf('allow update:');
      expect(createIdx).toBeGreaterThan(-1);
      expect(updateIdx).toBeGreaterThan(-1);
      expect(block.slice(createIdx, updateIdx)).not.toContain('hasAssignedProperty(incoming().propertyId)');
    }
  });

  it('Finding C: enforces active profile, property scoping, action-role gating, and immutability on auditLogs', () => {
    expect(rulesText).toContain('function canCreateAuditLog(data)');
    expect(rulesText).toContain("data.propertyId in ['BSCP', 'DEMO-RMS', 'ORG']");

    const auditBlock = rulesText.slice(
      rulesText.indexOf('match /auditLogs/{logId}'),
      rulesText.indexOf('match /propertyIntegrations/{propertyId}')
    );
    expect(auditBlock).toContain('canCreateAuditLog(incoming())');
    expect(auditBlock).toContain('hasActiveUserProfile()');
    expect(auditBlock).toContain('allow update: if false;');
    expect(auditBlock).toContain('allow delete: if false;');
  });

  it('Stage 8C.1A.1: optimizes operationalSnapshots update/create to avoid 1,000-expression limit without removing security checks', () => {
    expect(rulesText).toContain('function isValidSnapshotGuestSample(g)');
    expect(rulesText).toContain('function isValidSnapshotMovementSample(m)');
    expect(rulesText).toContain('function isValidSnapshotLists(guests, arrivals, departures)');
    expect(rulesText).toContain('function isValidOperationalSnapshotUpdate(next, prev, snapshotId)');

    const snapBlock = rulesText.slice(rulesText.indexOf('match /operationalSnapshots/{snapshotId}'));
    expect(snapBlock).toContain("snapshotId in ['BSCP', 'DEMO-RMS']");
    expect(snapBlock).toContain('hasPropertyWriteAccess(incoming().propertyId)');
    expect(snapBlock).toContain('hasPropertyWriteAccess(existing().propertyId)');
    expect(snapBlock).toContain('isValidOperationalSnapshotUpdate(incoming(), existing(), snapshotId)');
    expect(snapBlock).not.toContain('incoming().diff(existing())');

    const updateFn = rulesText.slice(
      rulesText.indexOf('function isValidOperationalSnapshotUpdate'),
      rulesText.indexOf('function isValidParkPlumbingItem')
    );
    expect(updateFn).toContain('next.id == prev.id');
    expect(updateFn).toContain('next.propertyId == prev.propertyId');
    expect(updateFn).toContain('next.createdAt == prev.createdAt');
    expect(updateFn).toContain('next.updatedByUid == request.auth.uid');
    expect(updateFn).toContain('next.updatedAt == request.time');
    expect(updateFn).toContain('isValidOperationalSnapshot(next, snapshotId)');
  });

  it('preserves Capture security rules, emulator-only loopback configs, and live-integration-disabled state', () => {
    expect(captureRulesText).toContain('captureAuthorization');
    expect(hubEmulatorConfig.emulators.firestore.host).toBe('127.0.0.1');
    expect(hubEmulatorConfig.emulators.firestore.port).toBe(8188);
    expect(captureEmulatorConfig.emulators.firestore.host).toBe('127.0.0.1');
    expect(captureEmulatorConfig.emulators.firestore.port).toBe(8187);
    expect(hubVitestConfig).toContain('emulator-tests/hub-firestore-rules.test.ts');
    expect(captureVitestConfig).toContain('emulator-tests/capture-*.test.ts');
    expect(HBA_CONTRACT_VERSION).toBe('1.0.0');
    expect(HBA_FIREBASE_PROJECTS.liveIntegrationEnabled).toBe(false);
  });
});
