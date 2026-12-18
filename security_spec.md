# HBA AI Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every path not explicitly matched is denied (`allow read, write: if false`).
2. **Verified Identity Requirement**: All authenticated write operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **No Self-Assigned Privilege Escalation**: Regular users creating `/users/{uid}` MUST set `role == 'viewer'` and may never modify `role`, `assignedProperties`, `capabilities`, or `uid`. Only trusted admins (`/admins/{uid}` or bootstrapped verified admin `phils.it@gmail.com`) can grant admin/manager privileges.
4. **PII Isolation**: `/users/{userId}` contains `email` and is readable ONLY by `isOwner(userId)` or `isAdmin()`. Non-admins cannot list `/users`.
5. **Governance Invariant**: A `KnowledgeDocument` with `approvalStatus != 'Approved'` or `reviewStatus != 'Current'` can NEVER have `groundingEligible == true`.
6. **Master Gate & Immutability on Revisions**: Every `/knowledgeSources/{sourceId}/revisions/{revisionId}` record requires the parent `knowledgeSources/{sourceId}` document to exist (`exists(...)`), must set `sourceId == sourceId` and `editedByUid == request.auth.uid`, and can NEVER be updated or deleted once created.
7. **Append-Only Audit Trail**: `/auditLogs/{logId}` records must set `actorUid == request.auth.uid` and `createdAt == request.time`, and can NEVER be updated or deleted.
8. **Secure List Queries (Zero `get()`/`exists()` in `allow list`)**: Every `allow list` validates `resource.data` directly (e.g., `ownerUid == request.auth.uid`, `actorUid == request.auth.uid`, or `propertyScope == 'Organisation-wide'`, or `isBootstrappedAdmin()`).
9. **Path Variable Hardening & Strict Payload Bounds**: All single-document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), every string enforces `.size()` limits, every array enforces `.size()` limits and allowlist/type guards, and all timestamps enforce `== request.time`.
10. **Park Planning & Works Persistence**: `/parkWorksFeatures/{featureId}` and `/parkWorksNotes/{noteId}` require verified property-assigned users, enforce immutable `createdByUid`/`createdAt`/`propertyId` (and `featureId` on notes), validate GPS bounds (`lat` in `[-90, 90]`, `lng` in `[-180, 180]`), allow optional `geometryType` (`'point' | 'area'`), bounded `polygon` arrays (`<= 40` vertices with valid lat/lng pairs), and optional `startDate`/`endDate` (`""` or `YYYY-MM-DD`), use action-based `affectedKeys().hasOnly(...)`, and protect `Completed` records so only admins or the original creator can edit them.
11. **Built-in Park Feature Overrides**: `/parkFeatureOverrides/{overrideId}` persists edits, done status, priority flags, optional `startDate`/`endDate` (`""` or `YYYY-MM-DD`), and soft-delete state for built-in park features, enforcing verified property-assigned identity, immutable `id`/`propertyId`/`baseFeatureId`/`createdAt`, GPS range checks, and server timestamps (`request.time`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

| # | Attack Vector | Target Path | Adversarial Payload / Action | Expected Rule Gate |
|---|---|---|---|---|
| 1 | **Self-Assigned Admin Role** | `CREATE /users/attackerUid` | `{ uid: "attackerUid", role: "admin", ... }` | `isValidUserProfile` + non-admin create requires `role == 'viewer'` |
| 2 | **Shadow Field Injection** | `CREATE /users/userUid` | Valid viewer payload + `{ isAdmin: true, ghostField: 1 }` | `data.keys().hasOnly([...])` |
| 3 | **Email Spoofing (Unverified)** | `GET /admins/anyUid` | Auth token `email: "phils.it@gmail.com"`, `email_verified: false` | `isBootstrappedAdmin()` checks `email_verified == true` |
| 4 | **PII Blanket Read** | `GET /users/victimUid` | Signed-in verified non-admin `attackerUid` reading another user's doc | `isOwner(userId) || isAdmin()` |
| 5 | **Privilege Escalation Update** | `UPDATE /users/userUid` | Owner updates `role: "admin"` or `capabilities: ["knowledge.manage"]` | `affectedKeys().hasOnly(['displayName', 'updatedAt'])` |
| 6 | **ID Poisoning (>128 chars / invalid chars)** | `CREATE /knowledgeSources/../../evil$id` | Invalid path ID or 200-char document ID | `isValidId(sourceId)` |
| 7 | **Governance Bypass (Unapproved Grounding)** | `CREATE /knowledgeSources/KB-ORG-999` | `{ approvalStatus: "Draft", reviewStatus: "Draft", groundingEligible: true, ... }` | `isValidKnowledgeDocument` governance invariant |
| 8 | **Identity Spoofing on Knowledge Author** | `CREATE /knowledgeSources/KB-ORG-998` | Non-admin sets `ownerUid: "otherUserUid"` | `incoming().ownerUid == request.auth.uid` |
| 9 | **Orphaned Revision Write (Master Gate)** | `CREATE /knowledgeSources/NON_EXISTENT/revisions/REV-1` | Valid revision payload under missing parent doc | `exists(/databases/$(database)/documents/knowledgeSources/$(sourceId))` |
| 10 | **Audit Log Tampering / Deletion** | `UPDATE /auditLogs/AUD-1` or `DELETE /auditLogs/AUD-1` | Admin or user attempts to alter/delete audit log | `allow update, delete: if false` |
| 11 | **Backdated Client Timestamp** | `CREATE /auditLogs/AUD-2` | `{ ..., createdAt: Timestamp("2020-01-01") }` | `incoming().createdAt == request.time` |
| 12 | **Value Poisoning on Update** | `UPDATE /propertyIntegrations/BSCP` | Admin sends `{ refreshIntervalMinutes: "infinite", siteCode: 12345 }` | `isValidPropertyIntegration(incoming())` wraps entire update |
