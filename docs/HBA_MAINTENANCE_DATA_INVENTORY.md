# HBA Hub — Maintenance Data Inventory (Phase E)

**Status:** Read-only inventory completed (`src/integration/maintenanceInventory.ts`).  
**Data Protection:** No historical maintenance records were migrated, modified, or deleted, and no work orders were created.

---

## 1. Inventory Matrix Across All 5 Maintenance Data Sources

| Source | Storage Location | Record Identifier | Status Values | Priority Values | Existing Relationships / Keys |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Maintenance Communication Log** | Local disk JSON `data/daily-briefings/<PROP>-operational-logs.json` (+ SharePoint `.xlsx` / uploaded spreadsheets) | Sheet-derived hash ID or manual `MAINT-MANUAL-*` ID | `Open`, `Investigated`, `Done` | `High`, `Medium`, `Low` | `locationOrSite` (free text), `assignedTo` (free text), `files[]` attachment refs, synced into Daily Briefing |
| **2. Park Planning Map Works Notes** | Cloud Firestore `parkWorksNotes/{noteId}` | Firestore doc ID (`<= 128` chars) | `Open`, `Planned`, `In Progress`, `On Hold`, `Completed` | `Low`, `Medium`, `High`, `Urgent` | `propertyId`, `featureId` (`site-*` / `ent-*` / custom ID), `featureCode`, `createdByUid`, `updatedByUid`; inbound `pushedToMapNoteId` from `fieldNotes` |
| **3. Daily Briefing Tasks** | Local disk JSON `data/daily-briefings/<PROP>-briefing.json` (summary snapshots in Firestore `dailyDashboardReports/{reportId}`) | Per-briefing task ID preserved via title/ref matching | `Open`, `Investigated`, `Done` | `High`, `Medium`, `Low` (via `urgency`) | `area` (free text), `relatedRef` (free text booking/site/log reference) |
| **4. Notes Workspace Reminders** | Cloud Firestore `fieldNotes/{noteId}.reminders[]` (embedded array, max 25) | `reminder.id` (`<= 48` chars) nested inside `fieldNotes/{noteId}` | `completed: boolean`, `snoozedUntil: YYYY-MM-DD` | `Low`, `Medium`, `High`, `Urgent` | Parent `fieldNotes/{noteId}` (`propertyId`, `ownerUid`), `siteRef` (free text), `assignee` (free text), `pushedToMapNoteId` → `parkWorksNotes/{noteId}` |
| **5. BSCP Navigator Maintenance Records** | Local disk JSON `data/daily-briefings/<PROP>-bscp-mirror.json` + `data/bscp-json/<PROP>/` | Upstream BSCP Navigator ID or mirror hash ID | `Open`, `Investigated`, `Done` | `High`, `Medium`, `Low` | `locationOrSite` (free text), `assignedTo` (free text), `files[]` refs; exchanged with Maintenance Communication Log via `POST /api/hba-sync/exchange` |

---

## 2. Historical Record Retention & Provenance

1. **Firestore-Backed Sources (`parkWorksNotes`, `fieldNotes`):** Durable with server timestamps (`createdAt`, `updatedAt`) and creator UIDs (`createdByUid` / `ownerUid`). Currently scoped strictly by `propertyId` (`BSCP` | `DEMO-RMS`).
2. **Server-Disk JSON Sources (`operational-logs.json`, `bscp-mirror.json`, `briefing.json`):** Stored under `process.cwd()/data/daily-briefings/`. Backed up only via manual `npm run backup:dev` scripts. SharePoint spreadsheet overrides (`maintenanceOverrides`) are keyed by row ID and survive re-imports, while BSCP Navigator mirror entries are replaced/merged every 30 minutes (`briefingScheduler.ts`).
3. **Legacy Synthetic `TasksView.jsx`:** Strictly demonstration data (`src/hub/data/tasksData.js`); contains **zero** real historical maintenance records and requires **no** migration.

---

## 3. Duplicate Detection Opportunities

The read-only analyzer `detectPotentialMaintenanceDuplicates()` in `src/integration/maintenanceInventory.ts` targets three verified duplication pathways:
1. **Direct Link Deduplication (`EXPLICIT_MAP_LINK`, High Confidence):** `fieldNotes.reminders[].pushedToMapNoteId === parkWorksNotes.id` explicitly identifies reminders already pushed to the Park Planning Map.
2. **BSCP Navigator ↔ Maintenance Log Overlap:** `POST /api/hba-sync/exchange` writes pushed BSCP Navigator entries into both `bscpMirrorStore.ts` and `operationalLogsAnalyzer.ts`, creating duplicate entries across the two JSON stores when both are inspected.
3. **Cross-Source Site + Time Window + Keyword Match (`SITE_AND_TITLE_SIMILARITY`):** Normalizing site tokens (`"Site 14"`, `"Powered Site 14"`, `"014"` → `"14"`) combined with a ±7-day window and keyword Jaccard similarity catches faults logged both in the Maintenance Log and as a Park Planning Map Works Note or Daily Briefing Task.

---

## 4. Non-Destructive Migration Prerequisites (Future Stage)

Before any historical records are imported into Maintenance Studio or archived in HBA Hub:
1. **Freeze / Define Cutover Boundary:** Decide whether BSCP Navigator and SharePoint `BSCP Maintenance Log.xlsx` enter read-only archive mode once Maintenance Studio goes live.
2. **Resolve Site References:** Map free-text `locationOrSite` / `siteRef` strings to canonical `featureId` values from the Phase D Spatial Catalogue (flagging ambiguous or `"General Park"` records for manual review).
3. **Resolve Staff Assignees:** Map free-text `assignedTo` / `assignee` names to canonical `firebaseUid` values from Phase B Identity Reconciliation.
4. **Do Not Auto-Convert:** Daily Briefing Tasks and personal Notes Reminders should remain operational/planning artifacts in HBA Hub unless explicitly submitted by staff as a Maintenance Fault Submission.
5. **Preserve Read-Only History:** Retain existing `parkWorksNotes` and archived maintenance logs read-only in HBA Hub for audit history after cutover.
