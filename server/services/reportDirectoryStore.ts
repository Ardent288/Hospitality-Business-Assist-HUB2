import fs from 'node:fs';
import path from 'node:path';
import type {
  CitationReference,
  PropertyId,
  ReportCategory,
  ReportDirectorySummary,
  SavedReportFile,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import { extractUploadedFileContent } from './fileContentExtractor.ts';
import { extractPdfText, isPdfBufferOrName } from './pdfExtractor.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';

const REPORTS_ROOT_DIR = path.resolve(process.cwd(), 'data', 'pms-reports');
const REPORTS_INDEX_FILE = path.join(REPORTS_ROOT_DIR, 'index.json');
const MAX_REPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB per report
const MAX_EXTRACTED_TEXT_CHARS = 1_000_000;
const LEGACY_TRUNCATED_TEXT_MIN = 119_500;
const LEGACY_TRUNCATED_TEXT_MAX = 120_050;

const ALLOWED_EXTENSIONS = new Set([
  '.csv',
  '.tsv',
  '.xlsx',
  '.xls',
  '.docx',
  '.doc',
  '.txt',
  '.md',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.pdf',
]);

const VALID_CATEGORIES = new Set<ReportCategory>([
  'Arrivals & Departures',
  'Occupancy & Revenue',
  'In-House Guests',
  'Staff Communication',
  'Maintenance & Tasks',
  'Financial / EOD',
  'Guest Surveys',
  'General Report',
]);

export class ReportForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportForbiddenError';
  }
}

export class ReportNotFoundError extends Error {
  constructor(message = 'Saved report not found or unavailable.') {
    super(message);
    this.name = 'ReportNotFoundError';
  }
}

interface StoredReportRecord {
  id: string;
  propertyId: PropertyId;
  storedFileName: string;
  fileName: string;
  title: string;
  category: ReportCategory;
  sourceSystem: 'NewBook' | 'Manual Upload';
  reportDate: string;
  mimeType: string;
  sizeBytes: number;
  rowCount?: number;
  pageCount?: number;
  aiEnabled: boolean;
  uploadedBy: string;
  uploadedAt: string;
  updatedAt: string;
  sourceTimestamp?: string;
  notes?: string;
}

interface PersistedReportIndex {
  schemaVersion: 1;
  updatedAt: string;
  reports: StoredReportRecord[];
}

function ensurePropertyDir(propertyId: string): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.resolve(REPORTS_ROOT_DIR, safeProp);
  if (!dir.startsWith(REPORTS_ROOT_DIR + path.sep)) {
    throw new Error('Invalid property directory scope.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName || 'newbook-report.csv').trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '');
  const ext = path.extname(cleaned).toLowerCase();
  const stem = cleaned.slice(0, cleaned.length - ext.length).slice(0, 80) || 'newbook-report';
  const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.txt';
  return `${stem}${safeExt}`;
}

function cleanDisplayFileName(rawName: string): string {
  const base = path.basename(rawName || 'newbook-report.csv').trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._ ()-]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
  const ext = path.extname(cleaned).toLowerCase();
  const stem = cleaned.slice(0, cleaned.length - ext.length).trim().slice(0, 80) || 'newbook-report';
  const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.txt';
  return `${stem}${safeExt}`;
}

function inferMimeType(fileName: string, provided?: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.xls') {
    return 'application/vnd.ms-excel';
  }
  if (ext === '.docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (ext === '.doc') {
    return 'application/msword';
  }
  if (provided && provided.trim()) return provided.trim().slice(0, 100);
  if (ext === '.csv') return 'text/csv';
  if (ext === '.tsv') return 'text/tab-separated-values';
  if (ext === '.json') return 'application/json';
  if (ext === '.html' || ext === '.htm') return 'text/html';
  if (ext === '.md') return 'text/markdown';
  if (ext === '.xml') return 'application/xml';
  if (ext === '.pdf') return 'application/pdf';
  return 'text/plain';
}

function isBinaryOfficeReport(fileName: string, mimeType: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.xlsx' || ext === '.xls' || ext === '.docx' || ext === '.doc') {
    return true;
  }
  return (
    mimeType.includes('spreadsheetml') ||
    mimeType.includes('ms-excel') ||
    mimeType.includes('wordprocessingml') ||
    mimeType === 'application/msword'
  );
}

function inferCategoryFromName(name: string): ReportCategory {
  const lower = name.toLowerCase();
  if (/communication|comm[_\s-]*log|handover|office[_\s-]*comm|staff[_\s-]*log/.test(lower)) {
    return 'Staff Communication';
  }
  if (/maint|maintenance|repair|work.?order|asset.?log|housekeep|clean|inspect|task/.test(lower)) {
    return 'Maintenance & Tasks';
  }
  if (/survey|feedback|review.?result|nps|satisfaction/.test(lower)) {
    return 'Guest Surveys';
  }
  if (/stay(?:ing)?[_\s-]*list|in.?house|guest[_\s-]*list|resident|booking.?list/.test(lower)) {
    return 'In-House Guests';
  }
  if (/arrival|departure|check.?in|check.?out|movement|stay/.test(lower)) {
    return 'Arrivals & Departures';
  }
  if (/occupan|revpar|revenue|yield|tariff|availability|forecast/.test(lower)) {
    return 'Occupancy & Revenue';
  }
  if (/eod|end.?of.?day|trial|banking|payment|invoice|ledger|financial|takings|gst|audit/.test(lower)) {
    return 'Financial / EOD';
  }
  return 'General Report';
}

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Extracts an explicit calendar date embedded in a report filename (e.g.
 * "Daily_Audit_2026-11-23.pdf", "Occupancy_23-11-2026.csv", "Arrivals_23Nov2026.pdf").
 */
export function extractDateFromReportFileName(fileName: string): string | null {
  const stem = path.basename(fileName, path.extname(fileName));

  // YYYY-MM-DD or YYYY_MM_DD or YYYY.MM.DD
  const ymd = stem.match(/(?:^|[^0-9])(20\d{2})[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?:$|[^0-9])/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }

  // DD-MM-YYYY or DD_MM_YYYY or DD.MM.YYYY
  const dmy = stem.match(/(?:^|[^0-9])(0?[1-9]|[12]\d|3[01])[-_. ](0?[1-9]|1[0-2])[-_. ](20\d{2})(?:$|[^0-9])/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  // DDMonYYYY or DD_Mon_YYYY (e.g., 23Nov2026, 23_Nov_2026)
  const dMonY = stem.match(
    /(?:^|[^a-z0-9])(0?[1-9]|[12]\d|3[01])[-_. ]*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)[-_. ]*(20\d{2})(?:$|[^0-9])/i
  );
  if (dMonY) {
    const m = MONTH_NAME_MAP[dMonY[2].toLowerCase()];
    if (m) return `${dMonY[3]}-${m}-${dMonY[1].padStart(2, '0')}`;
  }

  return null;
}

/**
 * Extracts an embedded NewBook report header date (e.g. "For 26 Nov 2026" or "Printed 26 Nov 2026")
 * from extracted PDF text when the filename itself (such as "Stay list.pdf") carries no date.
 */
function extractEmbeddedDateFromPdfText(rawText?: string | null): string | null {
  if (!rawText) return null;
  const head = rawText.slice(0, 1800);

  const forMatch = head.match(/\bFor\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i);
  if (forMatch) {
    const m = MONTH_NAME_MAP[forMatch[2].toLowerCase()];
    if (m) return `${forMatch[3]}-${m}-${forMatch[1].padStart(2, '0')}`;
  }

  const printedMatch = head.match(/\bPrinted\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i);
  if (printedMatch) {
    const m = MONTH_NAME_MAP[printedMatch[2].toLowerCase()];
    if (m) return `${printedMatch[3]}-${m}-${printedMatch[1].padStart(2, '0')}`;
  }

  const otherHeaderMatch = head.match(
    /\b(?:As\s+at|Date:?|Between)\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i
  );
  if (otherHeaderMatch) {
    const m = MONTH_NAME_MAP[otherHeaderMatch[2].toLowerCase()];
    if (m) return `${otherHeaderMatch[3]}-${m}-${otherHeaderMatch[1].padStart(2, '0')}`;
  }

  return null;
}

/**
 * Extracts duplicate-download or revision counters such as "(1)", "__1_", "_(2)",
 * "- Copy (2)", or "_v3" so newer re-downloads rank above earlier copies when
 * dates/timestamps tie.
 */
export function extractCopyRevisionNumber(fileName: string): number {
  const stem = path.basename(fileName, path.extname(fileName));
  const patterns = [
    /\(\s*(\d{1,3})\s*\)\s*$/,
    /__(\d{1,3})_\s*$/,
    /[_\s-]+copy[_\s-]*(\d{1,3})?\s*$/i,
    /[_\s-]+v(\d{1,3})(?:\.\d+)?\s*$/i,
    /_(\d{1,2})\s*$/,
  ];

  for (const re of patterns) {
    const match = stem.match(re);
    if (match) {
      if (match[1]) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      } else {
        return 1; // e.g., "- Copy"
      }
    }
  }
  return 0;
}

/**
 * Normalizes a report filename/title into a canonical series key so daily editions
 * of the same report (e.g. "Daily_Audit_Report.pdf", "Daily_Audit_Report__1_.pdf",
 * "Daily Audit Report 2026-11-23.pdf", "Daily_Audit_Report_22-11-2026.pdf")
 * collapse into a single series ("daily audit report").
 */
export function normalizeReportSeriesKey(fileName: string, title?: string): string {
  const raw = path.basename(fileName || title || 'report', path.extname(fileName || ''));
  let normalized = raw.toLowerCase();

  // Remove embedded dates and timestamps
  normalized = normalized
    .replace(/(?:^|[^0-9])20\d{2}[-_. ]?(?:0[1-9]|1[0-2])[-_. ]?(?:0[1-9]|[12]\d|3[01])(?=$|[^0-9])/g, ' ')
    .replace(/(?:^|[^0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ](?:0?[1-9]|1[0-2])[-_. ]20\d{2}(?=$|[^0-9])/g, ' ')
    .replace(/(?:^|[^0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ](?:0?[1-9]|1[0-2])[-_. ]\d{2}(?=$|[^0-9])/g, ' ')
    .replace(
      /(?:^|[^a-z0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)[-_. ]*20\d{2}(?=$|[^0-9])/gi,
      ' '
    )
    .replace(/(?:^|[^0-9])(?:[01]\d|2[0-3])[-_.:]?[0-5]\d(?:[-_.:]?[0-5]\d)?(?=$|[^0-9])/g, ' ');

  // Remove browser duplicate counters & copy/version suffixes
  normalized = normalized
    .replace(/\(\s*\d{1,3}\s*\)\s*$/g, ' ')
    .replace(/__\d{1,3}_\s*$/g, ' ')
    .replace(/[_\s-]+copy(?:[_\s-]*\d{1,3})?\s*$/gi, ' ')
    .replace(/[_\s-]+v\d{1,3}(?:\.\d+)?\s*$/gi, ' ')
    .replace(/[_\s-]+\d{1,2}\s*$/g, ' ');

  normalized = normalized
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (normalized.length > 0) {
    if (/^(?:(?:bscp|newbook)\s+)?bookings\s+stay(?:ing)?\s+list$/.test(normalized)) {
      return 'bookings staying list';
    }
    if (/^(?:(?:bscp|newbook)\s+)?stay(?:ing)?\s+list$/.test(normalized)) {
      return 'staying list';
    }
    return normalized;
  }

  return (title ?? fileName ?? 'report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() || 'report';
}

function getEffectiveTimestampMs(rec: Pick<StoredReportRecord, 'sourceTimestamp' | 'updatedAt' | 'uploadedAt'>): number {
  const candidates = [rec.sourceTimestamp, rec.updatedAt, rec.uploadedAt];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      const parsed = Date.parse(c);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

/**
 * Comparator sorting reports strictly NEWEST first:
 *  1. reportDate descending (YYYY-MM-DD)
 *  2. sourceTimestamp / updatedAt descending (exact ms)
 *  3. browser copy/revision suffix descending (e.g. (2) > (1) > base)
 *  4. updatedAt string descending
 */
function compareReportRecencyDesc(a: StoredReportRecord, b: StoredReportRecord): number {
  const dateDiff = b.reportDate.localeCompare(a.reportDate);
  if (dateDiff !== 0) return dateDiff;

  const tsDiff = getEffectiveTimestampMs(b) - getEffectiveTimestampMs(a);
  if (tsDiff !== 0) return tsDiff;

  const revDiff = extractCopyRevisionNumber(b.fileName) - extractCopyRevisionNumber(a.fileName);
  if (revDiff !== 0) return revDiff;

  return b.updatedAt.localeCompare(a.updatedAt);
}

interface ReportVersionStatus {
  seriesKey: string;
  isLatestVersion: boolean;
  supersededByFileName?: string;
}

function computePropertyVersionMap(records: StoredReportRecord[]): Map<string, ReportVersionStatus> {
  const statusMap = new Map<string, ReportVersionStatus>();
  const aiEnabledBySeries = new Map<string, StoredReportRecord[]>();
  const allBySeries = new Map<string, StoredReportRecord[]>();

  for (const rec of records) {
    const key = normalizeReportSeriesKey(rec.fileName, rec.title);
    const allList = allBySeries.get(key) ?? [];
    allList.push(rec);
    allBySeries.set(key, allList);

    if (rec.aiEnabled) {
      const aiList = aiEnabledBySeries.get(key) ?? [];
      aiList.push(rec);
      aiEnabledBySeries.set(key, aiList);
    }
  }

  for (const [seriesKey, list] of allBySeries.entries()) {
    const aiList = aiEnabledBySeries.get(seriesKey) ?? [];
    const sortedActive = [...(aiList.length > 0 ? aiList : list)].sort(compareReportRecencyDesc);
    const newest = sortedActive[0];

    for (const rec of list) {
      if (newest && rec.id === newest.id) {
        statusMap.set(rec.id, {
          seriesKey,
          isLatestVersion: true,
        });
      } else {
        statusMap.set(rec.id, {
          seriesKey,
          isLatestVersion: false,
          supersededByFileName: newest?.fileName,
        });
      }
    }
  }

  return statusMap;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTablePreview(
  rawText: string,
  ext: string
): { headers: string[]; rows: string[][]; rowCount: number } | null {
  if (ext !== '.csv' && ext !== '.tsv') return null;
  const delimiter = ext === '.tsv' ? '\t' : ',';
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return null;

  const headers = parseDelimitedLine(lines[0], delimiter).slice(0, 24);
  const dataLines = lines.slice(1);
  const rows = dataLines.slice(0, 80).map((line) => parseDelimitedLine(line, delimiter).slice(0, 24));

  return {
    headers,
    rows,
    rowCount: dataLines.length,
  };
}

function resolveTextCachePath(record: StoredReportRecord): string {
  const propDir = ensurePropertyDir(record.propertyId);
  const cacheDir = path.resolve(propDir, '.text-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const safeId = record.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.resolve(cacheDir, `${safeId}.txt`);
}

function writePdfTextCache(record: StoredReportRecord, text: string): void {
  try {
    const cachePath = resolveTextCachePath(record);
    const tmp = `${cachePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, text.slice(0, MAX_EXTRACTED_TEXT_CHARS), 'utf-8');
    fs.renameSync(tmp, cachePath);
  } catch {
    // Non-fatal cache write failure
  }
}

const pendingLegacyCacheRefresh = new Set<string>();

function isLegacyTruncatedTextCache(text: string | null): boolean {
  return (
    typeof text === 'string' &&
    text.length >= LEGACY_TRUNCATED_TEXT_MIN &&
    text.length <= LEGACY_TRUNCATED_TEXT_MAX
  );
}

function readPdfTextCache(record: StoredReportRecord): string | null {
  try {
    const cachePath = resolveTextCachePath(record);
    if (!fs.existsSync(cachePath)) return null;
    const text = fs.readFileSync(cachePath, 'utf-8');
    if (isLegacyTruncatedTextCache(text) && !pendingLegacyCacheRefresh.has(record.propertyId)) {
      pendingLegacyCacheRefresh.add(record.propertyId);
      queueMicrotask(() => {
        void scanPropertyReportDirectoryAsync(record.propertyId).finally(() => {
          pendingLegacyCacheRefresh.delete(record.propertyId);
        });
      });
    }
    return text;
  } catch {
    return null;
  }
}

function deletePdfTextCache(record: StoredReportRecord): void {
  try {
    const cachePath = resolveTextCachePath(record);
    if (fs.existsSync(cachePath)) {
      fs.unlinkSync(cachePath);
    }
  } catch {
    // ignore cleanup failure
  }
}

function parseMarkdownPipeTablePreview(
  mdText: string
): { headers: string[]; rows: string[][]; rowCount: number } | null {
  const lines = mdText.split(/\r?\n/);
  const pipeLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      pipeLines.push(trimmed);
    } else if (pipeLines.length >= 2) {
      break;
    } else {
      pipeLines.length = 0;
    }
  }
  if (pipeLines.length < 2) return null;

  const splitRow = (row: string) =>
    row
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());

  const headers = splitRow(pipeLines[0]).slice(0, 24);
  const sepCheck = pipeLines[1].replace(/[|\s:-]/g, '');
  const dataLines = sepCheck.length === 0 ? pipeLines.slice(2) : pipeLines.slice(1);
  const rows = dataLines.slice(0, 80).map((l) => splitRow(l).slice(0, 24));
  return {
    headers,
    rows,
    rowCount: dataLines.length,
  };
}

function extractReadableTextSyncFromBuffer(
  bytes: Buffer,
  fileName: string,
  mimeType: string,
  cachedExtractedText?: string | null
): { text: string; previewHeaders?: string[]; previewRows?: string[][]; rowCount?: number } {
  const ext = path.extname(fileName).toLowerCase();

  if (isPdfBufferOrName(fileName, mimeType, bytes)) {
    if (cachedExtractedText && cachedExtractedText.trim().length > 0) {
      return { text: cachedExtractedText.slice(0, MAX_EXTRACTED_TEXT_CHARS) };
    }
    return {
      text: `PDF report "${fileName}" saved in directory (${Math.max(1, Math.round(bytes.length / 1024))} KB). Click Rescan or open the report to extract text, or view pages directly in the PDF Viewer.`,
    };
  }

  if (isBinaryOfficeReport(fileName, mimeType)) {
    if (cachedExtractedText && cachedExtractedText.trim().length > 0) {
      const mdPreview = parseMarkdownPipeTablePreview(cachedExtractedText);
      return {
        text: cachedExtractedText.slice(0, MAX_EXTRACTED_TEXT_CHARS),
        previewHeaders: mdPreview?.headers,
        previewRows: mdPreview?.rows,
        rowCount: mdPreview?.rowCount,
      };
    }
    return {
      text: `Workbook/document "${fileName}" saved in directory (${Math.max(1, Math.round(bytes.length / 1024))} KB). Click Rescan or open the file to extract worksheet rows.`,
    };
  }

  let decoded = bytes.toString('utf-8');
  if (ext === '.html' || ext === '.htm' || mimeType.includes('html')) {
    decoded = decoded
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(tr|p|div|li|h[1-6]|br)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, ' | ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const table = parseTablePreview(decoded, ext);
  return {
    text: decoded.slice(0, MAX_EXTRACTED_TEXT_CHARS),
    previewHeaders: table?.headers,
    previewRows: table?.rows,
    rowCount: table?.rowCount,
  };
}

let reportIndex: StoredReportRecord[] = loadIndex();

function loadIndex(): StoredReportRecord[] {
  try {
    fs.mkdirSync(REPORTS_ROOT_DIR, { recursive: true });
    if (!fs.existsSync(REPORTS_INDEX_FILE)) return [];
    const raw = fs.readFileSync(REPORTS_INDEX_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedReportIndex>;
    if (!Array.isArray(parsed.reports)) return [];
    return parsed.reports.filter(
      (r): r is StoredReportRecord =>
        Boolean(r && typeof r.id === 'string' && typeof r.propertyId === 'string' && typeof r.storedFileName === 'string')
    );
  } catch {
    return [];
  }
}

function persistIndex(): void {
  try {
    fs.mkdirSync(REPORTS_ROOT_DIR, { recursive: true });
    const payload: PersistedReportIndex = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      reports: reportIndex,
    };
    const tmpFile = `${REPORTS_INDEX_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmpFile, REPORTS_INDEX_FILE);
  } catch (err) {
    console.error('[ReportDirectoryStore] Failed to persist index:', err instanceof Error ? err.message : err);
  }
}

function resolveReportFilePath(record: StoredReportRecord): string {
  const propDir = ensurePropertyDir(record.propertyId);
  const resolved = path.resolve(propDir, path.basename(record.storedFileName));
  if (!resolved.startsWith(propDir + path.sep)) {
    throw new ReportNotFoundError();
  }
  return resolved;
}

/**
 * Scans data/pms-reports/<propertyId>/ on disk so files dropped directly into the
 * server directory are automatically discovered and indexed.
 */
export function scanPropertyReportDirectory(propertyId: PropertyId): number {
  const propDir = ensurePropertyDir(propertyId);
  let discovered = 0;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(propDir, { withFileTypes: true });
  } catch {
    return 0;
  }

  const knownStoredNames = new Set(
    reportIndex
      .filter((r) => r.propertyId === propertyId)
      .map((r) => r.storedFileName)
  );

  // Prune records whose underlying file was removed externally
  const existingDiskNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
  const beforeLen = reportIndex.length;
  reportIndex = reportIndex.filter(
    (r) => r.propertyId !== propertyId || existingDiskNames.has(r.storedFileName)
  );
  let mutated = reportIndex.length !== beforeLen;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;
    if (knownStoredNames.has(entry.name)) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) continue;

    const fullPath = path.join(propDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.size > MAX_REPORT_FILE_BYTES) continue;
      const bytes = fs.readFileSync(fullPath);
      const mimeType = inferMimeType(entry.name);
      const extracted = extractReadableTextSyncFromBuffer(bytes, entry.name, mimeType);
      const nowIso = stat.mtime.toISOString();

      const extractedFileDate = extractDateFromReportFileName(entry.name);
      const rec: StoredReportRecord = {
        id: `RPT-${propertyId}-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        propertyId,
        storedFileName: entry.name,
        fileName: entry.name,
        title: entry.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || entry.name,
        category: inferCategoryFromName(entry.name),
        sourceSystem: 'NewBook',
        reportDate: extractedFileDate ?? nowIso.slice(0, 10),
        mimeType,
        sizeBytes: stat.size,
        rowCount: extracted.rowCount,
        aiEnabled: true,
        uploadedBy: 'Directory Scan',
        uploadedAt: nowIso,
        updatedAt: nowIso,
        sourceTimestamp: nowIso,
      };
      reportIndex.unshift(rec);
      discovered++;
      mutated = true;
    } catch {
      // Skip unreadable files gracefully
    }
  }

  if (mutated) {
    persistIndex();
  }
  return discovered;
}

/**
 * Async directory scan that also runs full pdfjs-dist text extraction on any PDF
 * reports in the property directory that do not yet have a cached text extraction.
 */
export async function scanPropertyReportDirectoryAsync(propertyId: PropertyId): Promise<number> {
  const discovered = scanPropertyReportDirectory(propertyId);
  let mutated = false;

  for (const rec of reportIndex) {
    if (rec.propertyId !== propertyId) continue;
    const isPdf = isPdfBufferOrName(rec.fileName, rec.mimeType);
    const isOffice = isBinaryOfficeReport(rec.fileName, rec.mimeType);
    if (!isPdf && !isOffice) continue;
    const cached = readPdfTextCache(rec);
    const cacheNeedsRefresh = !cached || isLegacyTruncatedTextCache(cached);
    if (!cacheNeedsRefresh && (!isPdf || rec.pageCount !== undefined)) continue;

    try {
      const filePath = resolveReportFilePath(rec);
      if (!fs.existsSync(filePath)) continue;
      const bytes = fs.readFileSync(filePath);
      if (isPdf) {
        const pdfResult = await extractPdfText(bytes, rec.fileName);
        writePdfTextCache(rec, pdfResult.text);
        if (pdfResult.pageCount > 0 && rec.pageCount !== pdfResult.pageCount) {
          rec.pageCount = pdfResult.pageCount;
          mutated = true;
        }
        if (!extractDateFromReportFileName(rec.fileName)) {
          const embeddedDate = extractEmbeddedDateFromPdfText(pdfResult.text);
          if (embeddedDate && embeddedDate !== rec.reportDate) {
            rec.reportDate = embeddedDate;
            mutated = true;
          }
        }
      } else if (isOffice) {
        const officeResult = await extractUploadedFileContent({
          bytes,
          fileName: rec.fileName,
          declaredMimeType: rec.mimeType,
          enableVisionOcr: false,
        });
        writePdfTextCache(rec, officeResult.extractedText);
        if (officeResult.rowCount !== undefined && rec.rowCount !== officeResult.rowCount) {
          rec.rowCount = officeResult.rowCount;
          mutated = true;
        }
      }
    } catch {
      // Skip unreadable file gracefully
    }
  }

  if (mutated) {
    persistIndex();
  }
  return discovered;
}

function hydrateReport(
  record: StoredReportRecord,
  includeContent: boolean,
  versionStatus?: ReportVersionStatus
): SavedReportFile {
  const base: SavedReportFile = {
    id: record.id,
    propertyId: record.propertyId,
    fileName: record.fileName,
    title: record.title,
    category: record.category,
    sourceSystem: record.sourceSystem,
    reportDate: record.reportDate,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    rowCount: record.rowCount,
    pageCount: record.pageCount,
    aiEnabled: record.aiEnabled,
    uploadedBy: record.uploadedBy,
    uploadedAt: record.uploadedAt,
    updatedAt: record.updatedAt,
    sourceTimestamp: record.sourceTimestamp,
    reportSeriesKey: versionStatus?.seriesKey ?? normalizeReportSeriesKey(record.fileName, record.title),
    isLatestVersion: versionStatus ? versionStatus.isLatestVersion : true,
    supersededByFileName: versionStatus?.supersededByFileName,
    notes: record.notes,
  };

  if (!includeContent) {
    return base;
  }

  try {
    const filePath = resolveReportFilePath(record);
    const bytes = fs.readFileSync(filePath);
    const needsCachedText =
      isPdfBufferOrName(record.fileName, record.mimeType, bytes) ||
      isBinaryOfficeReport(record.fileName, record.mimeType);
    const cachedText = needsCachedText ? readPdfTextCache(record) : null;
    const extracted = extractReadableTextSyncFromBuffer(
      bytes,
      record.fileName,
      record.mimeType,
      cachedText
    );
    return {
      ...base,
      rowCount: extracted.rowCount ?? base.rowCount,
      contentText: extracted.text,
      previewHeaders: extracted.previewHeaders,
      previewRows: extracted.previewRows,
    };
  } catch {
    return {
      ...base,
      contentText: 'Unable to read report file from directory.',
    };
  }
}

export function canManageReports(ctx: ResolvedSecurityContext): boolean {
  if (!ctx.authorized || !ctx.propertyAccessGranted) return false;
  return (
    hasCapability(ctx, 'reports.view') &&
    (hasCapability(ctx, 'knowledge.manage') || hasCapability(ctx, 'settings.view'))
  );
}

export function listPermittedReports(
  ctx: ResolvedSecurityContext,
  filters: { q?: string; category?: string } = {}
): { reports: SavedReportFile[]; summary: ReportDirectorySummary } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    throw new ReportForbiddenError(
      'Access denied: reports.view capability and property assignment are required.'
    );
  }

  const propertyId = ctx.property.id;
  scanPropertyReportDirectory(propertyId);

  const allForProp = reportIndex
    .filter((r) => r.propertyId === propertyId)
    .sort(compareReportRecencyDesc);
  const versionMap = computePropertyVersionMap(allForProp);
  const q = (filters.q ?? '').trim().toLowerCase();
  const cat = (filters.category ?? '').trim();

  const filtered = allForProp.filter((r) => {
    if (cat && cat !== 'All' && r.category !== cat) return false;
    if (q) {
      const hay = `${r.id} ${r.title} ${r.fileName} ${r.category} ${r.reportDate} ${r.notes ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const latestActiveCount = allForProp.filter(
    (r) => r.aiEnabled && versionMap.get(r.id)?.isLatestVersion
  ).length;
  const supersededCount = allForProp.filter(
    (r) => r.aiEnabled && versionMap.get(r.id)?.isLatestVersion === false
  ).length;

  const summary: ReportDirectorySummary = {
    directoryLabel: `data/pms-reports/${propertyId}`,
    totalFiles: allForProp.length,
    aiEnabledCount: allForProp.filter((r) => r.aiEnabled).length,
    latestActiveCount,
    supersededCount,
    totalSizeBytes: allForProp.reduce((sum, r) => sum + (r.sizeBytes || 0), 0),
  };

  return {
    reports: filtered.map((r) => hydrateReport(r, false, versionMap.get(r.id))),
    summary,
  };
}

export async function listPermittedReportsAsync(
  ctx: ResolvedSecurityContext,
  filters: { q?: string; category?: string } = {}
): Promise<{ reports: SavedReportFile[]; summary: ReportDirectorySummary }> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    throw new ReportForbiddenError(
      'Access denied: reports.view capability and property assignment are required.'
    );
  }
  await scanPropertyReportDirectoryAsync(ctx.property.id);
  return listPermittedReports(ctx, filters);
}

export function getPermittedReportById(
  ctx: ResolvedSecurityContext,
  reportId: string
): SavedReportFile | null {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    return null;
  }

  const record = reportIndex.find((r) => r.id === reportId);
  if (!record || record.propertyId !== ctx.property.id) {
    return null;
  }
  const versionMap = computePropertyVersionMap(
    reportIndex.filter((r) => r.propertyId === ctx.property!.id)
  );
  return hydrateReport(record, true, versionMap.get(record.id));
}

export async function getPermittedReportByIdAsync(
  ctx: ResolvedSecurityContext,
  reportId: string
): Promise<SavedReportFile | null> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    return null;
  }

  const record = reportIndex.find((r) => r.id === reportId);
  if (!record || record.propertyId !== ctx.property.id) {
    return null;
  }

  const isPdf = isPdfBufferOrName(record.fileName, record.mimeType);
  const isOffice = isBinaryOfficeReport(record.fileName, record.mimeType);
  const cachedForRead = isPdf || isOffice ? readPdfTextCache(record) : null;
  if ((isPdf || isOffice) && (!cachedForRead || isLegacyTruncatedTextCache(cachedForRead))) {
    try {
      const filePath = resolveReportFilePath(record);
      if (fs.existsSync(filePath)) {
        const bytes = fs.readFileSync(filePath);
        if (isPdf) {
          const pdfResult = await extractPdfText(bytes, record.fileName);
          writePdfTextCache(record, pdfResult.text);
          if (pdfResult.pageCount > 0 && record.pageCount !== pdfResult.pageCount) {
            record.pageCount = pdfResult.pageCount;
            persistIndex();
          }
        } else {
          const officeResult = await extractUploadedFileContent({
            bytes,
            fileName: record.fileName,
            declaredMimeType: record.mimeType,
            enableVisionOcr: false,
          });
          writePdfTextCache(record, officeResult.extractedText);
          if (officeResult.rowCount !== undefined && record.rowCount !== officeResult.rowCount) {
            record.rowCount = officeResult.rowCount;
            persistIndex();
          }
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  const versionMap = computePropertyVersionMap(
    reportIndex.filter((r) => r.propertyId === ctx.property!.id)
  );
  return hydrateReport(record, true, versionMap.get(record.id));
}

export function getRawReportBytesForProperty(
  propertyId: PropertyId,
  reportId: string
): { fileName: string; mimeType: string; bytes: Buffer } | null {
  const record = reportIndex.find((r) => r.id === reportId && r.propertyId === propertyId);
  if (!record) return null;
  try {
    const filePath = resolveReportFilePath(record);
    if (!fs.existsSync(filePath)) return null;
    return {
      fileName: record.fileName,
      mimeType: record.mimeType,
      bytes: fs.readFileSync(filePath),
    };
  } catch {
    return null;
  }
}

export function getPermittedReportDownload(
  ctx: ResolvedSecurityContext,
  reportId: string
): { fileName: string; mimeType: string; bytes: Buffer } | null {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    return null;
  }

  const record = reportIndex.find((r) => r.id === reportId);
  if (!record || record.propertyId !== ctx.property.id) {
    return null;
  }

  const filePath = resolveReportFilePath(record);
  if (!fs.existsSync(filePath)) return null;

  return {
    fileName: record.fileName,
    mimeType: record.mimeType,
    bytes: fs.readFileSync(filePath),
  };
}

export interface UploadReportInput {
  fileName: string;
  title?: string;
  category?: ReportCategory;
  reportDate?: string;
  sourceTimestamp?: string;
  notes?: string;
  mimeType?: string;
  fileBase64?: string;
  contentText?: string;
  aiEnabled?: boolean;
  sourceSystem?: 'NewBook' | 'Manual Upload';
}

export async function saveReportToDirectory(
  ctx: ResolvedSecurityContext,
  input: UploadReportInput
): Promise<SavedReportFile> {
  if (!canManageReports(ctx) || !ctx.property) {
    throw new ReportForbiddenError(
      'Permission denied: manager/admin permissions (reports.view + knowledge.manage) are required to save reports.'
    );
  }

  const propertyId = ctx.property.id;
  const propDir = ensurePropertyDir(propertyId);

  const safeName = sanitizeFileName(input.fileName);
  let displayFileName = cleanDisplayFileName(input.fileName);
  let mimeType = inferMimeType(safeName, input.mimeType);

  let bytes: Buffer;
  if (typeof input.fileBase64 === 'string' && input.fileBase64.trim().length > 0) {
    bytes = Buffer.from(input.fileBase64, 'base64');
  } else if (typeof input.contentText === 'string' && input.contentText.trim().length > 0) {
    bytes = Buffer.from(input.contentText, 'utf-8');
  } else {
    throw new Error('Report file content is empty.');
  }

  if (bytes.length === 0) {
    throw new Error('Report file content is empty.');
  }
  if (bytes.length > MAX_REPORT_FILE_BYTES) {
    throw new Error('Report file exceeds the 10 MB maximum size limit.');
  }

  const isPdf = isPdfBufferOrName(safeName, mimeType, bytes);
  const isOffice = !isPdf && isBinaryOfficeReport(safeName, mimeType);
  if (isPdf) {
    mimeType = 'application/pdf';
    if (!/\.pdf$/i.test(displayFileName)) {
      displayFileName = `${displayFileName.replace(/\.[^.]+$/, '')}.pdf`;
    }
  }

  const effectiveDiskName =
    isPdf && !/\.pdf$/i.test(safeName) ? `${safeName.replace(/\.[^.]+$/, '')}.pdf` : safeName;

  let extractedCacheText: string | null = null;
  let pageCount: number | undefined;
  let rowCount: number | undefined;

  if (isPdf) {
    const pdfResult = await extractPdfText(bytes, displayFileName);
    extractedCacheText = pdfResult.text;
    pageCount = pdfResult.pageCount > 0 ? pdfResult.pageCount : undefined;
  } else if (isOffice) {
    const officeResult = await extractUploadedFileContent({
      bytes,
      fileName: displayFileName,
      declaredMimeType: mimeType,
      enableVisionOcr: false,
    });
    extractedCacheText = officeResult.extractedText;
    mimeType = officeResult.mimeType;
    rowCount = officeResult.rowCount;
  } else {
    const extracted = extractReadableTextSyncFromBuffer(bytes, displayFileName, mimeType);
    rowCount = extracted.rowCount;
  }

  const nowIso = new Date().toISOString();
  const validSourceTimestamp =
    typeof input.sourceTimestamp === 'string' && Number.isFinite(Date.parse(input.sourceTimestamp))
      ? new Date(input.sourceTimestamp).toISOString()
      : nowIso;

  const fileNameDate = extractDateFromReportFileName(displayFileName);
  const embeddedPdfDate = !fileNameDate && isPdf ? extractEmbeddedDateFromPdfText(extractedCacheText) : null;
  const reportDate =
    fileNameDate ??
    embeddedPdfDate ??
    (typeof input.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.reportDate.trim())
      ? input.reportDate.trim()
      : validSourceTimestamp.slice(0, 10));

  // Overwrite matching filename within the same property ONLY if incoming version is at least as recent
  const existingIdx = reportIndex.findIndex(
    (r) =>
      r.propertyId === propertyId &&
      (r.storedFileName.toLowerCase() === effectiveDiskName.toLowerCase() ||
        r.fileName.toLowerCase() === displayFileName.toLowerCase() ||
        sanitizeFileName(r.fileName).toLowerCase() === effectiveDiskName.toLowerCase())
  );

  if (existingIdx >= 0) {
    const existing = reportIndex[existingIdx];
    const incomingDateCmp = reportDate.localeCompare(existing.reportDate);
    const existingTs = getEffectiveTimestampMs(existing);
    const incomingTs = Date.parse(validSourceTimestamp);
    const isStrictlyOlder =
      incomingDateCmp < 0 ||
      (incomingDateCmp === 0 &&
        Number.isFinite(incomingTs) &&
        existingTs > 0 &&
        incomingTs + 1000 < existingTs);

    if (isStrictlyOlder) {
      const propRecords = reportIndex.filter((r) => r.propertyId === propertyId);
      const versionMap = computePropertyVersionMap(propRecords);
      return hydrateReport(existing, true, versionMap.get(existing.id));
    }
  }

  const storedFileName = existingIdx >= 0 ? reportIndex[existingIdx].storedFileName : effectiveDiskName;
  const targetPath = path.resolve(propDir, storedFileName);
  if (!targetPath.startsWith(propDir + path.sep)) {
    throw new Error('Invalid report destination path.');
  }

  // Atomic file write
  const tmpFile = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, bytes);
  fs.renameSync(tmpFile, targetPath);

  const inferredCategory = inferCategoryFromName(displayFileName);
  const category: ReportCategory =
    input.category &&
    VALID_CATEGORIES.has(input.category) &&
    !(input.category === 'General Report' && inferredCategory !== 'General Report')
      ? input.category
      : inferredCategory;

  const title =
    input.title?.trim().slice(0, 180) ||
    displayFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
    displayFileName;

  let savedRec: StoredReportRecord;
  if (existingIdx >= 0) {
    const prev = reportIndex[existingIdx];
    savedRec = {
      ...prev,
      fileName: displayFileName,
      title,
      category,
      reportDate,
      mimeType,
      sizeBytes: bytes.length,
      rowCount,
      pageCount,
      aiEnabled: typeof input.aiEnabled === 'boolean' ? input.aiEnabled : prev.aiEnabled,
      notes: input.notes !== undefined ? input.notes.trim().slice(0, 500) : prev.notes,
      sourceTimestamp: validSourceTimestamp,
      updatedAt: nowIso,
    };
    reportIndex[existingIdx] = savedRec;
  } else {
    savedRec = {
      id: `RPT-${propertyId}-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      propertyId,
      storedFileName,
      fileName: displayFileName,
      title,
      category,
      sourceSystem: input.sourceSystem === 'Manual Upload' ? 'Manual Upload' : 'NewBook',
      reportDate,
      mimeType,
      sizeBytes: bytes.length,
      rowCount,
      pageCount,
      aiEnabled: input.aiEnabled !== false,
      uploadedBy: ctx.identity.name,
      uploadedAt: nowIso,
      updatedAt: nowIso,
      sourceTimestamp: validSourceTimestamp,
      notes: input.notes?.trim().slice(0, 500),
    };
    reportIndex.unshift(savedRec);
  }

  if ((isPdf || isOffice) && extractedCacheText !== null) {
    writePdfTextCache(savedRec, extractedCacheText);
  }

  persistIndex();

  recordAuditEvent({
    action: 'report.upload',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: savedRec.id,
    targetTitle: savedRec.title,
    detail: `Saved report "${savedRec.fileName}" (${savedRec.category}, date ${savedRec.reportDate}, ${Math.max(1, Math.round(bytes.length / 1024))} KB${
      pageCount ? `, ${pageCount} page${pageCount === 1 ? '' : 's'}` : ''
    }) to Reports Directory.`,
  });

  const propRecords = reportIndex.filter((r) => r.propertyId === propertyId);
  const versionMap = computePropertyVersionMap(propRecords);
  return hydrateReport(savedRec, true, versionMap.get(savedRec.id));
}

export function updateReportMetadata(
  ctx: ResolvedSecurityContext,
  reportId: string,
  updates: {
    title?: string;
    category?: ReportCategory;
    reportDate?: string;
    notes?: string;
    aiEnabled?: boolean;
  }
): SavedReportFile {
  if (!canManageReports(ctx) || !ctx.property) {
    throw new ReportForbiddenError(
      'Permission denied: manager/admin permissions are required to update report settings.'
    );
  }

  const idx = reportIndex.findIndex((r) => r.id === reportId);
  if (idx === -1 || reportIndex[idx].propertyId !== ctx.property.id) {
    throw new ReportNotFoundError();
  }

  const prev = reportIndex[idx];
  const next: StoredReportRecord = {
    ...prev,
    title: updates.title?.trim().slice(0, 180) || prev.title,
    category:
      updates.category && VALID_CATEGORIES.has(updates.category)
        ? updates.category
        : prev.category,
    reportDate:
      updates.reportDate && /^\d{4}-\d{2}-\d{2}$/.test(updates.reportDate.trim())
        ? updates.reportDate.trim()
        : prev.reportDate,
    notes: updates.notes !== undefined ? updates.notes.trim().slice(0, 500) : prev.notes,
    aiEnabled: typeof updates.aiEnabled === 'boolean' ? updates.aiEnabled : prev.aiEnabled,
    updatedAt: new Date().toISOString(),
  };

  reportIndex[idx] = next;
  persistIndex();

  if (typeof updates.aiEnabled === 'boolean' && updates.aiEnabled !== prev.aiEnabled) {
    recordAuditEvent({
      action: 'report.toggle_ai',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId: ctx.property.id,
      targetId: next.id,
      targetTitle: next.title,
      detail: `Set AI grounding access for report "${next.fileName}" to ${next.aiEnabled ? 'Enabled' : 'Disabled'}.`,
    });
  }

  return hydrateReport(next, true);
}

export function deleteReportFromDirectory(
  ctx: ResolvedSecurityContext,
  reportId: string
): { deletedId: string } {
  if (!canManageReports(ctx) || !ctx.property) {
    throw new ReportForbiddenError(
      'Permission denied: manager/admin permissions are required to delete reports.'
    );
  }

  const idx = reportIndex.findIndex((r) => r.id === reportId);
  if (idx === -1 || reportIndex[idx].propertyId !== ctx.property.id) {
    throw new ReportNotFoundError();
  }

  const target = reportIndex[idx];
  try {
    const filePath = resolveReportFilePath(target);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Proceed with index cleanup if file already removed
  }
  deletePdfTextCache(target);

  reportIndex.splice(idx, 1);
  persistIndex();

  recordAuditEvent({
    action: 'report.delete',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property.id,
    targetId: target.id,
    targetTitle: target.title,
    detail: `Deleted report "${target.fileName}" from Reports Directory.`,
  });

  return { deletedId: target.id };
}

export function countActiveReportsForProperty(propertyId: PropertyId): number {
  scanPropertyReportDirectory(propertyId);
  const allForProp = reportIndex.filter((r) => r.propertyId === propertyId);
  const versionMap = computePropertyVersionMap(allForProp);
  return allForProp.filter((r) => r.aiEnabled && versionMap.get(r.id)?.isLatestVersion).length;
}

/**
 * Selects strictly the SINGLE LATEST version of each report series for a property.
 * Older/duplicate versions (e.g., yesterday's edition or earlier browser download copies
 * like "Daily_Audit_Report.pdf" superseded by "Daily_Audit_Report__1_.pdf") are returned
 * separately in `supersededReports` and NEVER mixed into the daily briefing.
 */
export async function getLatestAiEnabledReportsForPropertyAsync(
  propertyId: PropertyId,
  maxReports = 12
): Promise<{
  latestReports: SavedReportFile[];
  supersededReports: SavedReportFile[];
}> {
  await scanPropertyReportDirectoryAsync(propertyId);
  const allForProp = reportIndex
    .filter((r) => r.propertyId === propertyId)
    .sort(compareReportRecencyDesc);
  const versionMap = computePropertyVersionMap(allForProp);

  const aiEnabled = allForProp.filter((r) => r.aiEnabled);
  const latestRecords = aiEnabled
    .filter((r) => versionMap.get(r.id)?.isLatestVersion)
    .slice(0, maxReports);
  const supersededRecords = aiEnabled.filter(
    (r) => versionMap.get(r.id)?.isLatestVersion === false
  );

  return {
    latestReports: latestRecords.map((rec) => hydrateReport(rec, true, versionMap.get(rec.id))),
    supersededReports: supersededRecords.map((rec) =>
      hydrateReport(rec, false, versionMap.get(rec.id))
    ),
  };
}

export async function getAiEnabledReportsForPropertyAsync(
  propertyId: PropertyId,
  maxReports = 12
): Promise<SavedReportFile[]> {
  const { latestReports } = await getLatestAiEnabledReportsForPropertyAsync(propertyId, maxReports);
  return latestReports;
}

/**
 * Synchronous read of the latest active AI-enabled reports for a property (using cached PDF text).
 * Used during live operational briefing hydration so deterministic counts stay up to date immediately.
 */
export function getLatestAiEnabledReportsForPropertySync(
  propertyId: PropertyId,
  maxReports = 12
): SavedReportFile[] {
  scanPropertyReportDirectory(propertyId);
  const allForProp = reportIndex
    .filter((r) => r.propertyId === propertyId)
    .sort(compareReportRecencyDesc);
  const versionMap = computePropertyVersionMap(allForProp);

  return allForProp
    .filter((r) => r.aiEnabled && versionMap.get(r.id)?.isLatestVersion)
    .slice(0, maxReports)
    .map((rec) => hydrateReport(rec, true, versionMap.get(rec.id)));
}

/**
 * Retrieves AI-enabled saved NewBook reports for the active property so HBA AI
 * can read, analyse, and cite ONLY the latest version of each report series
 * (unless the user explicitly asks for a historical/older date comparison).
 */
export function retrievePermittedReportsForAi(
  queryText: string,
  ctx: ResolvedSecurityContext,
  options: { maxResults?: number } = {}
): {
  reportsBlock: string | null;
  citations: CitationReference[];
  matchedCount: number;
} {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
    return { reportsBlock: null, citations: [], matchedCount: 0 };
  }

  const propertyId = ctx.property.id;
  scanPropertyReportDirectory(propertyId);

  const allForProp = reportIndex
    .filter((r) => r.propertyId === propertyId)
    .sort(compareReportRecencyDesc);
  const versionMap = computePropertyVersionMap(allForProp);

  const wantsHistorical =
    /\b(yesterday|previous|older|historical|compare|comparison|last\s+week|archive|earlier\s+version)\b/i.test(
      queryText
    ) || /\b20\d{2}-\d{2}-\d{2}\b/.test(queryText);

  const eligible = allForProp.filter((r) => {
    if (!r.aiEnabled) return false;
    if (wantsHistorical) return true;
    return versionMap.get(r.id)?.isLatestVersion === true;
  });

  if (eligible.length === 0) {
    return { reportsBlock: null, citations: [], matchedCount: 0 };
  }

  const maxResults = options.maxResults ?? 3;
  const queryTerms = queryText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const hydrated = eligible.map((rec) => hydrateReport(rec, true, versionMap.get(rec.id)));

  const scored = hydrated.map((rep) => {
    const titleHay = `${rep.title} ${rep.fileName} ${rep.category} ${rep.reportDate} ${rep.notes ?? ''}`.toLowerCase();
    const bodyHay = (rep.contentText ?? '').toLowerCase();
    let score = rep.isLatestVersion ? 2 : 0; // Always prioritize latest edition
    for (const term of queryTerms) {
      if (titleHay.includes(term)) score += 6;
      else if (bodyHay.includes(term)) score += 2;
    }
    if (/\b(newbook|report|reports|csv|export|occupancy|revenue|arrival|departure|guest|eod|financial|booking)\b/i.test(queryText)) {
      score += 3;
    }
    return { rep, score };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.rep.reportDate.localeCompare(a.rep.reportDate) ||
      b.rep.updatedAt.localeCompare(a.rep.updatedAt)
  );
  const selected = scored.slice(0, maxResults).map((s) => s.rep);

  const blocks = selected.map((rep) => {
    const excerpt = (rep.contentText ?? '').slice(0, 4500);
    return `--- REPORT [${rep.id}]: ${rep.title} (${rep.fileName}) ---
Category: ${rep.category} | Report Date: ${rep.reportDate} | Source: ${rep.sourceSystem}${
      rep.rowCount !== undefined ? ` | Rows: ${rep.rowCount}` : ''
    }${rep.notes ? `\nNotes: ${rep.notes}` : ''}
Content:
${excerpt}`;
  });

  const citations: CitationReference[] = selected.map((rep) => ({
    citationId: rep.id,
    sourceId: rep.id,
    title: `${rep.title} (${rep.fileName})`,
    authority: `Saved ${rep.sourceSystem} Report`,
    version: rep.reportDate,
    propertyScope: rep.propertyId,
    approvalStatus: 'Approved',
    whyRelevant: `Saved ${rep.category} report in ${rep.propertyId} Reports Directory`,
    extract: (rep.contentText ?? '').slice(0, 320),
    retrievalMethod: 'HBA Governance Filter + Local',
  }));

  return {
    reportsBlock: blocks.join('\n\n'),
    citations,
    matchedCount: selected.length,
  };
}
