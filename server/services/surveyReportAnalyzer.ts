import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  DailyReportBriefing,
  KnowledgeSource,
  OperationalResolutionStatus,
  PropertyId,
  SavedReportFile,
  SurveyAnalysisSummary,
  SurveyIssueItem,
  SurveyPraiseItem,
  SurveyResponseEntry,
  SurveyScores,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import { BriefingForbiddenError, BriefingNotFoundError } from './dailyBriefingStore.ts';
import { extractUploadedFileContent } from './fileContentExtractor.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import { listPermittedKnowledgeSources } from './knowledgeStore.ts';
import {
  getLatestAiEnabledReportsForPropertyAsync,
  getRawReportBytesForProperty,
} from './reportDirectoryStore.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';

const SURVEY_STATE_DIR = path.resolve(process.cwd(), 'data', 'daily-briefings');
const SURVEY_MODEL = 'gemini-4-hydrogen';

const MONTH_INDEX: Record<string, string> = {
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

interface PersistedIssueState {
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
  aiTitle?: string;
  aiCategory?: string;
  aiSeverity?: 'High' | 'Medium' | 'Low';
  aiRecommendedAction?: string;
}

interface PersistedPraiseEnrichment {
  staffMentioned?: string;
  category?: string;
}

interface PersistedSurveyStateFile {
  propertyId: PropertyId;
  aiAnalyzedAt?: string | null;
  aiExecutiveSummary?: string | null;
  aiAnalyzedResponseCount?: number;
  aiAnalyzedReportIds?: string[];
  issueStates: Record<string, PersistedIssueState>;
  praiseEnrichments?: Record<string, PersistedPraiseEnrichment>;
}

const VALID_STATUSES = new Set<OperationalResolutionStatus>(['Open', 'Investigated', 'Done']);

function resolveSurveyStatePath(propertyId: PropertyId): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.resolve(SURVEY_STATE_DIR, `${safeProp}-surveys.json`);
  if (!filePath.startsWith(SURVEY_STATE_DIR + path.sep)) {
    throw new Error('Invalid property survey state path.');
  }
  return filePath;
}

function resolvePropertyBriefingPath(propertyId: PropertyId): string {
  const safeProp = propertyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.resolve(SURVEY_STATE_DIR, `${safeProp}.json`);
  if (!filePath.startsWith(SURVEY_STATE_DIR + path.sep)) {
    throw new Error('Invalid property briefing path.');
  }
  return filePath;
}

function loadSurveyState(propertyId: PropertyId): PersistedSurveyStateFile {
  try {
    const filePath = resolveSurveyStatePath(propertyId);
    if (!fs.existsSync(filePath)) {
      return { propertyId, issueStates: {}, praiseEnrichments: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<PersistedSurveyStateFile>;
    return {
      propertyId,
      aiAnalyzedAt: typeof parsed.aiAnalyzedAt === 'string' ? parsed.aiAnalyzedAt : null,
      aiExecutiveSummary:
        typeof parsed.aiExecutiveSummary === 'string' ? parsed.aiExecutiveSummary : null,
      aiAnalyzedResponseCount:
        typeof parsed.aiAnalyzedResponseCount === 'number'
          ? parsed.aiAnalyzedResponseCount
          : undefined,
      aiAnalyzedReportIds: Array.isArray(parsed.aiAnalyzedReportIds)
        ? parsed.aiAnalyzedReportIds
        : [],
      issueStates:
        parsed.issueStates && typeof parsed.issueStates === 'object' ? parsed.issueStates : {},
      praiseEnrichments:
        parsed.praiseEnrichments && typeof parsed.praiseEnrichments === 'object'
          ? parsed.praiseEnrichments
          : {},
    };
  } catch {
    return { propertyId, issueStates: {}, praiseEnrichments: {} };
  }
}

function saveSurveyState(state: PersistedSurveyStateFile): void {
  try {
    fs.mkdirSync(SURVEY_STATE_DIR, { recursive: true });
    const filePath = resolveSurveyStatePath(state.propertyId);
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.error(
      '[SurveyAnalyzer] Failed to persist survey state:',
      err instanceof Error ? err.message : err
    );
  }
}

function isSurveyReport(rep: SavedReportFile): boolean {
  if (rep.category === 'Guest Surveys') return true;
  const nameHay = `${rep.fileName} ${rep.title}`.toLowerCase();
  if (/survey|feedback|guest.?review|nps|satisfaction/.test(nameHay)) return true;
  const textSample = (rep.contentText ?? '').slice(0, 1600);
  return /Surveys[_\s]+Results[_\s]+(?:List|Report)/i.test(textSample);
}

function isKnowledgeSurveySource(src: KnowledgeSource): boolean {
  if (src.isDemonstrationSample) return false;
  if (src.reviewStatus === 'Superseded' || src.approvalStatus === 'Superseded') return false;
  const nameHay = `${src.title} ${src.originalFileName ?? ''} ${src.summary ?? ''}`.toLowerCase();
  const textSample = (src.contentText ?? '').slice(0, 1800);
  if (/Surveys[_\s]+Results[_\s]+(?:List|Report)/i.test(textSample)) return true;
  if (/survey|feedback|guest.?review|nps|satisfaction/.test(nameHay)) {
    return /\(Booking #\d+\)|Answered For|Overall Satisfaction|How\s+satisfied/i.test(
      src.contentText ?? ''
    );
  }
  return false;
}

function normalizeKnowledgeSurveySeriesKey(src: KnowledgeSource): string {
  const base = (src.originalFileName || src.title || src.id)
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/\(\s*\d+\s*\)\s*$/, '')
    .replace(/[_\s-]+copy.*$/, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || src.id;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseAnsweredDateToIso(
  rawAnswered: string,
  fallbackDate: string
): { isoDate: string; sortMs: number } {
  const normalized = rawAnswered.replace(/\s+/g, ' ').trim();
  const m = normalized.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})(?:\s+(\d{1,2}):(\d{2})(?:\s*([APap][Mm]))?)?/
  );
  if (m) {
    const day = m[1].padStart(2, '0');
    const mon = MONTH_INDEX[m[2].toLowerCase()];
    const year = m[3];
    let hourNum = m[4] ? Number.parseInt(m[4], 10) : 12;
    const ampm = m[6]?.toLowerCase();
    if (ampm === 'pm' && hourNum < 12) hourNum += 12;
    if (ampm === 'am' && hourNum === 12) hourNum = 0;
    const hh = String(hourNum).padStart(2, '0');
    const mm = (m[5] ?? '00').padStart(2, '0');
    if (mon) {
      const isoDate = `${year}-${mon}-${day}`;
      const sortMs = Date.parse(`${isoDate}T${hh}:${mm}:00Z`);
      return { isoDate, sortMs: Number.isFinite(sortMs) ? sortMs : 0 };
    }
  }

  const dmySlash = normalized.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](20\d{2})(?:\s+(\d{1,2}):(\d{2}))?/
  );
  if (dmySlash) {
    const day = dmySlash[1].padStart(2, '0');
    const mon = dmySlash[2].padStart(2, '0');
    const year = dmySlash[3];
    const hh = (dmySlash[4] ?? '12').padStart(2, '0');
    const mm = (dmySlash[5] ?? '00').padStart(2, '0');
    const isoDate = `${year}-${mon}-${day}`;
    const sortMs = Date.parse(`${isoDate}T${hh}:${mm}:00Z`);
    return { isoDate, sortMs: Number.isFinite(sortMs) ? sortMs : 0 };
  }

  const parsed = Date.parse(normalized);
  if (Number.isFinite(parsed)) {
    return { isoDate: new Date(parsed).toISOString().slice(0, 10), sortMs: parsed };
  }
  return { isoDate: fallbackDate, sortMs: Date.parse(fallbackDate) || 0 };
}

function cleanGuestName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

function cleanCommentText(raw: string): string {
  let cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, '')
    .replace(
      /We would be pleased to hear any recommendations or comments you think need our attention\.?(?:\s*\(No Department\))?/gi,
      ''
    )
    .replace(/:[a-z0-9_+-]{2,24}:/gi, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Fix common PDF line-wrap concatenations gently where lowercase meets uppercase after period
  cleaned = cleaned.replace(/([a-z]{3,})\.([A-Z])/g, '$1. $2');
  return cleaned;
}

function extractSiteMention(comment: string): string | undefined {
  const siteMatch = comment.match(
    /\b(site|cabin|villa|unit|bay|gate|block|amenities)\s*(?:at\s*)?(?:no\.?\s*|#)?([A-Za-z0-9-]{1,8})\b/i
  );
  if (siteMatch && /\d/.test(siteMatch[2])) {
    const rawLabel = siteMatch[1];
    const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1).toLowerCase();
    return `${label} ${siteMatch[2]}`;
  }
  const bracketSite = comment.match(/\[(\d{1,3}[A-Za-z]?)\]/);
  if (bracketSite) {
    return `Site ${bracketSite[1]}`;
  }
  return undefined;
}

function parseScoreToken(tok: string): number | null {
  const clean = tok.trim().toLowerCase();
  if (!clean || clean === 'n/a' || clean === '-' || clean === 'na') return null;
  const num = Number.parseFloat(clean);
  return Number.isFinite(num) ? num : null;
}

interface RawParsedSurvey {
  entry: SurveyResponseEntry;
  sortMs: number;
}

interface AggregateReportTotals {
  totalResponses: number;
  averages: Partial<Record<keyof SurveyScores, number | null>>;
}

function computeScoreStats(scores: SurveyScores): {
  averageScore: number | null;
  lowestScore: number | null;
  numericCount: number;
} {
  const numericScores = Object.values(scores).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  if (numericScores.length === 0) {
    return { averageScore: null, lowestScore: null, numericCount: 0 };
  }
  const averageScore =
    Math.round((numericScores.reduce((a, b) => a + b, 0) / numericScores.length) * 10) / 10;
  const lowestScore = Math.min(...numericScores);
  return { averageScore, lowestScore, numericCount: numericScores.length };
}

/**
 * Format 1: NewBook "Surveys Results List" PDF (per-booking 7-score rows + optional written comments).
 */
function parseNewBookSurveyListPdfText(input: {
  rawText: string;
  sourceName: string;
  fallbackDate: string;
}): {
  entries: RawParsedSurvey[];
  reportPeriodLabel?: string;
  printedAtLabel?: string;
} {
  const { rawText, sourceName, fallbackDate } = input;
  const printedMatch = rawText.match(
    /Printed\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}\s+\d{1,2}:\d{2})\s+Surveys[_\s]+Results[_\s]+(?:List|Report)(?:\.pdf)?/i
  );
  const periodMatch = rawText.match(
    /Surveys[_\s]+Results[_\s]+(?:List|Report)\s*(Between\s+[^\n\r]+?\(Inclusive\))/i
  );

  // Detect how many rating question columns exist in the table header (7 in standard NewBook BSCP template)
  const firstHeaderBlock = rawText.match(
    /Answered For\s+Answered By\s+Answered On([\s\S]*?)(?=\(Booking #\d+\))/i
  );
  const questionMatches = firstHeaderBlock?.[1]?.match(/\?/g);
  const expectedScoreCols =
    questionMatches && questionMatches.length >= 3 && questionMatches.length <= 10
      ? questionMatches.length
      : 7;

  // Strip page boundary headers/footers seamlessly so multi-page comments join cleanly
  const stripped = rawText
    .replace(/---\s*Page\s+\d+\s+of\s+\d+\s*---/gi, '\n')
    .replace(
      /Printed\s+\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}\s+\d{1,2}:\d{2}\s+Surveys[_\s]+Results[_\s]+(?:List|Report)(?:\.pdf)?\s*-\s*Powered By Newbook\s+Page\s+\d+\s+of\s+\d+/gi,
      '\n'
    )
    .replace(
      /Surveys\s+Results\s+List\s*Between\s+[\s\S]*?\(Inclusive\)\s*[^\n(]*?(?=Answered For|\(Booking #)/gi,
      '\n'
    )
    .replace(
      /Answered For\s+Answered By\s+Answered On\s+How\s*satisfied[\s\S]*?\?(?=\s*(?:\(Booking #|We would be pleased|[A-Z0-9]))/gi,
      '\n'
    );

  // Specifically strip the standard 7-question NewBook header even if a page break split after the last '?'
  const headerCleaned = stripped.replace(
    /How\s+satisfied\s+are\s+you\s+overall[\s\S]*?accommodations\?/gi,
    '\n'
  );

  const scoreQuantifier = `{${expectedScoreCols}}`;
  const bookingHeaderRegex = new RegExp(
    `\\(Booking #(\\d+)\\)\\s*([\\s\\S]*?)\\(Guest #(\\d+)\\)\\s*([\\s\\S]*?)(\\d{1,2}\\s+[A-Za-z]{3,9}\\s+20\\d{2}(?:\\s+\\d{1,2}:\\d{2}(?:\\s*[APap][Mm])?)?)\\s+((?:(?:\\d{1,2}(?:\\.\\d+)?|n\\/a|-)\\s*)${scoreQuantifier})`,
    'gi'
  );

  const matches = Array.from(headerCleaned.matchAll(bookingHeaderRegex));
  const entries: RawParsedSurvey[] = [];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const bookingNum = m[1];
    const answeredFor = cleanGuestName(m[2]);
    const guestNum = m[3];
    const answeredBy = cleanGuestName(m[4]);
    const answeredAt = m[5].replace(/\s+/g, ' ').trim();
    const scoreTokens = m[6].trim().match(/\d{1,2}(?:\.\d+)?|n\/a|-/gi) ?? [];

    const commentStart = (m.index ?? 0) + m[0].length;
    const commentEnd =
      i + 1 < matches.length ? (matches[i + 1].index ?? headerCleaned.length) : headerCleaned.length;
    const rawCommentSlice = headerCleaned.slice(commentStart, commentEnd);
    const comment = cleanCommentText(rawCommentSlice);

    const scores: SurveyScores = {
      overall: scoreTokens[0] ? parseScoreToken(scoreTokens[0]) : null,
      staffService: scoreTokens[1] ? parseScoreToken(scoreTokens[1]) : null,
      cleanliness: scoreTokens[2] ? parseScoreToken(scoreTokens[2]) : null,
      amenities: scoreTokens[3] ? parseScoreToken(scoreTokens[3]) : null,
      layout: scoreTokens[4] ? parseScoreToken(scoreTokens[4]) : null,
      access: scoreTokens[5] ? parseScoreToken(scoreTokens[5]) : null,
      pricing: scoreTokens[6] ? parseScoreToken(scoreTokens[6]) : null,
    };

    const { averageScore, lowestScore } = computeScoreStats(scores);
    const { isoDate, sortMs } = parseAnsweredDateToIso(answeredAt, fallbackDate);
    const guestName = answeredFor || answeredBy || `Booking #${bookingNum}`;
    const site = comment ? extractSiteMention(comment) : undefined;

    entries.push({
      sortMs,
      entry: {
        id: `SURV-${bookingNum}`,
        bookingRef: `#${bookingNum}`,
        guestId: `#${guestNum}`,
        guestName,
        site,
        answeredAt,
        answeredDate: isoDate,
        scores,
        averageScore,
        lowestScore,
        comment,
        hasIssue: false,
        hasPraise: false,
        sourceReport: sourceName,
      },
    });
  }

  return {
    entries,
    reportPeriodLabel: periodMatch?.[1]?.replace(/\s+/g, ' ').trim(),
    printedAtLabel: printedMatch?.[1]?.replace(/\s+/g, ' ').trim(),
  };
}

/**
 * Format 2: NewBook "Surveys Results Report" PDF (scheduled emailed summary PDF with monthly/total
 * question averages on pages 1–3 + "Date | Answered For | Answered By | Answer" written responses).
 */
function parseNewBookSurveySummaryReportPdfText(input: {
  rawText: string;
  sourceName: string;
  fallbackDate: string;
}): {
  entries: RawParsedSurvey[];
  aggregateTotals?: AggregateReportTotals;
  reportPeriodLabel?: string;
  printedAtLabel?: string;
} {
  const { rawText, sourceName, fallbackDate } = input;
  const printedMatch = rawText.match(
    /Printed\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}\s+\d{1,2}:\d{2})\s+Surveys[_\s]+Results[_\s]+(?:List|Report)(?:\.pdf)?/i
  );
  const periodMatch = rawText.match(
    /Surveys[_\s]+Results[_\s]+(?:List|Report)\s*(Between\s+[^\n\r]+?\(Inclusive\))/i
  );

  // Clean page markers & running headers across all pages first
  const stripped = rawText
    .replace(/---\s*Page\s+\d+\s+of\s+\d+\s*---/gi, '\n')
    .replace(
      /Printed\s+\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}\s+\d{1,2}:\d{2}\s+Surveys[_\s]+Results[_\s]+(?:List|Report)(?:\.pdf)?\s*-\s*Powered By Newbook\s+Page\s+\d+\s+of\s+\d+/gi,
      '\n'
    );

  // 1. Parse Aggregate Question Summary Totals ("How satisfied ... ? ... Total: 84 8.86")
  const aggregateAverages: Partial<Record<keyof SurveyScores, number | null>> = {};
  let maxTotalCount = 0;

  const questionTotalRegex =
    /(How\s+satisfied[\s\S]{5,180}?\?)(?:\s*\([^)]*\))?[\s\S]{0,420}?Total:\s*(\d+)\s+(\d+(?:\.\d+)?|n\/a)/gi;
  for (const qm of stripped.matchAll(questionTotalRegex)) {
    const qText = qm[1].replace(/\s+/g, ' ').toLowerCase();
    const count = Number.parseInt(qm[2], 10);
    const avgVal = parseScoreToken(qm[3]);
    if (Number.isFinite(count) && count > maxTotalCount) {
      maxTotalCount = count;
    }
    const roundedAvg = avgVal !== null ? Math.round(avgVal * 100) / 100 : null;
    if (/\boverall\b/.test(qText)) {
      aggregateAverages.overall = roundedAvg;
    } else if (/\bservice\b|\bstaff\b/.test(qText)) {
      aggregateAverages.staffService = roundedAvg;
    } else if (/\bcleanliness\b|\bclean\b/.test(qText)) {
      aggregateAverages.cleanliness = roundedAvg;
    } else if (/\bamenities\b/.test(qText)) {
      aggregateAverages.amenities = roundedAvg;
    } else if (/\blayout\b|\bnavigability\b/.test(qText)) {
      aggregateAverages.layout = roundedAvg;
    } else if (/\baccess\b/.test(qText)) {
      aggregateAverages.access = roundedAvg;
    } else if (/\bpricing\b|\bprice\b/.test(qText)) {
      aggregateAverages.pricing = roundedAvg;
    }
  }

  // 2. Parse Individual Written Responses ("Date | Answered For | Answered By | Answer")
  const commentsCleaned = stripped.replace(
    /Date\s+Answered\s+For\s+Answered\s+By\s+Answer/gi,
    '\n'
  );

  const rowStartRegex =
    /(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}(?:\s+\d{1,2}:\d{2})?)\s+\(Booking #(\d+)\)\s*([\s\S]*?)\(Guest #(\d+)\)\s*/gi;

  const matches = Array.from(commentsCleaned.matchAll(rowStartRegex));
  const entries: RawParsedSurvey[] = [];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const answeredAt = m[1].replace(/\s+/g, ' ').trim();
    const bookingNum = m[2];
    const answeredFor = cleanGuestName(m[3]);
    const guestNum = m[4];

    const bodyStart = (m.index ?? 0) + m[0].length;
    const bodyEnd =
      i + 1 < matches.length
        ? (matches[i + 1].index ?? commentsCleaned.length)
        : commentsCleaned.length;
    const rawAfterGuest = commentsCleaned.slice(bodyStart, bodyEnd);

    let answeredBy = answeredFor;
    let rawComment = rawAfterGuest;

    if (answeredFor) {
      const namePattern = answeredFor
        .split(/\s+/)
        .filter(Boolean)
        .map(escapeRegExp)
        .join('\\s+');
      const prefixRe = new RegExp(`^\\s*(${namePattern})(?=\\s|$)\\s*`, 'i');
      const prefixMatch = rawAfterGuest.match(prefixRe);
      if (prefixMatch) {
        answeredBy = cleanGuestName(prefixMatch[1]) || answeredFor;
        rawComment = rawAfterGuest.slice(prefixMatch[0].length);
      } else {
        // Fallback when Answered By differs from Answered For: first short line is guest name
        const firstNewline = rawAfterGuest.indexOf('\n');
        if (firstNewline > 0 && firstNewline <= 45) {
          answeredBy = cleanGuestName(rawAfterGuest.slice(0, firstNewline));
          rawComment = rawAfterGuest.slice(firstNewline + 1);
        }
      }
    }

    const comment = cleanCommentText(rawComment);
    const scores: SurveyScores = {
      overall: null,
      staffService: null,
      cleanliness: null,
      amenities: null,
      layout: null,
      access: null,
      pricing: null,
    };

    const { isoDate, sortMs } = parseAnsweredDateToIso(answeredAt, fallbackDate);
    const guestName = answeredFor || answeredBy || `Booking #${bookingNum}`;
    const site = comment ? extractSiteMention(comment) : undefined;

    entries.push({
      sortMs,
      entry: {
        id: `SURV-${bookingNum}`,
        bookingRef: `#${bookingNum}`,
        guestId: `#${guestNum}`,
        guestName,
        site,
        answeredAt,
        answeredDate: isoDate,
        scores,
        averageScore: null,
        lowestScore: null,
        comment,
        hasIssue: false,
        hasPraise: false,
        sourceReport: sourceName,
      },
    });
  }

  return {
    entries,
    aggregateTotals:
      maxTotalCount > 0 || Object.keys(aggregateAverages).length > 0
        ? { totalResponses: maxTotalCount, averages: aggregateAverages }
        : undefined,
    reportPeriodLabel: periodMatch?.[1]?.replace(/\s+/g, ' ').trim(),
    printedAtLabel: printedMatch?.[1]?.replace(/\s+/g, ' ').trim(),
  };
}

function parseTabularSurveyRowsFromMatrix(
  headersRaw: string[],
  rows: string[][],
  sourceName: string,
  fallbackDate: string
): RawParsedSurvey[] {
  const headers = headersRaw.map((h) => h.toLowerCase().trim());
  if (headers.length === 0 || rows.length === 0) return [];

  const findCol = (re: RegExp) => headers.findIndex((h) => re.test(h));
  const guestCol = findCol(/guest|answered for|answered by|name|customer/);
  const bookingCol = findCol(/booking|reservation|ref/);
  const dateCol = findCol(/answered on|date|submitted|created/);
  const overallCol = findCol(/overall|rating|score|satisfaction/);
  const staffCol = findCol(/staff|service/);
  const cleanCol = findCol(/clean/);
  const amenCol = findCol(/amenit|facilit/);
  const layoutCol = findCol(/layout|navig/);
  const accessCol = findCol(/access/);
  const priceCol = findCol(/pric|value/);
  const commentCol = findCol(/comment|recommend|feedback|note|review|attention|answer\b/);

  const entries: RawParsedSurvey[] = [];
  rows.forEach((row, idx) => {
    const guestRaw = guestCol >= 0 ? row[guestCol] ?? '' : '';
    const bookingRaw = bookingCol >= 0 ? row[bookingCol] ?? '' : '';
    const dateRaw = dateCol >= 0 ? row[dateCol] ?? '' : fallbackDate;
    const comment = cleanCommentText(commentCol >= 0 ? row[commentCol] ?? '' : '');

    const bookingNumMatch = `${bookingRaw} ${guestRaw}`.match(/#?(\d{4,8})/);
    const bookingRef = bookingNumMatch ? `#${bookingNumMatch[1]}` : bookingRaw || undefined;
    const guestName =
      cleanGuestName(guestRaw.replace(/\(Booking #\d+\)/gi, '').replace(/\(Guest #\d+\)/gi, '')) ||
      `Survey Respondent ${idx + 1}`;

    const scores: SurveyScores = {
      overall: overallCol >= 0 ? parseScoreToken(row[overallCol] ?? '') : null,
      staffService: staffCol >= 0 ? parseScoreToken(row[staffCol] ?? '') : null,
      cleanliness: cleanCol >= 0 ? parseScoreToken(row[cleanCol] ?? '') : null,
      amenities: amenCol >= 0 ? parseScoreToken(row[amenCol] ?? '') : null,
      layout: layoutCol >= 0 ? parseScoreToken(row[layoutCol] ?? '') : null,
      access: accessCol >= 0 ? parseScoreToken(row[accessCol] ?? '') : null,
      pricing: priceCol >= 0 ? parseScoreToken(row[priceCol] ?? '') : null,
    };

    const { averageScore, lowestScore, numericCount } = computeScoreStats(scores);
    if (!comment && numericCount === 0) return;

    const { isoDate, sortMs } = parseAnsweredDateToIso(dateRaw, fallbackDate);

    entries.push({
      sortMs,
      entry: {
        id: bookingNumMatch ? `SURV-${bookingNumMatch[1]}` : `SURV-ROW-${sourceName}-${idx + 1}`,
        bookingRef,
        guestName,
        site: comment ? extractSiteMention(comment) : undefined,
        answeredAt: dateRaw || isoDate,
        answeredDate: isoDate,
        scores,
        averageScore,
        lowestScore,
        comment,
        hasIssue: false,
        hasPraise: false,
        sourceReport: sourceName,
      },
    });
  });

  return entries;
}

async function parseAnySurveyTextOrReport(input: {
  rawText: string;
  sourceName: string;
  fallbackDate: string;
  reportFile?: SavedReportFile;
  propertyId?: PropertyId;
}): Promise<{
  entries: RawParsedSurvey[];
  aggregateTotals?: AggregateReportTotals;
  reportPeriodLabel?: string;
  printedAtLabel?: string;
}> {
  const { rawText, sourceName, fallbackDate, reportFile, propertyId } = input;

  // Try Format 1 (Surveys Results List with inline 7-column scores)
  const listParsed = parseNewBookSurveyListPdfText({ rawText, sourceName, fallbackDate });
  // Try Format 2 (Surveys Results Report with aggregate summary tables + Date-first comments)
  const summaryParsed = parseNewBookSurveySummaryReportPdfText({
    rawText,
    sourceName,
    fallbackDate,
  });

  if (listParsed.entries.length > 0 && listParsed.entries.length >= summaryParsed.entries.length) {
    return {
      entries: listParsed.entries,
      aggregateTotals: summaryParsed.aggregateTotals,
      reportPeriodLabel: listParsed.reportPeriodLabel ?? summaryParsed.reportPeriodLabel,
      printedAtLabel: listParsed.printedAtLabel ?? summaryParsed.printedAtLabel,
    };
  }

  if (summaryParsed.entries.length > 0 || summaryParsed.aggregateTotals) {
    return summaryParsed;
  }

  // Try full spreadsheet/CSV extraction if raw report bytes exist on disk
  if (reportFile && propertyId) {
    const rawBuf = getRawReportBytesForProperty(propertyId, reportFile.id);
    if (rawBuf) {
      try {
        const extracted = await extractUploadedFileContent({
          fileName: reportFile.fileName,
          declaredMimeType: reportFile.mimeType,
          bytes: rawBuf.bytes,
        });
        if (extracted.sheets && extracted.sheets.length > 0) {
          const allSheetEntries: RawParsedSurvey[] = [];
          for (const sheet of extracted.sheets) {
            if (sheet.headers.length > 0 && sheet.rows.length > 0) {
              allSheetEntries.push(
                ...parseTabularSurveyRowsFromMatrix(
                  sheet.headers,
                  sheet.rows,
                  sourceName,
                  fallbackDate
                )
              );
            }
          }
          if (allSheetEntries.length > 0) {
            return { entries: allSheetEntries };
          }
        }
      } catch {
        // Fall through to previewRows
      }
    }
  }

  if (reportFile?.previewHeaders && reportFile.previewHeaders.length > 0) {
    return {
      entries: parseTabularSurveyRowsFromMatrix(
        reportFile.previewHeaders,
        reportFile.previewRows ?? [],
        sourceName,
        fallbackDate
      ),
    };
  }

  return { entries: [] };
}

const ISSUE_RULES: Array<{
  category: string;
  regex: RegExp;
  defaultTitle: string;
  recommendedAction: string;
  highIfMatch?: RegExp;
}> = [
  {
    category: 'Safety & Hazards',
    regex:
      /\b(dangerous|hazard|uprooted|fallen trees?|dead trees?|hand\s*rails?|safety|trip|slip|falls?\s*risk|sore knee|heavy fall|injury|exposed wire|broken step|very unsafe|pitch black|untethered dogs?)\b/i,
    defaultTitle: 'Safety / Accessibility Hazard Flagged in Survey',
    recommendedAction:
      'Inspect site/walkway hazard immediately with Maintenance and log corrective action.',
    highIfMatch:
      /\b(dangerous|hazard|uprooted|dead trees?|hand\s*rails?|safety|falls?\s*risk|heavy fall|very unsafe)\b/i,
  },
  {
    category: 'Cleanliness & Hygiene',
    regex:
      /\b(dirty|dirtiest|disgusting|mould\w*|mold\w*|grotty|filthy|smell|odour|odor|overflowing|over flowing|rubbish bins?|garbage bins?|rubbish laying|full bins|unclean|never (?:got |been )?cleaned|not cleaned|cleaned more frequently|wasn'?t serviced|not serviced|fridge.*emptied)\b/i,
    defaultTitle: 'Cleanliness, Rubbish Bins or Camp Kitchen Hygiene Issue',
    recommendedAction:
      'Audit amenities block, camp kitchen fridge, BBQs, and bin emptying schedule immediately.',
    highIfMatch:
      /\b(disgusting|dirtiest|mould\w*|mold\w*|grotty|filthy|overflowing|over flowing|never (?:got |been )?cleaned)\b/i,
  },
  {
    category: 'Showers & Amenities',
    regex:
      /\b(cold showers?|no hot water|hot showers?|showers? (?:are |were )?(?:awful|cold|lukewarm)|showers? need to be hotter|get hot water|poor flow|shower heads?|timed showers?|timer on the shower|showers? very confusing|button for the showers?|outdated|camp kitchen|more bbqs?|extra bbqs?|no kitchen|unisex block|sub-?standard|significant improvement|disability (?:amenities|shower)|key\s*pad.*not working|sink plug|more showers|\$1 in the dryer|amenities need updating|(?:upgrade|good)\s+(?:to\s+the\s+)?(?:facilities|toilet))\b/i,
    defaultTitle: 'Showers, Hot Water or Camp Kitchen / BBQ Amenities Feedback',
    recommendedAction:
      'Check hot water tempering/timers in amenities block and review camp kitchen/BBQ facilities.',
    highIfMatch: /\b(no hot water|cold showers?|key\s*pad.*not working|awful)\b/i,
  },
  {
    category: 'Sites, Grounds & Trees',
    regex:
      /\b(trees? (?:need|hanging)|trim a few trees|hang(?:ing)? low|scratch(?:ed)?\s*(?:on\s*top\s*of\s*)?(?:our\s*|your\s*)?(?:van|motor\s*home|caravan)|tv aerial|unlevel|not (?:overly )?level|need(?:s)? (?:to be )?levell?(?:ed|ing)|level out|uneven|big slope|slope to the beach|sloping site|worst site|far too tight|stupid lay\s*out|narrow site|skinny site|difficult to park|drive thru|lawns? mowed|needed a mow|grass (?:around|areas|needs)|long grass|wet grass|overgrown|clearly marked boundar\w*)\b/i,
    defaultTitle: 'Site Leveling, Tree Clearance or Grounds Maintenance Needed',
    recommendedAction:
      'Inspect affected sites/driveways for overhanging branches, turf condition, and site leveling.',
    highIfMatch: /\b(scrape on top|scratch.*motor\s*home|worst site)\b/i,
  },
  {
    category: 'Dump Point & Park Infrastructure',
    regex:
      /\b(dump points?|dump site|grey water|empty cassette|sullage|water tap|powerhead|power bollard|power (?:to site|outlet).*?(?:dodgy|wear|only work)|wifi)\b/i,
    defaultTitle: 'Dump Point, Power Bollard or Park Infrastructure Feedback',
    recommendedAction:
      'Inspect site power/water connection points and review dump point access across the park.',
  },
  {
    category: 'Signage, Navigation & Booking',
    regex:
      /\b(numbers on sites|sights are very hard to find|trouble finding|signage|hard to find|booking.*online.*effort|check.?in issue|after hours)\b/i,
    defaultTitle: 'Site Numbering, Wayfinding or Online Booking Friction',
    recommendedAction:
      'Check visibility of site markers/map signage and review online booking instructions.',
  },
  {
    category: 'Pricing & Value Perception',
    regex:
      /\b(overpriced|bit pricey|too exs?pensive|way too expensive|rather expensive|excessive|price is way up|prices continue to increase|most expensive|lower the price|expensive for winter|no off[- ]peak|heading to .* next time|\$\d+\s*(?:per night|\/night|unpowered|night))\b/i,
    defaultTitle: 'Guest Pricing / Seasonal Value Feedback',
    recommendedAction:
      'Review seasonal/off-peak tariff positioning and value communication against nearby parks.',
  },
];

const PURE_NO_ISSUE_REGEX =
  /^(?:no issues(?: for us)?|nothing(?: at all)?|nil|n\/a|none|all good|loved it all|another great visit|happy with everything|i think everything is perfect|we thoroughly enjoyed our stay|everything (?:was |is )?(?:perfect|great|amazing|wonderful|good|fine)[.! ]*)$/i;

function evaluateLowestScoreLabel(scores: SurveyScores): {
  minScore: number | null;
  minOperational: number | null;
  label?: string;
} {
  const labels: Array<[keyof SurveyScores, string]> = [
    ['cleanliness', 'Cleanliness'],
    ['staffService', 'Staff Service'],
    ['amenities', 'Amenities'],
    ['layout', 'Layout'],
    ['access', 'Access'],
    ['overall', 'Overall'],
    ['pricing', 'Pricing'],
  ];

  let minScore: number | null;
  minScore = null;
  let minOperational: number | null = null;
  let minLabel: string | undefined;

  for (const [key, name] of labels) {
    const val = scores[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      if (minScore === null || val < minScore) {
        minScore = val;
        minLabel = `${name}: ${val}/10`;
      }
      if (key !== 'pricing' && (minOperational === null || val < minOperational)) {
        minOperational = val;
      }
    }
  }

  return { minScore, minOperational, label: minLabel };
}

function extractStaffMention(comment: string): string | undefined {
  if (!comment) return undefined;

  const namedPatterns = [
    /\b([A-Z][a-z]{2,15})\s+(?:helped|assisted|went above|came straight|was amazing|was fantastic|was wonderful|was so helpful|at reception|in the office|the caretaker|the manager)\b/,
    /\bthank(?:s| you)(?: so much)?\s+to\s+([A-Z][a-z]{2,15}(?:\s*(?:&|and)\s*[A-Z][a-z]{2,15})?)\b/i,
    /\bshout\s*out\s+to\s+([A-Z][a-z]{2,15})\b/i,
  ];

  const stopWords = new Set([
    'The',
    'Very',
    'All',
    'Our',
    'They',
    'This',
    'That',
    'We',
    'Park',
    'Bridport',
    'Sites',
    'Stuff',
    'Staff',
    'Who',
  ]);

  for (const re of namedPatterns) {
    const m = comment.match(re);
    if (m?.[1] && !stopWords.has(m[1])) {
      if (/\b(?:staff|stuff|team|reception)\b/i.test(comment)) {
        return `${m[1]} & Park Team`;
      }
      return m[1];
    }
  }

  if (
    /\b(?:reception staff|office staff|front desk)\b/i.test(comment) &&
    /\b(fantastic|wonderful|amazing|friendly|helpful|welcoming|lovely|great|kind|impeccable)\b/i.test(
      comment
    )
  ) {
    return 'Reception Staff';
  }

  if (
    /\b(?:all staff|park staff|the staff|kind staff|friendly,?\s*helpful staff|hospitality of the team|stuff where|staff were|great job team|the team)\b/i.test(
      comment
    ) &&
    /\b(fantastic|wonderful|amazing|friendly|helpful|welcoming|lovely|great|appreciative|kind|impeccable)\b/i.test(
      comment
    )
  ) {
    return 'Park Staff & Team';
  }

  return undefined;
}

function classifySurveyEntry(
  entry: SurveyResponseEntry,
  persisted: PersistedSurveyStateFile
): { issue: SurveyIssueItem | null; praise: SurveyPraiseItem | null } {
  const comment = entry.comment.trim();
  const {
    minScore,
    minOperational,
    label: lowestCategoryLabel,
  } = evaluateLowestScoreLabel(entry.scores);

  // 1. Check for Issue needing looking at
  let matchedRule: (typeof ISSUE_RULES)[number] | null = null;
  if (comment && !PURE_NO_ISSUE_REGEX.test(comment)) {
    for (const rule of ISSUE_RULES) {
      if (rule.regex.test(comment)) {
        matchedRule = rule;
        break;
      }
    }
  }

  const hasLowOperationalScore = minOperational !== null && minOperational <= 6;
  const hasVeryLowPricingScore =
    typeof entry.scores.pricing === 'number' && entry.scores.pricing <= 4;
  const hasConstructiveRecommendation =
    comment.length > 12 &&
    !PURE_NO_ISSUE_REGEX.test(comment) &&
    /\b(need|should|could be|would be good|only recommendation|only thing|apart from|disappoint\w*|problem|issue|broken|missing|lack of|not working|too far|too small|awful|poor|upgrade)\b/i.test(
      comment
    ) &&
    !/\bno (?:issues?|problems?)\b/i.test(comment);

  let issue: SurveyIssueItem | null = null;
  if (
    matchedRule ||
    hasLowOperationalScore ||
    hasVeryLowPricingScore ||
    hasConstructiveRecommendation
  ) {
    const issueId = `SURV-ISS-${entry.id.replace(/^SURV-/, '')}`;
    const savedState = persisted.issueStates[issueId];

    let category = matchedRule?.category ?? 'General Survey Feedback';
    let title = matchedRule?.defaultTitle ?? 'Low Satisfaction Score / Guest Recommendation';
    let recommendedAction =
      matchedRule?.recommendedAction ??
      'Review guest survey scores and follow up with relevant park team.';

    if (!matchedRule && hasLowOperationalScore) {
      if ((entry.scores.cleanliness ?? 10) <= 6) {
        category = 'Cleanliness & Hygiene';
        title = `Low Cleanliness Score (${entry.scores.cleanliness}/10)`;
        recommendedAction =
          'Check amenities and cabin/site cleanliness logs for this stay period.';
      } else if ((entry.scores.amenities ?? 10) <= 6) {
        category = 'Showers & Amenities';
        title = `Low Amenities Score (${entry.scores.amenities}/10)`;
        recommendedAction = 'Inspect park amenities and facilities availability.';
      } else if ((entry.scores.layout ?? 10) <= 6 || (entry.scores.access ?? 10) <= 6) {
        category = 'Sites, Grounds & Trees';
        title = `Low Site Layout / Access Score (${lowestCategoryLabel ?? '≤6/10'})`;
        recommendedAction = 'Review site access, leveling, and signage for large vans.';
      } else if ((entry.scores.staffService ?? 10) <= 6) {
        category = 'Staff & Service';
        title = `Low Service Score (${entry.scores.staffService}/10)`;
        recommendedAction = 'Review booking communications and check-in experience.';
      }
    } else if (!matchedRule && hasVeryLowPricingScore) {
      category = 'Pricing & Value Perception';
      title = `Low Pricing Satisfaction Score (${entry.scores.pricing}/10)`;
      recommendedAction = 'Monitor tariff value feedback for this site/accommodation category.';
    }

    const isMildConstructiveSuggestion =
      /\b(only recommendation|only thing|apart from that|otherwise (?:a )?(?:great|very good)|overall pretty good)\b/i.test(
        comment
      ) && !/\b(disgusting|dirty|awful|cold shower|unsafe|dangerous)\b/i.test(comment);

    let severity: 'High' | 'Medium' | 'Low' = 'Medium';
    if (
      (minOperational !== null && minOperational <= 3) ||
      (typeof entry.scores.overall === 'number' && entry.scores.overall <= 4) ||
      (matchedRule?.highIfMatch && matchedRule.highIfMatch.test(comment))
    ) {
      severity = 'High';
    } else if (
      (minOperational === null || minOperational >= 7) &&
      (entry.scores.overall === null || (entry.scores.overall ?? 10) >= 8) &&
      (category === 'Pricing & Value Perception' ||
        isMildConstructiveSuggestion ||
        (minScore !== null && minScore >= 7))
    ) {
      severity = 'Low';
    }

    const descriptionText = comment
      ? comment
      : `Guest recorded low satisfaction score (${lowestCategoryLabel ?? `Overall ${entry.scores.overall ?? '—'}/10`}) without written comment.`;

    issue = {
      id: issueId,
      bookingRef: entry.bookingRef,
      guestName: entry.guestName,
      site: entry.site,
      category: savedState?.aiCategory || category,
      title: savedState?.aiTitle || title,
      issueDescription: descriptionText,
      recommendedAction: savedState?.aiRecommendedAction || recommendedAction,
      severity: savedState?.aiSeverity || severity,
      overallScore: entry.scores.overall ?? null,
      lowestCategoryLabel,
      scores: entry.scores,
      receivedDate: entry.answeredDate,
      resolutionStatus:
        savedState?.resolutionStatus && VALID_STATUSES.has(savedState.resolutionStatus)
          ? savedState.resolutionStatus
          : 'Open',
      resolutionNotes: savedState?.resolutionNotes,
      updatedBy: savedState?.updatedBy,
      updatedAt: savedState?.updatedAt,
      sourceReport: entry.sourceReport,
    };
  }

  // 2. Check for Guest Praise
  const praiseId = `SURV-PRS-${entry.id.replace(/^SURV-/, '')}`;
  const enrich = persisted.praiseEnrichments?.[praiseId];
  const staffMentioned = enrich?.staffMentioned || extractStaffMention(comment);

  const hasHarshComplaintTone =
    /\b(disgusting|dirtiest|awful|very disappointed|very dissapointed|worst site|never got cleaned|sub-?standard|not happy)\b/i.test(
      comment
    );

  const hasPositivePhrase =
    comment.length > 0 &&
    /\b(amazing|fantastic|wonderful|welcoming|perfect|impeccable|pristine|stunning|thoroughly enjoyed|enjoyable stay|happy with everything|another great visit|doing a great job|great job|great stay|great park|great place|gorgeous park|love(?:d|ly)?\b|awesome|excellent|brilliant|superb|spotless|friendly|helpful|kind staff|hospitality|helped me out|appreciative|best park|nice and clean|well done)\b/i.test(
      comment
    ) &&
    !/\bwould\s+(?:absolutely\s+)?love\s+it\s+if\b/i.test(comment);

  const qualifiesViaStaffPraise =
    Boolean(staffMentioned) &&
    !hasHarshComplaintTone &&
    (entry.scores.staffService === null || (entry.scores.staffService ?? 0) >= 8) &&
    (entry.scores.overall === null || (entry.scores.overall ?? 0) >= 6);

  const qualifiesViaGeneralPraise =
    hasPositivePhrase &&
    !hasHarshComplaintTone &&
    (entry.scores.overall == null || entry.scores.overall >= 8) &&
    (minOperational === null || minOperational >= 7) &&
    issue?.severity !== 'High';

  const isPerfectTen =
    (entry.scores.overall ?? 0) === 10 &&
    (entry.scores.staffService === null || (entry.scores.staffService ?? 0) === 10) &&
    (minScore === null || minScore >= 9);

  let praise: SurveyPraiseItem | null = null;
  if (qualifiesViaStaffPraise || qualifiesViaGeneralPraise || isPerfectTen) {
    let category = enrich?.category || 'Overall Guest Delight';
    if (!enrich?.category) {
      if (staffMentioned) {
        category = 'Staff & Service Commendation';
      } else if (/\b(clean|spotless|tidy|pristine)\b/i.test(comment)) {
        category = 'Cleanliness & Presentation';
      } else if (/\b(location|position|beach\w*|water|view\w*|cabin|site)\b/i.test(comment)) {
        category = 'Location & Park Grounds';
      } else if (isPerfectTen && !comment) {
        category = '10/10 Top Rating';
      }
    }

    const overallLabel =
      typeof entry.scores.overall === 'number'
        ? `${entry.scores.overall}/10`
        : entry.averageScore !== null
        ? `${entry.averageScore}/10`
        : typeof entry.scores.staffService === 'number'
        ? `Staff ${entry.scores.staffService}/10`
        : 'Positive';

    const praiseComment = comment
      ? comment
      : `Rated ${overallLabel} overall and ${entry.scores.staffService ?? 10}/10 for staff service across park satisfaction categories.`;

    praise = {
      id: praiseId,
      bookingRef: entry.bookingRef,
      guestName: entry.guestName,
      site: entry.site,
      rating: overallLabel,
      overallScore: entry.scores.overall ?? null,
      staffServiceScore: entry.scores.staffService ?? null,
      praiseComment,
      staffMentioned,
      category,
      receivedDate: entry.answeredDate,
      sourceReport: entry.sourceReport,
    };
  }

  return { issue, praise };
}

function mergeParsedSurveyEntries(
  existing: RawParsedSurvey,
  incoming: RawParsedSurvey
): RawParsedSurvey {
  const mergedScores: SurveyScores = {
    overall: existing.entry.scores.overall ?? incoming.entry.scores.overall,
    staffService: existing.entry.scores.staffService ?? incoming.entry.scores.staffService,
    cleanliness: existing.entry.scores.cleanliness ?? incoming.entry.scores.cleanliness,
    amenities: existing.entry.scores.amenities ?? incoming.entry.scores.amenities,
    layout: existing.entry.scores.layout ?? incoming.entry.scores.layout,
    access: existing.entry.scores.access ?? incoming.entry.scores.access,
    pricing: existing.entry.scores.pricing ?? incoming.entry.scores.pricing,
  };

  const { averageScore, lowestScore } = computeScoreStats(mergedScores);
  const richerComment =
    existing.entry.comment.length >= incoming.entry.comment.length
      ? existing.entry.comment
      : incoming.entry.comment;
  const hasDetailedTime = (s: string) => /\d{1,2}:\d{2}/.test(s);
  const preferredTimeSource = hasDetailedTime(existing.entry.answeredAt)
    ? existing
    : hasDetailedTime(incoming.entry.answeredAt)
    ? incoming
    : existing;

  return {
    sortMs: preferredTimeSource.sortMs || existing.sortMs || incoming.sortMs,
    entry: {
      ...existing.entry,
      bookingRef: existing.entry.bookingRef || incoming.entry.bookingRef,
      guestId: existing.entry.guestId || incoming.entry.guestId,
      guestName:
        existing.entry.guestName && !existing.entry.guestName.startsWith('Booking #')
          ? existing.entry.guestName
          : incoming.entry.guestName,
      site:
        existing.entry.site ||
        incoming.entry.site ||
        (richerComment ? extractSiteMention(richerComment) : undefined),
      answeredAt: preferredTimeSource.entry.answeredAt,
      answeredDate: preferredTimeSource.entry.answeredDate,
      scores: mergedScores,
      averageScore,
      lowestScore,
      comment: richerComment,
    },
  };
}

function avgOf(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

function loadBriefingSurveyFallback(propertyId: PropertyId): {
  issues: SurveyIssueItem[];
  praises: SurveyPraiseItem[];
} {
  try {
    const filePath = resolvePropertyBriefingPath(propertyId);
    if (!fs.existsSync(filePath)) return { issues: [], praises: [] };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<DailyReportBriefing>;
    return {
      issues: Array.isArray(parsed.surveyIssues) ? parsed.surveyIssues : [],
      praises: Array.isArray(parsed.surveyPraises) ? parsed.surveyPraises : [],
    };
  } catch {
    return { issues: [], praises: [] };
  }
}

export async function getSurveyAnalysisSummary(
  ctx: ResolvedSecurityContext
): Promise<SurveyAnalysisSummary> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (
    !hasCapability(ctx, 'reports.view') &&
    !hasCapability(ctx, 'today.view') &&
    !hasCapability(ctx, 'dashboard.view') &&
    !hasCapability(ctx, 'guests.view')
  ) {
    throw new BriefingForbiddenError(
      'Permission denied: reports.view, today.view, guests.view, or dashboard.view capability is required.'
    );
  }

  const property = ctx.property;
  const { latestReports } = await getLatestAiEnabledReportsForPropertyAsync(property.id, 100);
  const surveyReports = latestReports.filter(isSurveyReport);

  // Also include property-scoped Guest Survey files saved in Knowledge Library (e.g. synced from Google Drive)
  const permittedKnowledge = listPermittedKnowledgeSources(ctx, { propertyScope: property.id })
    .filter(isKnowledgeSurveySource)
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));

  const seenKnowledgeSeries = new Set<string>();
  const knowledgeSurveySources: KnowledgeSource[] = [];
  for (const src of permittedKnowledge) {
    const seriesKey = normalizeKnowledgeSurveySeriesKey(src);
    if (seenKnowledgeSeries.has(seriesKey)) continue;
    seenKnowledgeSeries.add(seriesKey);
    knowledgeSurveySources.push(src);
  }

  const persisted = loadSurveyState(property.id);

  const entryMap = new Map<string, RawParsedSurvey>();
  const sourceReportNames: string[] = [];
  let reportPeriodLabel: string | undefined;
  let printedAtLabel: string | undefined;
  let primaryAggregateTotals: AggregateReportTotals | undefined;

  for (const rep of surveyReports) {
    sourceReportNames.push(rep.fileName);
    const parsed = await parseAnySurveyTextOrReport({
      rawText: rep.contentText ?? '',
      sourceName: rep.fileName,
      fallbackDate: rep.reportDate,
      reportFile: rep,
      propertyId: property.id,
    });

    for (const item of parsed.entries) {
      const prev = entryMap.get(item.entry.id);
      entryMap.set(item.entry.id, prev ? mergeParsedSurveyEntries(prev, item) : item);
    }
    if (!reportPeriodLabel && parsed.reportPeriodLabel) {
      reportPeriodLabel = parsed.reportPeriodLabel;
    }
    if (!printedAtLabel && parsed.printedAtLabel) {
      printedAtLabel = parsed.printedAtLabel;
    }
    if (!primaryAggregateTotals && parsed.aggregateTotals) {
      primaryAggregateTotals = parsed.aggregateTotals;
    }
  }

  for (const src of knowledgeSurveySources) {
    const displaySourceName =
      src.originalFileName ||
      (/\.[a-z0-9]{2,4}$/i.test(src.title) ? src.title : `${src.title} (Knowledge Library)`);
    if (!sourceReportNames.includes(displaySourceName)) {
      sourceReportNames.push(displaySourceName);
    }

    const fallbackDate = (src.updatedAt ?? new Date().toISOString()).slice(0, 10);
    const parsed = await parseAnySurveyTextOrReport({
      rawText: src.contentText ?? '',
      sourceName: displaySourceName,
      fallbackDate,
    });

    for (const item of parsed.entries) {
      const prev = entryMap.get(item.entry.id);
      entryMap.set(item.entry.id, prev ? mergeParsedSurveyEntries(prev, item) : item);
    }
    if (!reportPeriodLabel && parsed.reportPeriodLabel) {
      reportPeriodLabel = parsed.reportPeriodLabel;
    }
    if (!printedAtLabel && parsed.printedAtLabel) {
      printedAtLabel = parsed.printedAtLabel;
    }
    if (!primaryAggregateTotals && parsed.aggregateTotals) {
      primaryAggregateTotals = parsed.aggregateTotals;
    }
  }

  const uniqueRaw = Array.from(entryMap.values());
  // Sort strictly newest-first by survey submission timestamp
  uniqueRaw.sort((a, b) => b.sortMs - a.sortMs);

  const issues: SurveyIssueItem[] = [];
  const praises: SurveyPraiseItem[] = [];
  const responses: SurveyResponseEntry[] = [];

  for (const { entry } of uniqueRaw) {
    const { issue, praise } = classifySurveyEntry(entry, persisted);
    entry.hasIssue = Boolean(issue);
    entry.hasPraise = Boolean(praise);
    responses.push(entry);
    if (issue) issues.push(issue);
    if (praise) praises.push(praise);
  }

  // Fallback: if an unstructured survey report exists with 0 parsed rows, merge any verified Daily Briefing survey items
  if (sourceReportNames.length > 0 && responses.length === 0) {
    const fallback = loadBriefingSurveyFallback(property.id);
    for (const fbIssue of fallback.issues) {
      const saved = persisted.issueStates[fbIssue.id];
      issues.push({
        ...fbIssue,
        resolutionStatus:
          saved?.resolutionStatus && VALID_STATUSES.has(saved.resolutionStatus)
            ? saved.resolutionStatus
            : fbIssue.resolutionStatus ?? 'Open',
        resolutionNotes: saved?.resolutionNotes ?? fbIssue.resolutionNotes,
        updatedBy: saved?.updatedBy ?? fbIssue.updatedBy,
        updatedAt: saved?.updatedAt ?? fbIssue.updatedAt,
      });
    }
    for (const fbPraise of fallback.praises) {
      praises.push(fbPraise);
    }
  }

  // Sort praises so written guest quotes & staff mentions appear first (preserving newest-first within each group)
  praises.sort((a, b) => {
    const aWritten = a.praiseComment.startsWith('Rated ') ? 0 : 1;
    const bWritten = b.praiseComment.startsWith('Rated ') ? 0 : 1;
    if (aWritten !== bWritten) return bWritten - aWritten;
    return b.receivedDate.localeCompare(a.receivedDate);
  });

  const scoredResponsesCount = responses.filter((r) =>
    Object.values(r.scores).some((v) => typeof v === 'number' && Number.isFinite(v))
  ).length;

  const computedAverages = {
    overall: avgOf(responses.map((r) => r.scores.overall)),
    staffService: avgOf(responses.map((r) => r.scores.staffService)),
    cleanliness: avgOf(responses.map((r) => r.scores.cleanliness)),
    amenities: avgOf(responses.map((r) => r.scores.amenities)),
    layout: avgOf(responses.map((r) => r.scores.layout)),
    access: avgOf(responses.map((r) => r.scores.access)),
    pricing: avgOf(responses.map((r) => r.scores.pricing)),
  };

  // Use per-respondent averages when full score rows exist; otherwise use NewBook Summary Report's exact "Total:" averages
  const resolveAvg = (key: keyof SurveyScores): number | null => {
    if (scoredResponsesCount > 0 && computedAverages[key] !== null) {
      return computedAverages[key];
    }
    const aggVal = primaryAggregateTotals?.averages[key];
    return typeof aggVal === 'number' && Number.isFinite(aggVal)
      ? Math.round(aggVal * 10) / 10
      : null;
  };

  const finalAverages = {
    overall: resolveAvg('overall'),
    staffService: resolveAvg('staffService'),
    cleanliness: resolveAvg('cleanliness'),
    amenities: resolveAvg('amenities'),
    layout: resolveAvg('layout'),
    access: resolveAvg('access'),
    pricing: resolveAvg('pricing'),
  };

  // Detect scale max dynamically from real data (10 for NewBook, 5 if all scores <= 5)
  const observedNums = [
    ...responses.map((r) => r.scores.overall),
    ...Object.values(finalAverages),
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const maxObserved = observedNums.length > 0 ? Math.max(...observedNums) : 10;
  const scaleMax = maxObserved <= 5 && observedNums.length > 0 ? 5 : 10;

  const totalResponses =
    scoredResponsesCount > 0
      ? responses.length
      : Math.max(responses.length, primaryAggregateTotals?.totalResponses ?? 0);

  const openIssuesCount = issues.filter((i) => i.resolutionStatus !== 'Done').length;
  const highSeverityOpenCount = issues.filter(
    (i) => i.severity === 'High' && i.resolutionStatus !== 'Done'
  ).length;
  const staffMentionsCount = praises.filter((p) => Boolean(p.staffMentioned)).length;
  const commentsCount = responses.filter((r) => r.comment.trim().length > 0).length;

  // Automatically suppress stale 0-response AI summaries if real survey responses are now populated
  const isStaleZeroSummary =
    (totalResponses > 0 || issues.length > 0 || praises.length > 0) &&
    Boolean(
      persisted.aiExecutiveSummary &&
        (persisted.aiAnalyzedResponseCount === 0 ||
          /\b0 survey responses\b/i.test(persisted.aiExecutiveSummary))
    );

  return {
    propertyId: property.id,
    propertyName: property.name,
    sourceReportNames,
    reportPeriodLabel,
    printedAtLabel,
    aiAnalyzedAt: isStaleZeroSummary ? null : persisted.aiAnalyzedAt ?? null,
    aiExecutiveSummary: isStaleZeroSummary ? null : persisted.aiExecutiveSummary ?? null,
    totalResponses,
    commentsCount,
    issuesCount: issues.length,
    openIssuesCount,
    highSeverityOpenCount,
    praisesCount: praises.length,
    staffMentionsCount,
    averages: {
      ...finalAverages,
      scaleMax,
    },
    issues,
    praises,
    responses,
  };
}

export async function updateSurveyIssueState(
  ctx: ResolvedSecurityContext,
  issueId: string,
  input: {
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
  }
): Promise<{ item: SurveyIssueItem; summary: SurveyAnalysisSummary }> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    throw new BriefingForbiddenError(ctx.denialReason ?? 'Unauthorised property context.');
  }
  if (
    !hasCapability(ctx, 'reports.view') &&
    !hasCapability(ctx, 'today.view') &&
    !hasCapability(ctx, 'dashboard.view') &&
    !hasCapability(ctx, 'tasks.view')
  ) {
    throw new BriefingForbiddenError('Permission denied to update survey issue status.');
  }

  const propertyId = ctx.property.id;
  const persisted = loadSurveyState(propertyId);
  const existing = persisted.issueStates[issueId] ?? { resolutionStatus: 'Open' as const };

  const nextStatus =
    input.resolutionStatus && VALID_STATUSES.has(input.resolutionStatus)
      ? input.resolutionStatus
      : existing.resolutionStatus;

  const nextNotes =
    typeof input.resolutionNotes === 'string'
      ? input.resolutionNotes.trim().slice(0, 1200)
      : existing.resolutionNotes;

  persisted.issueStates[issueId] = {
    ...existing,
    resolutionStatus: nextStatus,
    resolutionNotes: nextNotes || undefined,
    updatedBy: ctx.identity.name,
    updatedAt: new Date().toISOString(),
  };

  saveSurveyState(persisted);

  const summary = await getSurveyAnalysisSummary(ctx);
  const updated = summary.issues.find((i) => i.id === issueId);
  if (!updated) {
    throw new BriefingNotFoundError('Survey issue item not found in current survey reports.');
  }

  recordAuditEvent({
    action: 'survey.update',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: updated.id,
    targetTitle: `${updated.guestName ?? 'Guest'} (${updated.bookingRef ?? updated.id})`,
    detail: `Marked survey issue as ${updated.resolutionStatus}${
      updated.resolutionNotes ? ` · Notes: ${updated.resolutionNotes.slice(0, 160)}` : ''
    }.`,
  });

  return { item: updated, summary };
}

/**
 * Runs a targeted Gemini AI pass over the property's parsed guest survey comments to generate
 * an executive Survey Insights briefing, refine root-cause issue titles & actions, and extract
 * staff commendations.
 */
export async function runAiSurveyDeepAnalysis(
  ctx: ResolvedSecurityContext
): Promise<SurveyAnalysisSummary> {
  const current = await getSurveyAnalysisSummary(ctx);
  if (current.sourceReportNames.length === 0) {
    throw new Error(
      `No Guest Survey report (e.g. Surveys_Results_Report.pdf or Surveys_Results_List.pdf) is saved for ${current.propertyName}. Pull your 07:00, 12:00 & 16:00 Gmail reports, sync Google Drive, or upload a NewBook Survey report first.`
    );
  }
  if (current.totalResponses === 0 && current.issues.length === 0 && current.praises.length === 0) {
    throw new Error(
      `Saved survey report (${current.sourceReportNames.join(', ')}) contains 0 extractable survey responses to analyse.`
    );
  }

  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    throw new Error('AI service is not configured. Configure GEMINI_API_KEY in Settings.');
  }

  const recentIssuesPayload = current.issues.slice(0, 35).map((iss) => ({
    id: iss.id,
    date: iss.receivedDate,
    booking: iss.bookingRef,
    guest: iss.guestName,
    lowestScore: iss.lowestCategoryLabel,
    overall: iss.overallScore,
    comment: iss.issueDescription,
  }));

  const recentPraisesPayload = current.praises
    .filter((p) => !p.praiseComment.startsWith('Rated '))
    .slice(0, 30)
    .map((p) => ({
      id: p.id,
      date: p.receivedDate,
      booking: p.bookingRef,
      guest: p.guestName,
      rating: p.rating,
      comment: p.praiseComment,
    }));

  const prompt = `You are HBA AI reviewing real NewBook Guest Survey Results for ${current.propertyName}.
Total survey responses analysed: ${current.totalResponses} (${current.commentsCount} written comments).
Category averages (out of ${current.averages.scaleMax}):
- Overall: ${current.averages.overall ?? '—'}
- Staff Service: ${current.averages.staffService ?? '—'}
- Cleanliness: ${current.averages.cleanliness ?? '—'}
- Amenities: ${current.averages.amenities ?? '—'}
- Layout: ${current.averages.layout ?? '—'}
- Access: ${current.averages.access ?? '—'}
- Pricing: ${current.averages.pricing ?? '—'}

RULES:
1. ZERO FABRICATION: Base every statement strictly on the real survey entries below. Never invent guests, bookings, staff names, or issues.
2. Write a clear, actionable 3-5 sentence "executiveSummary" for park management covering: (a) the most urgent recent issues needing immediate attention (citing recent dates/bookings), (b) recurring maintenance/facility themes across surveys, and (c) standout guest praises & staff shout-outs.
3. For "issueRefinements", return refined concise titles, categories, severities ('High' | 'Medium' | 'Low'), and practical 1-sentence "recommendedAction" items for the listed issue IDs.
4. For "praiseRefinements", identify any specific staff member or team praised ("staffMentioned") and a clean praise category for the listed praise IDs.

SURVEY ISSUES NEEDING ATTENTION (newest first):
${JSON.stringify(recentIssuesPayload, null, 2)}

GUEST PRAISES (newest first):
${JSON.stringify(recentPraisesPayload, null, 2)}`;

  const response = await ai.models.generateContent({
    model: SURVEY_MODEL,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          issueRefinements: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                category: { type: Type.STRING },
                severity: { type: Type.STRING },
                recommendedAction: { type: Type.STRING },
              },
            },
          },
          praiseRefinements: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                staffMentioned: { type: Type.STRING },
                category: { type: Type.STRING },
              },
            },
          },
        },
        required: ['executiveSummary', 'issueRefinements', 'praiseRefinements'],
      },
    },
  });

  const rawJson = response.text?.trim();
  if (!rawJson) {
    throw new Error('AI returned an empty survey analysis response.');
  }

  const parsed = JSON.parse(rawJson) as {
    executiveSummary?: string;
    issueRefinements?: Array<{
      id?: string;
      title?: string;
      category?: string;
      severity?: string;
      recommendedAction?: string;
    }>;
    praiseRefinements?: Array<{
      id?: string;
      staffMentioned?: string;
      category?: string;
    }>;
  };

  const persisted = loadSurveyState(ctx.property!.id);
  persisted.aiAnalyzedAt = new Date().toISOString();
  persisted.aiAnalyzedResponseCount = current.totalResponses;
  persisted.aiExecutiveSummary =
    typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim()
      ? parsed.executiveSummary.trim().slice(0, 2200)
      : null;

  for (const ref of parsed.issueRefinements ?? []) {
    if (!ref?.id) continue;
    const prev = persisted.issueStates[ref.id] ?? { resolutionStatus: 'Open' as const };
    persisted.issueStates[ref.id] = {
      ...prev,
      aiTitle:
        typeof ref.title === 'string' && ref.title.trim()
          ? ref.title.trim().slice(0, 140)
          : prev.aiTitle,
      aiCategory:
        typeof ref.category === 'string' && ref.category.trim()
          ? ref.category.trim().slice(0, 80)
          : prev.aiCategory,
      aiSeverity:
        ref.severity === 'High' || ref.severity === 'Medium' || ref.severity === 'Low'
          ? ref.severity
          : prev.aiSeverity,
      aiRecommendedAction:
        typeof ref.recommendedAction === 'string' && ref.recommendedAction.trim()
          ? ref.recommendedAction.trim().slice(0, 260)
          : prev.aiRecommendedAction,
    };
  }

  persisted.praiseEnrichments = persisted.praiseEnrichments ?? {};
  for (const pref of parsed.praiseRefinements ?? []) {
    if (!pref?.id) continue;
    persisted.praiseEnrichments[pref.id] = {
      staffMentioned:
        typeof pref.staffMentioned === 'string' && pref.staffMentioned.trim()
          ? pref.staffMentioned.trim().slice(0, 100)
          : undefined,
      category:
        typeof pref.category === 'string' && pref.category.trim()
          ? pref.category.trim().slice(0, 80)
          : undefined,
    };
  }

  saveSurveyState(persisted);

  recordAuditEvent({
    action: 'survey.analyze',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property!.id,
    targetId: `SURVEYS-${ctx.property!.id}`,
    targetTitle: `Survey Results Analysis (${current.sourceReportNames.join(', ')})`,
    detail: `Ran AI Deep Check across ${current.totalResponses} guest survey responses (${current.issuesCount} issues, ${current.praisesCount} praises).`,
  });

  return getSurveyAnalysisSummary(ctx);
}
