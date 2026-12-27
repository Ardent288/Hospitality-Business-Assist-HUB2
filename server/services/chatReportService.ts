import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import type {
  GeneratedChatReport,
  OperationalSummary,
  PropertyId,
  ReportExportFormat,
} from '../../src/types/hba.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import { hasCapability, type ResolvedSecurityContext } from './securityGate.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const GENERATED_REPORTS_DIR = path.join(DATA_DIR, 'generated-reports');
const MAX_STORED_REPORTS = 100;
const REPORT_SYNTHESIS_MODEL = 'gemini-4-hydrogen';

export interface StructuredReportMetric {
  label: string;
  value: string;
  note?: string;
}

export interface StructuredReportSection {
  heading: string;
  paragraphs: string[];
  bullets: string[];
}

export interface StructuredReportTable {
  sheetName: string;
  title: string;
  columns: string[];
  rows: string[][];
  notes?: string;
}

export interface StructuredReportSpec {
  reportId: string;
  title: string;
  subtitle: string;
  propertyId: PropertyId;
  propertyName: string;
  preparedFor: string;
  createdByUid: string;
  generatedAt: string;
  primaryFormat: ReportExportFormat;
  fileNameBase: string;
  executiveSummary: string;
  keyMetrics: StructuredReportMetric[];
  sections: StructuredReportSection[];
  tables: StructuredReportTable[];
}

export class ChatReportNotFoundError extends Error {
  constructor(message = 'Generated report not found or expired.') {
    super(message);
    this.name = 'ChatReportNotFoundError';
  }
}

export class ChatReportForbiddenError extends Error {
  constructor(message = 'Permission denied for this report.') {
    super(message);
    this.name = 'ChatReportForbiddenError';
  }
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'hba-operational-report';
}

function sanitizeWorksheetName(raw: string, index: number, usedNames: Set<string>): string {
  let base = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 28);
  if (!base) {
    base = `Table ${index + 1}`;
  }
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base.slice(0, 24)} (${suffix})`;
    suffix++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function pruneOldGeneratedReports(): void {
  try {
    if (!fs.existsSync(GENERATED_REPORTS_DIR)) return;
    const files = fs
      .readdirSync(GENERATED_REPORTS_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((name) => {
        const fullPath = path.join(GENERATED_REPORTS_DIR, name);
        const stat = fs.statSync(fullPath);
        return { fullPath, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of files.slice(MAX_STORED_REPORTS)) {
      try {
        fs.unlinkSync(stale.fullPath);
      } catch {
        // ignore cleanup error
      }
    }
  } catch {
    // ignore cleanup error
  }
}

function saveStructuredReportSpec(spec: StructuredReportSpec): void {
  fs.mkdirSync(GENERATED_REPORTS_DIR, { recursive: true });
  const safeId = spec.reportId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const targetPath = path.resolve(GENERATED_REPORTS_DIR, `${safeId}.json`);
  if (!targetPath.startsWith(GENERATED_REPORTS_DIR + path.sep)) {
    throw new Error('Invalid generated report path.');
  }
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(spec, null, 2), 'utf-8');
  fs.renameSync(tmpPath, targetPath);
  pruneOldGeneratedReports();
}

export function loadPermittedReportSpec(
  ctx: ResolvedSecurityContext,
  reportId: string
): StructuredReportSpec {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'assistant.view')) {
    throw new ChatReportForbiddenError(
      'Access denied: assistant.view capability and property assignment are required.'
    );
  }

  const safeId = (reportId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) {
    throw new ChatReportNotFoundError();
  }

  const targetPath = path.resolve(GENERATED_REPORTS_DIR, `${safeId}.json`);
  if (!targetPath.startsWith(GENERATED_REPORTS_DIR + path.sep) || !fs.existsSync(targetPath)) {
    throw new ChatReportNotFoundError();
  }

  const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as StructuredReportSpec;
  if (
    parsed.propertyId &&
    parsed.propertyId !== 'Organisation-wide' &&
    !ctx.identity.assignedProperties.includes(parsed.propertyId)
  ) {
    throw new ChatReportForbiddenError(
      `Identity ${ctx.identity.name} is not assigned to property ${parsed.propertyId}.`
    );
  }

  return parsed;
}

export function toGeneratedChatReportSummary(spec: StructuredReportSpec): GeneratedChatReport {
  const rowCount = spec.tables.reduce((acc, tbl) => acc + tbl.rows.length, 0);
  return {
    reportId: spec.reportId,
    title: spec.title,
    subtitle: spec.subtitle,
    propertyId: spec.propertyId,
    propertyName: spec.propertyName,
    generatedAt: spec.generatedAt,
    primaryFormat: spec.primaryFormat,
    availableFormats: ['docx', 'xlsx', 'csv', 'html'],
    sectionCount: spec.sections.length,
    tableCount: spec.tables.length,
    rowCount,
    fileNameBase: spec.fileNameBase,
  };
}

/**
 * Detects whether a user's prompt (or explicit composer selection) requests a downloadable report
 * in Word (.docx), Excel (.xlsx), CSV (.csv), or HTML document format.
 */
export function detectReportGenerationIntent(
  prompt: string,
  explicitFormat?: ReportExportFormat | null
): { shouldGenerate: boolean; primaryFormat: ReportExportFormat } {
  if (
    explicitFormat === 'docx' ||
    explicitFormat === 'xlsx' ||
    explicitFormat === 'csv' ||
    explicitFormat === 'html'
  ) {
    return { shouldGenerate: true, primaryFormat: explicitFormat };
  }

  const text = (prompt || '').trim();
  if (!text) {
    return { shouldGenerate: false, primaryFormat: 'docx' };
  }

  const asksSpreadsheet =
    /\b(excel|spreadsheet|spreadsheets|xlsx|workbook|worksheet|worksheets|sheet\s+format|in\s+a\s+sheet)\b/i.test(
      text
    );
  if (asksSpreadsheet) {
    return { shouldGenerate: true, primaryFormat: 'xlsx' };
  }

  const asksCsv = /\b(csv|comma[- ]separated)\b/i.test(text) &&
    /\b(export|download|generate|create|produce|build|format|file|report|table)\b/i.test(text);
  if (asksCsv) {
    return { shouldGenerate: true, primaryFormat: 'csv' };
  }

  const asksWordDoc =
    /\b(word\s+doc|word\s+document|word\s+format|word\s+report|docx|doc\s+format|document\s+format|in\s+doc\s+format|as\s+a\s+doc)\b/i.test(
      text
    );
  if (asksWordDoc) {
    return { shouldGenerate: true, primaryFormat: 'docx' };
  }

  const asksFullReport =
    /\b(produce|generate|create|build|prepare|compile|export|download)\s+(a\s+|an\s+|the\s+)?(full|complete|formal|detailed|executive|board|monthly|weekly|daily|operational|financial|survey|downloadable)?\s*(report|briefing\s+document)\b/i.test(
      text
    );
  if (asksFullReport) {
    return { shouldGenerate: true, primaryFormat: 'docx' };
  }

  return { shouldGenerate: false, primaryFormat: 'docx' };
}

function buildBaselineOperationalTables(
  operational: OperationalSummary | null
): {
  metrics: StructuredReportMetric[];
  tables: StructuredReportTable[];
} {
  const metrics: StructuredReportMetric[] = [];
  const tables: StructuredReportTable[] = [];

  if (!operational) {
    return { metrics, tables };
  }

  const potentialTotal =
    operational.potentialTotalGuestsCount ?? operational.totalGuestsCount;
  const annualGuests =
    operational.annualGuestsCount ?? operational.annualSitesCount;
  const inHouseBookings = operational.inHouseBookingsCount;
  const stayingBookings = operational.stayingListBookingsCount;

  const stayingSourceLabel = operational.stayingListSourceName || 'Staying List';

  metrics.push(
    {
      label: 'In-House Guests',
      value: String(operational.guestsCount ?? 0),
      note:
        potentialTotal !== undefined && annualGuests !== undefined
          ? `${potentialTotal} Staying List total minus ${annualGuests} annual guests${
              inHouseBookings !== undefined ? ` (${inHouseBookings} short-stay bookings)` : ''
            }`
          : `${stayingSourceLabel} total minus annual guests`,
    },
    {
      label: 'Potential Total Guests',
      value:
        potentialTotal !== undefined
          ? String(potentialTotal)
          : String(operational.guestsCount ?? 0),
      note:
        stayingBookings !== undefined
          ? `All active guests on ${stayingSourceLabel} (${stayingBookings} bookings incl. groups & annuals)`
          : `All active guests on ${stayingSourceLabel} (incl. groups & annuals)`,
    },
    {
      label: 'Occupancy (Full Park Sites)',
      value:
        operational.occupancyPercent !== null && operational.occupancyPercent !== undefined
          ? `${operational.occupancyPercent}%`
          : operational.occupancyLabel || 'Not loaded',
      note:
        operational.bookedSitesCount !== null &&
        operational.bookedSitesCount !== undefined &&
        operational.totalParkSites
          ? `${operational.bookedSitesCount} / ${operational.totalParkSites} full park sites`
          : 'Calculated against full park site inventory',
    },
    {
      label: 'Revenue Basis (Ex-GST)',
      value: operational.revenueLabel || 'Ex-GST Basis',
      note: 'All financial figures reported Ex-GST',
    },
    {
      label: 'Arrivals / Checked In',
      value: `${operational.checkedInCount ?? 0} checked in / ${operational.arrivalsCount} arrivals`,
      note: `${Math.max(0, operational.arrivalsCount - (operational.checkedInCount ?? 0))} remaining to check in`,
    },
    {
      label: 'Departures / Checked Out',
      value: `${operational.checkedOutCount ?? 0} checked out / ${operational.departuresCount} departures`,
      note: `${Math.max(0, operational.departuresCount - (operational.checkedOutCount ?? 0))} remaining to check out`,
    },
    {
      label: 'Tasks & Attention Items',
      value: `${operational.tasksCount} tasks (${operational.highUrgencyCount} high)`,
      note: `${operational.attentionItems?.length ?? 0} attention items`,
    },
    {
      label: 'Guest Survey Feedback',
      value: `${operational.surveyIssues?.length ?? 0} issues · ${operational.surveyPraises?.length ?? 0} praises`,
      note: 'Verified Survey Results List',
    },
    {
      label: 'Staff Communication Log',
      value: `${operational.staffCommsOpenCount ?? 0} open / ${operational.staffCommsCount ?? 0} total`,
      note: 'Office Communication Log handover items',
    },
    {
      label: 'Maintenance Log',
      value: `${operational.maintenanceOpenCount ?? 0} open / ${operational.maintenanceLogCount ?? 0} total`,
      note: 'Park Maintenance Log entries (costs Ex-GST)',
    }
  );

  if (operational.arrivals.length > 0 || operational.departures.length > 0) {
    const movementRows: string[][] = [
      ...operational.arrivals.map((a) => [
        'Arrival',
        a.guestName,
        a.site,
        a.arrivalTime,
        a.checkedIn ? 'Checked In' : 'Pending Check-In',
        a.status,
        a.note || '',
      ]),
      ...operational.departures.map((d) => [
        'Departure',
        d.guestName,
        d.site,
        d.departureTime,
        d.checkedOut ? 'Checked Out' : 'Pending Check-Out',
        d.status,
        '',
      ]),
    ];
    tables.push({
      sheetName: 'Arrivals & Departures',
      title: 'Arrivals, Checked In, Departures & Checked Out Schedule',
      columns: ['Movement', 'Guest Name', 'Site / Cabin', 'Scheduled Time', 'Check-In / Check-Out', 'Status', 'Notes'],
      rows: movementRows,
    });
  }

  if (operational.guests.length > 0) {
    const onsitePoweredUnpowered = operational.guests.filter(
      (g) => !g.isWaitlist && !g.isAnnual
    );
    const onsiteAnnuals = operational.guests.filter(
      (g) => !g.isWaitlist && Boolean(g.isAnnual)
    );

    if (onsitePoweredUnpowered.length > 0) {
      tables.push({
        sheetName: 'Powered & Unpowered Onsite',
        title: 'Potential Guests Onsite — Powered & Unpowered Sites (Excludes Waitlist)',
        columns: [
          'Guest Name',
          'Booking #',
          'Site',
          'Total Guests',
          'Adult / Child Breakdown',
          'Mobile Phone',
          'Phone',
          'Email',
          'Stay Dates',
        ],
        rows: onsitePoweredUnpowered.map((g) => [
          g.name,
          g.bookingRef ?? '—',
          g.site,
          g.guestsCount !== undefined ? String(g.guestsCount) : '—',
          g.paxBreakdown || g.note || '—',
          g.mobilePhone ?? '—',
          g.phone ?? '—',
          g.email ?? '—',
          g.stayDates,
        ]),
      });
    }

    if (onsiteAnnuals.length > 0) {
      tables.push({
        sheetName: 'Annual Sites Onsite',
        title: 'Potential Guests Onsite — Annual Sites (Excludes Waitlist)',
        columns: [
          'Guest Name',
          'Booking #',
          'Site',
          'Total Guests',
          'Adult / Child Breakdown',
          'Mobile Phone',
          'Phone',
          'Email',
          'Stay Dates',
        ],
        rows: onsiteAnnuals.map((g) => [
          g.name,
          g.bookingRef ?? '—',
          g.site,
          g.guestsCount !== undefined ? String(g.guestsCount) : '—',
          g.paxBreakdown || g.note || '—',
          g.mobilePhone ?? '—',
          g.phone ?? '—',
          g.email ?? '—',
          g.stayDates,
        ]),
      });
    }
  }

  if (operational.tasks.length > 0) {
    tables.push({
      sheetName: 'Operational Tasks',
      title: 'Operational & Maintenance Tasks',
      columns: ['Task ID', 'Title', 'Area', 'Urgency', 'Received Date', 'Status', 'Notes'],
      rows: operational.tasks.map((t) => [
        t.id,
        t.title,
        t.area,
        t.urgency,
        t.receivedDate,
        t.resolutionStatus,
        t.notes || t.status || '',
      ]),
    });
  }

  if (operational.surveyIssues && operational.surveyIssues.length > 0) {
    tables.push({
      sheetName: 'Survey Issues',
      title: 'Guest Survey Issues Requiring Action',
      columns: ['Ref', 'Guest', 'Site', 'Category', 'Severity', 'Score', 'Issue Summary', 'Status'],
      rows: operational.surveyIssues.map((s) => [
        s.bookingRef || s.id,
        s.guestName || 'Guest',
        s.site || '—',
        s.category,
        s.severity,
        s.overallScore !== null && s.overallScore !== undefined ? String(s.overallScore) : '—',
        s.issueDescription,
        s.resolutionStatus,
      ]),
    });
  }

  if (operational.staffCommunications && operational.staffCommunications.length > 0) {
    tables.push({
      sheetName: 'Staff Communication',
      title: 'Staff Office Communication Log',
      columns: ['Date', 'Staff Member', 'Guest / Site', 'Subject', 'Message', 'Priority', 'Status'],
      rows: operational.staffCommunications.map((c) => [
        c.time ? `${c.date} ${c.time}` : c.date,
        c.staffMember,
        c.guestOrSite || 'General',
        c.subject,
        c.message,
        c.priority,
        c.resolutionStatus,
      ]),
    });
  }

  if (operational.maintenanceLog && operational.maintenanceLog.length > 0) {
    tables.push({
      sheetName: 'Maintenance Log',
      title: 'Park Maintenance Log (All Costs Ex-GST)',
      columns: ['Date Reported', 'Site / Location', 'Category', 'Issue', 'Priority', 'Est. Cost (Ex-GST)', 'Status'],
      rows: operational.maintenanceLog.map((m) => [
        m.dateReported,
        m.locationOrSite,
        m.category,
        `${m.issueTitle}${m.description && m.description !== m.issueTitle ? ` — ${m.description}` : ''}`,
        m.priority,
        m.costExGst != null ? `$${m.costExGst.toFixed(2)}` : '—',
        m.resolutionStatus,
      ]),
    });
  }

  if (operational.surveyPraises && operational.surveyPraises.length > 0) {
    tables.push({
      sheetName: 'Survey Praises',
      title: 'Guest Survey Praises & Commendations',
      columns: ['Ref', 'Guest', 'Site', 'Category', 'Score', 'Staff Mentioned', 'Guest Comment'],
      rows: operational.surveyPraises.map((p) => [
        p.bookingRef || p.id,
        p.guestName || 'Guest',
        p.site || '—',
        p.category,
        p.overallScore !== null && p.overallScore !== undefined ? String(p.overallScore) : String(p.rating ?? '—'),
        p.staffMentioned || '—',
        p.praiseComment,
      ]),
    });
  }

  return { metrics, tables };
}

/**
 * Parses markdown text (headings, bullets, and markdown pipe tables) into a clean StructuredReportSpec
 * instantaneously without requiring an LLM round-trip, while attaching live operational tables if none were inline.
 */
export function buildStructuredReportFromMarkdown(params: {
  ctx: ResolvedSecurityContext;
  markdownText: string;
  titleHint?: string;
  primaryFormat: ReportExportFormat;
  operational: OperationalSummary | null;
}): StructuredReportSpec {
  const { ctx, markdownText, titleHint, primaryFormat, operational } = params;
  const propertyId = ctx.property?.id ?? 'BSCP';
  const propertyName = ctx.property?.name ?? 'HBA Property';
  const nowIso = new Date().toISOString();
  const reportId = `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  const cleanMd = (markdownText || '').replace(/\r\n/g, '\n').trim();
  const lines = cleanMd.split('\n');

  let inferredTitle = (titleHint || '').trim();
  const sections: StructuredReportSection[] = [];
  const extractedTables: StructuredReportTable[] = [];

  let currentSection: StructuredReportSection = {
    heading: 'Operational Overview',
    paragraphs: [],
    bullets: [],
  };

  let idx = 0;
  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    // Detect Markdown Pipe Table
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && idx + 1 < lines.length) {
      const nextTrimmed = lines[idx + 1].trim();
      if (/^\|[\s:|-]+\|$/.test(nextTrimmed)) {
        const parseRow = (rowStr: string) =>
          rowStr
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((cell) => cell.replace(/\*\*/g, '').trim());

        const headers = parseRow(trimmed);
        const tableRows: string[][] = [];
        idx += 2;
        while (idx < lines.length) {
          const rLine = lines[idx].trim();
          if (!rLine.startsWith('|')) break;
          if (!/^\|[\s:|-]+\|$/.test(rLine)) {
            tableRows.push(parseRow(rLine));
          }
          idx++;
        }
        if (headers.length > 0 && tableRows.length > 0) {
          const tableTitle =
            currentSection.heading !== 'Operational Overview'
              ? currentSection.heading
              : `Data Table ${extractedTables.length + 1}`;
          extractedTables.push({
            sheetName: tableTitle.slice(0, 28),
            title: tableTitle,
            columns: headers,
            rows: tableRows,
          });
        }
        continue;
      }
    }

    // Detect Headings
    if (/^#{1,3}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,3}\s+/, '').replace(/\*\*/g, '').trim();
      if (!inferredTitle && /^#\s+/.test(trimmed)) {
        inferredTitle = headingText;
        idx++;
        continue;
      }
      if (currentSection.paragraphs.length > 0 || currentSection.bullets.length > 0) {
        sections.push(currentSection);
      }
      currentSection = {
        heading: headingText,
        paragraphs: [],
        bullets: [],
      };
      idx++;
      continue;
    }

    // Detect Bullets
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const bulletText = trimmed
        .replace(/^[-*]\s+/, '')
        .replace(/^\d+\.\s+/, '')
        .replace(/\*\*/g, '')
        .trim();
      if (bulletText) {
        currentSection.bullets.push(bulletText);
      }
      idx++;
      continue;
    }

    if (trimmed.length > 0) {
      currentSection.paragraphs.push(trimmed.replace(/\*\*/g, ''));
    }
    idx++;
  }

  if (currentSection.paragraphs.length > 0 || currentSection.bullets.length > 0) {
    sections.push(currentSection);
  }

  const baseline = buildBaselineOperationalTables(operational);
  const finalTitle = (
    inferredTitle ||
    `${propertyName} Operational Report`
  ).slice(0, 140);

  const executiveSummary =
    sections[0]?.paragraphs[0] ||
    operational?.executiveSummary ||
    `Operational & analytical report prepared for ${propertyName}. All financial figures are reported Ex-GST.`;

  // Include inline tables first; if none were present in the markdown, include permitted operational tables
  const finalTables =
    extractedTables.length > 0
      ? extractedTables
      : baseline.tables.length > 0
      ? baseline.tables
      : [
          {
            sheetName: 'Key Findings',
            title: 'Summary Findings & Action Points',
            columns: ['Section', 'Item / Finding'],
            rows: sections.flatMap((sec) => [
              ...sec.paragraphs.map((p) => [sec.heading, p]),
              ...sec.bullets.map((b) => [sec.heading, b]),
            ]),
          },
        ];

  const spec: StructuredReportSpec = {
    reportId,
    title: finalTitle,
    subtitle: `${propertyName} (${propertyId}) · All Financials Ex-GST · Prepared ${nowIso.slice(0, 10)}`,
    propertyId,
    propertyName,
    preparedFor: `${ctx.identity.name} (${ctx.identity.profileTitle})`,
    createdByUid: ctx.identity.uid ?? ctx.identity.id,
    generatedAt: nowIso,
    primaryFormat,
    fileNameBase: `${sanitizeFileSlug(finalTitle)}-${nowIso.slice(0, 10)}`,
    executiveSummary,
    keyMetrics: baseline.metrics,
    sections:
      sections.length > 0
        ? sections
        : [
            {
              heading: 'Report Summary',
              paragraphs: [executiveSummary],
              bullets: [],
            },
          ],
    tables: finalTables,
  };

  saveStructuredReportSpec(spec);

  recordAuditEvent({
    action: 'chat.report_generate',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId,
    targetId: spec.reportId,
    targetTitle: spec.title,
    detail: `Exported structured report (${primaryFormat.toUpperCase()}, ${spec.sections.length} sections, ${spec.tables.length} tables).`,
  });

  return spec;
}

/**
 * Uses Gemini server-side structured output to synthesize a comprehensive multi-section, multi-table
 * executive Word / Excel operational report grounded in HBA data, saved NewBook reports, surveys, and chat attachments.
 */
export async function generateAiStructuredReport(params: {
  ctx: ResolvedSecurityContext;
  userPrompt: string;
  assistantDraftText: string;
  primaryFormat: ReportExportFormat;
  operational: OperationalSummary | null;
  contextExcerpt?: string;
}): Promise<StructuredReportSpec> {
  const {
    ctx,
    userPrompt,
    assistantDraftText,
    primaryFormat,
    operational,
    contextExcerpt,
  } = params;

  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    return buildStructuredReportFromMarkdown({
      ctx,
      markdownText: assistantDraftText || userPrompt,
      primaryFormat,
      operational,
    });
  }

  const propertyId = ctx.property?.id ?? 'BSCP';
  const propertyName = ctx.property?.name ?? 'HBA Property';
  const nowIso = new Date().toISOString();
  const reportId = `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const baseline = buildBaselineOperationalTables(operational);

  const synthesisPrompt = `Compile a complete, publication-ready HBA hospitality report for ${propertyName} (${propertyId}).

OPERATOR REQUEST:
${userPrompt}

ASSISTANT ANALYSIS DRAFT:
${assistantDraftText.slice(0, 24000)}

AUTHORISED OPERATIONAL BRIEFING SNAPSHOT:
${operational ? JSON.stringify(operational, null, 2).slice(0, 28000) : 'None loaded.'}

ADDITIONAL ATTACHED REFERENCE FILES & SAVED REPORTS EXCERPT:
${(contextExcerpt || 'None').slice(0, 28000)}

MANDATORY HBA REPORTING STANDARDS:
1. ALL FINANCIAL FIGURES EX-GST: Every revenue, tariff, balance, fee, or financial figure MUST be Ex-GST (divide GST-inclusive amounts by 1.1 if needed) and column headers/labels for money MUST include "(Ex-GST)".
2. IN-HOUSE GUESTS: Total Guests minus Annual Sites.
3. OCCUPANCY / BOOKED %: Calculated against FULL park site inventory (including blocked/maintenance sites), never available-only sites.
4. ZERO SYNTHETIC DATA: Never invent fake guest names, booking numbers, or financial totals. Use only real figures from the provided context.
5. RICH STRUCTURED TABLES: Include 1 to 5 well-structured data tables suitable for Excel worksheets and Word report tables (each table with clear column headers and clean string cell values).`;

  try {
    const response = await ai.models.generateContent({
      model: REPORT_SYNTHESIS_MODEL,
      contents: synthesisPrompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Clear executive title of the report.' },
            subtitle: { type: Type.STRING, description: 'Concise subtitle including scope, date, and Ex-GST basis.' },
            executiveSummary: { type: Type.STRING, description: '2-4 sentence executive summary.' },
            keyMetrics: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  value: { type: Type.STRING },
                  note: { type: Type.STRING },
                },
                required: ['label', 'value'],
              },
            },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  heading: { type: Type.STRING },
                  paragraphs: { type: Type.ARRAY, items: { type: Type.STRING } },
                  bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['heading', 'paragraphs', 'bullets'],
              },
            },
            tables: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sheetName: { type: Type.STRING, description: 'Short Excel tab name (max 28 chars).' },
                  title: { type: Type.STRING, description: 'Descriptive table title.' },
                  columns: { type: Type.ARRAY, items: { type: Type.STRING } },
                  rows: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  notes: { type: Type.STRING },
                },
                required: ['sheetName', 'title', 'columns', 'rows'],
              },
            },
          },
          required: ['title', 'subtitle', 'executiveSummary', 'keyMetrics', 'sections', 'tables'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<StructuredReportSpec>;
    const cleanTitle = (parsed.title || `${propertyName} Operational Report`).trim().slice(0, 140);
    const cleanTables = Array.isArray(parsed.tables)
      ? parsed.tables
          .filter((t) => t && Array.isArray(t.columns) && t.columns.length > 0 && Array.isArray(t.rows))
          .map((t, i) => ({
            sheetName: (t.sheetName || `Sheet ${i + 1}`).trim().slice(0, 28),
            title: (t.title || `Table ${i + 1}`).trim().slice(0, 160),
            columns: t.columns.map((c) => String(c ?? '').trim()),
            rows: t.rows.map((r) =>
              Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []
            ),
            notes: typeof t.notes === 'string' ? t.notes.trim() : undefined,
          }))
      : [];

    const spec: StructuredReportSpec = {
      reportId,
      title: cleanTitle,
      subtitle:
        (parsed.subtitle || '').trim().slice(0, 200) ||
        `${propertyName} (${propertyId}) · All Financials Ex-GST · ${nowIso.slice(0, 10)}`,
      propertyId,
      propertyName,
      preparedFor: `${ctx.identity.name} (${ctx.identity.profileTitle})`,
      createdByUid: ctx.identity.uid ?? ctx.identity.id,
      generatedAt: nowIso,
      primaryFormat,
      fileNameBase: `${sanitizeFileSlug(cleanTitle)}-${nowIso.slice(0, 10)}`,
      executiveSummary:
        (parsed.executiveSummary || '').trim() ||
        assistantDraftText.slice(0, 500) ||
        `Operational report for ${propertyName}.`,
      keyMetrics:
        Array.isArray(parsed.keyMetrics) && parsed.keyMetrics.length > 0
          ? parsed.keyMetrics.slice(0, 10).map((m) => ({
              label: String(m.label ?? '').trim(),
              value: String(m.value ?? '').trim(),
              note: m.note ? String(m.note).trim() : undefined,
            }))
          : baseline.metrics,
      sections:
        Array.isArray(parsed.sections) && parsed.sections.length > 0
          ? parsed.sections.map((s) => ({
              heading: String(s.heading ?? 'Section').trim(),
              paragraphs: Array.isArray(s.paragraphs) ? s.paragraphs.map((p) => String(p ?? '').trim()).filter(Boolean) : [],
              bullets: Array.isArray(s.bullets) ? s.bullets.map((b) => String(b ?? '').trim()).filter(Boolean) : [],
            }))
          : [
              {
                heading: 'Operational Analysis',
                paragraphs: [assistantDraftText.slice(0, 3000)],
                bullets: [],
              },
            ],
      tables: cleanTables.length > 0 ? cleanTables : baseline.tables,
    };

    saveStructuredReportSpec(spec);

    recordAuditEvent({
      action: 'chat.report_generate',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId,
      targetId: spec.reportId,
      targetTitle: spec.title,
      detail: `AI generated full report (${primaryFormat.toUpperCase()}, ${spec.sections.length} sections, ${spec.tables.length} tables).`,
    });

    return spec;
  } catch (err) {
    console.warn(
      '[ChatReportService] Falling back to deterministic Markdown report builder:',
      err instanceof Error ? err.message : err
    );
    return buildStructuredReportFromMarkdown({
      ctx,
      markdownText: assistantDraftText || userPrompt,
      primaryFormat,
      operational,
    });
  }
}

const CELL_BORDER_LIGHT = {
  top: { style: BorderStyle.SINGLE, size: 4, color: 'D9DDEC' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D9DDEC' },
  left: { style: BorderStyle.SINGLE, size: 4, color: 'D9DDEC' },
  right: { style: BorderStyle.SINGLE, size: 4, color: 'D9DDEC' },
};

function isNumericLookingCell(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  return /^[$+-]?\d[\d,.]*%?(\s*\(Ex-GST\))?$/i.test(trimmed);
}

/**
 * Renders a StructuredReportSpec into a genuine Microsoft Word (.docx) binary buffer.
 */
export async function renderStructuredReportAsDocx(spec: StructuredReportSpec): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [];

  // Title Block
  children.push(
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: 'HBA ADMIN HUB · HOSPITALITY BUSINESS ASSIST',
          bold: true,
          size: 18,
          color: '2F3B69',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: spec.title,
          bold: true,
          size: 36,
          color: '1B2340',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 220 },
      children: [
        new TextRun({
          text: spec.subtitle,
          size: 21,
          color: '434E72',
          font: 'Calibri',
        }),
      ],
    })
  );

  // Governance & Scope Metadata Table
  const metaRows: Array<[string, string]> = [
    ['Property', `${spec.propertyName} (${spec.propertyId})`],
    ['Prepared For', spec.preparedFor],
    ['Generated At', new Date(spec.generatedAt).toLocaleString()],
    [
      'Reporting Standards',
      'All Financial Figures Ex-GST · In-House = Total minus Annual Sites · Occupancy % on Full Park Sites',
    ],
  ];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: metaRows.map(
        ([k, v]) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 26, type: WidthType.PERCENTAGE },
                borders: CELL_BORDER_LIGHT,
                shading: { type: ShadingType.CLEAR, fill: 'F4F5FA', color: 'auto' },
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({ text: k, bold: true, size: 19, color: '1B2340', font: 'Calibri' }),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 74, type: WidthType.PERCENTAGE },
                borders: CELL_BORDER_LIGHT,
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({ text: v, size: 19, color: '273257', font: 'Calibri' }),
                    ],
                  }),
                ],
              }),
            ],
          })
      ),
    })
  );

  // Executive Summary
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 300, after: 120 },
      children: [
        new TextRun({
          text: 'Executive Summary',
          bold: true,
          size: 26,
          color: '1B2340',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: spec.executiveSummary,
          size: 21,
          color: '273257',
          font: 'Calibri',
        }),
      ],
    })
  );

  // Key Metrics Table
  if (spec.keyMetrics.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 120 },
        children: [
          new TextRun({
            text: 'Key Operational & Financial Metrics (Ex-GST)',
            bold: true,
            size: 26,
            color: '1B2340',
            font: 'Calibri',
          }),
        ],
      }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            tableHeader: true,
            children: ['Metric', 'Value', 'Basis / Notes'].map(
              (col) =>
                new TableCell({
                  borders: CELL_BORDER_LIGHT,
                  shading: { type: ShadingType.CLEAR, fill: '2F3B69', color: 'auto' },
                  margins: { top: 90, bottom: 90, left: 120, right: 120 },
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({ text: col, bold: true, size: 19, color: 'FFFFFF', font: 'Calibri' }),
                      ],
                    }),
                  ],
                })
            ),
          }),
          ...spec.keyMetrics.map(
            (m, idx) =>
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 35, type: WidthType.PERCENTAGE },
                    borders: CELL_BORDER_LIGHT,
                    shading:
                      idx % 2 === 1
                        ? { type: ShadingType.CLEAR, fill: 'F8F9FC', color: 'auto' }
                        : undefined,
                    margins: { top: 80, bottom: 80, left: 120, right: 120 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({ text: m.label, bold: true, size: 19, color: '1B2340', font: 'Calibri' }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 25, type: WidthType.PERCENTAGE },
                    borders: CELL_BORDER_LIGHT,
                    shading:
                      idx % 2 === 1
                        ? { type: ShadingType.CLEAR, fill: 'F8F9FC', color: 'auto' }
                        : undefined,
                    margins: { top: 80, bottom: 80, left: 120, right: 120 },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        children: [
                          new TextRun({ text: m.value, bold: true, size: 19, color: '2F3B69', font: 'Calibri' }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 40, type: WidthType.PERCENTAGE },
                    borders: CELL_BORDER_LIGHT,
                    shading:
                      idx % 2 === 1
                        ? { type: ShadingType.CLEAR, fill: 'F8F9FC', color: 'auto' }
                        : undefined,
                    margins: { top: 80, bottom: 80, left: 120, right: 120 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({ text: m.note || '—', size: 18, color: '5E698E', font: 'Calibri' }),
                        ],
                      }),
                    ],
                  }),
                ],
              })
          ),
        ],
      })
    );
  }

  // Narrative Sections
  for (const section of spec.sections) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280, after: 110 },
        children: [
          new TextRun({
            text: section.heading,
            bold: true,
            size: 25,
            color: '1B2340',
            font: 'Calibri',
          }),
        ],
      })
    );

    for (const para of section.paragraphs) {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [
            new TextRun({
              text: para,
              size: 21,
              color: '273257',
              font: 'Calibri',
            }),
          ],
        })
      );
    }

    for (const bullet of section.bullets) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 70 },
          children: [
            new TextRun({
              text: bullet,
              size: 20,
              color: '273257',
              font: 'Calibri',
            }),
          ],
        })
      );
    }
  }

  // Data Tables
  for (const tbl of spec.tables) {
    const colCount = Math.max(1, tbl.columns.length);
    const colPct = Math.floor(100 / colCount);

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 300, after: 110 },
        children: [
          new TextRun({
            text: tbl.title,
            bold: true,
            size: 25,
            color: '1B2340',
            font: 'Calibri',
          }),
        ],
      })
    );

    if (tbl.notes) {
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({
              text: tbl.notes,
              italics: true,
              size: 18,
              color: '5E698E',
              font: 'Calibri',
            }),
          ],
        })
      );
    }

    const headerRow = new TableRow({
      tableHeader: true,
      children: tbl.columns.map(
        (colName) =>
          new TableCell({
            width: { size: colPct, type: WidthType.PERCENTAGE },
            borders: CELL_BORDER_LIGHT,
            shading: { type: ShadingType.CLEAR, fill: '2F3B69', color: 'auto' },
            margins: { top: 80, bottom: 80, left: 100, right: 100 },
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: colName || '—',
                    bold: true,
                    size: 18,
                    color: 'FFFFFF',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          })
      ),
    });

    const dataRows = tbl.rows.slice(0, 400).map(
      (row, rowIdx) =>
        new TableRow({
          children: Array.from({ length: colCount }, (_, colIdx) => {
            const val = String(row[colIdx] ?? '');
            const alignRight = isNumericLookingCell(val);
            return new TableCell({
              width: { size: colPct, type: WidthType.PERCENTAGE },
              borders: CELL_BORDER_LIGHT,
              shading:
                rowIdx % 2 === 1
                  ? { type: ShadingType.CLEAR, fill: 'F8F9FC', color: 'auto' }
                  : undefined,
              margins: { top: 70, bottom: 70, left: 100, right: 100 },
              children: [
                new Paragraph({
                  alignment: alignRight ? AlignmentType.RIGHT : AlignmentType.LEFT,
                  children: [
                    new TextRun({
                      text: val || '—',
                      size: 18,
                      color: '273257',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            });
          }),
        })
    );

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...dataRows],
      })
    );
  }

  const doc = new Document({
    creator: 'HBA Admin Hub',
    title: spec.title,
    description: spec.subtitle,
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${spec.propertyName} · ${spec.title}`,
                    size: 16,
                    color: '5E698E',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [
                  new TextRun({
                    text: `HBA Admin Hub · All Financial Figures Ex-GST · Generated ${spec.generatedAt.slice(0, 16).replace('T', ' ')}`,
                    size: 16,
                    color: '5E698E',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const packed = await Packer.toBuffer(doc);
  return Buffer.from(packed);
}

function tryCoerceExcelCellValue(raw: string): string | number {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Plain numeric or currency without extra text
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  if (/^\$-?\d[\d,]*(\.\d+)?$/.test(trimmed)) {
    const cleaned = trimmed.replace(/[$,]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

/**
 * Renders a StructuredReportSpec into a multi-worksheet Microsoft Excel (.xlsx) workbook buffer.
 */
export async function renderStructuredReportAsXlsx(spec: StructuredReportSpec): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HBA Admin Hub';
  workbook.created = new Date(spec.generatedAt);
  workbook.modified = new Date();

  const usedSheetNames = new Set<string>();

  // Worksheet 1: Executive Summary & KPIs
  const summarySheet = workbook.addWorksheet(
    sanitizeWorksheetName('Executive Summary', 0, usedSheetNames),
    { views: [{ state: 'frozen', ySplit: 3 }] }
  );

  summarySheet.columns = [
    { key: 'colA', width: 34 },
    { key: 'colB', width: 28 },
    { key: 'colC', width: 58 },
  ];

  const titleRow = summarySheet.addRow([spec.title, '', '']);
  summarySheet.mergeCells(`A${titleRow.number}:C${titleRow.number}`);
  titleRow.height = 28;
  titleRow.getCell(1).font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  titleRow.getCell(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1B2340' },
  };
  titleRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

  const subRow = summarySheet.addRow([spec.subtitle, '', '']);
  summarySheet.mergeCells(`A${subRow.number}:C${subRow.number}`);
  subRow.height = 20;
  subRow.getCell(1).font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF2F3B69' } };
  subRow.getCell(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFECEDF7' },
  };

  const stdRow = summarySheet.addRow([
    `Property: ${spec.propertyName} (${spec.propertyId})`,
    `Prepared For: ${spec.preparedFor}`,
    'Standards: All Financials Ex-GST · In-House = Total minus Annual · Booked % on Full Park Sites',
  ]);
  stdRow.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF434E72' } };

  summarySheet.addRow([]);

  const execHeader = summarySheet.addRow(['Executive Summary', '', '']);
  summarySheet.mergeCells(`A${execHeader.number}:C${execHeader.number}`);
  execHeader.getCell(1).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF1B2340' } };

  const execBody = summarySheet.addRow([spec.executiveSummary, '', '']);
  summarySheet.mergeCells(`A${execBody.number}:C${execBody.number}`);
  execBody.getCell(1).alignment = { wrapText: true, vertical: 'top' };
  execBody.height = Math.max(36, Math.ceil(spec.executiveSummary.length / 95) * 16);

  if (spec.keyMetrics.length > 0) {
    summarySheet.addRow([]);
    const kpiHeader = summarySheet.addRow(['Key Metric', 'Value (Ex-GST Basis)', 'Notes / Basis']);
    kpiHeader.height = 22;
    kpiHeader.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F3B69' } };
      cell.alignment = { vertical: 'middle' };
    });

    spec.keyMetrics.forEach((m, idx) => {
      const r = summarySheet.addRow([m.label, tryCoerceExcelCellValue(m.value), m.note || '']);
      r.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1B2340' } };
      r.getCell(2).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF2F3B69' } };
      r.getCell(2).alignment = { horizontal: 'right' };
      r.getCell(3).font = { name: 'Calibri', size: 10, color: { argb: 'FF5E698E' } };
      if (idx % 2 === 1) {
        r.eachCell((cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FC' } };
        });
      }
    });
  }

  if (spec.sections.length > 0) {
    summarySheet.addRow([]);
    const secHeader = summarySheet.addRow(['Section', 'Type', 'Detail']);
    secHeader.height = 22;
    secHeader.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F3B69' } };
    });

    for (const sec of spec.sections) {
      for (const p of sec.paragraphs) {
        const r = summarySheet.addRow([sec.heading, 'Narrative', p]);
        r.getCell(1).font = { name: 'Calibri', size: 10, bold: true };
        r.getCell(3).alignment = { wrapText: true };
      }
      for (const b of sec.bullets) {
        const r = summarySheet.addRow([sec.heading, 'Key Point', b]);
        r.getCell(1).font = { name: 'Calibri', size: 10, bold: true };
        r.getCell(3).alignment = { wrapText: true };
      }
    }
  }

  // Dedicated Worksheets for Each Data Table
  spec.tables.forEach((tbl, tblIdx) => {
    const wsName = sanitizeWorksheetName(tbl.sheetName || tbl.title, tblIdx + 1, usedSheetNames);
    const ws = workbook.addWorksheet(wsName, {
      views: [{ state: 'frozen', ySplit: 2 }],
    });

    const colCount = Math.max(1, tbl.columns.length);

    // Row 1: Table Title Banner
    const bannerRow = ws.addRow([`${tbl.title} (${spec.propertyName} · Ex-GST Basis)`]);
    if (colCount > 1) {
      ws.mergeCells(1, 1, 1, colCount);
    }
    bannerRow.height = 24;
    bannerRow.getCell(1).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF1B2340' } };
    bannerRow.getCell(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFECEDF7' },
    };
    bannerRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

    // Row 2: Column Headers
    const headerRow = ws.addRow(tbl.columns.map((c) => c || 'Column'));
    headerRow.height = 22;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F3B69' } };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    });

    // Data Rows
    const maxLengths = tbl.columns.map((c) => Math.max(12, (c || '').length + 4));

    tbl.rows.forEach((rowCells, rIdx) => {
      const coerced = Array.from({ length: colCount }, (_, cIdx) => {
        const rawVal = String(rowCells[cIdx] ?? '');
        maxLengths[cIdx] = Math.max(maxLengths[cIdx], Math.min(54, rawVal.length + 3));
        return tryCoerceExcelCellValue(rawVal);
      });
      const added = ws.addRow(coerced);
      added.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const rawStr = String(rowCells[colNumber - 1] ?? '');
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF273257' } };
        cell.alignment = {
          vertical: 'top',
          horizontal:
            typeof cell.value === 'number' || isNumericLookingCell(rawStr) ? 'right' : 'left',
          wrapText: rawStr.length > 48,
        };
        if (rawStr.trim().startsWith('$') && typeof cell.value === 'number') {
          cell.numFmt = '$#,##0.00';
        }
        if (rIdx % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FC' } };
        }
      });
    });

    maxLengths.forEach((w, cIdx) => {
      ws.getColumn(cIdx + 1).width = Math.min(56, Math.max(12, w));
    });

    if (tbl.rows.length > 0 && colCount >= 1) {
      ws.autoFilter = {
        from: { row: 2, column: 1 },
        to: { row: 2 + tbl.rows.length, column: colCount },
      };
    }
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function escapeCsvCell(val: string): string {
  const clean = (val ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

/**
 * Renders a StructuredReportSpec into a UTF-8 BOM CSV spreadsheet buffer.
 */
export function renderStructuredReportAsCsv(spec: StructuredReportSpec): Buffer {
  const lines: string[] = [];
  lines.push([escapeCsvCell(spec.title)].join(','));
  lines.push([escapeCsvCell(spec.subtitle)].join(','));
  lines.push(
    [
      escapeCsvCell('Property'),
      escapeCsvCell(`${spec.propertyName} (${spec.propertyId})`),
      escapeCsvCell('Financial Basis'),
      escapeCsvCell('All Financial Data Reported Ex-GST'),
    ].join(',')
  );
  lines.push('');

  if (spec.keyMetrics.length > 0) {
    lines.push(['Key Metric', 'Value (Ex-GST Basis)', 'Notes'].map(escapeCsvCell).join(','));
    for (const m of spec.keyMetrics) {
      lines.push([m.label, m.value, m.note || ''].map(escapeCsvCell).join(','));
    }
    lines.push('');
  }

  for (const tbl of spec.tables) {
    lines.push([escapeCsvCell(`=== ${tbl.title} ===`)].join(','));
    lines.push(tbl.columns.map(escapeCsvCell).join(','));
    for (const row of tbl.rows) {
      lines.push(row.map((c) => escapeCsvCell(String(c ?? ''))).join(','));
    }
    lines.push('');
  }

  if (spec.tables.length === 0 && spec.sections.length > 0) {
    lines.push(['Section', 'Detail'].map(escapeCsvCell).join(','));
    for (const sec of spec.sections) {
      for (const p of sec.paragraphs) {
        lines.push([sec.heading, p].map(escapeCsvCell).join(','));
      }
      for (const b of sec.bullets) {
        lines.push([sec.heading, b].map(escapeCsvCell).join(','));
      }
    }
  }

  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf-8');
}

function escapeHtml(raw: string): string {
  return (raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders a standalone printable HTML document (for clean browser viewing or Print-to-PDF).
 */
export function renderStructuredReportAsHtml(spec: StructuredReportSpec): Buffer {
  const metricsHtml =
    spec.keyMetrics.length > 0
      ? `<h2>Key Operational &amp; Financial Metrics (Ex-GST)</h2>
      <table>
        <thead><tr><th>Metric</th><th class="num">Value</th><th>Basis / Notes</th></tr></thead>
        <tbody>
          ${spec.keyMetrics
            .map(
              (m) =>
                `<tr><td><strong>${escapeHtml(m.label)}</strong></td><td class="num"><strong>${escapeHtml(
                  m.value
                )}</strong></td><td>${escapeHtml(m.note || '—')}</td></tr>`
            )
            .join('')}
        </tbody>
      </table>`
      : '';

  const sectionsHtml = spec.sections
    .map(
      (sec) => `
      <section>
        <h2>${escapeHtml(sec.heading)}</h2>
        ${sec.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
        ${
          sec.bullets.length > 0
            ? `<ul>${sec.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
            : ''
        }
      </section>`
    )
    .join('');

  const tablesHtml = spec.tables
    .map(
      (tbl) => `
      <section>
        <h2>${escapeHtml(tbl.title)}</h2>
        ${tbl.notes ? `<p class="muted">${escapeHtml(tbl.notes)}</p>` : ''}
        <table>
          <thead><tr>${tbl.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>
            ${tbl.rows
              .map(
                (r) =>
                  `<tr>${tbl.columns
                    .map((_, idx) => {
                      const v = String(r[idx] ?? '');
                      return `<td class="${isNumericLookingCell(v) ? 'num' : ''}">${escapeHtml(v || '—')}</td>`;
                    })
                    .join('')}</tr>`
              )
              .join('')}
          </tbody>
        </table>
      </section>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(spec.title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1B2340; max-width: 980px; margin: 32px auto; padding: 0 24px; line-height: 1.55; }
    .kicker { font-size: 11px; font-weight: 700; color: #2F3B69; letter-spacing: 0.04em; }
    h1 { font-size: 26px; margin: 6px 0 4px; color: #1B2340; }
    .sub { font-size: 13px; color: #434E72; margin-bottom: 18px; }
    .meta { background: #F4F5FA; border: 1px solid #D9DDEC; border-radius: 6px; padding: 12px 16px; font-size: 12px; margin-bottom: 22px; }
    h2 { font-size: 16px; color: #1B2340; border-bottom: 1px solid #D9DDEC; padding-bottom: 6px; margin-top: 26px; }
    p, li { font-size: 13.5px; color: #273257; }
    .muted { font-size: 12px; color: #5E698E; font-style: italic; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 20px; font-size: 12.5px; font-variant-numeric: tabular-nums; }
    th { background: #2F3B69; color: #FFFFFF; text-align: left; padding: 8px 10px; border: 1px solid #2F3B69; }
    td { padding: 7px 10px; border: 1px solid #D9DDEC; vertical-align: top; }
    tr:nth-child(even) td { background: #F8F9FC; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    footer { margin-top: 36px; padding-top: 12px; border-top: 1px solid #D9DDEC; font-size: 11px; color: #5E698E; }
    @media print { body { margin: 0; max-width: none; } }
  </style>
</head>
<body>
  <div class="kicker">HBA ADMIN HUB · HOSPITALITY BUSINESS ASSIST</div>
  <h1>${escapeHtml(spec.title)}</h1>
  <div class="sub">${escapeHtml(spec.subtitle)}</div>
  <div class="meta">
    <div><strong>Property:</strong> ${escapeHtml(spec.propertyName)} (${escapeHtml(spec.propertyId)}) &nbsp;·&nbsp; <strong>Prepared For:</strong> ${escapeHtml(spec.preparedFor)}</div>
    <div><strong>Standards:</strong> All Financial Figures Reported Ex-GST · In-House Guests = Total minus Annual Sites · Occupancy % on Full Park Sites</div>
  </div>
  <h2>Executive Summary</h2>
  <p>${escapeHtml(spec.executiveSummary)}</p>
  ${metricsHtml}
  ${sectionsHtml}
  ${tablesHtml}
  <footer>Generated by HBA Admin Hub · ${escapeHtml(spec.generatedAt)} · All financial data Ex-GST</footer>
</body>
</html>`;

  return Buffer.from(html, 'utf-8');
}

export async function renderReportBinary(
  spec: StructuredReportSpec,
  format: ReportExportFormat
): Promise<{ fileName: string; mimeType: string; bytes: Buffer }> {
  switch (format) {
    case 'docx': {
      const bytes = await renderStructuredReportAsDocx(spec);
      return {
        fileName: `${spec.fileNameBase}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        bytes,
      };
    }
    case 'xlsx': {
      const bytes = await renderStructuredReportAsXlsx(spec);
      return {
        fileName: `${spec.fileNameBase}.xlsx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes,
      };
    }
    case 'csv': {
      const bytes = renderStructuredReportAsCsv(spec);
      return {
        fileName: `${spec.fileNameBase}.csv`,
        mimeType: 'text/csv; charset=utf-8',
        bytes,
      };
    }
    case 'html': {
      const bytes = renderStructuredReportAsHtml(spec);
      return {
        fileName: `${spec.fileNameBase}.html`,
        mimeType: 'text/html; charset=utf-8',
        bytes,
      };
    }
  }
}
