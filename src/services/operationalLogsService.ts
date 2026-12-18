import { buildAuthHeaders } from './authHeaders';
import type {
  MaintenanceLogSummary,
  OperationalLogType,
  OperationalResolutionStatus,
  OperationalSummary,
  SavedReportFile,
  StaffCommunicationLogSummary,
} from '../types/hba';

export type AnyOperationalLogSummary = StaffCommunicationLogSummary | MaintenanceLogSummary;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const operationalLogsService = {
  async fetchLogSummary<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
  }): Promise<T> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/logs/${encodeURIComponent(params.logType)}?${qs.toString()}`, {
      headers,
    });
    const data = (await res.json()) as {
      summary?: T;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to load operational spreadsheet log.');
    }
    return data.summary;
  },

  async syncFromSharePoint<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
    sharePointUrl?: string;
  }): Promise<{
    synced: boolean;
    requiresBrowserDownload: boolean;
    message: string;
    summary: T;
    operational?: OperationalSummary | null;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/logs/${encodeURIComponent(params.logType)}/sync-sharepoint`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          sharePointUrl: params.sharePointUrl,
        }),
      }
    );
    const data = (await res.json()) as {
      synced?: boolean;
      requiresBrowserDownload?: boolean;
      message?: string;
      summary?: T;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to sync workbook from SharePoint.');
    }
    return {
      synced: Boolean(data.synced),
      requiresBrowserDownload: Boolean(data.requiresBrowserDownload),
      message: data.message ?? 'SharePoint sync completed.',
      summary: data.summary,
      operational: data.operational,
    };
  },

  async uploadSpreadsheet<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
    file: File;
    notes?: string;
  }): Promise<{
    savedReport: SavedReportFile;
    summary: T;
    operational?: OperationalSummary | null;
  }> {
    const fileBase64 = await fileToBase64(params.file);
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/logs/${encodeURIComponent(params.logType)}/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        fileName: params.file.name,
        mimeType: params.file.type || undefined,
        fileBase64,
        notes: params.notes,
      }),
    });
    const data = (await res.json()) as {
      savedReport?: SavedReportFile;
      summary?: T;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.summary || !data.savedReport) {
      throw new Error(data.error ?? 'Unable to upload spreadsheet.');
    }
    return {
      savedReport: data.savedReport,
      summary: data.summary,
      operational: data.operational,
    };
  },

  async createEntry<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
    entry: Record<string, unknown>;
  }): Promise<{
    summary: T;
    operational?: OperationalSummary | null;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/logs/${encodeURIComponent(params.logType)}/entries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        ...params.entry,
      }),
    });
    const data = (await res.json()) as {
      summary?: T;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to save log entry.');
    }
    return {
      summary: data.summary,
      operational: data.operational,
    };
  },

  async updateEntryState<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
    entryId: string;
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    completedDate?: string;
  }): Promise<{
    summary: T;
    operational?: OperationalSummary | null;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/logs/${encodeURIComponent(params.logType)}/entries/${encodeURIComponent(params.entryId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          resolutionStatus: params.resolutionStatus,
          resolutionNotes: params.resolutionNotes,
          completedDate: params.completedDate,
        }),
      }
    );
    const data = (await res.json()) as {
      summary?: T;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to update log entry.');
    }
    return {
      summary: data.summary,
      operational: data.operational,
    };
  },

  async runAiAnalysis<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
  }): Promise<T> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/logs/${encodeURIComponent(params.logType)}/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
      }),
    });
    const data = (await res.json()) as {
      summary?: T;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to run AI log summary.');
    }
    return data.summary;
  },

  async exchangeHubData<T extends AnyOperationalLogSummary = AnyOperationalLogSummary>(params: {
    logType: OperationalLogType;
    userId: string;
    propertyId: string;
    entries: Record<string, unknown>[];
  }): Promise<{ summary: T; operational?: OperationalSummary | null }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/hba-sync/exchange', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        logType: params.logType,
        entries: params.entries,
      }),
    });
    const data = (await res.json()) as {
      summary?: T;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'HBA AI Hub data exchange failed.');
    }
    return {
      summary: data.summary,
      operational: data.operational,
    };
  },
};
