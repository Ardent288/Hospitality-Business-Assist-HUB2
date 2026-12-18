export class WorkspaceAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'WorkspaceAuthError';
    this.status = status;
  }
}

export class WorkspaceQuotaError extends Error {
  status: number;
  constructor(message: string, status = 429) {
    super(message);
    this.name = 'WorkspaceQuotaError';
    this.status = status;
  }
}

export interface GmailAttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
  inlineData?: string;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  labelIds: string[];
  isUnread: boolean;
  hasAttachments: boolean;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyText: string;
  attachments: GmailAttachmentMeta[];
  reportLinks?: string[];
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: number;
  webViewLink?: string;
  ownerName?: string;
  isFolder: boolean;
  isGoogleWorkspaceDoc: boolean;
}

export interface DownloadedWorkspaceFile {
  fileName: string;
  mimeType: string;
  fileBase64?: string;
  contentText?: string;
  sizeBytes: number;
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: {
    data?: string;
    attachmentId?: string;
    size?: number;
  };
  parts?: GmailPart[];
}

interface GmailMessageResponse {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: GmailPart;
}

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!headers) return '';
  const found = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return found?.value?.trim() || '';
}

function base64UrlToStandardBase64(b64url: string): string {
  const normalized = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  if (pad === 2) return `${normalized}==`;
  if (pad === 3) return `${normalized}=`;
  return normalized;
}

function decodeBase64UrlUtf8(b64url: string): string {
  try {
    const std = base64UrlToStandardBase64(b64url);
    const binary = atob(std);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractHeaderFilename(headers?: Array<{ name?: string; value?: string }>): string {
  if (!headers || headers.length === 0) return '';
  const cd = getHeader(headers, 'Content-Disposition');
  if (cd) {
    const utf8Match = cd.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      } catch {
        return utf8Match[1].trim().replace(/^["']|["']$/g, '');
      }
    }
    const plainMatch = cd.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
    const val = (plainMatch?.[1] || plainMatch?.[2] || '').trim();
    if (val) return val;
  }

  const ct = getHeader(headers, 'Content-Type');
  if (ct) {
    const nameMatch = ct.match(/name\s*=\s*"([^"]+)"|name\s*=\s*([^;\r\n]+)/i);
    const val = (nameMatch?.[1] || nameMatch?.[2] || '').trim();
    if (val) return val;
  }
  return '';
}

function extractNewBookReportLinks(htmlText: string, plainText: string): string[] {
  const combined = `${htmlText}\n${plainText}`.replace(/&amp;/gi, '&');
  const matches =
    combined.match(
      /https:\/\/[a-z0-9.-]*(?:newbook\.cloud|newbook\.com\.au|newbookpms\.com)\/[^\s"'<>)\]]+/gi
    ) ?? [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?]+$/, '');
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      unique.push(cleaned);
    }
  }
  return unique;
}

function extractParts(
  payload?: GmailPart,
  fallbackSubject?: string
): {
  plainText: string;
  htmlText: string;
  attachments: GmailAttachmentMeta[];
} {
  let plainText = '';
  let htmlText = '';
  const attachments: GmailAttachmentMeta[] = [];

  const walk = (part?: GmailPart) => {
    if (!part) return;

    const rawMime = (part.mimeType || '').toLowerCase();
    let filename = part.filename?.trim() || extractHeaderFilename(part.headers);
    if (
      !filename &&
      part.body?.attachmentId &&
      (rawMime === 'application/pdf' ||
        rawMime === 'text/csv' ||
        rawMime.includes('spreadsheetml') ||
        rawMime.includes('ms-excel'))
    ) {
      const ext =
        rawMime === 'application/pdf'
          ? '.pdf'
          : rawMime === 'text/csv'
          ? '.csv'
          : '.xlsx';
      const stem = (fallbackSubject || 'Stay list')
        .replace(/^(?:fw|fwd|re)\s*:\s*/gi, '')
        .trim()
        .slice(0, 70);
      filename = `${stem || 'Stay list'}${ext}`;
    }

    if (filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: Number(part.body.size || 0),
      });
    } else if (filename && part.body?.data) {
      attachments.push({
        attachmentId: `inline:${attachments.length}`,
        filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: Number(part.body.size || part.body.data.length || 0),
        inlineData: part.body.data,
      });
    } else if (part.body?.data) {
      if (part.mimeType === 'text/plain') {
        plainText += (plainText ? '\n' : '') + decodeBase64UrlUtf8(part.body.data);
      } else if (part.mimeType === 'text/html') {
        htmlText += (htmlText ? '\n' : '') + decodeBase64UrlUtf8(part.body.data);
      }
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(payload);
  return { plainText, htmlText, attachments };
}

function hasAttachmentParts(payload?: GmailPart): boolean {
  if (!payload) return false;
  const filename = payload.filename?.trim() || extractHeaderFilename(payload.headers);
  if (filename && (payload.body?.attachmentId || payload.body?.data)) return true;
  if (
    payload.body?.attachmentId &&
    /application\/pdf|text\/csv|spreadsheetml|ms-excel/i.test(payload.mimeType || '')
  ) {
    return true;
  }
  if (Array.isArray(payload.parts)) {
    return payload.parts.some((p) => hasAttachmentParts(p));
  }
  return false;
}

interface GoogleApiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    errors?: Array<{
      domain?: string;
      reason?: string;
      message?: string;
    }>;
  };
}

const QUOTA_ERROR_PATTERN =
  /quota|rateLimit|userRateLimitExceeded|rateLimitExceeded|dailyLimitExceeded|too many requests|units per minute|total query cost|resource_exhausted/i;

function isQuotaOrRateLimitResponse(status: number, payload: GoogleApiErrorPayload | null): boolean {
  if (status === 429) return true;
  if (status !== 403 || !payload?.error) return false;
  const reasons = (payload.error.errors ?? [])
    .map((e) => `${e.reason ?? ''} ${e.domain ?? ''} ${e.message ?? ''}`)
    .join(' ');
  const combined = `${payload.error.status ?? ''} ${payload.error.message ?? ''} ${reasons}`;
  return QUOTA_ERROR_PATTERN.test(combined);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Pace Gmail API requests (max 3 concurrent, >=110ms between starts) to stay well within per-user quota
const MAX_CONCURRENT_GMAIL_REQUESTS = 3;
const MIN_GMAIL_START_INTERVAL_MS = 110;
let activeGmailRequests = 0;
let nextAllowedGmailStartMs = 0;
const gmailWaitQueue: Array<() => void> = [];

async function runWithGmailThrottle<T>(task: () => Promise<T>): Promise<T> {
  if (activeGmailRequests >= MAX_CONCURRENT_GMAIL_REQUESTS) {
    await new Promise<void>((resolve) => {
      gmailWaitQueue.push(resolve);
    });
  }
  activeGmailRequests++;
  try {
    const now = Date.now();
    const waitMs = Math.max(0, nextAllowedGmailStartMs - now);
    nextAllowedGmailStartMs = Math.max(now, nextAllowedGmailStartMs) + MIN_GMAIL_START_INTERVAL_MS;
    if (waitMs > 0) {
      await sleepMs(waitMs);
    }
    return await task();
  } finally {
    activeGmailRequests--;
    const next = gmailWaitQueue.shift();
    if (next) next();
  }
}

const MAX_GMAIL_DETAIL_CACHE_ENTRIES = 160;
const gmailDetailCache = new Map<string, GmailMessageDetail>();
const inFlightGmailDetails = new Map<string, Promise<GmailMessageDetail>>();

function getDetailCacheKey(accessToken: string, messageId: string): string {
  return `${accessToken.slice(-12)}:${messageId}`;
}

function setCachedGmailDetail(key: string, detail: GmailMessageDetail): void {
  if (gmailDetailCache.has(key)) {
    gmailDetailCache.delete(key);
  } else if (gmailDetailCache.size >= MAX_GMAIL_DETAIL_CACHE_ENTRIES) {
    const oldestKey = gmailDetailCache.keys().next().value;
    if (oldestKey) gmailDetailCache.delete(oldestKey);
  }
  gmailDetailCache.set(key, detail);
}

export interface GmailUsageSnapshot {
  requestsLastMinute: number;
  unitsUsedLastMinute: number;
  unitsLimitPerMinute: number;
  unitsRemainingMinute: number;
  remainingPercent: number;
  isRateLimited: boolean;
  resetsAtMs: number | null;
  nextSlotFreesAtMs: number | null;
}

export const HBA_USAGE_UPDATED_EVENT = 'hba:usage-updated';

function emitUsageUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(HBA_USAGE_UPDATED_EVENT));
  }
}

const GMAIL_MINUTE_WINDOW_MS = 60_000;
// Gmail API per-user rolling minute query budget (5 units per messages.list / messages.get / attachments.get)
const GMAIL_USER_UNITS_PER_MINUTE = 15_000;
const gmailMinuteEvents: Array<{ timestampMs: number; units: number }> = [];
let gmailRateLimitedUntilMs = 0;

function pruneGmailMinuteEvents(nowMs: number): void {
  const cutoff = nowMs - GMAIL_MINUTE_WINDOW_MS;
  while (gmailMinuteEvents.length > 0 && gmailMinuteEvents[0].timestampMs <= cutoff) {
    gmailMinuteEvents.shift();
  }
}

function recordGmailQueryUnits(units = 5): void {
  const nowMs = Date.now();
  pruneGmailMinuteEvents(nowMs);
  gmailMinuteEvents.push({ timestampMs: nowMs, units });
  emitUsageUpdated();
}

export function getGmailUsageSnapshot(nowMs = Date.now()): GmailUsageSnapshot {
  pruneGmailMinuteEvents(nowMs);
  const requestsLastMinute = gmailMinuteEvents.length;
  const unitsUsedLastMinute = gmailMinuteEvents.reduce((sum, e) => sum + e.units, 0);
  const isRateLimited = gmailRateLimitedUntilMs > nowMs;

  const unitsRemainingMinute = isRateLimited
    ? 0
    : Math.max(0, GMAIL_USER_UNITS_PER_MINUTE - unitsUsedLastMinute);
  const remainingPercent = isRateLimited
    ? 0
    : Math.max(
        0,
        Math.min(
          100,
          Math.round(
            ((GMAIL_USER_UNITS_PER_MINUTE - unitsUsedLastMinute) / GMAIL_USER_UNITS_PER_MINUTE) *
              100
          )
        )
      );

  const oldestMs =
    gmailMinuteEvents.length > 0 ? gmailMinuteEvents[0].timestampMs : null;
  const newestMs =
    gmailMinuteEvents.length > 0
      ? gmailMinuteEvents[gmailMinuteEvents.length - 1].timestampMs
      : null;

  const resetsAtMs = isRateLimited
    ? gmailRateLimitedUntilMs
    : newestMs
    ? newestMs + GMAIL_MINUTE_WINDOW_MS
    : null;

  return {
    requestsLastMinute,
    unitsUsedLastMinute,
    unitsLimitPerMinute: GMAIL_USER_UNITS_PER_MINUTE,
    unitsRemainingMinute,
    remainingPercent,
    isRateLimited,
    resetsAtMs,
    nextSlotFreesAtMs: oldestMs ? oldestMs + GMAIL_MINUTE_WINDOW_MS : null,
  };
}

async function googleFetch(url: string, accessToken: string): Promise<Response> {
  const isGmailApi = url.includes('gmail.googleapis.com');
  const maxRetries = 3;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const executeFetch = () => {
      if (isGmailApi) {
        recordGmailQueryUnits(5);
      }
      return fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    };

    const res = isGmailApi ? await runWithGmailThrottle(executeFetch) : await executeFetch();
    if (res.ok) {
      if (isGmailApi && gmailRateLimitedUntilMs > 0 && gmailRateLimitedUntilMs <= Date.now()) {
        gmailRateLimitedUntilMs = 0;
        emitUsageUpdated();
      }
      return res;
    }

    let parsedError: GoogleApiErrorPayload | null = null;
    try {
      parsedError = (await res.json()) as GoogleApiErrorPayload;
    } catch {
      parsedError = null;
    }

    const apiMessage = parsedError?.error?.message?.trim() || '';

    if (isQuotaOrRateLimitResponse(res.status, parsedError)) {
      const retryAfterHeader = Number.parseFloat(res.headers.get('Retry-After') ?? '');
      if (isGmailApi) {
        const cooldownMs =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(retryAfterHeader * 1000, 120_000)
            : GMAIL_MINUTE_WINDOW_MS;
        gmailRateLimitedUntilMs = Date.now() + cooldownMs;
        emitUsageUpdated();
      }

      if (attempt < maxRetries) {
        const baseDelayMs =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(retryAfterHeader * 1000, 10_000)
            : [1_800, 4_000, 7_500][attempt] ?? 5_000;
        const jitterMs = Math.floor(Math.random() * 400);
        await sleepMs(baseDelayMs + jitterMs);
        continue;
      }

      throw new WorkspaceQuotaError(
        'Gmail API per-minute query limit was temporarily reached. Your Google sign-in and read permissions are still active — please wait about 30–60 seconds and click Update again.',
        res.status
      );
    }

    if (res.status === 401 || res.status === 403) {
      let reason =
        res.status === 401
          ? 'Your Google session expired. Please sign in with Google again.'
          : 'Permission was not granted for Gmail or Google Drive. Please sign in with Google and allow read access.';
      if (apiMessage) {
        reason = `${reason} (${apiMessage})`;
      }
      throw new WorkspaceAuthError(reason, res.status);
    }

    throw new Error(apiMessage || `Google API request failed (HTTP ${res.status}).`);
  }

  throw new WorkspaceQuotaError(
    'Gmail API per-minute query limit was temporarily reached. Please wait about 30–60 seconds and try again.',
    429
  );
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read downloaded Google Drive file.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export const googleWorkspaceService = {
  async listGmailMessageIds(
    accessToken: string,
    options?: { query?: string; maxResults?: number }
  ): Promise<Array<{ id: string; threadId: string }>> {
    const params = new URLSearchParams({
      maxResults: String(options?.maxResults ?? 15),
    });
    if (options?.query?.trim()) {
      params.set('q', options.query.trim());
    }

    const listRes = await googleFetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
      accessToken
    );
    const listData = (await listRes.json()) as {
      messages?: Array<{ id: string; threadId: string }>;
    };
    return listData.messages ?? [];
  },

  async listGmailMessages(
    accessToken: string,
    options?: { query?: string; maxResults?: number }
  ): Promise<GmailMessageSummary[]> {
    const refs = await this.listGmailMessageIds(accessToken, {
      query: options?.query,
      maxResults: options?.maxResults ?? 15,
    });
    if (refs.length === 0) return [];

    const summaries: GmailMessageSummary[] = [];
    for (let i = 0; i < refs.length; i += MAX_CONCURRENT_GMAIL_REQUESTS) {
      const chunk = refs.slice(i, i + MAX_CONCURRENT_GMAIL_REQUESTS);
      const batch = await Promise.all(
        chunk.map(async (ref): Promise<GmailMessageSummary | null> => {
          const cached = gmailDetailCache.get(getDetailCacheKey(accessToken, ref.id));
          if (cached) {
            return {
              id: cached.id,
              threadId: cached.threadId || ref.threadId,
              subject: cached.subject,
              from: cached.from,
              to: cached.to,
              date: cached.date,
              snippet: cached.snippet,
              labelIds: cached.labelIds,
              isUnread: cached.isUnread,
              hasAttachments: cached.hasAttachments,
            };
          }

          try {
            const msgRes = await googleFetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
                ref.id
              )}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
              accessToken
            );
            const msg = (await msgRes.json()) as GmailMessageResponse;
            const headers = msg.payload?.headers;
            const labelIds = msg.labelIds ?? [];
            const payloadMime = (msg.payload?.mimeType || '').toLowerCase();
            return {
              id: msg.id,
              threadId: msg.threadId ?? ref.threadId,
              subject: getHeader(headers, 'Subject') || '(No subject)',
              from: getHeader(headers, 'From') || 'Unknown sender',
              to: getHeader(headers, 'To') || '',
              date: getHeader(headers, 'Date') || '',
              snippet: msg.snippet ?? '',
              labelIds,
              isUnread: labelIds.includes('UNREAD'),
              hasAttachments:
                payloadMime.startsWith('multipart/mixed') || hasAttachmentParts(msg.payload),
            };
          } catch (err) {
            if (err instanceof WorkspaceAuthError || err instanceof WorkspaceQuotaError) {
              throw err;
            }
            return null;
          }
        })
      );

      for (const item of batch) {
        if (item) summaries.push(item);
      }
    }

    return summaries;
  },

  async getGmailMessageDetail(
    accessToken: string,
    messageId: string
  ): Promise<GmailMessageDetail> {
    const cacheKey = getDetailCacheKey(accessToken, messageId);
    const cached = gmailDetailCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const existingInFlight = inFlightGmailDetails.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const fetchPromise = (async (): Promise<GmailMessageDetail> => {
      const res = await googleFetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
          messageId
        )}?format=full`,
        accessToken
      );
      const msg = (await res.json()) as GmailMessageResponse;
      const headers = msg.payload?.headers;
      const subject = getHeader(headers, 'Subject') || '(No subject)';
      const labelIds = msg.labelIds ?? [];
      const { plainText, htmlText, attachments } = extractParts(msg.payload, subject);
      const reportLinks = extractNewBookReportLinks(htmlText, plainText);
      const bodyText =
        plainText.trim() ||
        (htmlText.trim() ? stripHtmlToPlainText(htmlText) : '') ||
        msg.snippet ||
        '(Empty message body)';

      const detail: GmailMessageDetail = {
        id: msg.id,
        threadId: msg.threadId ?? '',
        subject,
        from: getHeader(headers, 'From') || 'Unknown sender',
        to: getHeader(headers, 'To') || '',
        date: getHeader(headers, 'Date') || '',
        snippet: msg.snippet ?? '',
        labelIds,
        isUnread: labelIds.includes('UNREAD'),
        hasAttachments: attachments.length > 0,
        bodyText,
        attachments,
        reportLinks,
      };
      setCachedGmailDetail(cacheKey, detail);
      return detail;
    })();

    inFlightGmailDetails.set(cacheKey, fetchPromise);
    try {
      return await fetchPromise;
    } finally {
      inFlightGmailDetails.delete(cacheKey);
    }
  },

  async downloadGmailAttachment(
    accessToken: string,
    messageId: string,
    attachment: GmailAttachmentMeta
  ): Promise<DownloadedWorkspaceFile> {
    let rawBase64Url = attachment.inlineData;
    let rawSize = attachment.size;

    if (!rawBase64Url) {
      const res = await googleFetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
          messageId
        )}/attachments/${encodeURIComponent(attachment.attachmentId)}`,
        accessToken
      );
      const data = (await res.json()) as { data?: string; size?: number };
      if (!data.data) {
        throw new Error('Gmail attachment returned empty content.');
      }
      rawBase64Url = data.data;
      rawSize = Number(data.size || attachment.size || 0);
    }

    const fileBase64 = base64UrlToStandardBase64(rawBase64Url);
    const isPdfPayload =
      attachment.mimeType === 'application/pdf' ||
      /\.pdf$/i.test(attachment.filename) ||
      fileBase64.startsWith('JVBERi0');

    const resolvedMimeType = isPdfPayload
      ? 'application/pdf'
      : attachment.mimeType || 'application/octet-stream';
    const resolvedFileName =
      isPdfPayload && !/\.pdf$/i.test(attachment.filename)
        ? `${attachment.filename}.pdf`
        : attachment.filename;

    const isTextLike =
      !isPdfPayload &&
      (resolvedMimeType.startsWith('text/') ||
        /\.(csv|txt|md|markdown|json|tsv|html|xml)$/i.test(resolvedFileName));

    return {
      fileName: resolvedFileName,
      mimeType: resolvedMimeType,
      fileBase64,
      contentText: isTextLike ? decodeBase64UrlUtf8(rawBase64Url) : undefined,
      sizeBytes: Number(rawSize || 0),
    };
  },

  async listDriveFiles(
    accessToken: string,
    options?: {
      query?: string;
      filterType?: 'all' | 'pdf' | 'spreadsheets' | 'docs' | 'images';
      pageSize?: number;
    }
  ): Promise<DriveFileItem[]> {
    const clauses: string[] = ['trashed = false'];
    const trimmed = options?.query?.trim();
    if (trimmed) {
      const escaped = trimmed.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      clauses.push(`name contains '${escaped}'`);
    }

    if (options?.filterType === 'pdf') {
      clauses.push(`mimeType = 'application/pdf'`);
    } else if (options?.filterType === 'spreadsheets') {
      clauses.push(
        `(mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'text/csv' or mimeType = 'text/tab-separated-values' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType = 'application/vnd.ms-excel')`
      );
    } else if (options?.filterType === 'docs') {
      clauses.push(
        `(mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword' or mimeType = 'application/rtf' or mimeType = 'text/rtf' or mimeType = 'text/plain' or mimeType = 'text/markdown' or mimeType = 'text/html')`
      );
    } else if (options?.filterType === 'images') {
      clauses.push(`mimeType contains 'image/'`);
    }

    const params = new URLSearchParams({
      q: clauses.join(' and '),
      pageSize: String(options?.pageSize ?? 30),
      orderBy: 'modifiedTime desc',
      fields:
        'files(id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName,emailAddress))',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });

    const res = await googleFetch(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      accessToken
    );
    const data = (await res.json()) as {
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        modifiedTime?: string;
        size?: string;
        webViewLink?: string;
        owners?: Array<{ displayName?: string; emailAddress?: string }>;
      }>;
    };

    return (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime ?? '',
      size: f.size ? Number(f.size) : undefined,
      webViewLink: f.webViewLink,
      ownerName: f.owners?.[0]?.displayName || f.owners?.[0]?.emailAddress || undefined,
      isFolder: f.mimeType === 'application/vnd.google-apps.folder',
      isGoogleWorkspaceDoc: f.mimeType.startsWith('application/vnd.google-apps.'),
    }));
  },

  async downloadDriveFile(
    accessToken: string,
    file: DriveFileItem,
    options?: { preferRichOfficeExport?: boolean }
  ): Promise<DownloadedWorkspaceFile> {
    if (file.isFolder) {
      throw new Error('Folders cannot be imported directly. Select an individual file.');
    }

    // Google Docs / Sheets / Slides need Drive export endpoint
    if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
      if (options?.preferRichOfficeExport) {
        try {
          const xlsxMime =
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          const res = await googleFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(xlsxMime)}`,
            accessToken
          );
          const blob = await res.blob();
          const fileName = file.name.toLowerCase().endsWith('.xlsx')
            ? file.name
            : `${file.name}.xlsx`;
          return {
            fileName,
            mimeType: xlsxMime,
            fileBase64: await blobToBase64(blob),
            sizeBytes: blob.size,
          };
        } catch (err) {
          if (err instanceof WorkspaceAuthError) throw err;
          // Fall back to CSV export below if XLSX export exceeds limit
        }
      }

      const res = await googleFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent('text/csv')}`,
        accessToken
      );
      const text = await res.text();
      const fileName = file.name.toLowerCase().endsWith('.csv') ? file.name : `${file.name}.csv`;
      const blob = new Blob([text], { type: 'text/csv' });
      return {
        fileName,
        mimeType: 'text/csv',
        contentText: text,
        fileBase64: await blobToBase64(blob),
        sizeBytes: blob.size,
      };
    }

    if (file.mimeType === 'application/vnd.google-apps.document') {
      if (options?.preferRichOfficeExport) {
        try {
          const docxMime =
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          const res = await googleFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(docxMime)}`,
            accessToken
          );
          const blob = await res.blob();
          const fileName = file.name.toLowerCase().endsWith('.docx')
            ? file.name
            : `${file.name}.docx`;
          return {
            fileName,
            mimeType: docxMime,
            fileBase64: await blobToBase64(blob),
            sizeBytes: blob.size,
          };
        } catch (err) {
          if (err instanceof WorkspaceAuthError) throw err;
          // Fall back to plain text export below
        }
      }
    }

    if (
      file.mimeType === 'application/vnd.google-apps.document' ||
      file.mimeType === 'application/vnd.google-apps.presentation'
    ) {
      const res = await googleFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent('text/plain')}`,
        accessToken
      );
      const text = await res.text();
      const fileName = file.name.toLowerCase().endsWith('.txt') ? file.name : `${file.name}.txt`;
      const blob = new Blob([text], { type: 'text/plain' });
      return {
        fileName,
        mimeType: 'text/plain',
        contentText: text,
        fileBase64: await blobToBase64(blob),
        sizeBytes: blob.size,
      };
    }

    // Standard binary / text Drive files (PDF, CSV, TXT, MD, DOC, DOCX, XLS, XLSX, RTF, PNG, JPG, WEBP, GIF, BMP, etc.)
    const res = await googleFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
      accessToken
    );
    const blob = await res.blob();
    const isTextLike =
      file.mimeType.startsWith('text/') ||
      /\.(csv|txt|md|markdown|json|tsv|html|htm|xml|yaml|yml|log)$/i.test(file.name);
    const contentText = isTextLike ? await blob.text() : undefined;
    const fileBase64 = await blobToBase64(blob);

    return {
      fileName: file.name,
      mimeType: file.mimeType || blob.type || 'application/octet-stream',
      fileBase64,
      contentText,
      sizeBytes: blob.size,
    };
  },
};
