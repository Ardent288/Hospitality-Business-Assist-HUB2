# Capture synchronization: emulator only

Production cloud synchronization is **disabled**. Explicit emulator mode connects the Capture interface to the demo Auth and Firestore emulators after current server authorization. Capture keeps IndexedDB as its working store. The separate rules in `security/` and `firebase.capture-test.json` are emulator-only candidates, not a production Firebase deployment configuration.

Local record changes can be committed in the same IndexedDB transaction as a queue entry. Reconciliation retains tombstones, blocks conflicting queue entries and keeps both versions of pending-edit conflicts. An isolated demo-project listener and separate IndexedDB test stores have exercised create, update, offline recovery, conflict detection and tombstone delivery. This is service-level emulator testing, not browser or production verification.

The isolated emulator processor supports confirmed Keep Local and Keep Cloud resolution, with an IndexedDB backup of the conflicting record and queue. Keep Local remains conflicted until a revision-checked upload succeeds. These backups are not encrypted; no secure recovery interface exists.

The emulator review screen flags conflicts, visible duplicate IDs and invalid or inaccessible scopes, and atomically queues explicitly selected unchanged records. It rechecks server access before approval; Firestore rules enforce write permission. A property-scoped query cannot detect an ID belonging to an inaccessible property, so the create transaction must still reject such collisions. Retry explicitly processes previously approved CREATE operations bearing the approval marker. Older pending operations without this marker require explicit reconfirmation in the review screen before retry; their existing operation IDs are retained.

The emulator interface connects the property listener, first-sync review and conflict controls. When authorization cannot be verified it hides cloud-linked records and disables cloud controls. A user who has verified access in the current session can create and edit locally owned, unlinked drafts while offline; those drafts are not uploaded on reconnect. Older drafts without an owner marker must first be edited and saved while authorized online to establish ownership. IndexedDB is not encrypted, so this is not protection against someone with access to the browser profile. Securely protected recovery and organisation-wide downloads remain unfinished. Do not enable production synchronization.

## Authorization boundary

The server-side User Setup directory is the authority for account activity, property assignments and capabilities. The `captureAuthorization/{uid}` contract is a proposed server-managed projection, not an independent user-management system. Clients cannot read or write projection documents through the candidate rules. A projection must be active, unexpired, complete, tied to the authenticated non-anonymous user and to the requested organization, and explicitly grant the relevant capability and scope.

The emulator-only administrator workflow explicitly provisions organisation IDs in the server User Setup payload before a membership can be established. Unknown IDs and `DEV-ORG` are rejected. Firebase UID mappings require an active directory user and membership, administrator confirmation, and Admin SDK verification of the administrator token and target account. Existing users receive no automatic Capture capability. The registry is restricted to isolated emulator fixtures; no real organisations have been provisioned.

The emulator-only Admin writer publishes `captureAuthorization/{uid}` to the demo project's default Firestore database. It includes the explicit capabilities and the intersection of membership and user property assignments. The candidate rules deny client writes. The writer is restricted to the demo project, loopback Auth and Firestore emulators, and an isolated temporary test directory; it cannot provision production grants. Production uses a named Firestore database and has no enabled projection writer.

Mapping approvals persist a projection job with the mapping. Mapped user and membership changes persist a job, revoke the emulator projection before the directory change, then republish the remaining access. Pending jobs, failure counts and errors survive process restarts; an administrator can inspect and retry them. Reconciliation derives grants from the current directory and individual writes use operation IDs for retry idempotency.

If revocation cannot be confirmed, the directory change is refused, but an existing cloud grant may remain usable until it expires. A retry reconciles the unchanged directory; the administrator must resubmit the refused change. If republishing cannot be confirmed, the change remains saved and the projection's state is uncertain. Emulator grants expire after five minutes; there is no automatic renewal or background retry. The local-file queue uses atomic rename but not power-loss-safe fsync, and the lock is process-local, not a multi-server consistency mechanism.

The existing application-wide server login still uses its legacy Identity Toolkit verifier and email-based directory lookup outside emulator mode. The Capture authorization endpoint and cloud sync remain disabled outside emulator mode. The emulator registry, mapping management and the underlying sync prototype are not production-ready.

The development `DEV-ORG` IDs are fixtures, not authoritative memberships. Property-less records must require an explicit organization-wide grant. A trusted source for organization membership and that grant, durable revocation/update handling, and a safe mapping of existing local drafts are prerequisites.

## Candidate data and rules

`organisations/{organisationId}/captures/{recordId}` is the proposed Firestore path. The candidate rules check revision increments and preserve creation identity, require `capture.view` for reads and `capture.manage` for writes, and check property or organization-wide scope. These rules are isolated test material; they have **not** been merged into the application's existing `firestore.rules` or deployed.

All candidate Cloud Storage operations are denied. Storage rules can read Firestore documents only in the default database, while the app uses a named Firestore database. A reviewed way to enforce the same authoritative access and attachment ownership across both services is required before enabling media access. Do not copy grants into a second database without designing atomic revocation and consistency.

## Tests

`npm run test:capture-rules` starts Firestore and Storage emulators on loopback using the `demo-hba-capture` project and synthetic data. Node.js 24.12 or newer, Java and the emulator downloads are required. No test points at production.

`VITE_HBA_CAPTURE_EMULATOR=true` switches the development browser's Firebase client to the loopback demo Auth and Firestore emulators and enables the authorized emulator Capture controls. This mode rejects non-loopback hosts and production builds. With the isolated server test configuration described below, Vite serves the application from the repository while server data stays in the test fixture directory, and the unrelated background scheduler is disabled.

## Production configuration requirements

The existing Firebase configuration supplies the expected project and named Firestore database ID; see `firebase-applet-config.json`. A future server-only configuration must validate both values at startup, use Application Default Credentials or a protected `GOOGLE_APPLICATION_CREDENTIALS` path, and fail closed if credentials, project or database do not match. Production and emulator settings must be mutually exclusive. These production checks and a production writer are **not implemented**; no credentials belong in browser code or version control.

The emulator writer currently requires `NODE_ENV=test`, `HBA_CAPTURE_ADMIN_MODE=emulator`, `GCLOUD_PROJECT=demo-hba-capture`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8187`, and `HBA_CAPTURE_FIXTURE_DIR` pointing to an existing isolated directory under the system temporary directory. The proposed production environment variables for explicit project and database selection have not yet been defined or implemented.

## Dependency audit

`npm audit --json` cannot run in the repository because it has a Bun lockfile, not an npm lockfile. A separately generated npm lockfile from the manifest reported 21 findings: 2 critical, 3 high and 16 moderate. This is a fresh npm resolution, not an audit of the exact Bun lockfile. The critical findings affect direct development dependency Vitest and transitive Tinypool; the suggested Vitest fix is a major upgrade. The production-only audit reported 8 findings: 2 high and 6 moderate, including direct ExcelJS through transitive Unzipper; npm suggested a major ExcelJS version change. Tar, Rimraf and Zip Stream have suggested non-major transitive fixes, but these were not applied against an independently generated lockfile. Review exact installed versions and advisory applicability before upgrading.

## Deferred

Production Admin SDK configuration and trusted administrator bootstrap, production organisation provisioning, durable multi-process projection coordination, media synchronization and production rule approval/deployment remain outstanding. Existing Capture media remains local-only. Existing local records are not automatically uploaded. Do not activate production synchronization or deploy the candidate rules until these limitations are addressed and reviewed.
