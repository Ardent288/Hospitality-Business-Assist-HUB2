/**
 * Phase 0 Payload-First Security TDD Test Suite for HBA AI Firestore Rules.
 * Verifies that all 12 "Dirty Dozen" adversarial payloads are rejected (PERMISSION_DENIED)
 * and that legitimate admin/staff workflows succeed.
 *
 * Run against Firebase Emulator Suite with @firebase/rules-unit-testing when configured.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: {
    uid: string;
    email: string;
    email_verified: boolean;
  } | null;
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Self-Assigned Admin Role on User Profile Creation',
    operation: 'create',
    path: 'users/attacker_uid',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      displayName: 'Attacker',
      email: 'attacker@example.com',
      role: 'admin',
      assignedProperties: ['BSCP', 'DEMO-RMS'],
      capabilities: ['knowledge.manage'],
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow Field Injection on User Profile',
    operation: 'create',
    path: 'users/user_uid_2',
    auth: { uid: 'user_uid_2', email: 'staff@example.com', email_verified: true },
    payload: {
      uid: 'user_uid_2',
      displayName: 'Staff Member',
      email: 'staff@example.com',
      role: 'viewer',
      assignedProperties: ['BSCP'],
      capabilities: ['knowledge.view'],
      isAdmin: true,
      ghostField: 'injected',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Email Spoofing of Bootstrapped Admin',
    operation: 'get',
    path: 'admins/some_admin',
    auth: { uid: 'spoof_uid', email: 'phils.it@gmail.com', email_verified: false },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII Blanket Read of Another Staff Profile',
    operation: 'get',
    path: 'users/victim_uid',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Role & Capability Escalation via Profile Update',
    operation: 'update',
    path: 'users/user_uid_5',
    auth: { uid: 'user_uid_5', email: 'staff5@example.com', email_verified: true },
    payload: {
      role: 'admin',
      capabilities: ['knowledge.manage'],
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Path Variable ID Poisoning',
    operation: 'create',
    path: 'knowledgeSources/invalid$id_with_illegal_chars',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    payload: {
      id: 'invalid$id_with_illegal_chars',
      title: 'Poisoned',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Governance Bypass: Draft Document Marked Grounding Eligible',
    operation: 'create',
    path: 'knowledgeSources/KB-ORG-999',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    payload: {
      id: 'KB-ORG-999',
      title: 'Unapproved Draft',
      category: 'WHS',
      authority: 'Test',
      sourceType: 'Draft',
      propertyScope: 'Organisation-wide',
      accessScope: ['knowledge.view'],
      approvalStatus: 'Draft',
      groundingEligible: true,
      reviewStatus: 'Draft',
      version: 'v1.0',
      owner: 'Phil',
      ownerUid: 'admin_uid',
      retrievalStatus: 'Indexed (Local text)',
      citationId: 'CIT-ORG-999',
      citationLabel: 'Unapproved Draft, v1.0',
      summary: 'Summary',
      contentText: 'Body',
      isDemonstrationSample: false,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Identity Spoofing on Knowledge Author UID',
    operation: 'create',
    path: 'knowledgeSources/KB-ORG-998',
    auth: { uid: 'manager_uid', email: 'manager@example.com', email_verified: true },
    payload: {
      id: 'KB-ORG-998',
      ownerUid: 'someone_else_uid',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Orphaned Revision Snapshot Under Missing Parent Knowledge Document',
    operation: 'create',
    path: 'knowledgeSources/MISSING-DOC/revisions/REV-001',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    payload: {
      revisionId: 'REV-001',
      sourceId: 'MISSING-DOC',
      editedByUid: 'admin_uid',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable Audit Log Modification / Deletion Attempt',
    operation: 'delete',
    path: 'auditLogs/AUD-001',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Backdated Client Timestamp Injection on Audit Log',
    operation: 'create',
    path: 'auditLogs/AUD-002',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    payload: {
      id: 'AUD-002',
      action: 'knowledge.edit',
      actorUid: 'admin_uid',
      actorName: 'Phil',
      propertyId: 'BSCP',
      targetId: 'KB-HBA-001',
      targetTitle: 'Policy',
      detail: 'Backdated attempt',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Value Poisoning on Property PMS Integration Update',
    operation: 'update',
    path: 'propertyIntegrations/BSCP',
    auth: { uid: 'admin_uid', email: 'phils.it@gmail.com', email_verified: true },
    payload: {
      refreshIntervalMinutes: 'not-an-integer',
      siteCode: 12345,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
];
