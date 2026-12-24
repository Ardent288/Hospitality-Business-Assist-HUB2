/**
 * Maintenance Data Inventory & Read-Only Duplicate Detection (Phase E).
 *
 * Documents all 5 existing maintenance-related record stores in HBA Hub
 * and provides strictly read-only cross-source duplicate detection.
 *
 * Never migrates, deletes, or automatically creates work orders.
 */

export type MaintenanceSourceKey =
  | 'maintenance_communication_log'
  | 'park_planning_works_notes'
  | 'daily_briefing_tasks'
  | 'notes_workspace_reminders'
  | 'bscp_navigator_maintenance';

export interface MaintenanceSourceDescriptor {
  key: MaintenanceSourceKey;
  displayName: string;
  storageTier: 'server_local_json' | 'firestore';
  storageLocation: string;
  sourceFiles: readonly string[];
  recordIdPattern: string;
  statusValues: readonly string[];
  priorityValues: readonly string[];
  existingLinks: readonly string[];
  historicalRetention: string;
  migrationPrerequisite: string;
}

export const MAINTENANCE_DATA_SOURCES: readonly Readonly<MaintenanceSourceDescriptor>[] = Object.freeze([
  Object.freeze({
    key: 'maintenance_communication_log',
    displayName: 'Maintenance Communication Log',
    storageTier: 'server_local_json',
    storageLocation: 'data/daily-briefings/<PROP>-operational-logs.json (+ SharePoint Excel / uploaded workbooks)',
    sourceFiles: Object.freeze([
      'server/services/operationalLogsAnalyzer.ts',
      'src/components/OperationalSpreadsheetLogView.tsx',
      'src/services/operationalLogsService.ts',
    ]),
    recordIdPattern: 'Sheet row hash ID or manual entry ID (e.g. MAINT-MANUAL-*)',
    statusValues: Object.freeze(['Open', 'Investigated', 'Done']),
    priorityValues: Object.freeze(['High', 'Medium', 'Low']),
    existingLinks: Object.freeze([
      'locationOrSite (free-text site label)',
      'assignedTo (free-text staff name)',
      'files[] (attachment URLs/refs from Excel or BSCP Navigator)',
    ]),
    historicalRetention: 'Retained in local JSON state + override dictionary; workbook history depends on SharePoint/uploaded file archive.',
    migrationPrerequisite: 'Map free-text locationOrSite to canonical featureId and reconcile duplicate rows shared with BSCP Navigator mirror.',
  }),
  Object.freeze({
    key: 'park_planning_works_notes',
    displayName: 'Park Planning Map Works Notes',
    storageTier: 'firestore',
    storageLocation: 'Firestore collection: parkWorksNotes/{noteId}',
    sourceFiles: Object.freeze([
      'src/services/parkPlanningService.ts',
      'src/components/ParkPlanningMapView.tsx',
      'firestore.rules',
    ]),
    recordIdPattern: 'Generated Firestore document ID (alphanumeric/hyphen/underscore <= 128 chars)',
    statusValues: Object.freeze(['Open', 'Planned', 'In Progress', 'On Hold', 'Completed']),
    priorityValues: Object.freeze(['Low', 'Medium', 'High', 'Urgent']),
    existingLinks: Object.freeze([
      'propertyId (canonical PropertyId)',
      'featureId (canonical built-in site-* / ent-* or custom parkWorksFeatures ID)',
      'featureCode & featureLabel',
      'createdByUid & updatedByUid (Firebase Auth UID)',
      'Inbound link from fieldNotes.reminders[].pushedToMapNoteId',
    ]),
    historicalRetention: 'Persisted indefinitely in Cloud Firestore with createdAt/updatedAt server timestamps.',
    migrationPrerequisite: 'Preserve historical notes in Firestore; decide whether Maintenance/Electrical/Plumbing notes become read-only historical archive once Maintenance Studio handles formal work orders.',
  }),
  Object.freeze({
    key: 'daily_briefing_tasks',
    displayName: 'Daily Briefing Tasks',
    storageTier: 'server_local_json',
    storageLocation: 'data/daily-briefings/<PROP>-briefing.json',
    sourceFiles: Object.freeze([
      'server/services/dailyBriefingStore.ts',
      'src/services/dailyBriefingService.ts',
      'src/hub/HubViewHost.tsx',
    ]),
    recordIdPattern: 'Generated task ID per briefing synthesis (preserved across refreshes by title/ref match)',
    statusValues: Object.freeze(['Open', 'Investigated', 'Done']),
    priorityValues: Object.freeze(['High', 'Medium', 'Low']),
    existingLinks: Object.freeze([
      'area (free-text category/department)',
      'relatedRef (free-text booking, site, or log reference)',
    ]),
    historicalRetention: 'Latest briefing persisted on local disk; daily summary snapshots archived in Firestore dailyDashboardReports/{reportId}.',
    migrationPrerequisite: 'Treat as transient daily operational synthesis; do not migrate as formal maintenance work orders unless explicitly promoted by staff.',
  }),
  Object.freeze({
    key: 'notes_workspace_reminders',
    displayName: 'Notes Workspace Reminders',
    storageTier: 'firestore',
    storageLocation: 'Firestore embedded array: fieldNotes/{noteId}.reminders[] (max 25 per note)',
    sourceFiles: Object.freeze([
      'src/services/fieldNotesService.ts',
      'src/components/NotesWorkspaceView.tsx',
      'firestore.rules',
    ]),
    recordIdPattern: 'Reminder item id (string <= 48 chars) scoped inside parent fieldNotes/{noteId}',
    statusValues: Object.freeze(['completed: false (Open)', 'completed: true (Done)', 'snoozedUntil: YYYY-MM-DD']),
    priorityValues: Object.freeze(['Low', 'Medium', 'High', 'Urgent']),
    existingLinks: Object.freeze([
      'parent fieldNotes/{noteId} (propertyId, ownerUid, siteRef)',
      'siteRef (free text)',
      'assignee (free text)',
      'pushedToMapNoteId (direct foreign key to parkWorksNotes/{noteId} when pushed to map)',
    ]),
    historicalRetention: 'Persisted inside parent FieldNote document in Cloud Firestore.',
    migrationPrerequisite: 'Deduplicate against parkWorksNotes via pushedToMapNoteId before any future export; keep personal/meeting reminders separate from formal maintenance work orders.',
  }),
  Object.freeze({
    key: 'bscp_navigator_maintenance',
    displayName: 'BSCP Navigator Maintenance Records',
    storageTier: 'server_local_json',
    storageLocation: 'data/daily-briefings/<PROP>-bscp-mirror.json + data/bscp-json/<PROP>/',
    sourceFiles: Object.freeze([
      'server/services/bscpMirrorStore.ts',
      'src/components/StaffCommunicationsMirrorView.tsx',
      'src/services/bscpMirrorService.ts',
    ]),
    recordIdPattern: 'Upstream BSCP Navigator entry ID or synthesized mirror hash ID',
    statusValues: Object.freeze(['Open', 'Investigated', 'Done']),
    priorityValues: Object.freeze(['High', 'Medium', 'Low']),
    existingLinks: Object.freeze([
      'locationOrSite (free-text site label)',
      'assignedTo (free-text staff name)',
      'files[] (external attachment refs)',
      'Merged/cross-ingested into operationalLogsAnalyzer.ts via POST /api/hba-sync/exchange',
    ]),
    historicalRetention: 'Mirrored snapshot overwritten/merged on scheduled 30-minute JSON pulls or push exchanges.',
    migrationPrerequisite: 'Clarify retirement or cutover boundary between BSCP Navigator and Maintenance Studio to prevent circular sync or duplicate ticket creation.',
  }),
]);

export interface NormalizedMaintenanceCandidate {
  source: MaintenanceSourceKey;
  recordId: string;
  propertyId: string;
  siteHint: string;
  title: string;
  description: string;
  dateIso: string; // YYYY-MM-DD
  status: string;
  linkedMapNoteId?: string;
}

export interface MaintenanceDuplicateMatch {
  matchKind: 'EXPLICIT_MAP_LINK' | 'SITE_AND_TITLE_SIMILARITY';
  confidence: 'HIGH' | 'MEDIUM';
  recordA: Pick<NormalizedMaintenanceCandidate, 'source' | 'recordId' | 'title' | 'siteHint'>;
  recordB: Pick<NormalizedMaintenanceCandidate, 'source' | 'recordId' | 'title' | 'siteHint'>;
  reason: string;
}

function normalizeSiteToken(raw: string): string {
  const cleaned = (raw || '')
    .toUpperCase()
    .replace(/^(?:POWERED|UNPOWERED|CAMP|ANNUAL)\s+/i, '')
    .replace(/^SITE\s*#?\s*/i, '')
    .replace(/[^A-Z0-9-]/g, ' ')
    .trim();
  const match = cleaned.match(/\b0*(\d+[A-Z]?)\b/);
  if (match?.[1]) return match[1];
  return cleaned.split(/\s+/)[0] ?? '';
}

function tokenizeText(raw: string): Set<string> {
  const stopwords = new Set(['the', 'and', 'for', 'with', 'site', 'park', 'check', 'needs', 'from', 'that', 'this']);
  const tokens = (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stopwords.has(t));
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function daysBetween(isoA: string, isoB: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoA) || !/^\d{4}-\d{2}-\d{2}$/.test(isoB)) return null;
  const msA = Date.parse(`${isoA}T00:00:00Z`);
  const msB = Date.parse(`${isoB}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return null;
  return Math.abs(msA - msB) / 86_400_000;
}

/**
 * Pure, read-only duplicate detection across maintenance record snapshots.
 * Does not modify, merge, delete, or create any records.
 */
export function detectPotentialMaintenanceDuplicates(
  candidates: readonly NormalizedMaintenanceCandidate[],
  options: { maxDayWindow?: number; minSimilarity?: number } = {}
): MaintenanceDuplicateMatch[] {
  const maxDays = options.maxDayWindow ?? 7;
  const minSim = options.minSimilarity ?? 0.5;
  const matches: MaintenanceDuplicateMatch[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const a = candidates[i];
      const b = candidates[j];
      if (a.propertyId !== b.propertyId) continue;

      // 1. Explicit link (Notes reminder pushedToMapNoteId -> parkWorksNotes.id)
      if (
        (a.linkedMapNoteId && a.linkedMapNoteId === b.recordId && b.source === 'park_planning_works_notes') ||
        (b.linkedMapNoteId && b.linkedMapNoteId === a.recordId && a.source === 'park_planning_works_notes')
      ) {
        matches.push({
          matchKind: 'EXPLICIT_MAP_LINK',
          confidence: 'HIGH',
          recordA: { source: a.source, recordId: a.recordId, title: a.title, siteHint: a.siteHint },
          recordB: { source: b.source, recordId: b.recordId, title: b.title, siteHint: b.siteHint },
          reason: 'Direct foreign key match via pushedToMapNoteId.',
        });
        continue;
      }

      // 2. Cross-source heuristic: same normalized site token + within date window + text overlap
      const siteA = normalizeSiteToken(a.siteHint);
      const siteB = normalizeSiteToken(b.siteHint);
      if (!siteA || siteA !== siteB) continue;

      const dayDiff = daysBetween(a.dateIso, b.dateIso);
      if (dayDiff !== null && dayDiff > maxDays) continue;

      const sim = jaccardSimilarity(
        tokenizeText(`${a.title} ${a.description}`),
        tokenizeText(`${b.title} ${b.description}`)
      );
      if (sim >= minSim) {
        matches.push({
          matchKind: 'SITE_AND_TITLE_SIMILARITY',
          confidence: sim >= 0.75 ? 'HIGH' : 'MEDIUM',
          recordA: { source: a.source, recordId: a.recordId, title: a.title, siteHint: a.siteHint },
          recordB: { source: b.source, recordId: b.recordId, title: b.title, siteHint: b.siteHint },
          reason: `Same normalized site "${siteA}" within ${dayDiff ?? 0} day(s) with ${(sim * 100).toFixed(0)}% keyword overlap.`,
        });
      }
    }
  }

  return matches;
}
