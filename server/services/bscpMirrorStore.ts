import fs from 'node:fs';
import path from 'node:path';
import type {
  BscpMirrorScope,
  BscpMirrorSyncSource,
  BscpStaffCommunicationsMirror,
  CommunicationAttachmentRef,
  MaintenanceLogEntry,
  OperationalResolutionStatus,
  PropertyId,
  StaffCommunicationEntry,
} from '../../src/types/hba.ts';
import { HBA_PROPERTIES } from '../data/hbaSyntheticData.ts';
import {
  getMaintenanceLogSummary,
  getStaffCommunicationSummary,
} from './operationalLogsAnalyzer.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';

const BRIEFINGS_DIR = path.resolve(process.cwd(), 'data', 'daily-briefings');
const BSCP_JSON_WATCH_DIR = path.resolve(process.cwd(), 'data', 'bscp-json');
const MAX_JSON_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB

export const DEFAULT_BSCP_FULL_APP_URL = 'https://bscp-navigator.ai.studio/';
export const DEFAULT_BSCP_OFFICE_COMMS_URL =
  'https://bscp-navigator.ai.studio/?mode=staff&tab=office-communication&view=office-communication';
export const DEFAULT_BSCP_MAINTENANCE_COMMS_URL =
  'https://bscp-navigator.ai.studio/?mode=staff&tab=maintenance-communication&view=maintenance-communication';

const DEFAULT_AUTO_SYNC_INTERVAL_MINUTES = 30;
const ALLOWED_BSCP_HOSTS = new Set(['bscp-navigator.ai.studio']);

const ALLOWED_JSON_FEED_EXACT_HOSTS = new Set([
  'bscp-navigator.ai.studio',
  'drive.google.com',
  'docs.google.com',
  '1drv.ms',
  'onedrive.live.com',
  'storage.googleapis.com',
  'firebasestorage.googleapis.com',
  'raw.githubusercontent.com',
]);

const ALLOWED_JSON_FEED_SUFFIXES = [
  '.bscp-navigator.ai.studio',
  '.sharepoint.com',
  '.1drv.ms',
  '.onedrive.live.com',
  '.googleusercontent.com',
];

// Strictly in-memory runtime fallback when BSCP_NAVIGATOR_STAFF_PASSWORD env var is not yet set.
const runtimeStaffPasswords = new Map<PropertyId, string>();

const DEFAULT_GMAIL_INBOX_ADDRESS = 'admin.hbahub@gmail.com';

interface PersistedBscpMirrorState {
  propertyId: PropertyId;
  officeUrl: string;
  maintenanceUrl: string;
  fullAppUrl: string;
  officeJsonUrl: string;
  maintenanceJsonUrl: string;
  driveOfficeFileMatch: string;
  driveMaintenanceFileMatch: string;
  gmailInboxAddress: string;
  lastOfficeEmailId: string | null;
  lastMaintenanceEmailId: string | null;
  lastEmailSubject: string | null;
  lastEmailReceivedAt: string | null;
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  lastAutoSyncAt: string | null;
  nextAutoSyncAt: string | null;
  lastAutoSyncStatus: string | null;
  lastSyncedAt: string | null;
  lastSyncSource: BscpMirrorSyncSource | null;
  lastSyncNote: string | null;
  officeEntries: StaffCommunicationEntry[];
  maintenanceEntries: MaintenanceLogEntry[];
}

export class BscpMirrorForbiddenError extends Error {
  constructor(message = 'Permission denied.') {
    super(message);
    this.name = 'BscpMirrorForbiddenError';
  }
}

function resolveMirrorStatePath(propertyId: PropertyId): string {
  const safeProp = String(propertyId || 'BSCP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const resolved = path.resolve(BRIEFINGS_DIR, `${safeProp}-bscp-mirror.json`);
  if (!resolved.startsWith(BRIEFINGS_DIR + path.sep)) {
    throw new Error('Invalid BSCP mirror state path.');
  }
  return resolved;
}

function resolveWatchDirPath(propertyId: PropertyId): string {
  const safeProp = String(propertyId || 'BSCP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const resolved = path.resolve(BSCP_JSON_WATCH_DIR, safeProp);
  if (!resolved.startsWith(BSCP_JSON_WATCH_DIR + path.sep)) {
    throw new Error('Invalid BSCP JSON watch directory path.');
  }
  return resolved;
}

export function validateBscpNavigatorUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('BSCP Navigator URL cannot be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS URL for BSCP Navigator.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('BSCP Navigator mirror link must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('BSCP Navigator URL must not contain embedded credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed =
    ALLOWED_BSCP_HOSTS.has(host) || host.endsWith('.bscp-navigator.ai.studio');
  if (!allowed) {
    throw new Error(
      'Mirror link must point to https://bscp-navigator.ai.studio (master data source).'
    );
  }
  return parsed.toString();
}

export function validateJsonFeedUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS JSON file URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('JSON download link must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('JSON download URL must not contain embedded credentials.');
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
    throw new Error('Invalid JSON feed hostname.');
  }
  const allowed =
    ALLOWED_JSON_FEED_EXACT_HOSTS.has(host) ||
    ALLOWED_JSON_FEED_SUFFIXES.some((suffix) => host.endsWith(suffix));
  if (!allowed) {
    throw new Error(
      'JSON download URL must be hosted on bscp-navigator.ai.studio, Google Drive, SharePoint/OneDrive, Firebase/Google Cloud Storage, or raw.githubusercontent.com.'
    );
  }
  return parsed.toString();
}

function resolveDirectJsonDownloadUrl(validUrl: string): string {
  const parsed = new URL(validUrl);
  const host = parsed.hostname.toLowerCase();

  // Convert Google Drive share links (/file/d/<ID>/view or ?id=<ID>) into direct download links
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
    }
  }

  // Convert SharePoint / OneDrive viewer links into direct download links
  if (host.endsWith('.sharepoint.com') || host === 'onedrive.live.com') {
    if (!parsed.searchParams.has('download')) {
      parsed.searchParams.set('download', '1');
    }
    return parsed.toString();
  }

  return parsed.toString();
}

function safeValidUrlOrDefault(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return validateBscpNavigatorUrl(raw);
  } catch {
    return fallback;
  }
}

function safeValidJsonUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    return validateJsonFeedUrl(raw);
  } catch {
    return '';
  }
}

function clampIntervalMinutes(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_AUTO_SYNC_INTERVAL_MINUTES;
  if (num <= 5) return 5;
  if (num <= 15) return 15;
  if (num >= 60) return 60;
  return 30;
}

function sanitizeEmailAddress(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 160) {
    return trimmed;
  }
  return fallback;
}

function computeNextAutoSyncIso(intervalMinutes: number, fromMs = Date.now()): string {
  return new Date(fromMs + intervalMinutes * 60_000).toISOString();
}

function getEffectiveStaffPassword(propertyId: PropertyId): string | null {
  const envVal = process.env.BSCP_NAVIGATOR_STAFF_PASSWORD?.trim();
  if (envVal) return envVal;
  return runtimeStaffPasswords.get(propertyId) ?? null;
}

function isStaffAuthConfigured(propertyId: PropertyId): boolean {
  return Boolean(getEffectiveStaffPassword(propertyId));
}

function defaultMirrorState(propertyId: PropertyId): PersistedBscpMirrorState {
  const interval = DEFAULT_AUTO_SYNC_INTERVAL_MINUTES;
  return {
    propertyId,
    officeUrl: DEFAULT_BSCP_OFFICE_COMMS_URL,
    maintenanceUrl: DEFAULT_BSCP_MAINTENANCE_COMMS_URL,
    fullAppUrl: DEFAULT_BSCP_FULL_APP_URL,
    officeJsonUrl: '',
    maintenanceJsonUrl: '',
    driveOfficeFileMatch: 'communications',
    driveMaintenanceFileMatch: 'maintenance',
    gmailInboxAddress: DEFAULT_GMAIL_INBOX_ADDRESS,
    lastOfficeEmailId: null,
    lastMaintenanceEmailId: null,
    lastEmailSubject: null,
    lastEmailReceivedAt: null,
    autoSyncEnabled: true,
    autoSyncIntervalMinutes: interval,
    lastAutoSyncAt: null,
    nextAutoSyncAt: computeNextAutoSyncIso(interval),
    lastAutoSyncStatus: `Watching ${DEFAULT_GMAIL_INBOX_ADDRESS} for emailed JSON updates every ${interval} minutes`,
    lastSyncedAt: null,
    lastSyncSource: null,
    lastSyncNote: null,
    officeEntries: [],
    maintenanceEntries: [],
  };
}

function loadMirrorState(propertyId: PropertyId): PersistedBscpMirrorState {
  const defaults = defaultMirrorState(propertyId);
  try {
    const filePath = resolveMirrorStatePath(propertyId);
    if (!fs.existsSync(filePath)) return defaults;
    const raw = JSON.parse(
      fs.readFileSync(filePath, 'utf-8')
    ) as Partial<PersistedBscpMirrorState>;
    const interval = clampIntervalMinutes(raw.autoSyncIntervalMinutes);
    const enabled = typeof raw.autoSyncEnabled === 'boolean' ? raw.autoSyncEnabled : true;
    return {
      propertyId,
      officeUrl: safeValidUrlOrDefault(raw.officeUrl, defaults.officeUrl),
      maintenanceUrl: safeValidUrlOrDefault(raw.maintenanceUrl, defaults.maintenanceUrl),
      fullAppUrl: safeValidUrlOrDefault(raw.fullAppUrl, defaults.fullAppUrl),
      officeJsonUrl: safeValidJsonUrl(raw.officeJsonUrl),
      maintenanceJsonUrl: safeValidJsonUrl(raw.maintenanceJsonUrl),
      driveOfficeFileMatch:
        typeof raw.driveOfficeFileMatch === 'string' && raw.driveOfficeFileMatch.trim()
          ? raw.driveOfficeFileMatch.trim().slice(0, 120)
          : defaults.driveOfficeFileMatch,
      driveMaintenanceFileMatch:
        typeof raw.driveMaintenanceFileMatch === 'string' && raw.driveMaintenanceFileMatch.trim()
          ? raw.driveMaintenanceFileMatch.trim().slice(0, 120)
          : defaults.driveMaintenanceFileMatch,
      gmailInboxAddress: sanitizeEmailAddress(raw.gmailInboxAddress, defaults.gmailInboxAddress),
      lastOfficeEmailId: typeof raw.lastOfficeEmailId === 'string' ? raw.lastOfficeEmailId : null,
      lastMaintenanceEmailId:
        typeof raw.lastMaintenanceEmailId === 'string' ? raw.lastMaintenanceEmailId : null,
      lastEmailSubject: typeof raw.lastEmailSubject === 'string' ? raw.lastEmailSubject : null,
      lastEmailReceivedAt:
        typeof raw.lastEmailReceivedAt === 'string' ? raw.lastEmailReceivedAt : null,
      autoSyncEnabled: enabled,
      autoSyncIntervalMinutes: interval,
      lastAutoSyncAt: typeof raw.lastAutoSyncAt === 'string' ? raw.lastAutoSyncAt : null,
      nextAutoSyncAt:
        typeof raw.nextAutoSyncAt === 'string'
          ? raw.nextAutoSyncAt
          : enabled
          ? computeNextAutoSyncIso(interval)
          : null,
      lastAutoSyncStatus:
        typeof raw.lastAutoSyncStatus === 'string'
          ? raw.lastAutoSyncStatus
          : defaults.lastAutoSyncStatus,
      lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
      lastSyncSource: raw.lastSyncSource ?? null,
      lastSyncNote: typeof raw.lastSyncNote === 'string' ? raw.lastSyncNote : null,
      officeEntries: Array.isArray(raw.officeEntries) ? raw.officeEntries : [],
      maintenanceEntries: Array.isArray(raw.maintenanceEntries)
        ? raw.maintenanceEntries
        : [],
    };
  } catch {
    return defaults;
  }
}

function saveMirrorState(state: PersistedBscpMirrorState): void {
  fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
  const filePath = resolveMirrorStatePath(state.propertyId);
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

function normalizePriority(val: unknown): 'High' | 'Medium' | 'Low' {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'high' || s === 'urgent' || s === 'critical' || s === 'p1') return 'High';
  if (s === 'low' || s === 'minor' || s === 'p3') return 'Low';
  return 'Medium';
}

function normalizeResolutionStatus(val: unknown): OperationalResolutionStatus {
  const s = String(val ?? '').trim().toLowerCase();
  if (
    s === 'done' ||
    s === 'completed' ||
    s === 'complete' ||
    s === 'resolved' ||
    s === 'closed'
  ) {
    return 'Done';
  }
  if (
    s === 'investigated' ||
    s === 'in progress' ||
    s === 'in_progress' ||
    s === 'acknowledged' ||
    s === 'pending'
  ) {
    return 'Investigated';
  }
  return 'Open';
}

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildNormalizedFieldMap(obj: Record<string, unknown>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) {
      map.set(normalizeKeyName(k), v);
    }
  }
  return map;
}

function getFieldValue(map: Map<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const norm = normalizeKeyName(k);
    if (map.has(norm)) {
      const val = map.get(norm);
      if (val !== undefined && val !== null && val !== '') return val;
    }
  }
  return undefined;
}

function formatTextValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (Array.isArray(val)) {
    const lines = val
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const m = buildNormalizedFieldMap(rec);
          const text = formatTextValue(
            getFieldValue(m, ['text', 'reply', 'message', 'comment', 'note', 'info', 'information', 'body', 'content', 'details'])
          );
          const author = formatTextValue(getFieldValue(m, ['author', 'by', 'staff', 'user', 'enteredBy', 'loggedBy', 'name']));
          const date = formatTextValue(getFieldValue(m, ['date', 'timestamp', 'createdAt', 'time']));
          if (text) {
            const prefix = [author, date].filter(Boolean).join(' · ');
            return prefix ? `${prefix}: ${text}` : text;
          }
        }
        return '';
      })
      .filter(Boolean);
    return lines.join('\n');
  }
  if (typeof val === 'object') {
    const m = buildNormalizedFieldMap(val as Record<string, unknown>);
    const innerText = formatTextValue(
      getFieldValue(m, ['text', 'information', 'info', 'message', 'description', 'details', 'notes', 'body', 'content'])
    );
    if (innerText) return innerText;
  }
  return '';
}

function pickFieldString(map: Map<string, unknown>, keys: string[], fallback = ''): string {
  for (const k of keys) {
    const val = getFieldValue(map, [k]);
    const formatted = formatTextValue(val);
    if (formatted) return formatted;
  }
  return fallback;
}

function sanitizeSafeFileUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore non-URL strings
  }
  return undefined;
}

function parseAttachmentItem(item: unknown, fallbackIndex: number): CommunicationAttachmentRef | null {
  if (typeof item === 'string') {
    const trimmed = item.trim();
    if (!trimmed) return null;
    const safeUrl = sanitizeSafeFileUrl(trimmed);
    if (safeUrl) {
      try {
        const pathname = new URL(safeUrl).pathname;
        const base = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
        return { name: base || `Attachment ${fallbackIndex + 1}`, url: safeUrl };
      } catch {
        return { name: `Attachment ${fallbackIndex + 1}`, url: safeUrl };
      }
    }
    return { name: trimmed.slice(0, 180) };
  }
  if (item && typeof item === 'object') {
    const m = buildNormalizedFieldMap(item as Record<string, unknown>);
    const url = sanitizeSafeFileUrl(
      getFieldValue(m, ['url', 'href', 'link', 'src', 'downloadUrl', 'webViewLink', 'fileUrl', 'attachmentUrl'])
    );
    const name = pickFieldString(
      m,
      ['name', 'fileName', 'filename', 'title', 'label', 'originalName'],
      url ? `Attachment ${fallbackIndex + 1}` : ''
    );
    const mimeType = pickFieldString(m, ['mimeType', 'type', 'contentType'], '') || undefined;
    if (!name && !url) return null;
    return {
      name: (name || `Attachment ${fallbackIndex + 1}`).slice(0, 180),
      ...(url ? { url } : {}),
      ...(mimeType ? { mimeType } : {}),
    };
  }
  return null;
}

function extractFilesFromRecord(map: Map<string, unknown>): CommunicationAttachmentRef[] {
  const results: CommunicationAttachmentRef[] = [];
  const seen = new Set<string>();

  const addParsed = (item: unknown) => {
    const parsed = parseAttachmentItem(item, results.length);
    if (!parsed) return;
    const key = `${parsed.name.toLowerCase()}|${parsed.url ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(parsed);
  };

  const listCandidates = [
    getFieldValue(map, ['files']),
    getFieldValue(map, ['attachments']),
    getFieldValue(map, ['photos']),
    getFieldValue(map, ['images']),
    getFieldValue(map, ['documents']),
    getFieldValue(map, ['media']),
    getFieldValue(map, ['fileLinks']),
    getFieldValue(map, ['fileUrls']),
  ];

  // Check if informationAndFiles is an object containing nested files/attachments
  const infoAndFiles = getFieldValue(map, ['informationAndFiles', 'infoAndFiles']);
  if (infoAndFiles && typeof infoAndFiles === 'object' && !Array.isArray(infoAndFiles)) {
    const nestedMap = buildNormalizedFieldMap(infoAndFiles as Record<string, unknown>);
    listCandidates.push(
      getFieldValue(nestedMap, ['files', 'attachments', 'photos', 'images', 'documents', 'media'])
    );
  }

  for (const candidate of listCandidates) {
    if (!candidate) continue;
    if (Array.isArray(candidate)) {
      for (const item of candidate) addParsed(item);
    } else if (typeof candidate === 'string') {
      const parts = candidate
        .split(/[\n,;]+/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const p of parts) addParsed(p);
    } else if (typeof candidate === 'object') {
      addParsed(candidate);
    }
  }

  // Also check single fileName / fileUrl pairs on the root object
  const singleFileUrl = sanitizeSafeFileUrl(
    getFieldValue(map, ['fileUrl', 'attachmentUrl', 'photoUrl', 'imageUrl', 'documentUrl'])
  );
  const singleFileName = pickFieldString(map, ['fileName', 'attachmentName', 'file'], '');
  if (singleFileUrl || singleFileName) {
    addParsed({
      name: singleFileName || undefined,
      url: singleFileUrl || undefined,
    });
  }

  return results;
}

function parseDateAndFallbackTime(
  rawDate: string,
  explicitTime: string,
  fallbackDate: string
): { date: string; time: string } {
  const cleanedDate = rawDate.trim();
  const cleanedTime = explicitTime.trim();

  if (!cleanedDate) {
    return { date: fallbackDate, time: cleanedTime };
  }

  // ISO timestamp: 2026-11-27T09:45:00.000Z
  const isoMatch = cleanedDate.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/);
  if (isoMatch) {
    return {
      date: isoMatch[1],
      time: cleanedTime || isoMatch[2].slice(0, 5),
    };
  }

  // Date + time separated by space: e.g. 27/11/2026 09:45 AM
  const spacedMatch = cleanedDate.match(
    /^(\d{1,4}[/-]\d{1,2}[/-]\d{1,4})\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp][Mm])?)$/
  );
  if (spacedMatch) {
    return {
      date: spacedMatch[1],
      time: cleanedTime || spacedMatch[2],
    };
  }

  return {
    date: cleanedDate.slice(0, 32),
    time: cleanedTime,
  };
}

function parseCompletedFlag(
  map: Map<string, unknown>,
  completedDate: string,
  completedBy: string,
  resolutionStatus: OperationalResolutionStatus
): boolean {
  const raw = getFieldValue(map, ['completed', 'isCompleted', 'isDone', 'done', 'complete']);
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (['yes', 'true', '1', 'done', 'completed', 'complete', 'resolved', 'closed', 'y', '✓', '✔', 'x'].includes(s)) {
      return true;
    }
    if (['no', 'false', '0', 'open', 'pending', 'incomplete', 'not completed', 'in progress', 'n'].includes(s)) {
      return false;
    }
  }
  return resolutionStatus === 'Done' || Boolean(completedDate) || Boolean(completedBy);
}

function normalizeOfficeEntry(
  raw: Record<string, unknown>,
  index: number
): StaffCommunicationEntry {
  const today = new Date().toISOString().slice(0, 10);
  const map = buildNormalizedFieldMap(raw);
  const id = pickFieldString(map, ['id', 'entryId', 'uuid'], `bscp-office-${Date.now()}-${index}`);
  const rawDate = pickFieldString(map, ['date', 'loggedDate', 'createdDate', 'createdAt', 'timestamp'], today);
  const explicitTime = pickFieldString(map, ['time', 'loggedTime', 'createdTime'], '');
  const { date, time } = parseDateAndFallbackTime(rawDate, explicitTime, today);

  const enteredBy = pickFieldString(
    map,
    ['enteredBy', 'enteredByName', 'staffMember', 'loggedBy', 'createdBy', 'author', 'staff', 'from', 'name'],
    'BSCP Staff'
  );
  const channelOrType = pickFieldString(
    map,
    ['channelOrType', 'channel', 'category', 'type', 'department'],
    'Office Communication'
  );
  const guestOrSite = pickFieldString(map, ['guestOrSite', 'site', 'siteNumber', 'guest', 'location'], '');

  const information = pickFieldString(
    map,
    [
      'informationAndFiles',
      'infoAndFiles',
      'information',
      'info',
      'message',
      'details',
      'description',
      'notes',
      'body',
      'content',
      'subject',
      'title',
    ],
    ''
  );
  const subject = pickFieldString(
    map,
    ['subject', 'title', 'topic', 'summary', 'heading'],
    information ? information.split('\n')[0].slice(0, 120) : 'Office Communication'
  );
  const message = information || subject;
  const files = extractFilesFromRecord(map);

  const replyOrAdditionalInfo = pickFieldString(
    map,
    [
      'replyOrAdditionalInformation',
      'replyOrAdditionalInfo',
      'reply',
      'replies',
      'additionalInformation',
      'additionalInfo',
      'comments',
      'updates',
      'resolutionNotes',
      'actionTaken',
      'followUpNotes',
      'response',
      'responses',
    ],
    ''
  );

  const completedDateRaw = pickFieldString(
    map,
    ['completedDate', 'dateCompleted', 'completedAt', 'resolvedDate', 'resolvedAt', 'closedDate', 'doneDate'],
    ''
  );
  const completedDate = completedDateRaw
    ? parseDateAndFallbackTime(completedDateRaw, '', '').date
    : '';
  const explicitCompletedBy = pickFieldString(
    map,
    ['completedBy', 'completedByName', 'resolvedBy', 'closedBy', 'doneBy'],
    ''
  );

  const rawStatus = normalizeResolutionStatus(
    getFieldValue(map, ['resolutionStatus', 'status', 'state'])
  );
  const completed = parseCompletedFlag(map, completedDate, explicitCompletedBy, rawStatus);
  const resolutionStatus: OperationalResolutionStatus = completed
    ? 'Done'
    : rawStatus === 'Done'
    ? 'Open'
    : rawStatus;

  const updatedBy = pickFieldString(map, ['updatedBy', 'modifiedBy'], '');
  const completedBy = explicitCompletedBy || (completed ? updatedBy : '');

  const followUpRequired =
    typeof raw.followUpRequired === 'boolean' ? raw.followUpRequired : !completed;

  return {
    id,
    date,
    time: time || undefined,
    enteredBy,
    staffMember: enteredBy,
    channelOrType,
    guestOrSite: guestOrSite || undefined,
    subject,
    message,
    information: information || undefined,
    files: files.length > 0 ? files : undefined,
    replyOrAdditionalInfo: replyOrAdditionalInfo || undefined,
    priority: normalizePriority(getFieldValue(map, ['priority', 'urgency'])),
    followUpRequired,
    completed,
    completedDate: completedDate || undefined,
    completedBy: completedBy || undefined,
    resolutionStatus,
    resolutionNotes: replyOrAdditionalInfo || undefined,
    updatedBy: updatedBy || undefined,
    updatedAt: pickFieldString(map, ['updatedAt', 'modifiedAt'], '') || undefined,
    sourceFile: 'BSCP Navigator (JSON Sync)',
    sheetName: 'Office Communication',
    isManual: false,
  };
}

function normalizeMaintenanceEntry(
  raw: Record<string, unknown>,
  index: number
): MaintenanceLogEntry {
  const today = new Date().toISOString().slice(0, 10);
  const map = buildNormalizedFieldMap(raw);
  const id = pickFieldString(map, ['id', 'entryId', 'uuid'], `bscp-maint-${Date.now()}-${index}`);
  const rawDate = pickFieldString(
    map,
    ['date', 'dateReported', 'loggedDate', 'createdDate', 'createdAt', 'timestamp'],
    today
  );
  const explicitTime = pickFieldString(
    map,
    ['time', 'loggedTime', 'timeReported', 'createdTime'],
    ''
  );
  const { date: dateReported, time } = parseDateAndFallbackTime(rawDate, explicitTime, today);

  const loggedBy = pickFieldString(
    map,
    ['loggedBy', 'loggedByName', 'enteredBy', 'enteredByName', 'staffMember', 'createdBy', 'author'],
    ''
  );
  const reportedBy = pickFieldString(
    map,
    ['reportedBy', 'reportedByName', 'reporter'],
    ''
  );
  const locationOrSite = pickFieldString(
    map,
    ['locationOrSite', 'location', 'site', 'siteNumber', 'area', 'guestOrSite'],
    'Park Grounds'
  );
  const category = pickFieldString(
    map,
    ['category', 'type', 'trade', 'channelOrType'],
    'Maintenance Communication'
  );

  const information = pickFieldString(
    map,
    [
      'informationAndFiles',
      'infoAndFiles',
      'information',
      'info',
      'description',
      'message',
      'details',
      'notes',
      'body',
      'content',
      'issue',
      'issueTitle',
      'title',
      'subject',
    ],
    ''
  );
  const issueTitle = pickFieldString(
    map,
    ['issueTitle', 'title', 'subject', 'issue', 'summary'],
    information ? information.split('\n')[0].slice(0, 120) : 'Maintenance Item'
  );
  const description = information || issueTitle;
  const files = extractFilesFromRecord(map);

  const replyOrAdditionalInfo = pickFieldString(
    map,
    [
      'replyOrAdditionalInformation',
      'replyOrAdditionalInfo',
      'reply',
      'replies',
      'additionalInformation',
      'additionalInfo',
      'comments',
      'updates',
      'resolutionNotes',
      'actionTaken',
      'followUpNotes',
      'response',
      'responses',
    ],
    ''
  );

  const assignedTo = pickFieldString(map, ['assignedTo', 'assignee', 'contractor'], '');
  const rawCost = getFieldValue(map, ['costExGst', 'estimatedCost', 'cost']);
  const costExGst =
    typeof rawCost === 'number' && Number.isFinite(rawCost)
      ? rawCost
      : typeof rawCost === 'string' && rawCost.trim() && Number.isFinite(Number(rawCost))
      ? Number(rawCost)
      : null;

  const completedDateRaw = pickFieldString(
    map,
    ['completedDate', 'dateCompleted', 'completedAt', 'resolvedDate', 'resolvedAt', 'closedDate', 'doneDate'],
    ''
  );
  const completedDate = completedDateRaw
    ? parseDateAndFallbackTime(completedDateRaw, '', '').date
    : '';
  const explicitCompletedBy = pickFieldString(
    map,
    ['completedBy', 'completedByName', 'resolvedBy', 'closedBy', 'doneBy'],
    ''
  );

  const rawStatus = normalizeResolutionStatus(
    getFieldValue(map, ['resolutionStatus', 'status', 'state'])
  );
  const completed = parseCompletedFlag(map, completedDate, explicitCompletedBy, rawStatus);
  const resolutionStatus: OperationalResolutionStatus = completed
    ? 'Done'
    : rawStatus === 'Done'
    ? 'Open'
    : rawStatus;

  const updatedBy = pickFieldString(map, ['updatedBy', 'modifiedBy'], '');
  const completedBy = explicitCompletedBy || (completed ? updatedBy : '');

  return {
    id,
    dateReported,
    time: time || undefined,
    loggedBy: loggedBy || undefined,
    locationOrSite,
    category,
    issueTitle,
    description,
    information: information || undefined,
    files: files.length > 0 ? files : undefined,
    replyOrAdditionalInfo: replyOrAdditionalInfo || undefined,
    reportedBy: reportedBy || undefined,
    assignedTo: assignedTo || undefined,
    priority: normalizePriority(getFieldValue(map, ['priority', 'urgency'])),
    costExGst,
    completed,
    resolutionStatus,
    resolutionNotes: replyOrAdditionalInfo || undefined,
    completedDate: completedDate || undefined,
    completedBy: completedBy || undefined,
    updatedBy: updatedBy || undefined,
    updatedAt: pickFieldString(map, ['updatedAt', 'modifiedAt'], '') || undefined,
    sourceFile: 'BSCP Navigator (JSON Sync)',
    sheetName: 'Maintenance Communication',
    isManual: false,
  };
}

function extractEntriesFromJsonPayload(
  parsed: unknown,
  scopeHint: 'office' | 'maintenance' | 'all'
): {
  officeCandidates?: unknown[];
  maintenanceCandidates?: unknown[];
} {
  if (Array.isArray(parsed)) {
    if (scopeHint === 'office') return { officeCandidates: parsed };
    if (scopeHint === 'maintenance') return { maintenanceCandidates: parsed };
    return { officeCandidates: parsed };
  }
  if (!parsed || typeof parsed !== 'object') return {};
  const obj = parsed as Record<string, unknown>;

  const explicitOffice =
    obj.officeEntries ??
    obj.officeCommunications ??
    obj.officeCommunication ??
    obj.office_communication ??
    obj.office ??
    obj.staffCommunications;
  const explicitMaintenance =
    obj.maintenanceEntries ??
    obj.maintenanceCommunications ??
    obj.maintenanceCommunication ??
    obj.maintenance_communication ??
    obj.maintenance ??
    obj.maintenanceLog;

  let officeCandidates = Array.isArray(explicitOffice) ? explicitOffice : undefined;
  let maintenanceCandidates = Array.isArray(explicitMaintenance)
    ? explicitMaintenance
    : undefined;

  if (!officeCandidates && !maintenanceCandidates) {
    const genericList =
      (Array.isArray(obj.entries) && obj.entries) ||
      (Array.isArray(obj.items) && obj.items) ||
      (Array.isArray(obj.records) && obj.records) ||
      (Array.isArray(obj.logs) && obj.logs) ||
      undefined;
    if (genericList) {
      const payloadLogType = String(obj.logType ?? obj.type ?? '').toLowerCase();
      if (payloadLogType.includes('maint') || scopeHint === 'maintenance') {
        maintenanceCandidates = genericList;
      } else {
        officeCandidates = genericList;
      }
    }
  }

  return { officeCandidates, maintenanceCandidates };
}

function assertCanViewMirror(ctx: ResolvedSecurityContext): void {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BscpMirrorForbiddenError(ctx.denialReason ?? 'Access denied.');
  }
  const permitted =
    hasCapability(ctx, 'today.view') ||
    hasCapability(ctx, 'tasks.view') ||
    hasCapability(ctx, 'reports.view') ||
    hasCapability(ctx, 'dashboard.view');
  if (!permitted) {
    throw new BscpMirrorForbiddenError(
      'Access denied: operational viewing capability is required.'
    );
  }
}

function buildMirrorSummary(
  propertyId: PropertyId,
  propertyName: string,
  state: PersistedBscpMirrorState
): BscpStaffCommunicationsMirror {
  const officeOpenCount = state.officeEntries.filter((e) => e.resolutionStatus !== 'Done').length;
  const officeHighPriorityOpenCount = state.officeEntries.filter(
    (e) => e.resolutionStatus !== 'Done' && e.priority === 'High'
  ).length;
  const officeDoneCount = state.officeEntries.filter((e) => e.resolutionStatus === 'Done').length;

  const maintenanceOpenCount = state.maintenanceEntries.filter(
    (e) => e.resolutionStatus !== 'Done'
  ).length;
  const maintenanceHighPriorityOpenCount = state.maintenanceEntries.filter(
    (e) => e.resolutionStatus !== 'Done' && e.priority === 'High'
  ).length;
  const maintenanceDoneCount = state.maintenanceEntries.filter(
    (e) => e.resolutionStatus === 'Done'
  ).length;

  const totalEntries = state.officeEntries.length + state.maintenanceEntries.length;
  const openCount = officeOpenCount + maintenanceOpenCount;
  const highPriorityOpenCount = officeHighPriorityOpenCount + maintenanceHighPriorityOpenCount;
  const doneCount = officeDoneCount + maintenanceDoneCount;

  return {
    propertyId,
    propertyName,
    masterUrl: state.fullAppUrl,
    officeUrl: state.officeUrl,
    maintenanceUrl: state.maintenanceUrl,
    fullAppUrl: state.fullAppUrl,
    officeJsonUrl: state.officeJsonUrl,
    maintenanceJsonUrl: state.maintenanceJsonUrl,
    driveOfficeFileMatch: state.driveOfficeFileMatch,
    driveMaintenanceFileMatch: state.driveMaintenanceFileMatch,
    gmailInboxAddress: state.gmailInboxAddress,
    lastOfficeEmailId: state.lastOfficeEmailId,
    lastMaintenanceEmailId: state.lastMaintenanceEmailId,
    lastEmailSubject: state.lastEmailSubject,
    lastEmailReceivedAt: state.lastEmailReceivedAt,
    autoSyncEnabled: state.autoSyncEnabled,
    autoSyncIntervalMinutes: state.autoSyncIntervalMinutes,
    lastAutoSyncAt: state.lastAutoSyncAt,
    nextAutoSyncAt: state.nextAutoSyncAt,
    lastAutoSyncStatus: state.lastAutoSyncStatus,
    lastSyncedAt: state.lastSyncedAt,
    lastSyncSource: state.lastSyncSource,
    lastSyncNote: state.lastSyncNote,
    staffAuthConfigured: isStaffAuthConfigured(propertyId),
    officeEntries: state.officeEntries,
    maintenanceEntries: state.maintenanceEntries,
    officeOpenCount,
    officeHighPriorityOpenCount,
    officeDoneCount,
    maintenanceOpenCount,
    maintenanceHighPriorityOpenCount,
    maintenanceDoneCount,
    totalEntries,
    openCount,
    highPriorityOpenCount,
    doneCount,
  };
}

export async function configureRuntimeBscpStaffPassword(
  ctx: ResolvedSecurityContext,
  rawPassword: string
): Promise<BscpStaffCommunicationsMirror> {
  assertCanViewMirror(ctx);
  const trimmed = (rawPassword || '').trim();
  if (!trimmed || trimmed.length > 128) {
    throw new Error('Provide a valid BSCP Navigator staff password (1–128 characters).');
  }
  runtimeStaffPasswords.set(ctx.property!.id, trimmed);
  return getBscpStaffCommsMirror(ctx);
}

export async function getBscpStaffCommsMirror(
  ctx: ResolvedSecurityContext
): Promise<BscpStaffCommunicationsMirror> {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const state = loadMirrorState(propertyId);

  let officeEntries = state.officeEntries;
  let maintenanceEntries = state.maintenanceEntries;
  let lastSyncedAt = state.lastSyncedAt;
  let lastSyncSource = state.lastSyncSource;
  let lastSyncNote = state.lastSyncNote;

  if (officeEntries.length === 0) {
    try {
      const comms = await getStaffCommunicationSummary(ctx);
      if (comms.entries?.length) {
        officeEntries = comms.entries;
        lastSyncedAt = lastSyncedAt ?? comms.lastSyncedAt ?? null;
        lastSyncSource = lastSyncSource ?? 'HBA Synced Logs';
        lastSyncNote =
          lastSyncNote ??
          'Displaying synced Office Communication records from HBA Hub until the next JSON auto-download.';
      }
    } catch {
      // Ignore if capability restricts
    }
  }

  if (maintenanceEntries.length === 0) {
    try {
      const maint = await getMaintenanceLogSummary(ctx);
      if (maint.entries?.length) {
        maintenanceEntries = maint.entries;
        lastSyncedAt = lastSyncedAt ?? maint.lastSyncedAt ?? null;
        lastSyncSource = lastSyncSource ?? 'HBA Synced Logs';
        lastSyncNote =
          lastSyncNote ??
          'Displaying synced Maintenance Communication records from HBA Hub until the next JSON auto-download.';
      }
    } catch {
      // Ignore if capability restricts
    }
  }

  return buildMirrorSummary(propertyId, propertyName, {
    ...state,
    officeEntries,
    maintenanceEntries,
    lastSyncedAt,
    lastSyncSource,
    lastSyncNote,
  });
}

export interface IngestBscpPayload {
  masterUrl?: string;
  scope?: BscpMirrorScope;
  source?: BscpMirrorSyncSource;
  note?: string;
  logType?: 'communications' | 'maintenance' | 'all';
  officeEmailId?: string;
  maintenanceEmailId?: string;
  emailSubject?: string;
  emailReceivedAt?: string;
  officeEntries?: unknown[];
  maintenanceEntries?: unknown[];
  officeCommunications?: unknown[];
  maintenanceCommunications?: unknown[];
  office?: unknown[];
  maintenance?: unknown[];
  entries?: unknown[];
}

export function ingestBscpMasterSnapshot(
  ctx: ResolvedSecurityContext,
  payload: IngestBscpPayload
): BscpStaffCommunicationsMirror {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const state = loadMirrorState(propertyId);

  if (typeof payload.masterUrl === 'string' && payload.masterUrl.trim()) {
    const valid = validateBscpNavigatorUrl(payload.masterUrl);
    if (payload.scope === 'office') state.officeUrl = valid;
    else if (payload.scope === 'maintenance') state.maintenanceUrl = valid;
    else state.fullAppUrl = valid;
  }

  const rawOfficeCandidates =
    payload.officeEntries ??
    payload.officeCommunications ??
    payload.office ??
    (payload.logType === 'communications' ? payload.entries : undefined);

  const rawMaintenanceCandidates =
    payload.maintenanceEntries ??
    payload.maintenanceCommunications ??
    payload.maintenance ??
    (payload.logType === 'maintenance' ? payload.entries : undefined);

  let updatedCount = 0;

  if (Array.isArray(rawOfficeCandidates)) {
    const normalized = rawOfficeCandidates
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => normalizeOfficeEntry(item, idx));
    state.officeEntries = normalized;
    updatedCount += normalized.length;
  }

  if (Array.isArray(rawMaintenanceCandidates)) {
    const normalized = rawMaintenanceCandidates
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => normalizeMaintenanceEntry(item, idx));
    state.maintenanceEntries = normalized;
    updatedCount += normalized.length;
  }

  if (typeof payload.officeEmailId === 'string' && payload.officeEmailId.trim()) {
    state.lastOfficeEmailId = payload.officeEmailId.trim().slice(0, 128);
  }
  if (typeof payload.maintenanceEmailId === 'string' && payload.maintenanceEmailId.trim()) {
    state.lastMaintenanceEmailId = payload.maintenanceEmailId.trim().slice(0, 128);
  }
  if (typeof payload.emailSubject === 'string' && payload.emailSubject.trim()) {
    state.lastEmailSubject = payload.emailSubject.trim().slice(0, 240);
  }
  if (typeof payload.emailReceivedAt === 'string' && payload.emailReceivedAt.trim()) {
    state.lastEmailReceivedAt = payload.emailReceivedAt.trim().slice(0, 100);
  }

  const nowIso = new Date().toISOString();
  state.lastSyncedAt = nowIso;
  state.lastSyncSource = payload.source ?? 'BSCP JSON Bundle';
  state.lastSyncNote =
    payload.note ??
    `Synced ${updatedCount} master record${updatedCount === 1 ? '' : 's'} from BSCP Navigator JSON.`;
  if (
    payload.source === 'Gmail Email JSON (Auto)' ||
    payload.source === 'Google Drive JSON (Auto)' ||
    payload.source === 'BSCP JSON URL (Auto)'
  ) {
    state.lastAutoSyncAt = nowIso;
    state.nextAutoSyncAt = state.autoSyncEnabled
      ? computeNextAutoSyncIso(state.autoSyncIntervalMinutes)
      : null;
    state.lastAutoSyncStatus = state.lastSyncNote;
  }

  saveMirrorState(state);
  return buildMirrorSummary(propertyId, propertyName, state);
}

export function updateBscpMirrorUrl(
  ctx: ResolvedSecurityContext,
  rawUrl: string,
  scope: BscpMirrorScope = 'full-app'
): BscpStaffCommunicationsMirror {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const validUrl = validateBscpNavigatorUrl(rawUrl);
  const state = loadMirrorState(propertyId);

  if (scope === 'office') {
    state.officeUrl = validUrl;
  } else if (scope === 'maintenance') {
    state.maintenanceUrl = validUrl;
  } else {
    state.fullAppUrl = validUrl;
  }

  saveMirrorState(state);
  return buildMirrorSummary(propertyId, propertyName, state);
}

export interface UpdateAutoSyncConfigInput {
  autoSyncEnabled?: boolean;
  autoSyncIntervalMinutes?: number;
  officeJsonUrl?: string;
  maintenanceJsonUrl?: string;
  driveOfficeFileMatch?: string;
  driveMaintenanceFileMatch?: string;
  gmailInboxAddress?: string;
}

export function updateBscpAutoSyncConfig(
  ctx: ResolvedSecurityContext,
  input: UpdateAutoSyncConfigInput
): BscpStaffCommunicationsMirror {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const state = loadMirrorState(propertyId);

  if (typeof input.autoSyncEnabled === 'boolean') {
    state.autoSyncEnabled = input.autoSyncEnabled;
  }
  if (input.autoSyncIntervalMinutes !== undefined) {
    state.autoSyncIntervalMinutes = clampIntervalMinutes(input.autoSyncIntervalMinutes);
  }
  if (typeof input.officeJsonUrl === 'string') {
    state.officeJsonUrl = validateJsonFeedUrl(input.officeJsonUrl);
  }
  if (typeof input.maintenanceJsonUrl === 'string') {
    state.maintenanceJsonUrl = validateJsonFeedUrl(input.maintenanceJsonUrl);
  }
  if (typeof input.driveOfficeFileMatch === 'string' && input.driveOfficeFileMatch.trim()) {
    state.driveOfficeFileMatch = input.driveOfficeFileMatch.trim().slice(0, 120);
  }
  if (
    typeof input.driveMaintenanceFileMatch === 'string' &&
    input.driveMaintenanceFileMatch.trim()
  ) {
    state.driveMaintenanceFileMatch = input.driveMaintenanceFileMatch.trim().slice(0, 120);
  }
  if (typeof input.gmailInboxAddress === 'string' && input.gmailInboxAddress.trim()) {
    state.gmailInboxAddress = sanitizeEmailAddress(
      input.gmailInboxAddress,
      state.gmailInboxAddress
    );
  }

  state.nextAutoSyncAt = state.autoSyncEnabled
    ? computeNextAutoSyncIso(state.autoSyncIntervalMinutes)
    : null;
  state.lastAutoSyncStatus = state.autoSyncEnabled
    ? `Auto-checking ${state.gmailInboxAddress} every ${state.autoSyncIntervalMinutes} minutes.`
    : 'Automatic email JSON sync paused.';

  saveMirrorState(state);
  return buildMirrorSummary(propertyId, propertyName, state);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function downloadJsonFromTrustedUrl(rawUrl: string): Promise<unknown> {
  const valid = validateJsonFeedUrl(rawUrl);
  if (!valid) {
    throw new Error('No JSON download URL configured.');
  }
  const directUrl = resolveDirectJsonDownloadUrl(valid);
  const res = await fetchWithTimeout(directUrl, {
    method: 'GET',
    headers: { Accept: 'application/json, text/plain, */*' },
  });
  if (!res.ok) {
    throw new Error(`JSON download returned HTTP ${res.status}.`);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf-8') > MAX_JSON_DOWNLOAD_BYTES) {
    throw new Error('Downloaded JSON file exceeds 5 MiB size limit.');
  }
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
    throw new Error(
      'Link returned an HTML sign-in page instead of raw JSON. Make sure the file is shared or sync via connected Google Drive.'
    );
  }
  return JSON.parse(trimmed) as unknown;
}

function scanLocalWatchFolderForJson(
  state: PersistedBscpMirrorState,
  scope: 'office' | 'maintenance' | 'all'
): { updatedOffice: number; updatedMaintenance: number; fileNames: string[] } {
  const dir = resolveWatchDirPath(state.propertyId);
  if (!fs.existsSync(dir)) {
    return { updatedOffice: 0, updatedMaintenance: 0, fileNames: [] };
  }
  const entries = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .map((name) => {
      const full = path.resolve(dir, name);
      if (!full.startsWith(dir + path.sep)) return null;
      const stat = fs.statSync(full);
      return { name, full, mtimeMs: stat.mtimeMs, size: stat.size };
    })
    .filter((x): x is { name: string; full: string; mtimeMs: number; size: number } => Boolean(x))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  let updatedOffice = 0;
  let updatedMaintenance = 0;
  const fileNames: string[] = [];

  for (const file of entries) {
    if (file.size > MAX_JSON_DOWNLOAD_BYTES) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file.full, 'utf-8')) as unknown;
      const lower = file.name.toLowerCase();
      const fileHint: 'office' | 'maintenance' | 'all' = lower.includes('maint')
        ? 'maintenance'
        : lower.includes('office') || lower.includes('comm')
        ? 'office'
        : scope;
      const extracted = extractEntriesFromJsonPayload(parsed, fileHint);

      if ((scope === 'office' || scope === 'all') && extracted.officeCandidates && updatedOffice === 0) {
        state.officeEntries = extracted.officeCandidates
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((item, idx) => normalizeOfficeEntry(item, idx));
        updatedOffice = state.officeEntries.length;
        fileNames.push(file.name);
      }

      if (
        (scope === 'maintenance' || scope === 'all') &&
        extracted.maintenanceCandidates &&
        updatedMaintenance === 0
      ) {
        state.maintenanceEntries = extracted.maintenanceCandidates
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((item, idx) => normalizeMaintenanceEntry(item, idx));
        updatedMaintenance = state.maintenanceEntries.length;
        if (!fileNames.includes(file.name)) fileNames.push(file.name);
      }
    } catch {
      // Skip unreadable JSON files
    }
  }

  return { updatedOffice, updatedMaintenance, fileNames };
}

async function executeJsonAutoDownloadForState(
  propertyId: PropertyId,
  scope: 'office' | 'maintenance' | 'all',
  overrideJsonUrl?: string
): Promise<{
  downloaded: boolean;
  updatedOffice: number;
  updatedMaintenance: number;
  message: string;
  state: PersistedBscpMirrorState;
}> {
  const state = loadMirrorState(propertyId);
  const nowIso = new Date().toISOString();

  if (overrideJsonUrl && overrideJsonUrl.trim()) {
    const valid = validateJsonFeedUrl(overrideJsonUrl);
    if (scope === 'office') state.officeJsonUrl = valid;
    else if (scope === 'maintenance') state.maintenanceJsonUrl = valid;
  }

  let updatedOffice = 0;
  let updatedMaintenance = 0;
  const notes: string[] = [];
  const errors: string[] = [];

  const urlsToFetch: Array<{ target: 'office' | 'maintenance'; url: string }> = [];
  if ((scope === 'office' || scope === 'all') && state.officeJsonUrl) {
    urlsToFetch.push({ target: 'office', url: state.officeJsonUrl });
  }
  if ((scope === 'maintenance' || scope === 'all') && state.maintenanceJsonUrl) {
    if (state.maintenanceJsonUrl !== state.officeJsonUrl || scope === 'maintenance') {
      urlsToFetch.push({ target: 'maintenance', url: state.maintenanceJsonUrl });
    }
  }

  for (const job of urlsToFetch) {
    try {
      const parsed = await downloadJsonFromTrustedUrl(job.url);
      const extracted = extractEntriesFromJsonPayload(parsed, job.target);

      if (extracted.officeCandidates && (scope === 'office' || scope === 'all')) {
        state.officeEntries = extracted.officeCandidates
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((item, idx) => normalizeOfficeEntry(item, idx));
        updatedOffice = state.officeEntries.length;
        notes.push(`Office JSON (${updatedOffice} entries)`);
      }

      if (extracted.maintenanceCandidates && (scope === 'maintenance' || scope === 'all')) {
        state.maintenanceEntries = extracted.maintenanceCandidates
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((item, idx) => normalizeMaintenanceEntry(item, idx));
        updatedMaintenance = state.maintenanceEntries.length;
        notes.push(`Maintenance JSON (${updatedMaintenance} entries)`);
      }
    } catch (err) {
      errors.push(
        `${job.target === 'office' ? 'Office' : 'Maintenance'} JSON URL: ${
          err instanceof Error ? err.message : 'Download failed'
        }`
      );
    }
  }

  // Also check local watch folder data/bscp-json/<PROP>/ if no remote URL updated that scope
  if (updatedOffice === 0 || updatedMaintenance === 0) {
    const localScan = scanLocalWatchFolderForJson(state, scope);
    if (localScan.updatedOffice > 0 && updatedOffice === 0) {
      updatedOffice = localScan.updatedOffice;
      notes.push(`Watch folder Office JSON (${updatedOffice} entries)`);
    }
    if (localScan.updatedMaintenance > 0 && updatedMaintenance === 0) {
      updatedMaintenance = localScan.updatedMaintenance;
      notes.push(`Watch folder Maintenance JSON (${updatedMaintenance} entries)`);
    }
  }

  const downloaded = notes.length > 0;
  state.lastAutoSyncAt = nowIso;
  state.nextAutoSyncAt = state.autoSyncEnabled
    ? computeNextAutoSyncIso(state.autoSyncIntervalMinutes)
    : null;

  if (downloaded) {
    state.lastSyncedAt = nowIso;
    state.lastSyncSource = 'BSCP JSON URL (Auto)';
    state.lastSyncNote = `Auto-downloaded ${notes.join(' & ')} at ${new Date(nowIso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}.`;
    state.lastAutoSyncStatus = state.lastSyncNote;
  } else if (errors.length > 0) {
    state.lastAutoSyncStatus = errors.join(' · ');
  } else {
    state.lastAutoSyncStatus =
      'No server JSON URL configured yet — configure a JSON file link or use Google Drive auto-sync every 30 minutes.';
  }

  saveMirrorState(state);

  return {
    downloaded,
    updatedOffice,
    updatedMaintenance,
    message: downloaded
      ? state.lastSyncNote ?? 'JSON sync completed.'
      : errors.length > 0
      ? errors.join(' ')
      : state.lastAutoSyncStatus,
    state,
  };
}

export async function runManualBscpJsonDownload(
  ctx: ResolvedSecurityContext,
  scope: 'office' | 'maintenance' | 'all',
  overrideJsonUrl?: string
): Promise<{
  downloaded: boolean;
  message: string;
  mirror: BscpStaffCommunicationsMirror;
}> {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const result = await executeJsonAutoDownloadForState(propertyId, scope, overrideJsonUrl);
  return {
    downloaded: result.downloaded,
    message: result.message,
    mirror: buildMirrorSummary(propertyId, propertyName, result.state),
  };
}

/**
 * Called by server/services/briefingScheduler.ts on a periodic tick.
 * Automatically downloads configured Office & Maintenance JSON files every 30 minutes (or configured cadence).
 */
export async function runScheduledBscpJsonSyncIfDue(
  propertyId: PropertyId
): Promise<{ ran: boolean; downloaded: boolean; reason: string }> {
  const state = loadMirrorState(propertyId);
  if (!state.autoSyncEnabled) {
    return { ran: false, downloaded: false, reason: 'Auto-sync disabled' };
  }

  const hasServerSource =
    Boolean(state.officeJsonUrl) ||
    Boolean(state.maintenanceJsonUrl) ||
    fs.existsSync(resolveWatchDirPath(propertyId));

  if (!hasServerSource) {
    return { ran: false, downloaded: false, reason: 'No server JSON URL or watch folder configured' };
  }

  const nowMs = Date.now();
  const nextMs = state.nextAutoSyncAt ? Date.parse(state.nextAutoSyncAt) : 0;
  if (Number.isFinite(nextMs) && nextMs > nowMs) {
    return { ran: false, downloaded: false, reason: 'Not due yet' };
  }

  const result = await executeJsonAutoDownloadForState(propertyId, 'all');
  return {
    ran: true,
    downloaded: result.downloaded,
    reason: result.message,
  };
}

export async function pullFromBscpNavigator(
  ctx: ResolvedSecurityContext,
  scope?: BscpMirrorScope,
  overridePassword?: string
): Promise<{
  pulledFromRemote: boolean;
  staffAuthAttempted: boolean;
  message: string;
  mirror: BscpStaffCommunicationsMirror;
}> {
  assertCanViewMirror(ctx);
  const propertyId = ctx.property!.id;
  const propertyName = ctx.property!.name;
  const trimmedOverride = typeof overridePassword === 'string' ? overridePassword.trim() : '';
  if (trimmedOverride && trimmedOverride.length <= 128) {
    runtimeStaffPasswords.set(propertyId, trimmedOverride);
  }
  const normalizedScope: 'office' | 'maintenance' | 'all' =
    scope === 'office' ? 'office' : scope === 'maintenance' ? 'maintenance' : 'all';

  const result = await executeJsonAutoDownloadForState(propertyId, normalizedScope);
  return {
    pulledFromRemote: result.downloaded,
    staffAuthAttempted: Boolean(trimmedOverride || getEffectiveStaffPassword(propertyId)),
    message: result.message,
    mirror: buildMirrorSummary(propertyId, propertyName, result.state),
  };
}

export function getKnownPropertyIdsForBscpSync(): PropertyId[] {
  return HBA_PROPERTIES.map((p) => p.id);
}
