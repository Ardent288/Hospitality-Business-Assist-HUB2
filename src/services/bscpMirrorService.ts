import { buildAuthHeaders } from './authHeaders';
import { googleWorkspaceService } from './googleWorkspaceService';
import type {
  BscpMirrorScope,
  BscpMirrorSyncSource,
  BscpStaffCommunicationsMirror,
} from '../types/hba';

function extractJsonCandidatesFromText(rawText: string): string[] {
  const candidates: string[] = [];
  const trimmed = rawText.trim();
  if (!trimmed) return candidates;

  // 1. Fenced code blocks (```json ... ``` or ``` ... ```)
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRegex.exec(trimmed);
  while (match) {
    const inner = match[1]?.trim();
    if (inner && (inner.startsWith('{') || inner.startsWith('['))) {
      candidates.push(inner);
    }
    match = fenceRegex.exec(trimmed);
  }

  // 2. Entire trimmed body if it looks like JSON
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    candidates.push(trimmed);
  }

  // 3. Embedded JSON object or array within email body text
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    const slice = trimmed.slice(firstObj, lastObj + 1);
    if (!candidates.includes(slice)) candidates.push(slice);
  }
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    const slice = trimmed.slice(firstArr, lastArr + 1);
    if (!candidates.includes(slice)) candidates.push(slice);
  }

  return candidates;
}

function inferListTargetFromItems(items: unknown[]): 'office' | 'maintenance' | null {
  let officeScore = 0;
  let maintScore = 0;
  for (const item of items.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const normKeys = new Set(
      Object.keys(item as Record<string, unknown>).map((k) =>
        k.toLowerCase().replace(/[^a-z0-9]/g, '')
      )
    );
    if (normKeys.has('loggedby') || normKeys.has('reportedby')) {
      maintScore += 4;
    }
    if (normKeys.has('loggedby') && normKeys.has('reportedby')) {
      maintScore += 4;
    }
    if (
      normKeys.has('issuetitle') ||
      normKeys.has('locationorsite') ||
      normKeys.has('datereported') ||
      normKeys.has('costexgst')
    ) {
      maintScore += 3;
    }
    if (
      normKeys.has('assignedto') ||
      normKeys.has('workorder') ||
      normKeys.has('fault') ||
      normKeys.has('asset')
    ) {
      maintScore += 2;
    }
    if (normKeys.has('enteredby') && !normKeys.has('loggedby') && !normKeys.has('reportedby')) {
      officeScore += 5;
    }
    if (
      normKeys.has('staffmember') ||
      normKeys.has('channelortype') ||
      normKeys.has('guestorsite')
    ) {
      officeScore += 3;
    }
    if (normKeys.has('subject') && normKeys.has('message') && !normKeys.has('issuetitle')) {
      officeScore += 2;
    }
  }
  if (maintScore > officeScore) return 'maintenance';
  if (officeScore > maintScore) return 'office';
  return null;
}

function inferTargetFromHintText(hintText: string): 'office' | 'maintenance' | null {
  const lower = hintText.toLowerCase();
  const hasMaint =
    lower.includes('maintenance') ||
    lower.includes('maint_') ||
    lower.includes('maint-') ||
    lower.includes('work_order') ||
    lower.includes('work-order') ||
    lower.includes('fault');
  const hasOffice =
    lower.includes('office') ||
    lower.includes('communication') ||
    lower.includes('staff_comm') ||
    lower.includes('handover');
  if (hasMaint && !hasOffice) return 'maintenance';
  if (hasOffice && !hasMaint) return 'office';
  if (hasMaint) return 'maintenance';
  return null;
}

function classifyParsedJsonPayload(
  rawText: string,
  hints: {
    filename?: string;
    subject?: string;
    fallbackScope?: 'office' | 'maintenance' | 'all';
  }
): {
  officeEntries?: unknown[];
  maintenanceEntries?: unknown[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    return {};
  }

  const hintTarget =
    inferTargetFromHintText(hints.filename ?? '') ??
    inferTargetFromHintText(hints.subject ?? '');

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return {};
    const target =
      inferListTargetFromItems(parsed) ??
      hintTarget ??
      (hints.fallbackScope === 'maintenance'
        ? 'maintenance'
        : hints.fallbackScope === 'office'
        ? 'office'
        : null);
    if (target === 'maintenance') return { maintenanceEntries: parsed };
    if (target === 'office') return { officeEntries: parsed };
    return {};
  }

  if (!parsed || typeof parsed !== 'object') return {};

  const root = parsed as Record<string, unknown>;
  const nested =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root.payload && typeof root.payload === 'object' && !Array.isArray(root.payload)
      ? (root.payload as Record<string, unknown>)
      : root;

  const office =
    nested.officeEntries ??
    nested.officeCommunications ??
    nested.officeCommunication ??
    nested.office_communication ??
    nested.office ??
    nested.staffCommunications ??
    root.officeEntries ??
    root.officeCommunications ??
    root.officeCommunication ??
    root.office_communication ??
    root.office ??
    root.staffCommunications;

  const maintenance =
    nested.maintenanceEntries ??
    nested.maintenanceCommunications ??
    nested.maintenanceCommunication ??
    nested.maintenance_communication ??
    nested.maintenance ??
    nested.maintenanceLog ??
    root.maintenanceEntries ??
    root.maintenanceCommunications ??
    root.maintenanceCommunication ??
    root.maintenance_communication ??
    root.maintenance ??
    root.maintenanceLog;

  let officeEntries = Array.isArray(office) ? office : undefined;
  let maintenanceEntries = Array.isArray(maintenance) ? maintenance : undefined;

  if (!officeEntries && !maintenanceEntries) {
    const genericList =
      (Array.isArray(nested.entries) && nested.entries) ||
      (Array.isArray(nested.items) && nested.items) ||
      (Array.isArray(nested.records) && nested.records) ||
      (Array.isArray(nested.logs) && nested.logs) ||
      (Array.isArray(root.entries) && root.entries) ||
      (Array.isArray(root.items) && root.items) ||
      undefined;

    if (genericList) {
      const explicitType = String(
        nested.logType ?? nested.type ?? nested.tab ?? nested.section ?? root.logType ?? ''
      );
      const target =
        inferTargetFromHintText(explicitType) ??
        inferListTargetFromItems(genericList) ??
        hintTarget ??
        (hints.fallbackScope === 'maintenance'
          ? 'maintenance'
          : hints.fallbackScope === 'office'
          ? 'office'
          : null);
      if (target === 'maintenance') {
        maintenanceEntries = genericList;
      } else if (target === 'office') {
        officeEntries = genericList;
      }
    }
  }

  return { officeEntries, maintenanceEntries };
}

function parseJsonBundleForScope(
  rawText: string,
  scope: 'office' | 'maintenance' | 'all'
): {
  officeEntries?: unknown[];
  maintenanceEntries?: unknown[];
} {
  const result = classifyParsedJsonPayload(rawText, { fallbackScope: scope });
  if (!result.officeEntries && !result.maintenanceEntries) {
    // Validate JSON syntax so callers still receive a clear error on corrupt files
    JSON.parse(rawText);
  }
  return result;
}

export const bscpMirrorService = {
  async fetchMirror(params: {
    userId: string;
    propertyId: string;
  }): Promise<BscpStaffCommunicationsMirror> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/bscp-mirror/staff-communications?${qs.toString()}`, {
      headers,
    });
    const data = (await res.json()) as {
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to load BSCP Navigator mirror.');
    }
    return data.mirror;
  },

  async updateMasterUrl(params: {
    userId: string;
    propertyId: string;
    masterUrl: string;
    scope: BscpMirrorScope;
  }): Promise<BscpStaffCommunicationsMirror> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/config', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        masterUrl: params.masterUrl,
        scope: params.scope,
      }),
    });
    const data = (await res.json()) as {
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to update BSCP Navigator mirror URL.');
    }
    return data.mirror;
  },

  async updateAutoSyncSchedule(params: {
    userId: string;
    propertyId: string;
    autoSyncEnabled?: boolean;
    autoSyncIntervalMinutes?: number;
    gmailInboxAddress?: string;
    officeJsonUrl?: string;
    maintenanceJsonUrl?: string;
    driveOfficeFileMatch?: string;
    driveMaintenanceFileMatch?: string;
  }): Promise<BscpStaffCommunicationsMirror> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/schedule', {
      method: 'PATCH',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to save automatic email & JSON sync settings.');
    }
    return data.mirror;
  },

  async syncJsonNow(params: {
    userId: string;
    propertyId: string;
    scope: 'office' | 'maintenance' | 'all';
    jsonUrl?: string;
  }): Promise<{
    downloaded: boolean;
    message: string;
    mirror: BscpStaffCommunicationsMirror;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/sync-json', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      downloaded?: boolean;
      message?: string;
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to download and sync JSON file.');
    }
    return {
      downloaded: Boolean(data.downloaded),
      message: data.message ?? 'JSON sync finished.',
      mirror: data.mirror,
    };
  },

  /**
   * Automatically scans the connected Gmail inbox (e.g. admin.hbahub@gmail.com) for
   * BSCP Navigator Office & Maintenance JSON attachments or inline JSON payloads,
   * classifies each payload, and ingests the newest updates into the HBA mirror.
   */
  async syncFromGmailJson(params: {
    accessToken: string;
    userId: string;
    propertyId: string;
    scope: 'office' | 'maintenance' | 'all';
    inboxAddress?: string;
    lastOfficeEmailId?: string | null;
    lastMaintenanceEmailId?: string | null;
    force?: boolean;
  }): Promise<{
    downloaded: boolean;
    skippedUnchanged?: boolean;
    matchedEmails: number;
    message: string;
    mirror?: BscpStaffCommunicationsMirror;
  }> {
    const inboxLabel = params.inboxAddress?.trim() || 'admin.hbahub@gmail.com';
    const needOffice = params.scope === 'office' || params.scope === 'all';
    const needMaintenance = params.scope === 'maintenance' || params.scope === 'all';

    // 1. Primary query: emails with .json attachments in last 30 days
    const primaryMessages = await googleWorkspaceService.listGmailMessages(params.accessToken, {
      query: 'has:attachment filename:json newer_than:30d',
      maxResults: 20,
    });

    // 2. Fallback query: BSCP / Office / Maintenance emails (catches inline JSON or differently named files)
    const fallbackMessages = await googleWorkspaceService.listGmailMessages(params.accessToken, {
      query:
        '("Office Communication" OR "Maintenance Communication" OR "BSCP" OR "hba_ai_hub") newer_than:14d',
      maxResults: 15,
    });

    const seenIds = new Set<string>();
    const combinedMessages = [...primaryMessages, ...fallbackMessages].filter((m) => {
      if (seenIds.has(m.id)) return false;
      seenIds.add(m.id);
      return true;
    });

    if (combinedMessages.length === 0) {
      return {
        downloaded: false,
        matchedEmails: 0,
        message: `No recent BSCP JSON emails found in ${inboxLabel}. Send the Office or Maintenance JSON file to ${inboxLabel} and check again.`,
      };
    }

    type FoundPayload = {
      entries: unknown[];
      emailId: string;
      subject: string;
      receivedAt: string;
      label: string;
    };

    let foundOffice: FoundPayload | null = null;
    let foundMaintenance: FoundPayload | null = null;
    let scannedCount = 0;

    for (const summary of combinedMessages.slice(0, 15)) {
      if ((!needOffice || foundOffice) && (!needMaintenance || foundMaintenance)) {
        break;
      }
      scannedCount += 1;

      let detail;
      try {
        detail = await googleWorkspaceService.getGmailMessageDetail(
          params.accessToken,
          summary.id
        );
      } catch {
        continue;
      }

      const jsonAttachments = detail.attachments.filter(
        (att) =>
          att.filename.toLowerCase().endsWith('.json') ||
          att.mimeType.toLowerCase().includes('json')
      );

      let matchedInAttachments = false;
      for (const att of jsonAttachments) {
        try {
          const downloaded = await googleWorkspaceService.downloadGmailAttachment(
            params.accessToken,
            detail.id,
            att
          );
          if (!downloaded.contentText) continue;
          const classified = classifyParsedJsonPayload(downloaded.contentText, {
            filename: att.filename,
            subject: detail.subject,
            fallbackScope: params.scope,
          });
          if (classified.officeEntries && needOffice && !foundOffice) {
            foundOffice = {
              entries: classified.officeEntries,
              emailId: detail.id,
              subject: detail.subject,
              receivedAt: detail.date,
              label: att.filename,
            };
            matchedInAttachments = true;
          }
          if (classified.maintenanceEntries && needMaintenance && !foundMaintenance) {
            foundMaintenance = {
              entries: classified.maintenanceEntries,
              emailId: detail.id,
              subject: detail.subject,
              receivedAt: detail.date,
              label: att.filename,
            };
            matchedInAttachments = true;
          }
        } catch {
          // Ignore unreadable attachment and continue scanning
        }
      }

      // If no JSON attachment matched, check inline JSON inside the email body
      if (!matchedInAttachments && detail.bodyText) {
        const candidates = extractJsonCandidatesFromText(detail.bodyText);
        for (const candidate of candidates) {
          const classified = classifyParsedJsonPayload(candidate, {
            subject: detail.subject,
            fallbackScope: params.scope,
          });
          if (classified.officeEntries && needOffice && !foundOffice) {
            foundOffice = {
              entries: classified.officeEntries,
              emailId: detail.id,
              subject: detail.subject,
              receivedAt: detail.date,
              label: 'inline email JSON',
            };
          }
          if (classified.maintenanceEntries && needMaintenance && !foundMaintenance) {
            foundMaintenance = {
              entries: classified.maintenanceEntries,
              emailId: detail.id,
              subject: detail.subject,
              receivedAt: detail.date,
              label: 'inline email JSON',
            };
          }
          if ((!needOffice || foundOffice) && (!needMaintenance || foundMaintenance)) {
            break;
          }
        }
      }
    }

    if (!foundOffice && !foundMaintenance) {
      return {
        downloaded: false,
        matchedEmails: scannedCount,
        message: `Checked ${scannedCount} recent email${scannedCount === 1 ? '' : 's'} in ${inboxLabel}, but none contained a valid BSCP Office or Maintenance JSON file.`,
      };
    }

    // Skip redundant writes in background polling if the newest matching email IDs are already ingested
    const officeUnchanged =
      !foundOffice || foundOffice.emailId === (params.lastOfficeEmailId ?? null);
    const maintenanceUnchanged =
      !foundMaintenance || foundMaintenance.emailId === (params.lastMaintenanceEmailId ?? null);

    if (!params.force && officeUnchanged && maintenanceUnchanged) {
      return {
        downloaded: false,
        skippedUnchanged: true,
        matchedEmails: scannedCount,
        message: `Inbox ${inboxLabel} checked — already up to date with the latest emailed JSON.`,
      };
    }

    const parts: string[] = [];
    if (foundOffice) {
      parts.push(`Office (${foundOffice.entries.length} via ${foundOffice.label})`);
    }
    if (foundMaintenance) {
      parts.push(`Maintenance (${foundMaintenance.entries.length} via ${foundMaintenance.label})`);
    }

    const primaryMeta = foundOffice ?? foundMaintenance!;
    const resolvedLogType: 'communications' | 'maintenance' | 'all' =
      foundOffice && foundMaintenance
        ? 'all'
        : foundOffice
        ? 'communications'
        : 'maintenance';
    const resolvedScope: BscpMirrorScope =
      foundOffice && foundMaintenance
        ? 'full-app'
        : foundOffice
        ? 'office'
        : 'maintenance';

    const updated = await this.ingestSnapshot({
      userId: params.userId,
      propertyId: params.propertyId,
      scope: resolvedScope,
      source: 'Gmail Email JSON (Auto)',
      note: `Synced from ${inboxLabel} email "${primaryMeta.subject}" — ${parts.join(' · ')}.`,
      logType: resolvedLogType,
      officeEntries: foundOffice?.entries,
      maintenanceEntries: foundMaintenance?.entries,
      officeEmailId: foundOffice?.emailId,
      maintenanceEmailId: foundMaintenance?.emailId,
      emailSubject: primaryMeta.subject,
      emailReceivedAt: primaryMeta.receivedAt,
    });

    return {
      downloaded: true,
      matchedEmails: scannedCount,
      message: `Updated from email "${primaryMeta.subject}" (${parts.join(', ')}).`,
      mirror: updated,
    };
  },

  /**
   * Automatically searches connected Google Drive for the latest matching BSCP JSON file
   * (for Office Communication and/or Maintenance Communication), downloads it, and ingests it.
   */
  async syncFromGoogleDriveJson(params: {
    accessToken: string;
    userId: string;
    propertyId: string;
    scope: 'office' | 'maintenance' | 'all';
    driveOfficeFileMatch?: string;
    driveMaintenanceFileMatch?: string;
  }): Promise<{
    downloaded: boolean;
    fileName?: string;
    message: string;
    mirror?: BscpStaffCommunicationsMirror;
  }> {
    const files = await googleWorkspaceService.listDriveFiles(params.accessToken, {
      query: '.json',
      pageSize: 30,
    });
    const jsonFiles = files.filter((f) => !f.isFolder && f.name.toLowerCase().endsWith('.json'));
    if (jsonFiles.length === 0) {
      return {
        downloaded: false,
        message: 'No .json sync bundle files found in Google Drive.',
      };
    }

    const officeTerm = (params.driveOfficeFileMatch || 'communications').toLowerCase();
    const maintTerm = (params.driveMaintenanceFileMatch || 'maintenance').toLowerCase();

    const findBestMatch = (target: 'office' | 'maintenance') => {
      const term = target === 'office' ? officeTerm : maintTerm;
      return (
        jsonFiles.find((f) => f.name.toLowerCase().includes(term)) ??
        jsonFiles.find((f) => {
          const n = f.name.toLowerCase();
          return target === 'office'
            ? n.includes('office') || n.includes('comm') || n.includes('staff')
            : n.includes('maint') || n.includes('work_order') || n.includes('fault');
        }) ??
        jsonFiles.find((f) => f.name.toLowerCase().includes('bscp') || f.name.toLowerCase().includes('hba'))
      );
    };

    let officeEntries: unknown[] | undefined;
    let maintenanceEntries: unknown[] | undefined;
    const matchedFiles: string[] = [];

    if (params.scope === 'office' || params.scope === 'all') {
      const match = findBestMatch('office');
      if (match) {
        const downloaded = await googleWorkspaceService.downloadDriveFile(params.accessToken, match);
        if (downloaded.contentText) {
          const parsed = parseJsonBundleForScope(downloaded.contentText, 'office');
          if (parsed.officeEntries) {
            officeEntries = parsed.officeEntries;
            matchedFiles.push(match.name);
          }
          if (parsed.maintenanceEntries && params.scope === 'all' && !maintenanceEntries) {
            maintenanceEntries = parsed.maintenanceEntries;
          }
        }
      }
    }

    if (params.scope === 'maintenance' || params.scope === 'all') {
      const match = findBestMatch('maintenance');
      if (match && (!matchedFiles.includes(match.name) || !maintenanceEntries)) {
        const downloaded = await googleWorkspaceService.downloadDriveFile(params.accessToken, match);
        if (downloaded.contentText) {
          const parsed = parseJsonBundleForScope(downloaded.contentText, 'maintenance');
          if (parsed.maintenanceEntries) {
            maintenanceEntries = parsed.maintenanceEntries;
            if (!matchedFiles.includes(match.name)) matchedFiles.push(match.name);
          }
        }
      }
    }

    if (!officeEntries && !maintenanceEntries) {
      return {
        downloaded: false,
        message: 'Found .json files in Google Drive, but none matched BSCP Office or Maintenance entries.',
      };
    }

    const updated = await this.ingestSnapshot({
      userId: params.userId,
      propertyId: params.propertyId,
      scope: params.scope === 'all' ? 'full-app' : params.scope,
      source: 'Google Drive JSON (Auto)',
      note: `Auto-downloaded ${matchedFiles.join(', ')} from Google Drive.`,
      logType:
        params.scope === 'office'
          ? 'communications'
          : params.scope === 'maintenance'
          ? 'maintenance'
          : 'all',
      officeEntries,
      maintenanceEntries,
    });

    return {
      downloaded: true,
      fileName: matchedFiles.join(', '),
      message: `Downloaded ${matchedFiles.join(', ')} from Google Drive and updated mirror automatically.`,
      mirror: updated,
    };
  },

  async configureStaffSession(params: {
    userId: string;
    propertyId: string;
    staffPassword: string;
  }): Promise<BscpStaffCommunicationsMirror> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/staff-auth', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        staffPassword: params.staffPassword,
      }),
    });
    const data = (await res.json()) as {
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to configure BSCP staff session.');
    }
    return data.mirror;
  },

  async pullFromMaster(params: {
    userId: string;
    propertyId: string;
    scope?: BscpMirrorScope;
    staffPassword?: string;
  }): Promise<{
    pulledFromRemote: boolean;
    staffAuthAttempted: boolean;
    message: string;
    mirror: BscpStaffCommunicationsMirror;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/pull', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        scope: params.scope,
        ...(params.staffPassword ? { staffPassword: params.staffPassword } : {}),
      }),
    });
    const data = (await res.json()) as {
      pulledFromRemote?: boolean;
      staffAuthAttempted?: boolean;
      message?: string;
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to sync from BSCP Navigator.');
    }
    return {
      pulledFromRemote: Boolean(data.pulledFromRemote),
      staffAuthAttempted: Boolean(data.staffAuthAttempted),
      message: data.message ?? 'Mirror refreshed.',
      mirror: data.mirror,
    };
  },

  async ingestSnapshot(params: {
    userId: string;
    propertyId: string;
    scope?: BscpMirrorScope;
    source?: BscpMirrorSyncSource;
    note?: string;
    logType?: 'communications' | 'maintenance' | 'all';
    masterUrl?: string;
    officeEntries?: unknown[];
    maintenanceEntries?: unknown[];
    entries?: unknown[];
    officeEmailId?: string;
    maintenanceEmailId?: string;
    emailSubject?: string;
    emailReceivedAt?: string;
  }): Promise<BscpStaffCommunicationsMirror> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/bscp-mirror/staff-communications', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      mirror?: BscpStaffCommunicationsMirror;
      error?: string;
    };
    if (!res.ok || !data.mirror) {
      throw new Error(data.error ?? 'Unable to ingest BSCP Navigator snapshot.');
    }
    return data.mirror;
  },
};
