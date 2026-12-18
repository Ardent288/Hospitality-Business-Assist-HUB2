import type {
  HbaCapability,
  KnowledgeApprovalStatus,
  KnowledgeBackupBundle,
  KnowledgeFileFormatKind,
  KnowledgeFilePreview,
  KnowledgeReviewStatus,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
} from '../types/hba';
import { buildAuthHeaders } from './authHeaders';

const CLIENT_EXT_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.log': 'text/plain',
  '.json': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export function inferClientFileMimeType(fileName: string, browserType?: string): string {
  const lower = (fileName || '').trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
  if (ext && CLIENT_EXT_MIME_MAP[ext]) {
    return CLIENT_EXT_MIME_MAP[ext];
  }
  const cleanBrowser = (browserType || '').trim();
  if (cleanBrowser && cleanBrowser !== 'application/octet-stream') {
    return cleanBrowser;
  }
  return 'application/octet-stream';
}

export function getKnowledgeFormatInfo(
  source: Pick<KnowledgeSource, 'originalFileName' | 'mimeType' | 'title' | 'hasOriginalFile'>
): {
  kind: KnowledgeFileFormatKind;
  badge: string;
  viewLabel: string;
} {
  const name = (source.originalFileName || source.title || '').toLowerCase();
  const dotIdx = name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? name.slice(dotIdx) : '';
  const mime = (source.mimeType || '').toLowerCase();

  if (ext === '.pdf' || mime === 'application/pdf') {
    return { kind: 'pdf', badge: 'PDF', viewLabel: 'PDF View' };
  }
  if (
    ext === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { kind: 'word', badge: 'DOCX', viewLabel: 'Document View' };
  }
  if (ext === '.doc' || mime === 'application/msword') {
    return { kind: 'word', badge: 'DOC', viewLabel: 'Document View' };
  }
  if (ext === '.rtf' || mime === 'application/rtf' || mime === 'text/rtf') {
    return { kind: 'word', badge: 'RTF', viewLabel: 'Document View' };
  }
  if (
    ext === '.xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return { kind: 'spreadsheet', badge: 'XLSX', viewLabel: 'Spreadsheet View' };
  }
  if (ext === '.xls' || mime === 'application/vnd.ms-excel') {
    return { kind: 'spreadsheet', badge: 'XLS', viewLabel: 'Spreadsheet View' };
  }
  if (ext === '.csv' || mime === 'text/csv') {
    return { kind: 'spreadsheet', badge: 'CSV', viewLabel: 'Spreadsheet View' };
  }
  if (ext === '.tsv' || mime === 'text/tab-separated-values') {
    return { kind: 'spreadsheet', badge: 'TSV', viewLabel: 'Spreadsheet View' };
  }
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) {
    const badge =
      ext === '.png' || mime === 'image/png'
        ? 'PNG'
        : ext === '.webp' || mime === 'image/webp'
        ? 'WEBP'
        : ext === '.gif' || mime === 'image/gif'
        ? 'GIF'
        : ext === '.bmp' || mime === 'image/bmp'
        ? 'BMP'
        : 'JPG';
    return { kind: 'image', badge, viewLabel: 'Image View' };
  }
  if (ext === '.html' || ext === '.htm' || mime === 'text/html') {
    return { kind: 'word', badge: 'HTML', viewLabel: 'Document View' };
  }
  if (ext === '.json' || mime === 'application/json') {
    return { kind: 'text', badge: 'JSON', viewLabel: 'Document View' };
  }
  if (ext === '.md' || ext === '.markdown' || mime === 'text/markdown') {
    return { kind: 'text', badge: 'MD', viewLabel: 'Document View' };
  }
  return { kind: 'text', badge: 'TXT', viewLabel: 'Document View' };
}

export interface KnowledgeListResult {
  authorized: boolean;
  error?: string;
  sources: KnowledgeSource[];
  categories: string[];
  metrics: {
    totalVisible: number;
    approvedGrounding: number;
    reviewRequired: number;
  };
}

export interface UploadKnowledgePayload {
  userId: string;
  propertyId: string;
  title: string;
  category: string;
  authority: string;
  sourceType: string;
  propertyScope: 'Organisation-wide' | PropertyId;
  accessScope: HbaCapability[];
  version: string;
  owner: string;
  summary: string;
  contentText?: string;
  fileBase64?: string;
  fileName?: string;
  mimeType?: string;
}

export const knowledgeService = {
  async listSources(params: {
    userId: string;
    propertyId: string;
    q?: string;
    category?: string;
    approvalStatus?: string;
    propertyScope?: string;
    format?: string;
  }): Promise<KnowledgeListResult> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      q: params.q ?? '',
      category: params.category ?? 'All',
      approvalStatus: params.approvalStatus ?? 'All',
      propertyScope: params.propertyScope ?? 'All',
      format: params.format ?? 'All',
    });

    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/knowledge?${search.toString()}`, { headers });
    const data = (await res.json()) as KnowledgeListResult;
    return data;
  },

  async lookupById(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
  }): Promise<{ ok: boolean; status: number; source?: KnowledgeSource; error?: string }> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}?${search.toString()}`,
      { headers }
    );
    const body = (await res.json()) as { source?: KnowledgeSource; error?: string };
    return {
      ok: res.ok,
      status: res.status,
      source: body.source,
      error: body.error,
    };
  },

  async listRevisions(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
  }): Promise<KnowledgeRevision[]> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/revisions?${search.toString()}`,
      { headers }
    );
    const data = (await res.json()) as { revisions?: KnowledgeRevision[]; error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to load document revision history.');
    }
    return data.revisions ?? [];
  },

  async rollbackRevision(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    revisionId: string;
  }): Promise<{ source: KnowledgeSource; revision: KnowledgeRevision }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/rollback`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          revisionId: params.revisionId,
        }),
      }
    );
    const data = (await res.json()) as {
      source?: KnowledgeSource;
      revision?: KnowledgeRevision;
      error?: string;
    };
    if (!res.ok || !data.source || !data.revision) {
      throw new Error(data.error ?? 'Failed to restore document revision.');
    }
    return { source: data.source, revision: data.revision };
  },

  async uploadSource(payload: UploadKnowledgePayload): Promise<{
    source: KnowledgeSource;
    revision?: KnowledgeRevision;
    categories: string[];
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/knowledge/upload', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      source?: KnowledgeSource;
      revision?: KnowledgeRevision;
      categories?: string[];
      error?: string;
    };
    if (!res.ok || !data.source) {
      throw new Error(data.error ?? 'Failed to register Knowledge source.');
    }
    return {
      source: data.source,
      revision: data.revision,
      categories: data.categories ?? [],
    };
  },

  async updateGovernance(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    approvalStatus?: KnowledgeApprovalStatus;
    groundingEligible?: boolean;
    reviewStatus?: KnowledgeReviewStatus;
    version?: string;
    owner?: string;
  }): Promise<{ source: KnowledgeSource; revision?: KnowledgeRevision }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/governance`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          approvalStatus: params.approvalStatus,
          groundingEligible: params.groundingEligible,
          reviewStatus: params.reviewStatus,
          version: params.version,
          owner: params.owner,
        }),
      }
    );
    const data = (await res.json()) as {
      source?: KnowledgeSource;
      revision?: KnowledgeRevision;
      error?: string;
    };
    if (!res.ok || !data.source) {
      throw new Error(data.error ?? 'Failed to update Knowledge governance.');
    }
    return { source: data.source, revision: data.revision };
  },

  async bulkUpdateGovernance(params: {
    userId: string;
    propertyId: string;
    sourceIds: string[];
    approvalStatus?: KnowledgeApprovalStatus;
    reviewStatus?: KnowledgeReviewStatus;
    groundingEligible?: boolean;
  }): Promise<{
    updatedSources: KnowledgeSource[];
    revisions: KnowledgeRevision[];
    skippedCount: number;
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/knowledge/bulk-governance', {
      method: 'PATCH',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      updatedSources?: KnowledgeSource[];
      revisions?: KnowledgeRevision[];
      skippedCount?: number;
      error?: string;
    };
    if (!res.ok || !Array.isArray(data.updatedSources)) {
      throw new Error(data.error ?? 'Failed to apply bulk governance update.');
    }
    return {
      updatedSources: data.updatedSources,
      revisions: data.revisions ?? [],
      skippedCount: data.skippedCount ?? 0,
    };
  },

  async updateContent(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    title?: string;
    category?: string;
    authority?: string;
    version?: string;
    owner?: string;
    summary?: string;
    contentText?: string;
    changeSummary?: string;
  }): Promise<{ source: KnowledgeSource; revision?: KnowledgeRevision }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/content`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          title: params.title,
          category: params.category,
          authority: params.authority,
          version: params.version,
          owner: params.owner,
          summary: params.summary,
          contentText: params.contentText,
          changeSummary: params.changeSummary,
        }),
      }
    );
    const data = (await res.json()) as {
      source?: KnowledgeSource;
      revision?: KnowledgeRevision;
      error?: string;
    };
    if (!res.ok || !data.source) {
      throw new Error(data.error ?? 'Failed to update Knowledge document.');
    }
    return { source: data.source, revision: data.revision };
  },

  async aiAssist(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    instruction: string;
    currentDraftText?: string;
  }): Promise<{ sourceId: string; proposedContent: string; aiNote: string }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/ai-assist`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          instruction: params.instruction,
          currentDraftText: params.currentDraftText,
        }),
      }
    );
    const data = (await res.json()) as {
      sourceId?: string;
      proposedContent?: string;
      aiNote?: string;
      error?: string;
    };
    if (!res.ok || typeof data.proposedContent !== 'string') {
      throw new Error(data.error ?? 'AI document assistance failed.');
    }
    return {
      sourceId: data.sourceId ?? params.sourceId,
      proposedContent: data.proposedContent,
      aiNote: data.aiNote ?? 'AI draft ready for review.',
    };
  },

  async exportBackup(params: {
    userId: string;
    propertyId: string;
  }): Promise<KnowledgeBackupBundle> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/knowledge/backup/export?${search.toString()}`, { headers });
    const data = (await res.json()) as { bundle?: KnowledgeBackupBundle; error?: string };
    if (!res.ok || !data.bundle) {
      throw new Error(data.error ?? 'Failed to export Knowledge Library backup.');
    }
    return data.bundle;
  },

  async importBackup(params: {
    userId: string;
    propertyId: string;
    bundle: KnowledgeBackupBundle;
  }): Promise<{
    importedCount: number;
    updatedCount: number;
    skippedCount: number;
    sources: KnowledgeSource[];
  }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/knowledge/backup/import', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        bundle: params.bundle,
      }),
    });
    const data = (await res.json()) as {
      importedCount?: number;
      updatedCount?: number;
      skippedCount?: number;
      sources?: KnowledgeSource[];
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error ?? 'Failed to import Knowledge Library backup.');
    }
    return {
      importedCount: data.importedCount ?? 0,
      updatedCount: data.updatedCount ?? 0,
      skippedCount: data.skippedCount ?? 0,
      sources: data.sources ?? [],
    };
  },

  async syncCloudSources(params: {
    userId: string;
    propertyId: string;
    sources: KnowledgeSource[];
  }): Promise<{ syncedCount: number }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/knowledge/cloud-sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        sources: params.sources,
      }),
    });
    const data = (await res.json()) as {
      syncedCount?: number;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error ?? 'Cloud sync failed.');
    }
    return {
      syncedCount: data.syncedCount ?? 0,
    };
  },

  getFileUrl(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    download?: boolean;
  }): string {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      ...(params.download ? { download: '1' } : {}),
    });
    return `/api/knowledge/${encodeURIComponent(params.sourceId)}/file?${search.toString()}`;
  },

  async getPreview(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
  }): Promise<KnowledgeFilePreview> {
    const search = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(
      `/api/knowledge/${encodeURIComponent(params.sourceId)}/preview?${search.toString()}`,
      { headers }
    );
    const data = (await res.json()) as { preview?: KnowledgeFilePreview; error?: string };
    if (!res.ok || !data.preview) {
      throw new Error(data.error ?? 'Unable to load Knowledge file preview.');
    }
    return data.preview;
  },

  async downloadAttachedFile(params: {
    userId: string;
    propertyId: string;
    sourceId: string;
    fileName: string;
  }): Promise<void> {
    const url = this.getFileUrl({ ...params, download: true });
    const headers = await buildAuthHeaders();
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error('Unable to download attached document file.');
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
};
