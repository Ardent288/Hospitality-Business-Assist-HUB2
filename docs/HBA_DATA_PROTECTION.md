# HBA Data Protection

## Authoritative storage and recovery requirements

- **Authorised users:** the server `data/users-directory.json` is the API-authority directory, while Firebase Auth and Firestore profiles remain separate identity systems. Recovery must preserve directory and assignments, but must not write to live Firebase services.
- **Knowledge documents and attachments:** `data/hba-knowledge-store.json` and `data/knowledge-files/` contain metadata and original attachments. Cloud metadata may mirror the server store; original attachment bytes must not be assumed present in Firestore.
- **Knowledge revisions:** revisions are persisted in the knowledge store and may be mirrored in Firestore. Backups must retain the revision history and attachment references.
- **Reports:** `data/pms-reports/` and its `index.json` are the local report directory. Source email/Drive copies, the local index and report files must be treated as separate recovery inputs.
- **Daily briefings:** `data/daily-briefings/` and dashboard-history state require local and cloud recovery boundaries. Scheduled execution must remain disabled during recovery verification.
- **Audit records:** `data/hba-audit-log.json` and Firestore `auditLogs` are independent. Treat audit history as append-only and preserve original data.
- **Mapping data:** Firestore collections, browser caches and local POI/map stores are separate by mapping feature. No live mapping data was copied or modified.
- **Chat history:** browser `localStorage`, scoped by user/property/device. Recovery is browser-local and must not be represented as server-wide.
- **User preferences:** browser `localStorage`, with device-specific scope.

## Development backup utility

The development prototype copies an explicitly named source directory and writes `manifest.json` with SHA-256 checksums and sizes. It excludes some environment and credential-like filenames, but this is not a comprehensive secrets filter.

Commands require explicit paths:

```text
npm run backup:dev -- --source <development-data-directory> --destination <empty-backup-directory>
npm run backup:verify -- --backup <backup-directory>
npm run restore:verify -- --backup <backup-directory> [--temp-parent <temporary-parent-directory>]
```

Examples must use synthetic or development directories only. No command defaults to the repository, server or production data directory, and no command uploads to cloud storage. The utility does not enforce that a source is development-only; never point it at production data.

## Restore verification

Restore verification creates a new directory under the selected parent and checks listed file sizes and checksums. It rejects basic absolute/traversal manifest paths and root/home destinations. The optional parent is not restricted to the system temporary directory, and symlink and destination safety are not fully enforced. Do not use it with untrusted backups or near application data.

The utility is verification-only and does not activate restored data in the application.

## Security boundaries

- No live Firestore or Firebase Authentication access.
- Do not supply production credentials or data. The filename-based exclusions are not sufficient to guarantee that all secrets are excluded.
- No live Gemini, briefing, email or scheduled task execution.
- No automatic backup runs during application startup.

## Test commands

```text
npm test
npm run lint
npm run build
```

## Firestore emulator setup

`firestore.rules.test.ts` contains adversarial case data but is not an executable emulator runner. The remaining setup requires the Firebase Emulator Suite, `@firebase/rules-unit-testing`, emulator configuration and a test assertion harness. It must be pinned to an isolated emulator project and must never use live credentials or a live Firestore project.
