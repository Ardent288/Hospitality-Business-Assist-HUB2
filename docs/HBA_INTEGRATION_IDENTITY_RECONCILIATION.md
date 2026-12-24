# HBA Hub — Identity Reconciliation Design & Safe Migration Plan (Phase B)

**Status:** Design & Dry-Run Tooling Implemented (`src/integration/identityReconciliation.ts`).  
**Live Impact:** None. No live user accounts, roles, or administrator privileges have been modified or migrated.

---

## 1. Current Dual-Store Conflict Audit

HBA Hub currently maintains staff identity and authorization across three disconnected layers:

| Store | Primary Key | Location | Enforcement Surface | Key Gaps Identified |
| :--- | :--- | :--- | :--- | :--- |
| **Server User Directory** | `USR-*` (`id`) + `email` | `data/users-directory.json` (`server/services/userDirectoryStore.ts`) | Express `/api/*` via `securityGate.ts` | Local disk JSON (non-replicated); email-matched rather than Firebase `uid`-keyed; supports all 15 capabilities + `active: boolean`. |
| **Firestore User Profiles & Admin Grants** | Firebase Auth `uid` | `users/{uid}` & `admins/{uid}` (`src/services/firebaseCloudService.ts`) | Firestore client queries via `firestore.rules` | Previously allowed only 11 of 15 capabilities; lacked `active` flag (deactivated directory users retained Firestore access); self-signup auto-assigned `['BSCP']`. |
| **Capture Identity Projection (Emulator Only)** | `firebaseUid` + `hbaUserId` | `security/capture.firestore.rules` (`captureAuthorization/{uid}`) | Local Firebase Emulator tests only | Not deployed to production; isolated to `demo-hba-capture`. |

### Concrete Conflicts Between Existing Stores
1. **Capability Allowlist Drift:** `src/types/hba.ts` and `userDirectoryStore.ts` define **15** capabilities (including `marketing.view`, `mapping.view`, `capture.view`, `capture.manage`). Pre-hardening `firestore.rules` and `firebaseCloudService.ts` allowed only **11**.
2. **Deactivation Asymmetry:** Setting `active: false` in `data/users-directory.json` blocks Express API access immediately, but previously had no equivalent `active` check in `firestore.rules`. (Now supported via optional `active` field in hardened `firestore.rules`, defaulting to active when omitted on legacy docs.)
3. **Self-Provisioning Divergence:** First-time verified Google sign-in creates a Firestore `users/{uid}` viewer profile with `assignedProperties: ['BSCP']` even if the email does not exist in `data/users-directory.json`, creating `FIRESTORE_ONLY` profiles.
4. **Property & Role Drift:** Updating a user's `role` or `assignedProperties` in Settings (`data/users-directory.json`) does not currently synchronize `users/{uid}` or `/admins/{uid}` in Firestore.

---

## 2. Target Single Authoritative Identity Model

* **Canonical User Key:** **Firebase Auth `uid`** (`firebaseUid`), with `legacyDirectoryId` (`USR-*`) retained as an immutable cross-reference during transition.
* **Canonical Organisation/Client Scope:** Every identity binds explicitly to `clientId` (`CLI-HBA-DEFAULT` for existing single-tenant records) and `organisationId` (`hospitality-business-assist`), plus canonical `assignedProperties: CanonicalPropertyId[]`.
* **Single Capability Registry:** `AUTHORITATIVE_HBA_CAPABILITIES` (15 capabilities in `src/integration/identityReconciliation.ts`, mirrored verbatim in `src/types/hba.ts`, `firestore.rules`, and `firebase-blueprint.json`).
* **Active Status Enforcement:** Explicit `active: boolean` checked by both Express `securityGate.ts` and Firestore `hasActiveUserProfile()`.
* **Primary Admin Protection Invariant:** Bootstrapped primary admin accounts (`phils.it@gmail.com`, `admin.hbahub@gmail.com`) can never be auto-demoted or auto-deleted by any reconciliation script.

---

## 3. Safe Non-Destructive Migration Plan (Requires Manual Approval)

No step below has been executed against live data. Execute strictly in order:

1. **Step 1 — Backup & Dry-Run Audit:**
   * Take verified backups of `data/users-directory.json` (`npm run backup:dev && npm run backup:verify`) and export Firestore `users/` and `admins/` collections.
   * Run `reconcileIdentitySources()` in dry-run mode against exported snapshots to produce an audited `IdentityReconciliationReport` listing every `ROLE_MISMATCH`, `PROPERTY_ASSIGNMENT_MISMATCH`, `CAPABILITY_MISMATCH`, `ACTIVE_STATUS_MISMATCH`, and `UNLINKED_FIRESTORE_PROFILE`.
2. **Step 2 — Deploy Hardened `firestore.rules` (Manual Approval Gate #1):**
   * Run `npm run test:hub-rules` in a Java-enabled environment and confirm 100% pass.
   * Review diff of `firestore.rules` and deploy to Firebase project `ffjrthyf`.
   * *Why first:* Deploying rules with the 15-capability allowlist and optional `active` flag guarantees backward compatibility with all existing live `users/{uid}` documents before any profile updates occur.
3. **Step 3 — Administrator Conflict Sign-Off (Manual Approval Gate #2):**
   * Primary admin manually reviews and approves each `requiresManualApproval: true` item in `migrationPlan` (especially `UNLINKED_FIRESTORE_PROFILE` accounts and any `ROLE_MISMATCH` / `ADMIN_GRANT_MISMATCH`).
4. **Step 4 — Controlled Synchronization & UID Linking:**
   * Record verified `firebaseUid` mappings for active directory users on next sign-in or via explicit admin mapping.
   * Synchronize approved `assignedProperties`, `capabilities`, `role`, and `active` values into Firestore `users/{uid}`.
   * Only after all active users are verified in Firestore, update `firebaseCloudService.ts` `ADMIN_CAPABILITIES` to all 15 capabilities and disable unapproved viewer self-assignment of `['BSCP']`.
5. **Step 5 — Cross-App Identity Readiness (Maintenance Studio):**
   * Share `IntegrationStaffIdentity` (`firebaseUid`, `email`, `clientId`, `assignedProperties`, `role`, `active`) via the agreed cross-app auth model (shared Firebase project or backend-verified OIDC token exchange) once Maintenance Studio's auth architecture is confirmed.
