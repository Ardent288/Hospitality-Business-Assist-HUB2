import { dailyBriefingService } from './dailyBriefingService';
import {
  googleWorkspaceService,
  WorkspaceAuthError,
  WorkspaceQuotaError,
  type GmailAttachmentMeta,
} from './googleWorkspaceService';
import { knowledgeService } from './knowledgeService';
import { reportDirectoryService } from './reportDirectoryService';
import type { DailyReportBriefing, PropertyId } from '../types/hba';

const SUPPORTED_REPORT_EXT = /\.(csv|tsv|xlsx|xls|txt|md|json|html|htm|xml|pdf)$/i;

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

function stripExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function extractDateFromFileName(fileName: string): string | null {
  const stem = stripExtension(fileName);
  const ymd = stem.match(
    /(?:^|[^0-9])(20\d{2})[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?:$|[^0-9])/
  );
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;

  const dmy = stem.match(
    /(?:^|[^0-9])(0?[1-9]|[12]\d|3[01])[-_. ](0?[1-9]|1[0-2])[-_. ](20\d{2})(?:$|[^0-9])/
  );
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;

  const dMonY = stem.match(
    /(?:^|[^a-z0-9])(0?[1-9]|[12]\d|3[01])[-_. ]*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)[-_. ]*(20\d{2})(?:$|[^0-9])/i
  );
  if (dMonY) {
    const m = MONTH_NAME_MAP[dMonY[2].toLowerCase()];
    if (m) return `${dMonY[3]}-${m}-${dMonY[1].padStart(2, '0')}`;
  }

  return null;
}

function extractCopyRevisionNumber(fileName: string): number {
  const stem = stripExtension(fileName);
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
        return 1;
      }
    }
  }
  return 0;
}

function normalizeReportSeriesKey(fileName: string): string {
  let normalized = stripExtension(fileName || 'report').toLowerCase();

  normalized = normalized
    .replace(
      /(?:^|[^0-9])20\d{2}[-_. ]?(?:0[1-9]|1[0-2])[-_. ]?(?:0[1-9]|[12]\d|3[01])(?=$|[^0-9])/g,
      ' '
    )
    .replace(
      /(?:^|[^0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ](?:0?[1-9]|1[0-2])[-_. ]20\d{2}(?=$|[^0-9])/g,
      ' '
    )
    .replace(
      /(?:^|[^0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ](?:0?[1-9]|1[0-2])[-_. ]\d{2}(?=$|[^0-9])/g,
      ' '
    )
    .replace(
      /(?:^|[^a-z0-9])(?:0?[1-9]|[12]\d|3[01])[-_. ]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)[-_. ]*20\d{2}(?=$|[^0-9])/gi,
      ' '
    )
    .replace(/(?:^|[^0-9])(?:[01]\d|2[0-3])[-_.:]?[0-5]\d(?:[-_.:]?[0-5]\d)?(?=$|[^0-9])/g, ' ');

  normalized = normalized
    .replace(/\(\s*\d{1,3}\s*\)\s*$/g, ' ')
    .replace(/__\d{1,3}_\s*$/g, ' ')
    .replace(/[_\s-]+copy(?:[_\s-]*\d{1,3})?\s*$/gi, ' ')
    .replace(/[_\s-]+v\d{1,3}(?:\.\d+)?\s*$/gi, ' ')
    .replace(/[_\s-]+\d{1,2}\s*$/g, ' ');

  normalized = normalized.replace(/[^a-z0-9]+/g, ' ').trim();
  if (/^(?:(?:bscp|newbook)\s+)?bookings\s+stay(?:ing)?\s+list$/.test(normalized)) {
    return 'bookings staying list';
  }
  if (/^(?:(?:bscp|newbook)\s+)?stay(?:ing)?\s+list$/.test(normalized)) {
    return 'staying list';
  }
  return normalized || fileName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || 'report';
}

function formatLocalIsoDate(timestampMs: number, timezone = 'Australia/Hobart'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(timestampMs));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  } catch {
    // Fallback to UTC slice if browser lacks timezone data
  }
  return new Date(timestampMs).toISOString().slice(0, 10);
}

export interface DailyReportSyncResult {
  importedFiles: string[];
  skippedCount: number;
  alreadyUpToDateCount?: number;
  supersededSkippedCount?: number;
  briefing: DailyReportBriefing | null;
  summaryMessage: string;
}

const inFlightGmailSyncByKey = new Map<string, Promise<DailyReportSyncResult>>();

export const dailyReportSyncService = {
  /**
   * Pulls recent emailed reports (delivered at 07:00, 12:00, and 16:00 daily)
   * from Gmail, deduplicates by report series so ONLY the single latest version
   * of each report is saved (16:00 supersedes 12:00 which supersedes 07:00; older
   * emails never overwrite newer versions), and triggers the AI Daily Report Briefing.
   */
  async pullMorningGmailReportsAndBrief(params: {
    accessToken: string;
    userId: string;
    propertyId: PropertyId;
    timezone?: string;
    daysBack?: number;
    customQuery?: string;
    triggerSlot?: string;
    forceBriefingIfActiveReports?: boolean;
    onlyNewerThanSaved?: boolean;
  }): Promise<DailyReportSyncResult> {
    const syncKey = `${params.propertyId}:${params.customQuery?.trim() || 'default'}`;
    const existingSync = inFlightGmailSyncByKey.get(syncKey);
    if (existingSync) {
      return existingSync;
    }

    const runPromise = (async (): Promise<DailyReportSyncResult> => {
      const days = params.daysBack ?? 2;
      const reportExtQuery = `has:attachment (filename:pdf OR filename:csv OR filename:xlsx OR filename:xls OR filename:txt) newer_than:${Math.max(
        days,
        7
      )}d`;
      const stayListDedicatedQuery = `("Stay list" OR "Stay_list" OR "Staying List" OR "Staying_List" OR "Bookings Staying List" OR "Bookings_Staying_List" OR filename:"Stay list" OR filename:stay) newer_than:30d`;
      const baseQuery = params.customQuery?.trim() || reportExtQuery;

      const savedSeriesMap = new Map<
        string,
        { reportDate: string; timestampMs: number; fileName: string }
      >();
      if (params.onlyNewerThanSaved) {
        try {
          const existing = await reportDirectoryService.listReports({
            userId: params.userId,
            propertyId: params.propertyId,
          });
          for (const rep of existing.reports ?? []) {
            if (!rep.aiEnabled) continue;
            const key = normalizeReportSeriesKey(rep.fileName);
            const repTs = Date.parse(rep.sourceTimestamp || rep.updatedAt || '') || 0;
            const prev = savedSeriesMap.get(key);
            if (
              !prev ||
              rep.reportDate > prev.reportDate ||
              (rep.reportDate === prev.reportDate && repTs > prev.timestampMs)
            ) {
              savedSeriesMap.set(key, {
                reportDate: rep.reportDate || '',
                timestampMs: repTs,
                fileName: rep.fileName || '',
              });
            }
          }
        } catch {
          // Proceed with standard import if report list check fails
        }
      }

      let messageRefs: Array<{ id: string; threadId: string }> = [];
      if (params.customQuery?.trim()) {
        messageRefs = await googleWorkspaceService.listGmailMessageIds(params.accessToken, {
          query: baseQuery,
          maxResults: 20,
        });
      } else {
        const generalRefs = await googleWorkspaceService.listGmailMessageIds(params.accessToken, {
          query: reportExtQuery,
          maxResults: 30,
        });
        let stayListRefs: Array<{ id: string; threadId: string }> = [];
        try {
          stayListRefs = await googleWorkspaceService.listGmailMessageIds(params.accessToken, {
            query: stayListDedicatedQuery,
            maxResults: 15,
          });
        } catch (err) {
          if (err instanceof WorkspaceAuthError || err instanceof WorkspaceQuotaError) {
            throw err;
          }
        }
        const seenMsgIds = new Set<string>();
        for (const ref of [...stayListRefs, ...generalRefs]) {
          if (!seenMsgIds.has(ref.id)) {
            seenMsgIds.add(ref.id);
            messageRefs.push(ref);
          }
        }
      }

      interface GmailReportCandidate {
        messageId: string;
        subject: string;
        from: string;
        attachment?: GmailAttachmentMeta;
        reportLinkUrl?: string;
        fallbackLinkFileName?: string;
        reportDate: string;
        timestampMs: number;
        seriesKey: string;
        copyRev: number;
      }

      const candidates: GmailReportCandidate[] = [];
      const propTz = params.timezone || 'Australia/Hobart';

      for (const ref of messageRefs) {
        const detail = await googleWorkspaceService.getGmailMessageDetail(
          params.accessToken,
          ref.id
        );

        const parsedDate = detail.date ? new Date(detail.date) : new Date();
        const timestampMs = Number.isNaN(parsedDate.getTime()) ? Date.now() : parsedDate.getTime();
        const emailDateStr = formatLocalIsoDate(timestampMs, propTz);

        const reportAttachments = detail.attachments.filter(
          (att) =>
            SUPPORTED_REPORT_EXT.test(att.filename) ||
            att.mimeType === 'application/pdf' ||
            (att.mimeType === 'application/octet-stream' &&
              /stay|booking|arrival|departure|occupan|survey|audit|report/i.test(
                `${att.filename} ${detail.subject}`
              ))
        );

        if (reportAttachments.length > 0) {
          for (const att of reportAttachments) {
            const normalizedFileName =
              att.mimeType === 'application/pdf' && !/\.pdf$/i.test(att.filename)
                ? `${att.filename}.pdf`
                : att.filename;
            candidates.push({
              messageId: detail.id,
              subject: detail.subject,
              from: detail.from,
              attachment: { ...att, filename: normalizedFileName },
              reportDate: extractDateFromFileName(normalizedFileName) ?? emailDateStr,
              timestampMs,
              seriesKey: normalizeReportSeriesKey(normalizedFileName),
              copyRev: extractCopyRevisionNumber(normalizedFileName),
            });
          }
        } else if (detail.reportLinks && detail.reportLinks.length > 0) {
          const subjectLower = `${detail.subject} ${detail.snippet}`.toLowerCase();
          const inferredLinkName = /bookings[_\s-]*stay(?:ing)?[_\s-]*list/.test(subjectLower)
            ? 'Bookings_Staying_List.pdf'
            : /stay(?:ing)?[_\s-]*list/.test(subjectLower)
            ? 'Staying_List.pdf'
            : `${
                detail.subject
                  .replace(/^(?:fw|fwd|re)\s*:\s*/gi, '')
                  .replace(/[^a-zA-Z0-9._ -]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 64) || 'NewBook Report'
              }.pdf`;
          candidates.push({
            messageId: detail.id,
            subject: detail.subject,
            from: detail.from,
            reportLinkUrl: detail.reportLinks[0],
            fallbackLinkFileName: inferredLinkName,
            reportDate: extractDateFromFileName(inferredLinkName) ?? emailDateStr,
            timestampMs,
            seriesKey: normalizeReportSeriesKey(inferredLinkName),
            copyRev: 0,
          });
        }
      }

      // Sort strictly newest-first so we only import the single latest version per report series
      candidates.sort((a, b) => {
        if (a.reportDate !== b.reportDate) return b.reportDate.localeCompare(a.reportDate);
        if (a.timestampMs !== b.timestampMs) return b.timestampMs - a.timestampMs;
        return b.copyRev - a.copyRev;
      });

      const latestBySeries = new Map<string, GmailReportCandidate>();
      let supersededSkippedCount = 0;
      for (const cand of candidates) {
        if (latestBySeries.has(cand.seriesKey)) {
          supersededSkippedCount++;
          continue;
        }
        latestBySeries.set(cand.seriesKey, cand);
      }

      const importedFiles: string[] = [];
      let skippedCount = 0;
      let alreadyUpToDateCount = 0;

      for (const cand of latestBySeries.values()) {
        if (params.onlyNewerThanSaved) {
          const saved = savedSeriesMap.get(cand.seriesKey);
          if (saved) {
            const isNewerEmailTimestamp =
              saved.timestampMs > 0 ? cand.timestampMs > saved.timestampMs + 1_000 : false;
            if (!isNewerEmailTimestamp) {
              const candName = cand.attachment?.filename ?? cand.fallbackLinkFileName ?? '';
              const sameNormalizedName =
                saved.fileName.replace(/[\s_-]+/g, '_').toLowerCase() ===
                candName.replace(/[\s_-]+/g, '_').toLowerCase();
              const sameOrOlderDate = Boolean(saved.reportDate && cand.reportDate <= saved.reportDate);
              const sameOrOlderTs =
                saved.timestampMs > 0 && cand.timestampMs <= saved.timestampMs + 1_000;
              if (
                (saved.reportDate && cand.reportDate < saved.reportDate) ||
                (sameNormalizedName && sameOrOlderDate && sameOrOlderTs) ||
                (sameOrOlderDate && sameOrOlderTs)
              ) {
                alreadyUpToDateCount++;
                continue;
              }
            }
          }
        }

        try {
          if (cand.attachment) {
            const downloaded = await googleWorkspaceService.downloadGmailAttachment(
              params.accessToken,
              cand.messageId,
              cand.attachment
            );

            const saved = await reportDirectoryService.uploadReport({
              userId: params.userId,
              propertyId: params.propertyId,
              fileName: downloaded.fileName,
              title: downloaded.fileName.replace(/\.[^.]+$/, ''),
              sourceSystem: 'NewBook',
              reportDate: cand.reportDate,
              sourceTimestamp: new Date(cand.timestampMs).toISOString(),
              notes: `Scheduled Gmail report ("${cand.subject}" from ${cand.from}).`,
              mimeType: downloaded.mimeType,
              fileBase64: downloaded.fileBase64,
              contentText: downloaded.contentText,
              aiEnabled: true,
            });
            importedFiles.push(saved.fileName || downloaded.fileName);
          } else if (cand.reportLinkUrl) {
            const saved = await reportDirectoryService.importReportFromEmailLink({
              userId: params.userId,
              propertyId: params.propertyId,
              reportUrl: cand.reportLinkUrl,
              fallbackFileName: cand.fallbackLinkFileName,
              reportDate: cand.reportDate,
              sourceTimestamp: new Date(cand.timestampMs).toISOString(),
              notes: `Scheduled Gmail report link ("${cand.subject}" from ${cand.from}).`,
            });
            importedFiles.push(saved.fileName);
          }
        } catch (err) {
          if (err instanceof WorkspaceAuthError || err instanceof WorkspaceQuotaError) {
            throw err;
          }
          skippedCount++;
        }
      }

      let briefing: DailyReportBriefing | null = null;
      if (importedFiles.length > 0 || params.forceBriefingIfActiveReports) {
        try {
          const generated = await dailyBriefingService.generateBriefing({
            userId: params.userId,
            propertyId: params.propertyId,
            triggerSlot: params.triggerSlot,
          });
          briefing = generated.briefing;
        } catch {
          // Keep imported report files (such as Stay list.pdf) even if AI Briefing generation times out
        }
      }

      const skippedOlderNote =
        supersededSkippedCount > 0
          ? ` (${supersededSkippedCount} older duplicate email attachment${
              supersededSkippedCount === 1 ? '' : 's'
            } skipped)`
          : '';

      const summaryMessage =
        importedFiles.length > 0
          ? `Imported ${importedFiles.length} latest emailed report${
              importedFiles.length === 1 ? '' : 's'
            } from Gmail${skippedOlderNote} and updated the AI Daily Report Briefing.`
          : briefing
          ? `Refreshed the AI Daily Report Briefing for the scheduled update.`
          : alreadyUpToDateCount > 0
          ? `Checked Gmail — all ${alreadyUpToDateCount} latest emailed report series are already saved and up to date.`
          : `Checked Gmail (${baseQuery}) — no new CSV, PDF, or text report attachments were found in the last ${days} day${
              days === 1 ? '' : 's'
            }.`;

      return {
        importedFiles,
        skippedCount,
        alreadyUpToDateCount,
        supersededSkippedCount,
        briefing,
        summaryMessage,
      };
    })();

    inFlightGmailSyncByKey.set(syncKey, runPromise);
    try {
      return await runPromise;
    } finally {
      inFlightGmailSyncByKey.delete(syncKey);
    }
  },

  /**
   * Pulls recent report files from Google Drive (Sheets, CSVs, PDFs, Docs)
   * into the property's Reports Directory, deduplicating by report series so
   * strictly only the latest version of each report is imported, and generates
   * today's AI Daily Report Briefing.
   */
  async syncDriveReportsAndBrief(params: {
    accessToken: string;
    userId: string;
    propertyId: PropertyId;
    searchQuery?: string;
    maxFiles?: number;
  }): Promise<DailyReportSyncResult> {
    const files = await googleWorkspaceService.listDriveFiles(params.accessToken, {
      query: params.searchQuery?.trim() || '',
      filterType: 'all',
      pageSize: Math.max(params.maxFiles ?? 12, 20),
    });

    const eligible = files
      .filter((f) => !f.isFolder)
      .filter((f) => {
        const isSheetOrDoc =
          f.mimeType === 'application/vnd.google-apps.spreadsheet' ||
          f.mimeType === 'application/vnd.google-apps.document';
        return isSheetOrDoc || SUPPORTED_REPORT_EXT.test(f.name) || f.mimeType === 'application/pdf';
      })
      .map((file) => {
        const modDate = file.modifiedTime ? new Date(file.modifiedTime) : new Date();
        const timestampMs = Number.isNaN(modDate.getTime()) ? Date.now() : modDate.getTime();
        const fallbackDate = new Date(timestampMs).toISOString().slice(0, 10);
        return {
          file,
          timestampMs,
          reportDate: extractDateFromFileName(file.name) ?? fallbackDate,
          seriesKey: normalizeReportSeriesKey(file.name),
          copyRev: extractCopyRevisionNumber(file.name),
        };
      });

    // Sort strictly newest-first and keep ONLY the latest file per report series
    eligible.sort((a, b) => {
      if (a.reportDate !== b.reportDate) return b.reportDate.localeCompare(a.reportDate);
      if (a.timestampMs !== b.timestampMs) return b.timestampMs - a.timestampMs;
      return b.copyRev - a.copyRev;
    });

    const latestBySeries = new Map<string, (typeof eligible)[number]>();
    let supersededSkippedCount = 0;
    for (const entry of eligible) {
      if (latestBySeries.has(entry.seriesKey)) {
        supersededSkippedCount++;
        continue;
      }
      latestBySeries.set(entry.seriesKey, entry);
    }

    const selectedEntries = Array.from(latestBySeries.values()).slice(0, params.maxFiles ?? 8);
    const importedFiles: string[] = [];
    let skippedCount = 0;

    for (const entry of selectedEntries) {
      try {
        const downloaded = await googleWorkspaceService.downloadDriveFile(
          params.accessToken,
          entry.file
        );

        await reportDirectoryService.uploadReport({
          userId: params.userId,
          propertyId: params.propertyId,
          fileName: downloaded.fileName,
          title: entry.file.name.replace(/\.[^.]+$/, ''),
          sourceSystem: 'NewBook',
          reportDate: entry.reportDate,
          sourceTimestamp: new Date(entry.timestampMs).toISOString(),
          notes: `Synced from Google Drive (${entry.file.ownerName || 'Google Drive'}).`,
          mimeType: downloaded.mimeType,
          fileBase64: downloaded.fileBase64,
          contentText: downloaded.contentText,
          aiEnabled: true,
        });
        importedFiles.push(downloaded.fileName);
      } catch {
        skippedCount++;
      }
    }

    let briefing: DailyReportBriefing | null = null;
    if (importedFiles.length > 0) {
      const generated = await dailyBriefingService.generateBriefing({
        userId: params.userId,
        propertyId: params.propertyId,
      });
      briefing = generated.briefing;
    }

    const skippedOlderNote =
      supersededSkippedCount > 0
        ? ` (${supersededSkippedCount} older version${
            supersededSkippedCount === 1 ? '' : 's'
          } in Drive skipped)`
        : '';

    const summaryMessage =
      importedFiles.length > 0
        ? `Synced ${importedFiles.length} latest report file${
            importedFiles.length === 1 ? '' : 's'
          } from Google Drive${skippedOlderNote} and generated today's AI Daily Report Briefing.`
        : 'No supported PDF, CSV, Sheet, or text report files matched in Google Drive.';

    return {
      importedFiles,
      skippedCount,
      supersededSkippedCount,
      briefing,
      summaryMessage,
    };
  },

  /**
   * Syncs policy/SOP documents from Google Drive into the Knowledge Library
   * as live governed drafts (Source of Truth from Google Drive).
   */
  async syncDriveToKnowledgeLibrary(params: {
    accessToken: string;
    userId: string;
    ownerName: string;
    propertyId: PropertyId;
    searchQuery?: string;
    maxFiles?: number;
  }): Promise<{ importedCount: number; skippedCount: number; alreadySyncedCount: number; titles: string[] }> {
    const existingRes = await knowledgeService
      .listSources({
        userId: params.userId,
        propertyId: params.propertyId,
      })
      .catch(() => ({ sources: [] as Array<{ title: string; propertyScope: string }> }));

    const targetScope =
      params.propertyId === 'BSCP' || params.propertyId === 'DEMO-RMS'
        ? params.propertyId
        : 'Organisation-wide';

    const existingTitles = new Set(
      existingRes.sources
        .filter((s) => s.propertyScope === targetScope || s.propertyScope === 'Organisation-wide')
        .map((s) => s.title.trim().toLowerCase())
    );

    const files = await googleWorkspaceService.listDriveFiles(params.accessToken, {
      query: params.searchQuery?.trim() || '',
      filterType: 'all',
      pageSize: params.maxFiles ?? 15,
    });

    const eligible = files
      .filter((f) => !f.isFolder)
      .filter(
        (f) =>
          f.mimeType === 'application/vnd.google-apps.document' ||
          f.mimeType === 'application/vnd.google-apps.spreadsheet' ||
          f.mimeType === 'application/pdf' ||
          f.mimeType === 'application/msword' ||
          f.mimeType === 'application/rtf' ||
          f.mimeType === 'text/rtf' ||
          f.mimeType === 'application/vnd.ms-excel' ||
          f.mimeType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          f.mimeType ===
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
          f.mimeType.startsWith('image/') ||
          f.mimeType.startsWith('text/') ||
          /\.(pdf|doc|docx|rtf|txt|md|markdown|csv|tsv|xlsx|xls|json|html|htm|xml|yaml|yml|png|jpg|jpeg|webp|gif|bmp)$/i.test(
            f.name
          )
      )
      .slice(0, params.maxFiles ?? 10);

    const titles: string[] = [];
    let skippedCount = 0;
    let alreadySyncedCount = 0;

    for (const file of eligible) {
      const title = file.name.replace(/\.[^.]+$/, '').trim();
      if (existingTitles.has(title.toLowerCase())) {
        alreadySyncedCount++;
        continue;
      }

      try {
        const downloaded = await googleWorkspaceService.downloadDriveFile(
          params.accessToken,
          file,
          { preferRichOfficeExport: true }
        );
        await knowledgeService.uploadSource({
          userId: params.userId,
          propertyId: params.propertyId,
          title,
          category: 'Google Drive Source',
          authority: `Google Drive (${file.ownerName || 'Workspace'})`,
          sourceType: 'Google Drive Source of Truth',
          propertyScope: targetScope,
          accessScope: ['knowledge.view'],
          version: 'v1.0',
          owner: params.ownerName,
          summary: `Synced from Google Drive (${file.name}). Review and approve for AI grounding.`,
          contentText: downloaded.contentText,
          fileBase64: downloaded.fileBase64,
          fileName: downloaded.fileName,
          mimeType: downloaded.mimeType,
        });
        existingTitles.add(title.toLowerCase());
        titles.push(title);
      } catch {
        skippedCount++;
      }
    }

    return {
      importedCount: titles.length,
      skippedCount,
      alreadySyncedCount,
      titles,
    };
  },
};
