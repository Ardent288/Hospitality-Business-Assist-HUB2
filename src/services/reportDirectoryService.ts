import type {
  ReportCategory,
  ReportDirectorySummary,
  SavedReportFile,
} from '../types/hba';
import { buildAuthHeaders } from './authHeaders';

export interface ReportDirectoryListResult {
  authorized: boolean;
  error?: string;
  reports: SavedReportFile[];
  summary: ReportDirectorySummary;
}

export interface UploadReportPayload {
  userId: string;
  propertyId: string;
  fileName: string;
  title?: string;
  category?: ReportCategory;
  reportDate?: string;
  notes?: string;
  mimeType?: string;
  fileBase64?: string;
  contentText?: string;
  aiEnabled?: boolean;
  sourceSystem?: 'NewBook' | 'Manual Upload';
  sourceTimestamp?: string;
}

export const reportDirectoryService = {
  async listReports(params: {
    userId: string;
    propertyId: string;
    q?: string;
    category?: string;
  }): Promise<ReportDirectoryListResult> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      q: params.q ?? '',
      category: params.category ?? 'All',
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/reports?${search.toString()}`, { headers });
    const data = (await res.json()) as ReportDirectoryListResult;
    return data;
  },

  async scanDirectory(params: {
    userId: string;
    propertyId: string;
  }): Promise<{
    discovered: number;
    reports: SavedReportFile[];
    summary: ReportDirectorySummary;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/reports/scan', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
      }),
    });
    const data = (await res.json()) as {
      discovered?: number;
      reports?: SavedReportFile[];
      summary?: ReportDirectorySummary;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Failed to rescan Reports Directory.');
    }
    return {
      discovered: data.discovered ?? 0,
      reports: data.reports ?? [],
      summary: data.summary,
    };
  },

  async getReport(params: {
    userId: string;
    propertyId: string;
    reportId: string;
  }): Promise<SavedReportFile> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/reports/${encodeURIComponent(params.reportId)}?${search.toString()}`,
      { headers }
    );
    const data = (await res.json()) as { report?: SavedReportFile; error?: string };
    if (!res.ok || !data.report) {
      throw new Error(data.error ?? 'Unable to open saved report.');
    }
    return data.report;
  },

  async uploadReport(payload: UploadReportPayload): Promise<SavedReportFile> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/reports/upload', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { report?: SavedReportFile; error?: string };
    if (!res.ok || !data.report) {
      throw new Error(data.error ?? 'Unable to save report to directory.');
    }
    return data.report;
  },

  async importReportFromEmailLink(params: {
    userId: string;
    propertyId: string;
    reportUrl: string;
    fallbackFileName?: string;
    reportDate?: string;
    sourceTimestamp?: string;
    notes?: string;
  }): Promise<SavedReportFile> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/reports/import-email-link', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as { report?: SavedReportFile; error?: string };
    if (!res.ok || !data.report) {
      throw new Error(data.error ?? 'Unable to import report link from email.');
    }
    return data.report;
  },

  async updateReport(params: {
    userId: string;
    propertyId: string;
    reportId: string;
    title?: string;
    category?: ReportCategory;
    reportDate?: string;
    notes?: string;
    aiEnabled?: boolean;
  }): Promise<SavedReportFile> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/reports/${encodeURIComponent(params.reportId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        title: params.title,
        category: params.category,
        reportDate: params.reportDate,
        notes: params.notes,
        aiEnabled: params.aiEnabled,
      }),
    });
    const data = (await res.json()) as { report?: SavedReportFile; error?: string };
    if (!res.ok || !data.report) {
      throw new Error(data.error ?? 'Unable to update saved report.');
    }
    return data.report;
  },

  async deleteReport(params: {
    userId: string;
    propertyId: string;
    reportId: string;
  }): Promise<{ deletedId: string }> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/reports/${encodeURIComponent(params.reportId)}?${search.toString()}`,
      {
        method: 'DELETE',
        headers,
      }
    );
    const data = (await res.json()) as { deletedId?: string; error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to delete saved report.');
    }
    return { deletedId: data.deletedId ?? params.reportId };
  },

  async downloadReport(params: {
    userId: string;
    propertyId: string;
    reportId: string;
    fileName: string;
  }): Promise<void> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/reports/${encodeURIComponent(params.reportId)}/download?${search.toString()}`,
      { headers }
    );
    if (!res.ok) {
      let errMsg = 'Unable to download report file.';
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) errMsg = body.error;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = params.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  },

  getReportFileUrl(params: {
    userId: string;
    propertyId: string;
    reportId: string;
    inline?: boolean;
  }): string {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      ...(params.inline ? { inline: '1' } : {}),
    });
    return `/api/reports/${encodeURIComponent(params.reportId)}/download?${search.toString()}`;
  },

  async fetchReportAsBase64(params: {
    userId: string;
    propertyId: string;
    reportId: string;
  }): Promise<string> {
    const url = this.getReportFileUrl({ ...params, inline: true });
    const headers = await buildAuthHeaders();
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error('Unable to read report binary file.');
    }
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to encode report file.'));
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.readAsDataURL(blob);
    });
  },
};
