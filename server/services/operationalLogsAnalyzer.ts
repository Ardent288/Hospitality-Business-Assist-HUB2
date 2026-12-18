import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  KnowledgeSpreadsheetSheet,
  MaintenanceLogEntry,
  MaintenanceLogSummary,
  OperationalLogType,
  OperationalResolutionStatus,
  PropertyId,
  SavedReportFile,
  StaffCommunicationEntry,
  StaffCommunicationLogSummary,
} from '../../src/types/hba.ts';
import { HBA_PROPERTIES } from '../data/hbaSyntheticData.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import { extractUploadedFileContent } from './fileContentExtractor.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import {
  getLatestAiEnabledReportsForPropertyAsync,
  getLatestAiEnabledReportsForPropertySync,
  getRawReportBytesForProperty,
  saveReportToDirectory,
} from './reportDirectoryStore.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';

export class OperationalLogForbiddenError extends Error {
  constructor(message = 'Permission denied.') {
    super(message);
    this.name = 'OperationalLogForbiddenError';
  }
}

export class OperationalLogNotFoundError extends Error {
  constructor(message = 'Operational log entry not found.') {
    super(message);
    this.name = 'OperationalLogNotFoundError';
  }
}

const BRIEFINGS_DIR = path.resolve(process.cwd(), 'data', 'daily-briefings');
const LOG_AI_MODEL = 'gemini-4-hydrogen';
const MAX_SHAREPOINT_DOWNLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

export const DEFAULT_BSCP_COMMUNICATION_LOG_URL =
  'https://dorsettasgovau-my.sharepoint.com/:x:/r/personal/philip_coleman_dorset_tas_gov_au/_layouts/15/Doc.aspx?sourcedoc=%7B4337F998-0ADF-44BD-B1CC-A3806292E6CE%7D&file=BSCP%20Office%20Communication%20Log%201.xlsx&action=default&mobileredirect=true';
export const DEFAULT_BSCP_COMMUNICATION_FILE_NAME = 'BSCP Office Communication Log 1.xlsx';

export const DEFAULT_BSCP_MAINTENANCE_LOG_URL =
  'https://dorsettasgovau-my.sharepoint.com/:x:/r/personal/philip_coleman_dorset_tas_gov_au/_layouts/15/Doc.aspx?sourcedoc=%7BC19D6C6A-E3A1-41A0-BCB6-7CBBF5B701D2%7D&file=BSCP%20Maintenance%20Log.xlsx&fromShare=true&action=default&mobileredirect=true';
export const DEFAULT_BSCP_MAINTENANCE_FILE_NAME = 'BSCP Maintenance Log.xlsx';

interface EntryOverrideState {
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  completedDate?: string;
  updatedBy?: string;
  updatedAt?: string;
}

interface PersistedOperationalLogsState {
  propertyId: PropertyId;
  communicationsSharePointUrl: string;
  communicationsFileName: string;
  communicationsLastSyncedAt?: string | null;
  communicationsLastSyncStatus?: string | null;
  communicationsAiAnalyzedAt?: string | null;
  communicationsAiSummary?: string | null;
  communicationsManualEntries: StaffCommunicationEntry[];
  communicationsOverrides: Record<string, EntryOverrideState>;

  maintenanceSharePointUrl: string;
  maintenanceFileName: string;
  maintenanceLastSyncedAt?: string | null;
  maintenanceLastSyncStatus?: string | null;
  maintenanceAiAnalyzedAt?: string | null;
  maintenanceAiSummary?: string | null;
  maintenanceManualEntries: MaintenanceLogEntry[];
  maintenanceOverrides: Record<string, EntryOverrideState>;
}

function resolveLogsStatePath(propertyId: PropertyId): string {
  const safeProp = String(propertyId || 'BSCP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const resolved = path.resolve(BRIEFINGS_DIR, `${safeProp}-operational-logs.json`);
  if (!resolved.startsWith(BRIEFINGS_DIR + path.sep)) {
    throw new Error('Invalid operational logs state path.');
  }
  return resolved;
}

function defaultStateForProperty(propertyId: PropertyId): PersistedOperationalLogsState {
  const isBscp = propertyId === 'BSCP';
  return {
    propertyId,
    communicationsSharePointUrl: isBscp ? DEFAULT_BSCP_COMMUNICATION_LOG_URL : '',
    communicationsFileName: isBscp
      ? DEFAULT_BSCP_COMMUNICATION_FILE_NAME
      : `${propertyId} Staff Communication Log.xlsx`,
    communicationsLastSyncedAt: null,
    communicationsLastSyncStatus: null,
    communicationsAiAnalyzedAt: null,
    communicationsAiSummary: null,
    communicationsManualEntries: [],
    communicationsOverrides: {},
    maintenanceSharePointUrl: isBscp ? DEFAULT_BSCP_MAINTENANCE_LOG_URL : '',
    maintenanceFileName: isBscp
      ? DEFAULT_BSCP_MAINTENANCE_FILE_NAME
      : `${propertyId} Maintenance Log.xlsx`,
    maintenanceLastSyncedAt: null,
    maintenanceLastSyncStatus: null,
    maintenanceAiAnalyzedAt: null,
    maintenanceAiSummary: null,
    maintenanceManualEntries: [],
    maintenanceOverrides: {},
  };
}

function loadLogsState(propertyId: PropertyId): PersistedOperationalLogsState {
  const defaults = defaultStateForProperty(propertyId);
  try {
    const filePath = resolveLogsStatePath(propertyId);
    if (!fs.existsSync(filePath)) return defaults;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<PersistedOperationalLogsState>;
    return {
      propertyId,
      communicationsSharePointUrl:
        typeof raw.communicationsSharePointUrl === 'string' && raw.communicationsSharePointUrl.trim()
          ? raw.communicationsSharePointUrl.trim()
          : defaults.communicationsSharePointUrl,
      communicationsFileName:
        typeof raw.communicationsFileName === 'string' && raw.communicationsFileName.trim()
          ? raw.communicationsFileName.trim()
          : defaults.communicationsFileName,
      communicationsLastSyncedAt: raw.communicationsLastSyncedAt ?? null,
      communicationsLastSyncStatus: raw.communicationsLastSyncStatus ?? null,
      communicationsAiAnalyzedAt: raw.communicationsAiAnalyzedAt ?? null,
      communicationsAiSummary: raw.communicationsAiSummary ?? null,
      communicationsManualEntries: Array.isArray(raw.communicationsManualEntries)
        ? raw.communicationsManualEntries
        : [],
      communicationsOverrides:
        raw.communicationsOverrides && typeof raw.communicationsOverrides === 'object'
          ? raw.communicationsOverrides
          : {},
      maintenanceSharePointUrl:
        typeof raw.maintenanceSharePointUrl === 'string' && raw.maintenanceSharePointUrl.trim()
          ? raw.maintenanceSharePointUrl.trim()
          : defaults.maintenanceSharePointUrl,
      maintenanceFileName:
        typeof raw.maintenanceFileName === 'string' && raw.maintenanceFileName.trim()
          ? raw.maintenanceFileName.trim()
          : defaults.maintenanceFileName,
      maintenanceLastSyncedAt: raw.maintenanceLastSyncedAt ?? null,
      maintenanceLastSyncStatus: raw.maintenanceLastSyncStatus ?? null,
      maintenanceAiAnalyzedAt: raw.maintenanceAiAnalyzedAt ?? null,
      maintenanceAiSummary: raw.maintenanceAiSummary ?? null,
      maintenanceManualEntries: Array.isArray(raw.maintenanceManualEntries)
        ? raw.maintenanceManualEntries
        : [],
      maintenanceOverrides:
        raw.maintenanceOverrides && typeof raw.maintenanceOverrides === 'object'
          ? raw.maintenanceOverrides
          : {},
    };
  } catch {
    return defaults;
  }
}

function saveLogsState(state: PersistedOperationalLogsState): void {
  try {
    fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
    const filePath = resolveLogsStatePath(state.propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error(
      '[OperationalLogsAnalyzer] Failed to persist logs state:',
      err instanceof Error ? err.message : err
    );
  }
}

/**
 * Validates that a configured workbook URL is strictly an HTTPS Microsoft SharePoint / OneDrive URL
 * (blocking non-HTTPS schemes, IP literals, localhost, private networks, and arbitrary hosts).
 */
export function validateSharePointUrl(rawUrl: string): {
  validUrl: URL;
  inferredFileName: string | null;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('SharePoint workbook URL cannot be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS SharePoint or OneDrive workbook URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Workbook link must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Workbook URL must not embed credentials.');
  }

  const host = parsed.hostname.toLowerCase();
  const isIpLiteral =
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');
  if (
    isIpLiteral ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Invalid workbook hostname.');
  }

  const allowedSuffixes = [
    '.sharepoint.com',
    '1drv.ms',
    '.1drv.ms',
    'onedrive.live.com',
    '.onedrive.live.com',
  ];
  const isAllowed = allowedSuffixes.some((s) =>
    s.startsWith('.') ? host.endsWith(s) : host === s
  );
  if (!isAllowed) {
    throw new Error(
      'Only official Microsoft SharePoint (*.sharepoint.com) and OneDrive links are permitted.'
    );
  }

  const fileParam = parsed.searchParams.get('file');
  const inferredFileName =
    fileParam && fileParam.trim()
      ? path.basename(decodeURIComponent(fileParam.trim()))
      : null;

  return { validUrl: parsed, inferredFileName };
}

function buildSharePointDownloadCandidates(validUrl: URL): string[] {
  const candidates: string[] = [];
  const sourcedocRaw = validUrl.searchParams.get('sourcedoc') ?? '';
  const guidMatch = sourcedocRaw.match(
    /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/
  );

  // Extract SharePoint site or OneDrive personal prefix (e.g. /personal/user_domain or /sites/SiteName)
  const cleanPath = validUrl.pathname.replace(/^\/:[a-z]:\/[a-z]\//i, '/');
  const layoutsIdx = cleanPath.toLowerCase().indexOf('/_layouts/');
  const sitePrefix = layoutsIdx >= 0 ? cleanPath.slice(0, layoutsIdx) : '';

  if (guidMatch && validUrl.hostname.toLowerCase().endsWith('.sharepoint.com')) {
    const dlUrl = new URL(`${validUrl.origin}${sitePrefix}/_layouts/15/download.aspx`);
    dlUrl.searchParams.set('UniqueId', guidMatch[0]);
    candidates.push(dlUrl.toString());
  }

  const withDownloadParam = new URL(validUrl.toString());
  withDownloadParam.searchParams.set('download', '1');
  candidates.push(withDownloadParam.toString());

  return Array.from(new Set(candidates));
}

function isRealSpreadsheetBuffer(
  bytes: Buffer,
  contentType: string
): { valid: boolean; ext: '.xlsx' | '.xls' | '.csv' } {
  if (bytes.length < 4) return { valid: false, ext: '.xlsx' };

  // ZIP OOXML (.xlsx)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return { valid: true, ext: '.xlsx' };
  }

  // OLE2 BIFF8 (.xls)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return { valid: true, ext: '.xls' };
  }

  // Check if plain CSV (must not be HTML login page!)
  const headText = bytes.subarray(0, 512).toString('utf-8').trimStart();
  if (/^<!doctype\s+html|^<html\b|<head\b|<body\b|microsoft\s+online|sign\s+in\s+to\s+your\s+account/i.test(headText)) {
    return { valid: false, ext: '.xlsx' };
  }

  if (contentType.toLowerCase().includes('text/csv') && headText.includes(',')) {
    return { valid: true, ext: '.csv' };
  }

  return { valid: false, ext: '.xlsx' };
}

async function fetchAllowedSharePointBytes(startUrl: string): Promise<{
  ok: boolean;
  status: number;
  bytes?: Buffer;
  ext?: '.xlsx' | '.xls' | '.csv';
}> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= 4; hop++) {
    const { validUrl } = validateSharePointUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let res: Response;
    try {
      res = await fetch(validUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel, text/csv, */*',
          'User-Agent': 'HBA-Admin-Hub/1.0',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return { ok: false, status: res.status };
      const resolvedNext = new URL(loc, validUrl).toString();
      // Validate redirect target before following (blocks redirects to login.microsoftonline.com or private IPs cleanly)
      try {
        validateSharePointUrl(resolvedNext);
      } catch {
        return { ok: false, status: 403 };
      }
      currentUrl = resolvedNext;
      continue;
    }

    if (!res.ok) {
      return { ok: false, status: res.status };
    }

    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_SHAREPOINT_DOWNLOAD_BYTES) {
      throw new Error('SharePoint workbook exceeds the 10 MB size limit.');
    }

    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_SHAREPOINT_DOWNLOAD_BYTES) {
      throw new Error('SharePoint workbook exceeds the 10 MB size limit.');
    }
    const bytes = Buffer.from(ab);
    const check = isRealSpreadsheetBuffer(bytes, res.headers.get('content-type') ?? '');
    if (!check.valid) {
      return { ok: false, status: 403 };
    }

    return { ok: true, status: res.status, bytes, ext: check.ext };
  }

  return { ok: false, status: 403 };
}

function isCommunicationReport(rep: SavedReportFile): boolean {
  if (rep.category === 'Staff Communication') return true;
  const hay = `${rep.fileName} ${rep.title}`.toLowerCase();
  return /communication|comm[_\s-]*log|office[_\s-]*comm|handover|staff[_\s-]*log/.test(hay);
}

function isMaintenanceLogReport(rep: SavedReportFile): boolean {
  const hay = `${rep.fileName} ${rep.title}`.toLowerCase();
  if (/maintenance[_\s-]*log|bscp[_\s-]*maintenance|maint[_\s-]*log|repair[_\s-]*log|work[_\s-]*order/.test(hay)) {
    return true;
  }
  if (rep.category === 'Maintenance & Tasks' && /\.(xlsx|xls|csv|tsv)$/i.test(rep.fileName)) {
    return true;
  }
  return false;
}

function parseMarkdownSheetsFromCachedText(
  contentText: string,
  fallbackName: string
): KnowledgeSpreadsheetSheet[] {
  const sheets: KnowledgeSpreadsheetSheet[] = [];
  if (!contentText || !contentText.trim()) return sheets;

  const lines = contentText.split(/\r?\n/);
  let currentSheetName = fallbackName.replace(/\.[^.]+$/, '');
  let pipeLines: string[] = [];

  const flushTable = () => {
    if (pipeLines.length < 2) {
      pipeLines = [];
      return;
    }
    const splitPipe = (line: string) =>
      line
        .slice(1, -1)
        .split('|')
        .map((c) => c.replace(/\\\|/g, '|').trim());

    const headers = splitPipe(pipeLines[0]);
    const sepCheck = pipeLines[1].replace(/[|\s:-]/g, '');
    const bodyLines = sepCheck.length === 0 ? pipeLines.slice(2) : pipeLines.slice(1);
    const rows = bodyLines
      .map(splitPipe)
      .filter((r) => r.some((cell) => cell.length > 0));

    if (headers.some((h) => h.length > 0) || rows.length > 0) {
      sheets.push({
        name: currentSheetName,
        headers,
        rows,
        totalRows: rows.length,
      });
    }
    pipeLines = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const headingMatch = trimmed.match(/^#{2,3}\s+(?:Sheet:\s*)?(.+?)(?:\s*\(\d+\s*rows?\))?$/i);
    if (headingMatch) {
      flushTable();
      currentSheetName = headingMatch[1].trim().slice(0, 60) || currentSheetName;
      continue;
    }
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      pipeLines.push(trimmed);
    } else if (pipeLines.length > 0) {
      flushTable();
    }
  }
  flushTable();

  // Fallback for plain CSV text if not formatted as Markdown pipe table
  if (sheets.length === 0 && /\.(csv|tsv)$/i.test(fallbackName)) {
    const delimiter = fallbackName.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    const csvLines = lines.filter((l) => l.trim().length > 0);
    if (csvLines.length >= 2) {
      const splitCsv = (line: string): string[] => {
        const out: string[] = [];
        let cur = '';
        let inQ = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') {
            if (inQ && line[i + 1] === '"') {
              cur += '"';
              i++;
            } else {
              inQ = !inQ;
            }
          } else if (ch === delimiter && !inQ) {
            out.push(cur.trim());
            cur = '';
          } else {
            cur += ch;
          }
        }
        out.push(cur.trim());
        return out;
      };
      const headers = splitCsv(csvLines[0]);
      const rows = csvLines.slice(1).map(splitCsv);
      sheets.push({
        name: currentSheetName,
        headers,
        rows,
        totalRows: rows.length,
      });
    }
  }

  return sheets;
}

/**
 * Re-aligns a worksheet if row 0 is a title banner (e.g., "BSCP Office Communication Log")
 * and the real column header row is on row 1..6.
 */
function normalizeSheetHeaderRow(
  sheet: KnowledgeSpreadsheetSheet,
  headerKeywords: RegExp
): { headers: string[]; rows: string[][] } {
  const allRows = [sheet.headers, ...sheet.rows].filter((r) =>
    r.some((cell) => cell && cell.trim().length > 0)
  );
  if (allRows.length === 0) return { headers: [], rows: [] };

  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(allRows.length, 7);

  for (let i = 0; i < maxScan; i++) {
    const row = allRows[i];
    const nonEmpty = row.filter((c) => c && c.trim().length > 0);
    if (nonEmpty.length < 2) continue;
    let score = 0;
    for (const cell of nonEmpty) {
      if (cell.length <= 40 && headerKeywords.test(cell)) {
        score += 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestScore > 0) {
    return {
      headers: allRows[bestIdx].map((h) => h.trim()),
      rows: allRows.slice(bestIdx + 1),
    };
  }

  return {
    headers: sheet.headers.map((h) => h.trim()),
    rows: sheet.rows,
  };
}

function normalizeDateCell(raw: string, fallbackIso: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallbackIso;

  const iso = trimmed.match(/\b(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }

  const dmy = trimmed.match(/\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](20\d{2}|\d{2})\b/);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yr}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const dt = new Date(parsed);
    if (dt.getUTCFullYear() >= 2020 && dt.getUTCFullYear() <= 2035) {
      return dt.toISOString().slice(0, 10);
    }
  }

  return trimmed.slice(0, 24);
}

function inferPriority(
  explicitPriority: string,
  text: string
): 'High' | 'Medium' | 'Low' {
  const p = (explicitPriority || '').trim().toLowerCase();
  if (/\b(high|urgent|critical|emergency|immediate|safety|hazard|1|p1)\b/.test(p)) return 'High';
  if (/\b(low|minor|routine|cosmetic|3|p3)\b/.test(p)) return 'Low';
  if (/\b(med|medium|normal|moderate|2|p2)\b/.test(p)) return 'Medium';

  const body = (text || '').toLowerCase();
  if (
    /\b(urgent|asap|emergency|hazard|safety|gas\s+leak|power\s+out|no\s+hot\s+water|sewage|flood|burst|broken\s+lock|complaint|escalat|police|ambulance)\b/.test(
      body
    )
  ) {
    return 'High';
  }
  if (/\b(follow[\s-]?up|callback|call\s+back|action\s+needed|check|leak|fault|not\s+working|blocked)\b/.test(body)) {
    return 'Medium';
  }
  return 'Low';
}

function inferStatusFromSpreadsheetCell(
  rawStatus: string,
  completedCell?: string
): OperationalResolutionStatus {
  const combined = `${rawStatus || ''} ${completedCell || ''}`.trim().toLowerCase();
  if (!combined) return 'Open';
  if (
    /\b(done|complete|completed|closed|resolved|fixed|actioned|yes|y|ticked)\b/.test(combined) ||
    (completedCell && /\d{1,4}[-/.]\d{1,2}/.test(completedCell))
  ) {
    return 'Done';
  }
  if (
    /\b(investigat|in[\s-]?progress|ordered|parts|waiting|awaiting|quoted|assigned|scheduled|review)\b/.test(
      combined
    )
  ) {
    return 'Investigated';
  }
  return 'Open';
}

function makeStableId(prefix: string, seed: string): string {
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) + hash) ^ seed.charCodeAt(i);
  }
  return `${prefix}-${(hash >>> 0).toString(36).toUpperCase()}`;
}

function findColIndex(headers: string[], pattern: RegExp, usedIndices?: Set<number>): number {
  for (let i = 0; i < headers.length; i++) {
    if (usedIndices?.has(i)) continue;
    if (pattern.test(headers[i])) return i;
  }
  return -1;
}

function parseCommunicationEntriesFromSheets(
  sheets: KnowledgeSpreadsheetSheet[],
  sourceFile: string,
  fallbackDate: string,
  overrides: Record<string, EntryOverrideState>
): StaffCommunicationEntry[] {
  const entries: StaffCommunicationEntry[] = [];
  const commHeaderRegex =
    /\b(date|time|shift|staff|init|entered|author|from|to|site|cabin|guest|booking|regarding|subject|topic|type|channel|message|communication|detail|note|comment|entry|action|follow|status|done|complete)\b/i;

  for (const rawSheet of sheets) {
    const { headers, rows } = normalizeSheetHeaderRow(rawSheet, commHeaderRegex);
    if (headers.length === 0 && rows.length === 0) continue;

    const used = new Set<number>();
    const claim = (re: RegExp) => {
      const idx = findColIndex(headers, re, used);
      if (idx >= 0) used.add(idx);
      return idx;
    };

    const dateCol = claim(/\b(date|day|logged|timestamp|when)\b/i);
    const timeCol = claim(/\b(time|shift|am\/pm)\b/i);
    const staffCol = claim(/\b(staff|entered\s*by|logged\s*by|author|from|initial|name|who)\b/i);
    const typeCol = claim(/\b(channel|method|type|category|dept|department)\b/i);
    const guestSiteCol = claim(/\b(site|cabin|unit|room|guest|booking|customer|regarding|ref)\b/i);
    const subjectCol = claim(/\b(subject|topic|title|summary|re)\b/i);
    const messageCol = claim(
      /\b(message|communication|detail|details|note|notes|description|comment|entry|handover|info|information)\b/i
    );
    const priorityCol = claim(/\b(priority|urgency|severity|level)\b/i);
    const actionCol = claim(/\b(action|follow[\s-]?up|outcome|response|handover\s*note)\b/i);
    const statusCol = claim(/\b(status|done|complete|completed|resolved|read|initialled|signed)\b/i);

    rows.forEach((row, rIdx) => {
      const nonEmptyCells = row
        .map((val, idx) => ({ val: (val || '').trim(), idx }))
        .filter((c) => c.val.length > 0);
      if (nonEmptyCells.length === 0) return;

      const get = (idx: number) => (idx >= 0 && idx < row.length ? (row[idx] || '').trim() : '');

      const rawDate = dateCol >= 0 ? get(dateCol) : nonEmptyCells[0]?.val ?? '';
      const date = normalizeDateCell(rawDate, fallbackDate);
      const time = timeCol >= 0 ? get(timeCol) : undefined;
      const staffMember = staffCol >= 0 && get(staffCol) ? get(staffCol) : 'Office Staff';
      const channelOrType = typeCol >= 0 && get(typeCol) ? get(typeCol) : 'Office Handover';
      const guestOrSite = guestSiteCol >= 0 && get(guestSiteCol) ? get(guestSiteCol) : undefined;

      let message = messageCol >= 0 ? get(messageCol) : '';
      const actionNote = actionCol >= 0 ? get(actionCol) : '';

      // If no explicit message column matched, join remaining non-metadata cells so zero data is lost
      if (!message) {
        const skipCols = new Set(
          [dateCol, timeCol, staffCol, typeCol, guestSiteCol, subjectCol, priorityCol, statusCol].filter(
            (c) => c >= 0
          )
        );
        const leftover = nonEmptyCells
          .filter((c) => !skipCols.has(c.idx))
          .map((c) => c.val);
        message = leftover.join(' — ');
      }
      if (actionNote && !message.includes(actionNote)) {
        message = message ? `${message} (Action/Follow-up: ${actionNote})` : actionNote;
      }

      let subject = subjectCol >= 0 ? get(subjectCol) : '';
      if (!subject) {
        if (guestOrSite) {
          subject = `${guestOrSite} — ${message.slice(0, 72) || channelOrType}`;
        } else {
          subject = message.slice(0, 78) || `${channelOrType} Entry`;
        }
      }

      if (!message && !subject) return;
      // Ignore pure repeated header rows inside sheets
      if (/^date$/i.test(rawDate) && /^staff|message|notes|details$/i.test(staffMember)) {
        return;
      }

      const priority = inferPriority(
        priorityCol >= 0 ? get(priorityCol) : '',
        `${subject} ${message} ${actionNote}`
      );
      const sheetStatus = inferStatusFromSpreadsheetCell(
        statusCol >= 0 ? get(statusCol) : '',
        undefined
      );
      const followUpRequired =
        sheetStatus !== 'Done' &&
        (Boolean(actionNote) ||
          priority === 'High' ||
          /\b(follow[\s-]?up|call|check|pending|confirm|chase|remind|awaiting|todo|to\s+do)\b/i.test(
            `${subject} ${message}`
          ));

      const id = makeStableId(
        'COMM',
        `${sourceFile}::${rawSheet.name}::${rIdx}::${date}::${staffMember}::${subject.slice(0, 50)}`
      );
      const override = overrides[id];

      entries.push({
        id,
        date,
        time: time || undefined,
        staffMember: staffMember.slice(0, 80),
        channelOrType: channelOrType.slice(0, 60),
        guestOrSite: guestOrSite ? guestOrSite.slice(0, 80) : undefined,
        subject: subject.slice(0, 160),
        message: (message || subject).slice(0, 1200),
        priority,
        followUpRequired,
        resolutionStatus: override?.resolutionStatus ?? sheetStatus,
        resolutionNotes: override?.resolutionNotes ?? (actionNote ? actionNote.slice(0, 600) : undefined),
        updatedBy: override?.updatedBy,
        updatedAt: override?.updatedAt,
        sourceFile,
        sheetName: rawSheet.name,
        isManual: false,
      });
    });
  }

  return entries;
}

function parseMaintenanceEntriesFromSheets(
  sheets: KnowledgeSpreadsheetSheet[],
  sourceFile: string,
  fallbackDate: string,
  overrides: Record<string, EntryOverrideState>
): MaintenanceLogEntry[] {
  const entries: MaintenanceLogEntry[] = [];
  const maintHeaderRegex =
    /\b(date|logged|reported|site|cabin|location|area|unit|asset|building|category|trade|type|issue|fault|problem|defect|task|work|description|detail|reported\s*by|assigned|contractor|priority|urgency|cost|estimate|status|complete|completed|action|notes)\b/i;

  for (const rawSheet of sheets) {
    const { headers, rows } = normalizeSheetHeaderRow(rawSheet, maintHeaderRegex);
    if (headers.length === 0 && rows.length === 0) continue;

    const used = new Set<number>();
    const claim = (re: RegExp) => {
      const idx = findColIndex(headers, re, used);
      if (idx >= 0) used.add(idx);
      return idx;
    };

    const dateCol = claim(/\b(date\s*reported|reported\s*date|date\s*logged|date|logged)\b/i);
    const completedDateCol = claim(/\b(date\s*completed|completed\s*date|finished|date\s*fixed|closed\s*date)\b/i);
    const locationCol = claim(/\b(site|cabin|unit|location|area|asset|facility|room|where)\b/i);
    const categoryCol = claim(/\b(category|trade|type|system|asset\s*type)\b/i);
    const titleCol = claim(/\b(issue|problem|fault|defect|item|summary|title|task)\b/i);
    const descCol = claim(
      /\b(description|detail|details|work\s*required|notes|comment|comments|fault\s*detail)\b/i
    );
    const reportedByCol = claim(/\b(reported\s*by|logged\s*by|staff|found\s*by|requested\s*by|init)\b/i);
    const assignedCol = claim(/\b(assigned|contractor|tradesperson|technician|who|allocated)\b/i);
    const priorityCol = claim(/\b(priority|urgency|severity|risk)\b/i);
    const costCol = claim(/\b(cost|estimate|amount|quote|price|spend)\b/i);
    const actionTakenCol = claim(/\b(action\s*taken|resolution|repair\s*notes|work\s*done|outcome)\b/i);
    const statusCol = claim(/\b(status|state|complete|completed|done|progress)\b/i);

    const costHeaderStr = costCol >= 0 ? headers[costCol] : '';
    const costIsIncGst = /inc[\s-]?gst|incl/i.test(costHeaderStr) && !/ex[\s-]?gst/i.test(costHeaderStr);

    rows.forEach((row, rIdx) => {
      const nonEmptyCells = row
        .map((val, idx) => ({ val: (val || '').trim(), idx }))
        .filter((c) => c.val.length > 0);
      if (nonEmptyCells.length === 0) return;

      const get = (idx: number) => (idx >= 0 && idx < row.length ? (row[idx] || '').trim() : '');

      const rawDate = dateCol >= 0 ? get(dateCol) : nonEmptyCells[0]?.val ?? '';
      const dateReported = normalizeDateCell(rawDate, fallbackDate);
      const locationOrSite =
        locationCol >= 0 && get(locationCol) ? get(locationCol) : 'Park Grounds / General';
      const category =
        categoryCol >= 0 && get(categoryCol) ? get(categoryCol) : rawSheet.name || 'General Maintenance';

      let issueTitle = titleCol >= 0 ? get(titleCol) : '';
      let description = descCol >= 0 ? get(descCol) : '';
      const actionTaken = actionTakenCol >= 0 ? get(actionTakenCol) : '';

      if (!issueTitle && !description) {
        const skipCols = new Set(
          [
            dateCol,
            completedDateCol,
            locationCol,
            categoryCol,
            reportedByCol,
            assignedCol,
            priorityCol,
            costCol,
            statusCol,
          ].filter((c) => c >= 0)
        );
        const leftover = nonEmptyCells.filter((c) => !skipCols.has(c.idx)).map((c) => c.val);
        issueTitle = leftover[0] ?? '';
        description = leftover.slice(1).join(' — ') || issueTitle;
      } else if (!issueTitle) {
        issueTitle = description.slice(0, 90);
      } else if (!description) {
        description = issueTitle;
      }

      if (!issueTitle && !description) return;
      if (/^date/i.test(rawDate) && /^site|location|issue/i.test(locationOrSite)) {
        return;
      }

      let costExGst: number | null = null;
      if (costCol >= 0 && get(costCol)) {
        const numeric = Number.parseFloat(get(costCol).replace(/[^0-9.-]/g, ''));
        if (Number.isFinite(numeric) && numeric >= 0) {
          costExGst = costIsIncGst
            ? Math.round((numeric / 1.1) * 100) / 100
            : Math.round(numeric * 100) / 100;
        }
      }

      const rawCompletedDate = completedDateCol >= 0 ? get(completedDateCol) : '';
      const sheetStatus = inferStatusFromSpreadsheetCell(
        statusCol >= 0 ? get(statusCol) : '',
        rawCompletedDate
      );
      const priority = inferPriority(
        priorityCol >= 0 ? get(priorityCol) : '',
        `${locationOrSite} ${issueTitle} ${description}`
      );

      const id = makeStableId(
        'MAINT',
        `${sourceFile}::${rawSheet.name}::${rIdx}::${dateReported}::${locationOrSite}::${issueTitle.slice(0, 50)}`
      );
      const override = overrides[id];

      entries.push({
        id,
        dateReported,
        locationOrSite: locationOrSite.slice(0, 90),
        category: category.slice(0, 70),
        issueTitle: issueTitle.slice(0, 160),
        description: description.slice(0, 1200),
        reportedBy: reportedByCol >= 0 && get(reportedByCol) ? get(reportedByCol).slice(0, 80) : undefined,
        assignedTo: assignedCol >= 0 && get(assignedCol) ? get(assignedCol).slice(0, 80) : undefined,
        priority,
        costExGst,
        resolutionStatus: override?.resolutionStatus ?? sheetStatus,
        resolutionNotes:
          override?.resolutionNotes ?? (actionTaken ? actionTaken.slice(0, 600) : undefined),
        completedDate:
          override?.completedDate ??
          (rawCompletedDate ? normalizeDateCell(rawCompletedDate, fallbackDate) : undefined),
        updatedBy: override?.updatedBy,
        updatedAt: override?.updatedAt,
        sourceFile,
        sheetName: rawSheet.name,
        isManual: false,
      });
    });
  }

  return entries;
}

function sortCommunicationEntries(entries: StaffCommunicationEntry[]): StaffCommunicationEntry[] {
  const rankStatus = (s: OperationalResolutionStatus) =>
    s === 'Open' ? 0 : s === 'Investigated' ? 1 : 2;
  const rankPrio = (p: 'High' | 'Medium' | 'Low') =>
    p === 'High' ? 0 : p === 'Medium' ? 1 : 2;
  return [...entries].sort(
    (a, b) =>
      rankStatus(a.resolutionStatus) - rankStatus(b.resolutionStatus) ||
      rankPrio(a.priority) - rankPrio(b.priority) ||
      b.date.localeCompare(a.date)
  );
}

function sortMaintenanceEntries(entries: MaintenanceLogEntry[]): MaintenanceLogEntry[] {
  const rankStatus = (s: OperationalResolutionStatus) =>
    s === 'Open' ? 0 : s === 'Investigated' ? 1 : 2;
  const rankPrio = (p: 'High' | 'Medium' | 'Low') =>
    p === 'High' ? 0 : p === 'Medium' ? 1 : 2;
  return [...entries].sort(
    (a, b) =>
      rankStatus(a.resolutionStatus) - rankStatus(b.resolutionStatus) ||
      rankPrio(a.priority) - rankPrio(b.priority) ||
      b.dateReported.localeCompare(a.dateReported)
  );
}

/**
 * Synchronous snapshot used by dailyBriefingStore (`hydrateBriefingDefaults`, `normalizeBriefingResponse`,
 * `buildLiveOperationalSummary`) so Staff Communication Log and Maintenance Log items are ALWAYS live in
 * the Daily Briefing!
 */
export function getOperationalLogsSnapshotSync(propertyId: PropertyId): {
  staffCommunications: StaffCommunicationEntry[];
  maintenanceLog: MaintenanceLogEntry[];
  staffCommsSharePointUrl: string;
  maintenanceSharePointUrl: string;
  commSourceFiles: string[];
  maintSourceFiles: string[];
} {
  const state = loadLogsState(propertyId);
  let latestReports: SavedReportFile[] = [];
  try {
    latestReports = getLatestAiEnabledReportsForPropertySync(propertyId, 24);
  } catch {
    latestReports = [];
  }

  const commReports = latestReports.filter(isCommunicationReport);
  const maintReports = latestReports.filter(isMaintenanceLogReport);

  const parsedComms: StaffCommunicationEntry[] = [];
  for (const rep of commReports) {
    const sheets = parseMarkdownSheetsFromCachedText(rep.contentText ?? '', rep.fileName);
    parsedComms.push(
      ...parseCommunicationEntriesFromSheets(
        sheets,
        rep.fileName,
        rep.reportDate,
        state.communicationsOverrides
      )
    );
  }

  const manualComms = state.communicationsManualEntries.map((entry) => {
    const ov = state.communicationsOverrides[entry.id];
    return ov
      ? {
          ...entry,
          resolutionStatus: ov.resolutionStatus,
          resolutionNotes: ov.resolutionNotes ?? entry.resolutionNotes,
          updatedBy: ov.updatedBy ?? entry.updatedBy,
          updatedAt: ov.updatedAt ?? entry.updatedAt,
        }
      : entry;
  });

  const parsedMaint: MaintenanceLogEntry[] = [];
  for (const rep of maintReports) {
    const sheets = parseMarkdownSheetsFromCachedText(rep.contentText ?? '', rep.fileName);
    parsedMaint.push(
      ...parseMaintenanceEntriesFromSheets(
        sheets,
        rep.fileName,
        rep.reportDate,
        state.maintenanceOverrides
      )
    );
  }

  const manualMaint = state.maintenanceManualEntries.map((entry) => {
    const ov = state.maintenanceOverrides[entry.id];
    return ov
      ? {
          ...entry,
          resolutionStatus: ov.resolutionStatus,
          resolutionNotes: ov.resolutionNotes ?? entry.resolutionNotes,
          completedDate: ov.completedDate ?? entry.completedDate,
          updatedBy: ov.updatedBy ?? entry.updatedBy,
          updatedAt: ov.updatedAt ?? entry.updatedAt,
        }
      : entry;
  });

  return {
    staffCommunications: sortCommunicationEntries([...manualComms, ...parsedComms]),
    maintenanceLog: sortMaintenanceEntries([...manualMaint, ...parsedMaint]),
    staffCommsSharePointUrl: state.communicationsSharePointUrl,
    maintenanceSharePointUrl: state.maintenanceSharePointUrl,
    commSourceFiles: commReports.map((r) => r.fileName),
    maintSourceFiles: maintReports.map((r) => r.fileName),
  };
}

function assertCanViewOperationalLog(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType
): void {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new OperationalLogForbiddenError(ctx.denialReason ?? 'Access denied for this property.');
  }
  const allowed =
    hasCapability(ctx, 'reports.view') ||
    hasCapability(ctx, 'today.view') ||
    hasCapability(ctx, 'dashboard.view') ||
    (logType === 'maintenance' && hasCapability(ctx, 'tasks.view'));
  if (!allowed) {
    throw new OperationalLogForbiddenError(
      `Permission denied: operational access is required to view the ${
        logType === 'communications' ? 'Staff Communication Log' : 'Maintenance Log'
      }.`
    );
  }
}

async function extractSheetsForReportAsync(
  propertyId: PropertyId,
  rep: SavedReportFile
): Promise<KnowledgeSpreadsheetSheet[]> {
  const rawFile = getRawReportBytesForProperty(propertyId, rep.id);
  if (rawFile) {
    try {
      const extracted = await extractUploadedFileContent({
        bytes: rawFile.bytes,
        fileName: rawFile.fileName,
        declaredMimeType: rawFile.mimeType,
        enableVisionOcr: false,
      });
      if (extracted.sheets && extracted.sheets.length > 0) {
        return extracted.sheets;
      }
    } catch {
      // Fallback to cached markdown parse
    }
  }
  return parseMarkdownSheetsFromCachedText(rep.contentText ?? '', rep.fileName);
}

export async function getStaffCommunicationSummary(
  ctx: ResolvedSecurityContext
): Promise<StaffCommunicationLogSummary> {
  assertCanViewOperationalLog(ctx, 'communications');
  const propertyId = ctx.property!.id;
  const propMeta = HBA_PROPERTIES.find((p) => p.id === propertyId);
  const propertyName = propMeta?.name ?? ctx.property!.name ?? propertyId;

  const state = loadLogsState(propertyId);
  const { latestReports } = await getLatestAiEnabledReportsForPropertyAsync(propertyId, 24);
  const commReports = latestReports.filter(isCommunicationReport);

  const allSheets: KnowledgeSpreadsheetSheet[] = [];
  const parsedEntries: StaffCommunicationEntry[] = [];

  for (const rep of commReports) {
    const sheets = await extractSheetsForReportAsync(propertyId, rep);
    for (const s of sheets) {
      allSheets.push({
        ...s,
        name: commReports.length > 1 ? `${rep.fileName} — ${s.name}` : s.name,
      });
    }
    parsedEntries.push(
      ...parseCommunicationEntriesFromSheets(
        sheets,
        rep.fileName,
        rep.reportDate,
        state.communicationsOverrides
      )
    );
  }

  const manualEntries = state.communicationsManualEntries.map((entry) => {
    const ov = state.communicationsOverrides[entry.id];
    return ov
      ? {
          ...entry,
          resolutionStatus: ov.resolutionStatus,
          resolutionNotes: ov.resolutionNotes ?? entry.resolutionNotes,
          updatedBy: ov.updatedBy ?? entry.updatedBy,
          updatedAt: ov.updatedAt ?? entry.updatedAt,
        }
      : entry;
  });

  const combined = sortCommunicationEntries([...manualEntries, ...parsedEntries]);
  const openCount = combined.filter((e) => e.resolutionStatus === 'Open').length;
  const highPriorityOpenCount = combined.filter(
    (e) => e.resolutionStatus !== 'Done' && e.priority === 'High'
  ).length;
  const investigatedCount = combined.filter((e) => e.resolutionStatus === 'Investigated').length;
  const doneCount = combined.filter((e) => e.resolutionStatus === 'Done').length;

  return {
    propertyId,
    propertyName,
    sharePointUrl: state.communicationsSharePointUrl,
    sharePointFileName: state.communicationsFileName,
    lastSyncedAt: state.communicationsLastSyncedAt ?? null,
    lastSyncStatus: state.communicationsLastSyncStatus ?? null,
    sourceReportNames: commReports.map((r) => r.fileName),
    sheets: allSheets,
    totalEntries: combined.length,
    openCount,
    highPriorityOpenCount,
    investigatedCount,
    doneCount,
    aiAnalyzedAt: state.communicationsAiAnalyzedAt ?? null,
    aiSummary: state.communicationsAiSummary ?? null,
    entries: combined,
  };
}

export async function getMaintenanceLogSummary(
  ctx: ResolvedSecurityContext
): Promise<MaintenanceLogSummary> {
  assertCanViewOperationalLog(ctx, 'maintenance');
  const propertyId = ctx.property!.id;
  const propMeta = HBA_PROPERTIES.find((p) => p.id === propertyId);
  const propertyName = propMeta?.name ?? ctx.property!.name ?? propertyId;

  const state = loadLogsState(propertyId);
  const { latestReports } = await getLatestAiEnabledReportsForPropertyAsync(propertyId, 24);
  const maintReports = latestReports.filter(isMaintenanceLogReport);

  const allSheets: KnowledgeSpreadsheetSheet[] = [];
  const parsedEntries: MaintenanceLogEntry[] = [];

  for (const rep of maintReports) {
    const sheets = await extractSheetsForReportAsync(propertyId, rep);
    for (const s of sheets) {
      allSheets.push({
        ...s,
        name: maintReports.length > 1 ? `${rep.fileName} — ${s.name}` : s.name,
      });
    }
    parsedEntries.push(
      ...parseMaintenanceEntriesFromSheets(
        sheets,
        rep.fileName,
        rep.reportDate,
        state.maintenanceOverrides
      )
    );
  }

  const manualEntries = state.maintenanceManualEntries.map((entry) => {
    const ov = state.maintenanceOverrides[entry.id];
    return ov
      ? {
          ...entry,
          resolutionStatus: ov.resolutionStatus,
          resolutionNotes: ov.resolutionNotes ?? entry.resolutionNotes,
          completedDate: ov.completedDate ?? entry.completedDate,
          updatedBy: ov.updatedBy ?? entry.updatedBy,
          updatedAt: ov.updatedAt ?? entry.updatedAt,
        }
      : entry;
  });

  const combined = sortMaintenanceEntries([...manualEntries, ...parsedEntries]);
  const openCount = combined.filter((e) => e.resolutionStatus === 'Open').length;
  const highPriorityOpenCount = combined.filter(
    (e) => e.resolutionStatus !== 'Done' && e.priority === 'High'
  ).length;
  const investigatedCount = combined.filter((e) => e.resolutionStatus === 'Investigated').length;
  const doneCount = combined.filter((e) => e.resolutionStatus === 'Done').length;

  const costs = combined
    .map((e) => e.costExGst)
    .filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  const totalEstimatedCostExGst =
    costs.length > 0 ? Math.round(costs.reduce((a, b) => a + b, 0) * 100) / 100 : null;

  return {
    propertyId,
    propertyName,
    sharePointUrl: state.maintenanceSharePointUrl,
    sharePointFileName: state.maintenanceFileName,
    lastSyncedAt: state.maintenanceLastSyncedAt ?? null,
    lastSyncStatus: state.maintenanceLastSyncStatus ?? null,
    sourceReportNames: maintReports.map((r) => r.fileName),
    sheets: allSheets,
    totalEntries: combined.length,
    openCount,
    highPriorityOpenCount,
    investigatedCount,
    doneCount,
    totalEstimatedCostExGst,
    aiAnalyzedAt: state.maintenanceAiAnalyzedAt ?? null,
    aiSummary: state.maintenanceAiSummary ?? null,
    entries: combined,
  };
}

export async function syncOperationalLogFromSharePoint(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType,
  sharePointUrlInput?: string
): Promise<{
  synced: boolean;
  requiresBrowserDownload: boolean;
  message: string;
  summary: StaffCommunicationLogSummary | MaintenanceLogSummary;
}> {
  assertCanViewOperationalLog(ctx, logType);
  const propertyId = ctx.property!.id;
  const state = loadLogsState(propertyId);

  const rawUrl =
    typeof sharePointUrlInput === 'string' && sharePointUrlInput.trim()
      ? sharePointUrlInput.trim()
      : logType === 'communications'
      ? state.communicationsSharePointUrl
      : state.maintenanceSharePointUrl;

  const { validUrl, inferredFileName } = validateSharePointUrl(rawUrl);

  if (logType === 'communications') {
    state.communicationsSharePointUrl = validUrl.toString();
    if (inferredFileName) state.communicationsFileName = inferredFileName;
  } else {
    state.maintenanceSharePointUrl = validUrl.toString();
    if (inferredFileName) state.maintenanceFileName = inferredFileName;
  }

  const candidates = buildSharePointDownloadCandidates(validUrl);
  let downloadedBytes: Buffer | null = null;
  let downloadedExt: '.xlsx' | '.xls' | '.csv' = '.xlsx';

  for (const candidateUrl of candidates) {
    try {
      const attempt = await fetchAllowedSharePointBytes(candidateUrl);
      if (attempt.ok && attempt.bytes && attempt.ext) {
        downloadedBytes = attempt.bytes;
        downloadedExt = attempt.ext;
        break;
      }
    } catch {
      // Try next candidate
    }
  }

  const nowIso = new Date().toISOString();

  if (!downloadedBytes) {
    const authGuidance =
      'SharePoint link saved. Dorset Council SharePoint requires Microsoft 365 sign-in in your browser for this workbook — click "Open in SharePoint" to view or download the latest .xlsx file and upload it here (or set SharePoint link sharing to "Anyone with the link" for direct sync).';

    if (logType === 'communications') {
      state.communicationsLastSyncStatus = 'SharePoint M365 sign-in required for direct pull';
    } else {
      state.maintenanceLastSyncStatus = 'SharePoint M365 sign-in required for direct pull';
    }
    saveLogsState(state);

    const summary =
      logType === 'communications'
        ? await getStaffCommunicationSummary(ctx)
        : await getMaintenanceLogSummary(ctx);

    return {
      synced: false,
      requiresBrowserDownload: true,
      message: authGuidance,
      summary,
    };
  }

  const targetBaseName =
    logType === 'communications' ? state.communicationsFileName : state.maintenanceFileName;
  const stem = path.basename(targetBaseName, path.extname(targetBaseName)) ||
    (logType === 'communications' ? 'BSCP_Office_Communication_Log' : 'BSCP_Maintenance_Log');
  const finalFileName = `${stem}${downloadedExt}`;

  await saveReportToDirectory(ctx, {
    fileName: finalFileName,
    title:
      logType === 'communications'
        ? 'Staff Office Communication Log'
        : 'Park Maintenance Log',
    category: logType === 'communications' ? 'Staff Communication' : 'Maintenance & Tasks',
    fileBase64: downloadedBytes.toString('base64'),
    sourceSystem: 'Manual Upload',
    aiEnabled: true,
    notes: `Synced from SharePoint (${validUrl.hostname})`,
  });

  if (logType === 'communications') {
    state.communicationsLastSyncedAt = nowIso;
    state.communicationsLastSyncStatus = `Synced ${finalFileName} from SharePoint`;
  } else {
    state.maintenanceLastSyncedAt = nowIso;
    state.maintenanceLastSyncStatus = `Synced ${finalFileName} from SharePoint`;
  }
  saveLogsState(state);

  recordAuditEvent({
    action: logType === 'communications' ? 'comms.sync' : 'maintenance.sync',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: finalFileName,
    targetTitle: finalFileName,
    detail: `Synced ${finalFileName} (${Math.max(1, Math.round(downloadedBytes.length / 1024))} KB) from SharePoint into Reports Directory & Daily Briefing.`,
  });

  const summary =
    logType === 'communications'
      ? await getStaffCommunicationSummary(ctx)
      : await getMaintenanceLogSummary(ctx);

  return {
    synced: true,
    requiresBrowserDownload: false,
    message: `Synced ${finalFileName} (${summary.totalEntries} entries) into Reports Directory and updated Daily Briefing.`,
    summary,
  };
}

export async function uploadOperationalLogSpreadsheet(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType,
  input: {
    fileName: string;
    fileBase64: string;
    mimeType?: string;
    notes?: string;
  }
): Promise<{
  savedReport: SavedReportFile;
  summary: StaffCommunicationLogSummary | MaintenanceLogSummary;
}> {
  assertCanViewOperationalLog(ctx, logType);
  const propertyId = ctx.property!.id;

  const rawName = (input.fileName || '').trim();
  const ext = path.extname(rawName).toLowerCase();
  if (!['.xlsx', '.xls', '.csv', '.tsv'].includes(ext)) {
    throw new Error('Please upload an Excel (.xlsx, .xls) or CSV (.csv, .tsv) spreadsheet.');
  }

  // Ensure filename carries a clear log keyword if user uploaded a generically named file like "Book1.xlsx"
  const ensuredFileName =
    logType === 'communications' &&
    !/communication|comm[_\s-]*log|office[_\s-]*comm|handover|staff[_\s-]*log/i.test(rawName)
      ? `Staff_Communication_Log_${rawName}`
      : logType === 'maintenance' &&
        !/maint|maintenance|repair|work.?order/i.test(rawName)
      ? `Maintenance_Log_${rawName}`
      : rawName;

  const savedReport = await saveReportToDirectory(ctx, {
    fileName: ensuredFileName,
    title:
      logType === 'communications'
        ? `Staff Communication Log (${rawName.replace(/\.[^.]+$/, '')})`
        : `Maintenance Log (${rawName.replace(/\.[^.]+$/, '')})`,
    category: logType === 'communications' ? 'Staff Communication' : 'Maintenance & Tasks',
    mimeType: input.mimeType,
    fileBase64: input.fileBase64,
    sourceSystem: 'Manual Upload',
    aiEnabled: true,
    notes:
      input.notes ??
      (logType === 'communications'
        ? 'Uploaded in Staff Communication Log tab (included in Daily Briefing)'
        : 'Uploaded in Maintenance Log tab (included in Daily Briefing)'),
  });

  const state = loadLogsState(propertyId);
  const nowIso = new Date().toISOString();
  if (logType === 'communications') {
    state.communicationsLastSyncedAt = nowIso;
    state.communicationsLastSyncStatus = `Uploaded ${savedReport.fileName}`;
  } else {
    state.maintenanceLastSyncedAt = nowIso;
    state.maintenanceLastSyncStatus = `Uploaded ${savedReport.fileName}`;
  }
  saveLogsState(state);

  recordAuditEvent({
    action: logType === 'communications' ? 'comms.sync' : 'maintenance.sync',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: savedReport.id,
    targetTitle: savedReport.fileName,
    detail: `Uploaded ${savedReport.fileName} to ${
      logType === 'communications' ? 'Staff Communication Log' : 'Maintenance Log'
    } & Daily Briefing.`,
  });

  const summary =
    logType === 'communications'
      ? await getStaffCommunicationSummary(ctx)
      : await getMaintenanceLogSummary(ctx);

  return { savedReport, summary };
}

export async function addManualOperationalLogEntry(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType,
  input: Record<string, unknown>
): Promise<StaffCommunicationLogSummary | MaintenanceLogSummary> {
  assertCanViewOperationalLog(ctx, logType);
  const propertyId = ctx.property!.id;
  const state = loadLogsState(propertyId);
  const nowIso = new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);

  const str = (val: unknown, fallback = '', max = 400): string =>
    typeof val === 'string' && val.trim() ? val.trim().slice(0, max) : fallback;
  const prio = (val: unknown): 'High' | 'Medium' | 'Low' =>
    val === 'High' || val === 'Medium' || val === 'Low' ? val : 'Medium';

  if (logType === 'communications') {
    const subject = str(input.subject, '', 160);
    const message = str(input.message, '', 1200);
    if (!subject && !message) {
      throw new Error('Enter a communication subject or message.');
    }
    const entry: StaffCommunicationEntry = {
      id: `COMM-MAN-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      date: normalizeDateCell(str(input.date, todayIso, 24), todayIso),
      time: str(input.time, '', 24) || new Date().toTimeString().slice(0, 5),
      staffMember: str(input.staffMember, ctx.identity.name, 80),
      channelOrType: str(input.channelOrType, 'Office Handover', 60),
      guestOrSite: str(input.guestOrSite, '', 80) || undefined,
      subject: subject || message.slice(0, 80),
      message: message || subject,
      priority: prio(input.priority),
      followUpRequired: input.followUpRequired !== false,
      resolutionStatus: 'Open',
      sourceFile: 'Hub Staff Entry',
      isManual: true,
    };
    state.communicationsManualEntries.unshift(entry);
    saveLogsState(state);

    recordAuditEvent({
      action: 'comms.entry_create',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId,
      targetId: entry.id,
      targetTitle: entry.subject,
      detail: `Added Staff Communication Log entry (${entry.priority}): ${entry.subject}`,
    });

    return getStaffCommunicationSummary(ctx);
  }

  const issueTitle = str(input.issueTitle, '', 160);
  const description = str(input.description, '', 1200);
  if (!issueTitle && !description) {
    throw new Error('Enter a maintenance issue title or description.');
  }

  let costExGst: number | null = null;
  if (input.costExGst !== undefined && input.costExGst !== null && String(input.costExGst).trim() !== '') {
    const parsed = Number(input.costExGst);
    if (Number.isFinite(parsed) && parsed >= 0) {
      costExGst = Math.round(parsed * 100) / 100;
    }
  }

  const entry: MaintenanceLogEntry = {
    id: `MAINT-MAN-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    dateReported: normalizeDateCell(str(input.dateReported, todayIso, 24), todayIso),
    locationOrSite: str(input.locationOrSite, 'General Park', 90),
    category: str(input.category, 'General Maintenance', 70),
    issueTitle: issueTitle || description.slice(0, 80),
    description: description || issueTitle,
    reportedBy: str(input.reportedBy, ctx.identity.name, 80),
    assignedTo: str(input.assignedTo, '', 80) || undefined,
    priority: prio(input.priority),
    costExGst,
    resolutionStatus: 'Open',
    sourceFile: 'Hub Maintenance Entry',
    isManual: true,
  };
  state.maintenanceManualEntries.unshift(entry);
  saveLogsState(state);

  recordAuditEvent({
    action: 'maintenance.entry_create',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: entry.id,
    targetTitle: entry.issueTitle,
    detail: `Added Maintenance Log entry at ${entry.locationOrSite} (${entry.priority}): ${entry.issueTitle}`,
  });

  return getMaintenanceLogSummary(ctx);
}

export async function updateOperationalLogEntryState(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType,
  entryId: string,
  updates: {
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    completedDate?: string;
  }
): Promise<StaffCommunicationLogSummary | MaintenanceLogSummary> {
  assertCanViewOperationalLog(ctx, logType);
  const propertyId = ctx.property!.id;
  const state = loadLogsState(propertyId);

  const currentSummary =
    logType === 'communications'
      ? await getStaffCommunicationSummary(ctx)
      : await getMaintenanceLogSummary(ctx);
  const existing = currentSummary.entries.find((e) => e.id === entryId);
  if (!existing) {
    throw new OperationalLogNotFoundError('Log entry not found.');
  }

  const validStatus: OperationalResolutionStatus =
    updates.resolutionStatus === 'Open' ||
    updates.resolutionStatus === 'Investigated' ||
    updates.resolutionStatus === 'Done'
      ? updates.resolutionStatus
      : existing.resolutionStatus;

  const nowIso = new Date().toISOString();
  const nextOverride: EntryOverrideState = {
    resolutionStatus: validStatus,
    resolutionNotes:
      typeof updates.resolutionNotes === 'string'
        ? updates.resolutionNotes.trim().slice(0, 1000) || undefined
        : existing.resolutionNotes,
    completedDate:
      validStatus === 'Done'
        ? updates.completedDate || nowIso.slice(0, 10)
        : undefined,
    updatedBy: ctx.identity.name,
    updatedAt: nowIso,
  };

  if (logType === 'communications') {
    state.communicationsOverrides[entryId] = nextOverride;
  } else {
    state.maintenanceOverrides[entryId] = nextOverride;
  }
  saveLogsState(state);

  recordAuditEvent({
    action: logType === 'communications' ? 'comms.entry_update' : 'maintenance.entry_update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: entryId,
    targetTitle:
      'subject' in existing ? existing.subject : existing.issueTitle,
    detail: `Updated ${
      logType === 'communications' ? 'Staff Communication' : 'Maintenance'
    } entry status to ${validStatus}${
      nextOverride.resolutionNotes ? ` · Notes: ${nextOverride.resolutionNotes.slice(0, 100)}` : ''
    }.`,
  });

  return logType === 'communications'
    ? getStaffCommunicationSummary(ctx)
    : getMaintenanceLogSummary(ctx);
}

export async function runAiOperationalLogAnalysis(
  ctx: ResolvedSecurityContext,
  logType: OperationalLogType
): Promise<StaffCommunicationLogSummary | MaintenanceLogSummary> {
  assertCanViewOperationalLog(ctx, logType);
  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    throw new Error('AI service is not configured. Check GEMINI_API_KEY in Settings > Secrets.');
  }

  const propertyId = ctx.property!.id;
  const current =
    logType === 'communications'
      ? await getStaffCommunicationSummary(ctx)
      : await getMaintenanceLogSummary(ctx);

  if (current.entries.length === 0) {
    throw new Error(
      `No ${
        logType === 'communications' ? 'Staff Communication Log' : 'Maintenance Log'
      } entries are loaded yet. Upload the latest .xlsx spreadsheet from SharePoint or add an entry first.`
    );
  }

  const entriesPayload = current.entries.slice(0, 80).map((e) =>
    'subject' in e
      ? `[${e.date}] Staff: ${e.staffMember} | Regarding: ${e.guestOrSite ?? 'General'} | Priority: ${e.priority} | Status: ${e.resolutionStatus} | ${e.subject}: ${e.message}`
      : `[${e.dateReported}] Site/Area: ${e.locationOrSite} | Category: ${e.category} | Priority: ${e.priority} | Status: ${e.resolutionStatus}${
          e.costExGst != null ? ` | Est. Ex-GST: $${e.costExGst}` : ''
        } | ${e.issueTitle}: ${e.description}`
  );

  const response = await ai.models.generateContent({
    model: LOG_AI_MODEL,
    contents: `Summarise the active operational priorities from ${current.propertyName}'s ${
      logType === 'communications' ? 'Staff Office Communication Log' : 'Park Maintenance Log'
    } in 3-4 concise, practical sentences for shift handover and today's Daily Briefing.
Rules:
- Use ONLY facts explicitly listed in the entries below (zero fabrication).
- All monetary/cost figures must be stated Ex-GST.
- Highlight open High/Medium items, recurring cabin/site themes, and immediate follow-ups.

ENTRIES (${current.entries.length} total, ${current.openCount} open):
${entriesPayload.join('\n')}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
        },
        required: ['summary'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as { summary?: string };
  const summaryText = (parsed.summary ?? '').trim();
  if (!summaryText) {
    throw new Error('AI did not return a log summary. Please retry.');
  }

  const state = loadLogsState(propertyId);
  const nowIso = new Date().toISOString();
  if (logType === 'communications') {
    state.communicationsAiSummary = summaryText;
    state.communicationsAiAnalyzedAt = nowIso;
  } else {
    state.maintenanceAiSummary = summaryText;
    state.maintenanceAiAnalyzedAt = nowIso;
  }
  saveLogsState(state);

  return logType === 'communications'
    ? getStaffCommunicationSummary(ctx)
    : getMaintenanceLogSummary(ctx);
}
