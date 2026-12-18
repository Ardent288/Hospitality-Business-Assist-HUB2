import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatAttachmentRef,
  CitationReference,
  HbaCapability,
  KnowledgeApprovalStatus,
  KnowledgeBackupBundle,
  KnowledgeFilePreview,
  KnowledgeRetrievalStatus,
  KnowledgeReviewStatus,
  KnowledgeRevision,
  KnowledgeSource,
  PropertyId,
} from '../../src/types/hba.ts';
import { INITIAL_KNOWLEDGE_CATEGORIES } from '../data/hbaSyntheticData.ts';
import { recordAuditEvent } from './auditLogStore.ts';
import {
  buildKnowledgeFilePreview,
  classifyKnowledgeFormat,
  extractUploadedFileContent,
  inferNormalizedMimeType,
} from './fileContentExtractor.ts';
import { getGeminiClient, isGeminiConfigured } from './geminiClient.ts';
import {
  canViewKnowledgeSource,
  isKnowledgeSourceGroundingEligible,
  type ResolvedSecurityContext,
} from './securityGate.ts';

export class KnowledgeNotFoundError extends Error {
  constructor(message = 'Knowledge source unavailable or not found.') {
    super(message);
    this.name = 'KnowledgeNotFoundError';
  }
}

export class KnowledgeForbiddenError extends Error {
  constructor(message = 'Permission denied.') {
    super(message);
    this.name = 'KnowledgeForbiddenError';
  }
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE_PATH = path.join(DATA_DIR, 'hba-knowledge-store.json');
const KNOWLEDGE_FILES_DIR = path.join(DATA_DIR, 'knowledge-files');
const MAX_KNOWLEDGE_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
const KNOWLEDGE_AI_MODEL = 'gemini-4-hydrogen';
const MAX_REVISIONS_PER_SOURCE = 40;

function sanitizeKnowledgeFileName(rawName: string): string {
  const base = path.basename(rawName || 'document.pdf').trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '');
  return cleaned.slice(0, 120) || 'document.bin';
}

function saveKnowledgeAttachmentFile(sourceId: string, rawFileName: string, bytes: Buffer): string {
  const safeSourceId = sourceId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const sourceDir = path.resolve(KNOWLEDGE_FILES_DIR, safeSourceId);
  if (!sourceDir.startsWith(KNOWLEDGE_FILES_DIR + path.sep)) {
    throw new Error('Invalid Knowledge file storage path.');
  }
  fs.mkdirSync(sourceDir, { recursive: true });

  const safeName = sanitizeKnowledgeFileName(rawFileName);
  const targetPath = path.resolve(sourceDir, safeName);
  if (!targetPath.startsWith(sourceDir + path.sep)) {
    throw new Error('Invalid Knowledge attachment filename.');
  }

  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, bytes);
  fs.renameSync(tmpPath, targetPath);
  return safeName;
}

interface PersistedKnowledgePayload {
  schemaVersion: number;
  savedAt: string;
  categories: string[];
  sources: KnowledgeSource[];
  revisionsBySource?: Record<string, KnowledgeRevision[]>;
}

let lastPersistedAt: string | null = null;
let diskPersistenceReady = false;

function makeRevisionSnapshot(
  source: KnowledgeSource,
  changeSummary: string,
  editedByName: string,
  editedByUid?: string,
  customRevisionId?: string
): KnowledgeRevision {
  return {
    revisionId:
      customRevisionId ??
      `REV-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    sourceId: source.id,
    version: source.version,
    title: source.title,
    category: source.category,
    authority: source.authority,
    owner: source.owner,
    summary: source.summary,
    contentText: source.contentText ?? source.summary,
    approvalStatus: source.approvalStatus,
    reviewStatus: source.reviewStatus,
    groundingEligible: source.groundingEligible,
    changeSummary: changeSummary.slice(0, 300),
    editedByUid,
    editedByName: editedByName.slice(0, 120),
    createdAt: new Date().toISOString(),
  };
}

function loadPersistedState(): {
  sources: KnowledgeSource[];
  categories: string[];
  revisionsBySource: Record<string, KnowledgeRevision[]>;
} {
  const baselineCategories = [...INITIAL_KNOWLEDGE_CATEGORIES];

  try {
    if (!fs.existsSync(STORE_FILE_PATH)) {
      return {
        sources: [],
        categories: baselineCategories,
        revisionsBySource: {},
      };
    }

    const raw = fs.readFileSync(STORE_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedKnowledgePayload>;
    if (!Array.isArray(parsed.sources)) {
      return {
        sources: [],
        categories: baselineCategories,
        revisionsBySource: {},
      };
    }

    // Keep only genuine live documents (exclude legacy synthetic demonstration samples)
    const filteredSources: KnowledgeSource[] = parsed.sources
      .filter(
        (item): item is KnowledgeSource =>
          Boolean(
            item &&
              typeof item.id === 'string' &&
              typeof item.title === 'string' &&
              item.isDemonstrationSample !== true
          )
      )
      .map((item) => ({
        ...item,
        isDemonstrationSample: false,
        accessScope: Array.isArray(item.accessScope) ? [...item.accessScope] : ['knowledge.view'],
      }));

    // Repair any duplicate IDs left from concurrent uploads while preserving their attached files
    const usedIds = new Set<string>();
    const savedSources: KnowledgeSource[] = [];
    let repairedDuplicates = false;

    // Reserve all distinct existing IDs first so reassigned duplicates never collide with later records
    const allExistingIds = new Set(filteredSources.map((s) => s.id));
    for (const item of filteredSources) {
      if (!usedIds.has(item.id)) {
        usedIds.add(item.id);
        savedSources.push(item);
        continue;
      }

      repairedDuplicates = true;
      const scopeTag = item.propertyScope === 'Organisation-wide' ? 'ORG' : item.propertyScope;
      let counter = allExistingIds.size + usedIds.size + 1;
      while (
        usedIds.has(`KB-${scopeTag}-${String(counter).padStart(3, '0')}`) ||
        allExistingIds.has(`KB-${scopeTag}-${String(counter).padStart(3, '0')}`)
      ) {
        counter++;
      }
      const suffix = String(counter).padStart(3, '0');
      const nextId = `KB-${scopeTag}-${suffix}`;
      const nextCitationId = `CIT-${scopeTag}-${suffix}`;
      usedIds.add(nextId);
      allExistingIds.add(nextId);

      // Copy original attachment file to the new unique ID directory so PDF viewer continues working
      if (item.hasOriginalFile && item.originalFileName) {
        try {
          const oldSafeDir = path.resolve(
            KNOWLEDGE_FILES_DIR,
            item.id.replace(/[^a-zA-Z0-9_-]/g, '_')
          );
          const oldFilePath = path.resolve(oldSafeDir, path.basename(item.originalFileName));
          if (
            oldSafeDir.startsWith(KNOWLEDGE_FILES_DIR + path.sep) &&
            oldFilePath.startsWith(oldSafeDir + path.sep) &&
            fs.existsSync(oldFilePath)
          ) {
            const bytes = fs.readFileSync(oldFilePath);
            saveKnowledgeAttachmentFile(nextId, item.originalFileName, bytes);
          }
        } catch {
          // Non-fatal: keep text content intact
        }
      }

      savedSources.push({
        ...item,
        id: nextId,
        citationId: nextCitationId,
      });
    }

    const mergedCategories = Array.from(
      new Set([
        ...baselineCategories,
        ...(Array.isArray(parsed.categories)
          ? parsed.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          : []),
        ...savedSources.map((s) => s.category),
      ])
    );

    const revisionsBySource: Record<string, KnowledgeRevision[]> = {};
    if (parsed.revisionsBySource && typeof parsed.revisionsBySource === 'object') {
      const liveIds = new Set(savedSources.map((s) => s.id));
      for (const [k, v] of Object.entries(parsed.revisionsBySource)) {
        if (liveIds.has(k) && Array.isArray(v)) {
          revisionsBySource[k] = v.slice(0, MAX_REVISIONS_PER_SOURCE);
        }
      }
    }

    const strippedLegacySamples = savedSources.length !== parsed.sources.length;
    lastPersistedAt = typeof parsed.savedAt === 'string' ? parsed.savedAt : null;
    diskPersistenceReady = !strippedLegacySamples && !repairedDuplicates;
    return { sources: savedSources, categories: mergedCategories, revisionsBySource };
  } catch (err) {
    console.error(
      '[KnowledgeStore] Could not load persisted store; starting with empty live registry:',
      err instanceof Error ? err.message : err
    );
    return {
      sources: [],
      categories: baselineCategories,
      revisionsBySource: {},
    };
  }
}

const initialLoaded = loadPersistedState();

const knowledgeRegistry: KnowledgeSource[] = initialLoaded.sources;
const knowledgeCategories: string[] = initialLoaded.categories;
const revisionsBySource: Record<string, KnowledgeRevision[]> = initialLoaded.revisionsBySource;

function appendRevision(sourceId: string, revision: KnowledgeRevision): void {
  const list = revisionsBySource[sourceId] ?? [];
  list.unshift(revision);
  if (list.length > MAX_REVISIONS_PER_SOURCE) {
    list.length = MAX_REVISIONS_PER_SOURCE;
  }
  revisionsBySource[sourceId] = list;
}

function persistKnowledgeStore(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const now = new Date().toISOString();
    const payload: PersistedKnowledgePayload = {
      schemaVersion: 2,
      savedAt: now,
      categories: [...knowledgeCategories],
      sources: knowledgeRegistry,
      revisionsBySource,
    };
    const tmpPath = `${STORE_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_FILE_PATH);
    lastPersistedAt = now;
    diskPersistenceReady = true;
  } catch (err) {
    console.error(
      '[KnowledgeStore] Failed to persist Knowledge store to disk:',
      err instanceof Error ? err.message : err
    );
  }
}

if (!diskPersistenceReady) {
  persistKnowledgeStore();
}

let activeFileSearchStoreName: string | null = null;
let fileSearchInitPromise: Promise<string | null> | null = null;

export function getKnowledgePersistenceStatus(): {
  persistedOnDisk: boolean;
  lastSavedAt: string | null;
  totalRecords: number;
  totalRevisions: number;
} {
  const totalRevisions = Object.values(revisionsBySource).reduce((acc, arr) => acc + arr.length, 0);
  return {
    persistedOnDisk: diskPersistenceReady,
    lastSavedAt: lastPersistedAt,
    totalRecords: knowledgeRegistry.length,
    totalRevisions,
  };
}

export function getKnowledgeCategories(): string[] {
  return [...knowledgeCategories];
}

export function ensureCategory(category: string): void {
  const clean = category.trim();
  if (clean && !knowledgeCategories.includes(clean)) {
    knowledgeCategories.push(clean);
  }
}

export function getFileSearchStoreStatus(): {
  configured: boolean;
  storeName: string | null;
} {
  return {
    configured: isGeminiConfigured(),
    storeName: activeFileSearchStoreName,
  };
}

export async function ensureFileSearchStore(): Promise<string | null> {
  if (!isGeminiConfigured()) return null;
  if (activeFileSearchStoreName) return activeFileSearchStoreName;
  if (fileSearchInitPromise) return fileSearchInitPromise;

  fileSearchInitPromise = (async () => {
    try {
      const ai = getGeminiClient();
      if (!ai) return null;

      const pager = await ai.fileSearchStores.list({ config: { pageSize: 10 } });
      for await (const store of pager) {
        if (store.displayName === 'hba-knowledge-store' && store.name) {
          activeFileSearchStoreName = store.name;
          return activeFileSearchStoreName;
        }
      }

      const created = await ai.fileSearchStores.create({
        config: { displayName: 'hba-knowledge-store' },
      });
      activeFileSearchStoreName = created.name ?? null;
      return activeFileSearchStoreName;
    } catch (err) {
      console.error('[KnowledgeStore] File Search Store init error:', err instanceof Error ? err.message : err);
      return null;
    } finally {
      fileSearchInitPromise = null;
    }
  })();

  return fileSearchInitPromise;
}

export interface KnowledgeListQuery {
  q?: string;
  category?: string;
  approvalStatus?: string;
  propertyScope?: string;
  format?: string;
}

export function listPermittedKnowledgeSources(
  ctx: ResolvedSecurityContext,
  filters: KnowledgeListQuery = {}
): KnowledgeSource[] {
  const permitted = knowledgeRegistry.filter((src) => canViewKnowledgeSource(ctx, src));

  const q = (filters.q ?? '').trim().toLowerCase();
  const category = (filters.category ?? '').trim();
  const approvalStatus = (filters.approvalStatus ?? '').trim();
  const propertyScope = (filters.propertyScope ?? '').trim();
  const format = (filters.format ?? '').trim();

  return permitted.filter((src) => {
    if (category && category !== 'All' && src.category !== category) {
      return false;
    }
    if (approvalStatus && approvalStatus !== 'All' && src.approvalStatus !== approvalStatus) {
      return false;
    }
    if (propertyScope && propertyScope !== 'All' && src.propertyScope !== propertyScope) {
      return false;
    }
    if (format && format !== 'All') {
      const classified = classifyKnowledgeFormat(
        src.originalFileName ?? src.title,
        src.mimeType
      );
      if (classified.formatKind !== format) {
        return false;
      }
    }
    if (q) {
      const haystack = [
        src.id,
        src.title,
        src.category,
        src.authority,
        src.sourceType,
        src.summary,
        src.owner,
        src.citationLabel,
        src.originalFileName ?? '',
        src.mimeType ?? '',
        src.contentText ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function listPropertyScopedKnowledgeSourcesSync(
  propertyId: PropertyId
): KnowledgeSource[] {
  return knowledgeRegistry.filter(
    (src) =>
      src.propertyScope === propertyId &&
      !src.isDemonstrationSample &&
      src.approvalStatus !== 'Superseded' &&
      src.reviewStatus !== 'Superseded'
  );
}

export function getPermittedKnowledgeSourceById(
  ctx: ResolvedSecurityContext,
  sourceId: string
): KnowledgeSource | null {
  const src = knowledgeRegistry.find((s) => s.id === sourceId);
  if (!src) return null;
  if (!canViewKnowledgeSource(ctx, src)) return null;
  return src;
}

export function getPermittedKnowledgeFile(
  ctx: ResolvedSecurityContext,
  sourceId: string
): { fileName: string; mimeType: string; bytes: Buffer } | null {
  const src = getPermittedKnowledgeSourceById(ctx, sourceId);
  if (!src || !src.hasOriginalFile || !src.originalFileName) {
    return null;
  }

  const safeSourceId = src.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const sourceDir = path.resolve(KNOWLEDGE_FILES_DIR, safeSourceId);
  const targetPath = path.resolve(sourceDir, path.basename(src.originalFileName));
  if (
    !sourceDir.startsWith(KNOWLEDGE_FILES_DIR + path.sep) ||
    !targetPath.startsWith(sourceDir + path.sep) ||
    !fs.existsSync(targetPath)
  ) {
    return null;
  }

  const bytes = fs.readFileSync(targetPath);
  const mimeType = inferNormalizedMimeType(src.originalFileName, src.mimeType, bytes);

  return {
    fileName: src.originalFileName,
    mimeType,
    bytes,
  };
}

export async function getPermittedKnowledgePreview(
  ctx: ResolvedSecurityContext,
  sourceId: string
): Promise<KnowledgeFilePreview | null> {
  const src = getPermittedKnowledgeSourceById(ctx, sourceId);
  if (!src) {
    return null;
  }

  const file = src.hasOriginalFile ? getPermittedKnowledgeFile(ctx, sourceId) : null;
  return buildKnowledgeFilePreview({
    sourceId: src.id,
    fileName: file?.fileName ?? src.originalFileName ?? src.title,
    mimeType: file?.mimeType ?? src.mimeType,
    bytes: file?.bytes,
    existingContentText: src.contentText ?? src.summary,
    pageCount: src.pageCount,
  });
}

export function listKnowledgeRevisions(
  ctx: ResolvedSecurityContext,
  sourceId: string
): KnowledgeRevision[] {
  const source = getPermittedKnowledgeSourceById(ctx, sourceId);
  if (!source) {
    throw new KnowledgeNotFoundError();
  }
  const existingRevs = revisionsBySource[sourceId] ?? [];
  if (existingRevs.length === 0) {
    // Provide baseline snapshot representation without mutating store unnecessarily
    return [
      {
        revisionId: `REV-BASE-${source.id}`,
        sourceId: source.id,
        version: source.version,
        title: source.title,
        category: source.category,
        authority: source.authority,
        owner: source.owner,
        summary: source.summary,
        contentText: source.contentText ?? source.summary,
        approvalStatus: source.approvalStatus,
        reviewStatus: source.reviewStatus,
        groundingEligible: source.groundingEligible,
        changeSummary: 'Current baseline version',
        editedByName: source.owner,
        createdAt: source.updatedAt,
      },
    ];
  }
  return [...existingRevs];
}

export interface RegisterKnowledgeInput {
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

const reservedSourceIds = new Set<string>();

function generateUniqueSourceIds(scopeTag: string): { id: string; citationId: string } {
  const existingIds = new Set(knowledgeRegistry.map((s) => s.id));
  let counter = knowledgeRegistry.length + 1;
  while (
    existingIds.has(`KB-${scopeTag}-${String(counter).padStart(3, '0')}`) ||
    reservedSourceIds.has(`KB-${scopeTag}-${String(counter).padStart(3, '0')}`)
  ) {
    counter++;
  }
  const suffix = String(counter).padStart(3, '0');
  const id = `KB-${scopeTag}-${suffix}`;
  reservedSourceIds.add(id);
  return {
    id,
    citationId: `CIT-${scopeTag}-${suffix}`,
  };
}

export async function registerKnowledgeSource(
  ctx: ResolvedSecurityContext,
  input: RegisterKnowledgeInput
): Promise<{ source: KnowledgeSource; revision: KnowledgeRevision }> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to register Knowledge sources.'
    );
  }

  if (
    input.propertyScope !== 'Organisation-wide' &&
    !ctx.identity.assignedProperties.includes(input.propertyScope)
  ) {
    throw new KnowledgeForbiddenError(
      `Permission denied: identity ${ctx.identity.name} is not assigned to property ${input.propertyScope}.`
    );
  }

  const title = input.title.trim().slice(0, 200);
  if (!title) {
    throw new Error('Document title is required.');
  }

  const category = input.category.trim().slice(0, 80) || 'Operations';
  ensureCategory(category);

  const scopeTag = input.propertyScope === 'Organisation-wide' ? 'ORG' : input.propertyScope;
  const { id, citationId } = generateUniqueSourceIds(scopeTag);

  try {
    const version = input.version.trim().slice(0, 40) || 'v1.0';
    const accessScope: HbaCapability[] =
      input.accessScope && input.accessScope.length > 0
        ? Array.from(new Set<HbaCapability>(['knowledge.view', ...input.accessScope]))
        : ['knowledge.view'];

    let decodedText = (input.contentText ?? '').trim().slice(0, 120000);
    let mimeType = (input.mimeType || '').trim();
    let hasOriginalFile = false;
    let originalFileName: string | undefined;
    let pageCount: number | undefined;
    let sheetCount: number | undefined;
    let rowCount: number | undefined;
    let fileSizeBytes: number | undefined;
    let defaultSourceType: string | undefined;
    let summaryHint: string | undefined;
    let uploadedBytes: Buffer | null = null;

    if (input.fileBase64 && input.fileBase64.trim().length > 0) {
      uploadedBytes = Buffer.from(input.fileBase64, 'base64');
      if (uploadedBytes.length > MAX_KNOWLEDGE_FILE_BYTES) {
        throw new Error('Uploaded file exceeds the 10 MB maximum size limit.');
      }

      const extracted = await extractUploadedFileContent({
        bytes: uploadedBytes,
        fileName: input.fileName,
        declaredMimeType: mimeType,
      });
      mimeType = extracted.mimeType;
      pageCount = extracted.pageCount;
      sheetCount = extracted.sheetCount;
      rowCount = extracted.rowCount;
      fileSizeBytes = uploadedBytes.length;
      defaultSourceType = extracted.defaultSourceType;
      summaryHint = extracted.summaryHint;

      if (uploadedBytes.length > 0) {
        originalFileName = saveKnowledgeAttachmentFile(
          id,
          input.fileName || `${id}.bin`,
          uploadedBytes
        );
        hasOriginalFile = true;
      }

      if (!decodedText && extracted.extractedText) {
        decodedText = extracted.extractedText.slice(0, 120000);
      } else if (decodedText && extracted.extractedText) {
        decodedText = `${decodedText}\n\n--- Extracted File Content ---\n${extracted.extractedText}`.slice(
          0,
          120000
        );
      }
    } else if (!mimeType) {
      mimeType = 'text/plain';
    }

    let retrievalStatus: KnowledgeRetrievalStatus = decodedText
      ? 'Indexed (Local text)'
      : 'Not indexed';
    let fileSearchDocumentName: string | undefined;

    const ai = getGeminiClient();
    if (ai && (uploadedBytes || decodedText)) {
      const storeName = await ensureFileSearchStore();
      if (storeName) {
        try {
          const uploadPayloadBytes =
            mimeType === 'application/pdf' || mimeType.startsWith('text/') || mimeType === 'application/json'
              ? uploadedBytes ?? Buffer.from(decodedText, 'utf-8')
              : Buffer.from(decodedText || title, 'utf-8');
          const uploadMime =
            mimeType === 'application/pdf' || mimeType.startsWith('text/') || mimeType === 'application/json'
              ? mimeType
              : 'text/plain';
          const blob = new Blob([new Uint8Array(uploadPayloadBytes)], { type: uploadMime });
          const operation = await ai.fileSearchStores.uploadToFileSearchStore({
            fileSearchStoreName: storeName,
            file: blob,
            config: {
              displayName: `${id} — ${title}`,
              mimeType: uploadMime,
              customMetadata: [
                { key: 'hba_source_id', stringValue: id },
                { key: 'property_scope', stringValue: input.propertyScope },
              ],
            },
          });
          fileSearchDocumentName = operation.name ?? storeName;
          retrievalStatus = 'Indexed (Gemini File Search)';
        } catch (err) {
          console.error(
            '[KnowledgeStore] File Search upload failed:',
            err instanceof Error ? err.message : err
          );
          retrievalStatus = decodedText ? 'Indexed (Local text)' : 'Indexing failed';
        }
      }
    }

    const rawSourceType = input.sourceType.trim().slice(0, 80);
    const resolvedSourceType =
      !rawSourceType ||
      ((rawSourceType === 'Uploaded Document' || rawSourceType === 'Uploaded Reference') &&
        defaultSourceType)
        ? defaultSourceType || rawSourceType || 'Uploaded Reference'
        : rawSourceType;

    const newSource: KnowledgeSource = {
      id,
      title,
      category,
      authority: input.authority.trim().slice(0, 140) || 'Pending Authority Review',
      sourceType: resolvedSourceType,
      propertyScope: input.propertyScope,
      accessScope,
      approvalStatus: 'Draft',
      groundingEligible: false,
      reviewStatus: 'Draft',
      version,
      owner: input.owner.trim().slice(0, 120) || ctx.identity.name,
      ownerUid: ctx.identity.uid ?? ctx.identity.id,
      retrievalStatus,
      citationId,
      citationLabel: `${title}, ${version}`,
      summary:
        input.summary.trim().slice(0, 1000) ||
        (summaryHint
          ? `${summaryHint} Pending governance approval.`
          : pageCount
          ? `Uploaded PDF document (${originalFileName ?? input.fileName ?? 'PDF'}, ${pageCount} page${pageCount === 1 ? '' : 's'}). Pending governance approval.`
          : `Uploaded reference (${originalFileName ?? input.fileName ?? 'text entry'}). Pending governance approval.`),
      contentText: decodedText || undefined,
      fileSearchDocumentName,
      mimeType,
      hasOriginalFile: hasOriginalFile || undefined,
      originalFileName,
      pageCount,
      sheetCount,
      rowCount,
      fileSizeBytes,
      isDemonstrationSample: false,
      updatedAt: new Date().toISOString(),
    };

    const initialRev = makeRevisionSnapshot(
      newSource,
      'Initial document registration (Draft)',
      ctx.identity.name,
      ctx.identity.uid ?? ctx.identity.id
    );
    knowledgeRegistry.unshift(newSource);
    appendRevision(newSource.id, initialRev);
    persistKnowledgeStore();

    recordAuditEvent({
      action: 'knowledge.upload',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId: ctx.property?.id ?? 'ORG',
      targetId: newSource.id,
      targetTitle: newSource.title,
      detail: `Registered new Draft document (${newSource.version}, scope: ${newSource.propertyScope}).`,
    });

    return { source: newSource, revision: initialRev };
  } finally {
    reservedSourceIds.delete(id);
  }
}

export interface RegisterChatAttachmentInput {
  fileName: string;
  fileBase64: string;
  mimeType?: string;
  title?: string;
  category?: string;
  propertyScope?: 'Organisation-wide' | PropertyId;
  notes?: string;
}

/**
 * Automatically saves a file attached in the AI Assistant chat into the HBA Knowledge Library,
 * extracts structured text/tables for immediate chat reference, and returns a lightweight attachment descriptor.
 */
export async function registerChatAttachmentInKnowledge(
  ctx: ResolvedSecurityContext,
  input: RegisterChatAttachmentInput
): Promise<{
  attachment: ChatAttachmentRef;
  source: KnowledgeSource;
  revision: KnowledgeRevision;
}> {
  if (
    !ctx.authorized ||
    !ctx.propertyAccessGranted ||
    !ctx.identity.capabilities.includes('assistant.view')
  ) {
    throw new KnowledgeForbiddenError(
      'Permission denied: assistant.view capability and property assignment are required to attach files in AI Assistant.'
    );
  }

  const rawFileName = (input.fileName || '').trim();
  if (!rawFileName) {
    throw new Error('File name is required.');
  }
  if (!input.fileBase64 || !input.fileBase64.trim()) {
    throw new Error('File payload is empty.');
  }

  const uploadedBytes = Buffer.from(input.fileBase64, 'base64');
  if (uploadedBytes.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (uploadedBytes.length > MAX_KNOWLEDGE_FILE_BYTES) {
    throw new Error('Attached file exceeds the 10 MB maximum size limit.');
  }

  const targetScope: 'Organisation-wide' | PropertyId =
    input.propertyScope === 'Organisation-wide'
      ? 'Organisation-wide'
      : ctx.property?.id ?? 'BSCP';

  if (
    targetScope !== 'Organisation-wide' &&
    !ctx.identity.assignedProperties.includes(targetScope)
  ) {
    throw new KnowledgeForbiddenError(
      `Permission denied: identity ${ctx.identity.name} is not assigned to property ${targetScope}.`
    );
  }

  const baseTitle =
    (input.title || '').trim() ||
    path
      .basename(rawFileName, path.extname(rawFileName))
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() ||
    rawFileName;
  const title = baseTitle.slice(0, 200);
  const category = (input.category || 'AI Chat Reference').trim().slice(0, 80) || 'AI Chat Reference';
  ensureCategory(category);

  const scopeTag = targetScope === 'Organisation-wide' ? 'ORG' : targetScope;
  const { id, citationId } = generateUniqueSourceIds(scopeTag);

  try {
    const savedFileName = saveKnowledgeAttachmentFile(id, rawFileName, uploadedBytes);
    const extracted = await extractUploadedFileContent({
      bytes: uploadedBytes,
      fileName: savedFileName,
      declaredMimeType: input.mimeType,
    });

    const decodedText = extracted.extractedText.slice(0, 120000);
    let retrievalStatus: KnowledgeRetrievalStatus = decodedText
      ? 'Indexed (Local text)'
      : 'Not indexed';
    let fileSearchDocumentName: string | undefined;

    const ai = getGeminiClient();
    if (ai && (uploadedBytes.length > 0 || decodedText)) {
      const storeName = await ensureFileSearchStore();
      if (storeName) {
        try {
          const uploadPayloadBytes =
            extracted.mimeType === 'application/pdf' ||
            extracted.mimeType.startsWith('text/') ||
            extracted.mimeType === 'application/json'
              ? uploadedBytes
              : Buffer.from(decodedText || title, 'utf-8');
          const uploadMime =
            extracted.mimeType === 'application/pdf' ||
            extracted.mimeType.startsWith('text/') ||
            extracted.mimeType === 'application/json'
              ? extracted.mimeType
              : 'text/plain';
          const blob = new Blob([new Uint8Array(uploadPayloadBytes)], { type: uploadMime });
          const operation = await ai.fileSearchStores.uploadToFileSearchStore({
            fileSearchStoreName: storeName,
            file: blob,
            config: {
              displayName: `${id} — ${title}`,
              mimeType: uploadMime,
              customMetadata: [
                { key: 'hba_source_id', stringValue: id },
                { key: 'property_scope', stringValue: targetScope },
              ],
            },
          });
          fileSearchDocumentName = operation.name ?? storeName;
          retrievalStatus = 'Indexed (Gemini File Search)';
        } catch (err) {
          console.warn(
            '[KnowledgeStore] Chat attachment File Search indexing fallback:',
            err instanceof Error ? err.message : err
          );
          retrievalStatus = decodedText ? 'Indexed (Local text)' : 'Not indexed';
        }
      }
    }

    // Operators with knowledge.manage auto-register chat attachments as Approved & Grounding Eligible
    // so they are immediately available across Knowledge Library & future sessions; viewers save as Reference only.
    const canManage = ctx.identity.capabilities.includes('knowledge.manage');
    const approvalStatus: KnowledgeApprovalStatus = canManage ? 'Approved' : 'Reference only';
    const reviewStatus: KnowledgeReviewStatus = 'Current';
    const groundingEligible = canManage;
    const version = 'v1.0';

    const summaryText = (
      input.notes?.trim() ||
      `${extracted.summaryHint} Added via AI Assistant chat by ${ctx.identity.name} and automatically saved to Knowledge Library.`
    ).slice(0, 1000);

    const newSource: KnowledgeSource = {
      id,
      title,
      category,
      authority: canManage ? 'AI Assistant Reference (Approved)' : 'Staff Chat Reference',
      sourceType: 'AI Assistant Chat Upload',
      propertyScope: targetScope,
      accessScope: ['knowledge.view', 'assistant.view'],
      approvalStatus,
      groundingEligible,
      reviewStatus,
      version,
      owner: ctx.identity.name.slice(0, 120),
      ownerUid: ctx.identity.uid ?? ctx.identity.id,
      retrievalStatus,
      citationId,
      citationLabel: `${title}, ${version}`,
      summary: summaryText,
      contentText: decodedText || undefined,
      fileSearchDocumentName,
      mimeType: extracted.mimeType,
      hasOriginalFile: true,
      originalFileName: savedFileName,
      pageCount: extracted.pageCount,
      sheetCount: extracted.sheetCount,
      rowCount: extracted.rowCount,
      fileSizeBytes: uploadedBytes.length,
      isDemonstrationSample: false,
      updatedAt: new Date().toISOString(),
    };

    const initialRev = makeRevisionSnapshot(
      newSource,
      `Auto-saved to Knowledge Library from AI Assistant chat (${savedFileName})`,
      ctx.identity.name,
      ctx.identity.uid ?? ctx.identity.id
    );

    knowledgeRegistry.unshift(newSource);
    appendRevision(newSource.id, initialRev);
    persistKnowledgeStore();

    recordAuditEvent({
      action: 'knowledge.upload',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId: ctx.property?.id ?? 'ORG',
      targetId: newSource.id,
      targetTitle: newSource.title,
      detail: `Auto-saved chat attachment "${savedFileName}" (${Math.round(uploadedBytes.length / 1024)} KB) into Knowledge Library (${approvalStatus}).`,
    });

    const attachment: ChatAttachmentRef = {
      sourceId: newSource.id,
      citationId: newSource.citationId,
      title: newSource.title,
      fileName: savedFileName,
      mimeType: extracted.mimeType,
      sizeBytes: uploadedBytes.length,
      category: newSource.category,
      propertyScope: newSource.propertyScope,
      approvalStatus: newSource.approvalStatus,
      groundingEligible: newSource.groundingEligible,
    };

    return { attachment, source: newSource, revision: initialRev };
  } finally {
    reservedSourceIds.delete(id);
  }
}

export interface GovernanceUpdateInput {
  approvalStatus?: KnowledgeApprovalStatus;
  groundingEligible?: boolean;
  reviewStatus?: KnowledgeReviewStatus;
  version?: string;
  owner?: string;
}

export function updateKnowledgeGovernance(
  ctx: ResolvedSecurityContext,
  sourceId: string,
  updates: GovernanceUpdateInput
): { source: KnowledgeSource; revision: KnowledgeRevision } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to update governance state.'
    );
  }

  const idx = knowledgeRegistry.findIndex((s) => s.id === sourceId);
  if (idx === -1) {
    throw new KnowledgeNotFoundError();
  }

  const current = knowledgeRegistry[idx];
  if (!canViewKnowledgeSource(ctx, current)) {
    throw new KnowledgeNotFoundError();
  }

  // Ensure baseline snapshot exists before first change
  if (!revisionsBySource[sourceId] || revisionsBySource[sourceId].length === 0) {
    appendRevision(
      sourceId,
      makeRevisionSnapshot(
        current,
        'Original baseline snapshot',
        current.owner,
        current.ownerUid,
        `REV-BASE-${current.id}`
      )
    );
  }

  const nextApproval = updates.approvalStatus ?? current.approvalStatus;
  const nextReview = updates.reviewStatus ?? current.reviewStatus;

  let nextGrounding =
    typeof updates.groundingEligible === 'boolean'
      ? updates.groundingEligible
      : current.groundingEligible;

  if (nextApproval !== 'Approved' || nextReview !== 'Current') {
    nextGrounding = false;
  }

  const nextVersion = updates.version?.trim().slice(0, 40) || current.version;

  const updated: KnowledgeSource = {
    ...current,
    approvalStatus: nextApproval,
    groundingEligible: nextGrounding,
    reviewStatus: nextReview,
    version: nextVersion,
    owner: updates.owner?.trim().slice(0, 120) || current.owner,
    citationLabel: `${current.title}, ${nextVersion}`,
    updatedAt: new Date().toISOString(),
  };

  const changeDetail = `Governance updated: Approval=${nextApproval}, Review=${nextReview}, AI Grounding=${nextGrounding ? 'Yes' : 'No'}.`;
  const rev = makeRevisionSnapshot(
    updated,
    changeDetail,
    ctx.identity.name,
    ctx.identity.uid ?? ctx.identity.id
  );

  knowledgeRegistry[idx] = updated;
  appendRevision(sourceId, rev);
  persistKnowledgeStore();

  recordAuditEvent({
    action: 'knowledge.governance',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: updated.id,
    targetTitle: updated.title,
    detail: changeDetail,
  });

  return { source: updated, revision: rev };
}

export interface BulkGovernanceUpdateInput {
  sourceIds: string[];
  approvalStatus?: KnowledgeApprovalStatus;
  reviewStatus?: KnowledgeReviewStatus;
  groundingEligible?: boolean;
}

export function bulkUpdateKnowledgeGovernance(
  ctx: ResolvedSecurityContext,
  input: BulkGovernanceUpdateInput
): {
  updatedSources: KnowledgeSource[];
  revisions: KnowledgeRevision[];
  skippedCount: number;
} {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to bulk update governance state.'
    );
  }

  const rawIds = Array.isArray(input.sourceIds)
    ? Array.from(new Set(input.sourceIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)))
    : [];

  if (rawIds.length === 0) {
    throw new Error('Select at least one Knowledge document to update.');
  }

  if (
    input.approvalStatus !== undefined &&
    !VALID_APPROVALS.has(input.approvalStatus)
  ) {
    throw new Error('Invalid approvalStatus provided for bulk update.');
  }
  if (
    input.reviewStatus !== undefined &&
    !VALID_REVIEWS.has(input.reviewStatus)
  ) {
    throw new Error('Invalid reviewStatus provided for bulk update.');
  }
  if (
    input.approvalStatus === undefined &&
    input.reviewStatus === undefined &&
    typeof input.groundingEligible !== 'boolean'
  ) {
    throw new Error('Choose at least one governance field (Approval, Review, or AI Grounding) to update.');
  }

  const updatedSources: KnowledgeSource[] = [];
  const revisions: KnowledgeRevision[] = [];
  let skippedCount = 0;
  const nowIso = new Date().toISOString();

  for (const sourceId of rawIds.slice(0, 200)) {
    const idx = knowledgeRegistry.findIndex((s) => s.id === sourceId);
    if (idx === -1) {
      skippedCount++;
      continue;
    }

    const current = knowledgeRegistry[idx];
    if (!canViewKnowledgeSource(ctx, current)) {
      skippedCount++;
      continue;
    }

    if (!revisionsBySource[sourceId] || revisionsBySource[sourceId].length === 0) {
      appendRevision(
        sourceId,
        makeRevisionSnapshot(
          current,
          'Original baseline snapshot',
          current.owner,
          current.ownerUid,
          `REV-BASE-${current.id}`
        )
      );
    }

    const nextApproval = input.approvalStatus ?? current.approvalStatus;
    const nextReview = input.reviewStatus ?? current.reviewStatus;
    let nextGrounding =
      typeof input.groundingEligible === 'boolean'
        ? input.groundingEligible
        : current.groundingEligible;

    if (nextApproval !== 'Approved' || nextReview !== 'Current') {
      nextGrounding = false;
    }

    const updated: KnowledgeSource = {
      ...current,
      approvalStatus: nextApproval,
      reviewStatus: nextReview,
      groundingEligible: nextGrounding,
      updatedAt: nowIso,
    };

    const changeDetail = `Bulk governance updated: Approval=${nextApproval}, Review=${nextReview}, AI Grounding=${nextGrounding ? 'Yes' : 'No'}.`;
    const rev = makeRevisionSnapshot(
      updated,
      changeDetail,
      ctx.identity.name,
      ctx.identity.uid ?? ctx.identity.id
    );

    knowledgeRegistry[idx] = updated;
    appendRevision(sourceId, rev);
    updatedSources.push(updated);
    revisions.push(rev);
  }

  if (updatedSources.length === 0) {
    throw new KnowledgeNotFoundError('No permitted Knowledge documents matched the selected IDs.');
  }

  persistKnowledgeStore();

  const summaryParts: string[] = [];
  if (input.approvalStatus) summaryParts.push(`Approval=${input.approvalStatus}`);
  if (input.reviewStatus) summaryParts.push(`Review=${input.reviewStatus}`);
  if (typeof input.groundingEligible === 'boolean') {
    summaryParts.push(`AI Grounding=${input.groundingEligible ? 'Yes' : 'No'}`);
  }

  recordAuditEvent({
    action: 'knowledge.bulk_governance',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: `BULK-${updatedSources.length}`,
    targetTitle: `Bulk Governance (${updatedSources.length} doc${updatedSources.length === 1 ? '' : 's'})`,
    detail: `Applied ${summaryParts.join(', ')} to ${updatedSources.length} Knowledge document(s)${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}.`,
  });

  return { updatedSources, revisions, skippedCount };
}

export interface ContentUpdateInput {
  title?: string;
  category?: string;
  authority?: string;
  version?: string;
  owner?: string;
  summary?: string;
  contentText?: string;
  changeSummary?: string;
}

export function updateKnowledgeContent(
  ctx: ResolvedSecurityContext,
  sourceId: string,
  input: ContentUpdateInput
): { source: KnowledgeSource; revision: KnowledgeRevision } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to edit Knowledge documents.'
    );
  }

  const idx = knowledgeRegistry.findIndex((s) => s.id === sourceId);
  if (idx === -1) {
    throw new KnowledgeNotFoundError();
  }

  const current = knowledgeRegistry[idx];
  if (!canViewKnowledgeSource(ctx, current)) {
    throw new KnowledgeNotFoundError();
  }

  const title = (input.title ?? current.title).trim().slice(0, 200);
  if (!title) {
    throw new Error('Document title cannot be empty.');
  }

  // Capture pre-edit baseline snapshot if no revisions exist yet so user can ALWAYS roll back
  if (!revisionsBySource[sourceId] || revisionsBySource[sourceId].length === 0) {
    appendRevision(
      sourceId,
      makeRevisionSnapshot(
        current,
        'Original baseline snapshot',
        current.owner,
        current.ownerUid,
        `REV-BASE-${current.id}`
      )
    );
  }

  const category = (input.category ?? current.category).trim().slice(0, 80) || 'Operations';
  ensureCategory(category);

  const nextVersion = (input.version ?? current.version).trim().slice(0, 40) || current.version;
  const contentChanged =
    input.contentText !== undefined && input.contentText !== (current.contentText ?? '');
  const nextContent =
    input.contentText !== undefined
      ? input.contentText.slice(0, 120000)
      : current.contentText;

  let nextRetrievalStatus: KnowledgeRetrievalStatus = current.retrievalStatus;
  let nextFileSearchDoc = current.fileSearchDocumentName;
  if (contentChanged) {
    nextFileSearchDoc = undefined;
    nextRetrievalStatus = nextContent && nextContent.trim() ? 'Indexed (Local text)' : 'Not indexed';
  }

  const updated: KnowledgeSource = {
    ...current,
    title,
    category,
    authority: (input.authority ?? current.authority).trim().slice(0, 140) || current.authority,
    version: nextVersion,
    owner: (input.owner ?? current.owner).trim().slice(0, 120) || current.owner,
    summary: (input.summary ?? current.summary).trim().slice(0, 1000) || current.summary,
    contentText: nextContent,
    retrievalStatus: nextRetrievalStatus,
    fileSearchDocumentName: nextFileSearchDoc,
    citationLabel: `${title}, ${nextVersion}`,
    updatedAt: new Date().toISOString(),
  };

  const changeNote =
    input.changeSummary?.trim().slice(0, 300) ||
    `Updated document content/metadata (${nextVersion})`;
  const rev = makeRevisionSnapshot(
    updated,
    changeNote,
    ctx.identity.name,
    ctx.identity.uid ?? ctx.identity.id
  );

  knowledgeRegistry[idx] = updated;
  appendRevision(sourceId, rev);
  persistKnowledgeStore();

  recordAuditEvent({
    action: 'knowledge.edit',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: updated.id,
    targetTitle: updated.title,
    detail: changeNote,
  });

  return { source: updated, revision: rev };
}

/**
 * Rolls back a Knowledge document to a previous revision snapshot.
 * Preserves history by appending a new rollback revision snapshot rather than erasing history.
 */
export function rollbackKnowledgeSource(
  ctx: ResolvedSecurityContext,
  sourceId: string,
  revisionId: string
): { source: KnowledgeSource; revision: KnowledgeRevision } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to roll back Knowledge documents.'
    );
  }

  const idx = knowledgeRegistry.findIndex((s) => s.id === sourceId);
  if (idx === -1) {
    throw new KnowledgeNotFoundError();
  }

  const current = knowledgeRegistry[idx];
  if (!canViewKnowledgeSource(ctx, current)) {
    throw new KnowledgeNotFoundError();
  }

  const history = revisionsBySource[sourceId] ?? [];
  const targetRev = history.find((r) => r.revisionId === revisionId);
  if (!targetRev) {
    throw new KnowledgeNotFoundError('Requested revision snapshot not found.');
  }

  const restoredGrounding =
    targetRev.approvalStatus === 'Approved' && targetRev.reviewStatus === 'Current'
      ? targetRev.groundingEligible
      : false;

  const updated: KnowledgeSource = {
    ...current,
    title: targetRev.title,
    category: targetRev.category,
    authority: targetRev.authority,
    version: targetRev.version,
    owner: targetRev.owner,
    summary: targetRev.summary,
    contentText: targetRev.contentText,
    approvalStatus: targetRev.approvalStatus,
    reviewStatus: targetRev.reviewStatus,
    groundingEligible: restoredGrounding,
    fileSearchDocumentName: undefined,
    retrievalStatus: targetRev.contentText.trim() ? 'Indexed (Local text)' : 'Not indexed',
    citationLabel: `${targetRev.title}, ${targetRev.version}`,
    updatedAt: new Date().toISOString(),
  };

  const changeNote = `Rolled back to revision ${targetRev.revisionId} (${targetRev.version}, from ${targetRev.createdAt.slice(0, 16)}).`;
  const rollbackRev = makeRevisionSnapshot(
    updated,
    changeNote,
    ctx.identity.name,
    ctx.identity.uid ?? ctx.identity.id
  );

  knowledgeRegistry[idx] = updated;
  appendRevision(sourceId, rollbackRev);
  persistKnowledgeStore();

  recordAuditEvent({
    action: 'knowledge.rollback',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: updated.id,
    targetTitle: updated.title,
    detail: changeNote,
  });

  return { source: updated, revision: rollbackRev };
}

/**
 * Exports all Knowledge documents and revision history visible to the current context
 * as a checksummed JSON backup bundle.
 */
export function exportKnowledgeBackup(ctx: ResolvedSecurityContext): KnowledgeBackupBundle {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.view')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.view capability is required to export Knowledge backups.'
    );
  }

  const permittedSources = knowledgeRegistry.filter((src) => canViewKnowledgeSource(ctx, src));
  const permittedRevisions: Record<string, KnowledgeRevision[]> = {};
  for (const src of permittedSources) {
    if (revisionsBySource[src.id]?.length) {
      permittedRevisions[src.id] = [...revisionsBySource[src.id]];
    }
  }

  const payloadWithoutHash = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    exportedBy: ctx.identity.name,
    propertyScope: ctx.property?.id ?? 'ORG',
    categories: [...knowledgeCategories],
    sources: permittedSources,
    revisionsBySource: permittedRevisions,
  };

  const checksumSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(payloadWithoutHash.sources))
    .digest('hex');

  recordAuditEvent({
    action: 'backup.export',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: 'KNOWLEDGE-BACKUP',
    targetTitle: `Full Knowledge Export (${permittedSources.length} docs)`,
    detail: `Exported ${permittedSources.length} Knowledge documents (SHA-256: ${checksumSha256.slice(0, 12)}...).`,
  });

  return {
    ...payloadWithoutHash,
    checksumSha256,
  };
}

const VALID_APPROVALS = new Set<KnowledgeApprovalStatus>([
  'Approved',
  'Draft',
  'Reference only',
  'Review due',
  'Superseded',
]);
const VALID_REVIEWS = new Set<KnowledgeReviewStatus>(['Current', 'Draft', 'Review due', 'Superseded']);
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Validates and imports a Knowledge backup bundle.
 * Strictly enforces property boundaries and governance invariants.
 */
export function importKnowledgeBackup(
  ctx: ResolvedSecurityContext,
  rawBundle: unknown
): { importedCount: number; updatedCount: number; skippedCount: number; sources: KnowledgeSource[] } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required to import Knowledge backups.'
    );
  }

  if (!rawBundle || typeof rawBundle !== 'object') {
    throw new Error('Invalid backup bundle: expected JSON object.');
  }

  const bundle = rawBundle as Partial<KnowledgeBackupBundle>;
  if (!Array.isArray(bundle.sources) || bundle.sources.length === 0) {
    throw new Error('Backup bundle contains no Knowledge documents.');
  }
  if (bundle.sources.length > 200) {
    throw new Error('Backup bundle exceeds maximum 200 documents per import.');
  }

  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const touchedSources: KnowledgeSource[] = [];

  for (const item of bundle.sources) {
    if (!item || typeof item !== 'object') {
      skippedCount++;
      continue;
    }

    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '';
    if (!SAFE_ID_REGEX.test(id) || !title) {
      skippedCount++;
      continue;
    }

    const propScope =
      item.propertyScope === 'Organisation-wide' ||
      item.propertyScope === 'BSCP' ||
      item.propertyScope === 'DEMO-RMS'
        ? item.propertyScope
        : null;

    if (
      !propScope ||
      (propScope !== 'Organisation-wide' && !ctx.identity.assignedProperties.includes(propScope))
    ) {
      skippedCount++;
      continue;
    }

    const approvalStatus: KnowledgeApprovalStatus = VALID_APPROVALS.has(item.approvalStatus as KnowledgeApprovalStatus)
      ? (item.approvalStatus as KnowledgeApprovalStatus)
      : 'Draft';
    const reviewStatus: KnowledgeReviewStatus = VALID_REVIEWS.has(item.reviewStatus as KnowledgeReviewStatus)
      ? (item.reviewStatus as KnowledgeReviewStatus)
      : 'Draft';
    const groundingEligible =
      approvalStatus === 'Approved' && reviewStatus === 'Current' && item.groundingEligible === true;

    const category = (typeof item.category === 'string' ? item.category.trim().slice(0, 80) : '') || 'Operations';
    ensureCategory(category);
    const version = (typeof item.version === 'string' ? item.version.trim().slice(0, 40) : '') || 'v1.0';
    const contentText = typeof item.contentText === 'string' ? item.contentText.slice(0, 120000) : undefined;

    const normalized: KnowledgeSource = {
      id,
      title,
      category,
      authority: (typeof item.authority === 'string' ? item.authority.trim().slice(0, 140) : '') || 'HBA Administration',
      sourceType: (typeof item.sourceType === 'string' ? item.sourceType.trim().slice(0, 80) : '') || 'Restored Reference',
      propertyScope: propScope,
      accessScope:
        Array.isArray(item.accessScope) && item.accessScope.length > 0
          ? Array.from(new Set<HbaCapability>(['knowledge.view', ...(item.accessScope as HbaCapability[])]))
          : ['knowledge.view'],
      approvalStatus,
      groundingEligible,
      reviewStatus,
      version,
      owner: (typeof item.owner === 'string' ? item.owner.trim().slice(0, 120) : '') || ctx.identity.name,
      ownerUid: ctx.identity.uid ?? ctx.identity.id,
      retrievalStatus: contentText && contentText.trim() ? 'Indexed (Local text)' : 'Not indexed',
      citationId:
        typeof item.citationId === 'string' && SAFE_ID_REGEX.test(item.citationId)
          ? item.citationId
          : `CIT-${id.replace(/^KB-/, '')}`,
      citationLabel: `${title}, ${version}`,
      summary: (typeof item.summary === 'string' ? item.summary.trim().slice(0, 1000) : '') || title,
      contentText,
      isDemonstrationSample: false,
      updatedAt: new Date().toISOString(),
    };

    const existingIdx = knowledgeRegistry.findIndex((s) => s.id === id);
    if (existingIdx >= 0) {
      // Save pre-import snapshot so rollback works
      appendRevision(
        id,
        makeRevisionSnapshot(
          knowledgeRegistry[existingIdx],
          'Snapshot prior to backup restore',
          ctx.identity.name,
          ctx.identity.uid ?? ctx.identity.id
        )
      );
      knowledgeRegistry[existingIdx] = normalized;
      updatedCount++;
    } else {
      knowledgeRegistry.unshift(normalized);
      importedCount++;
    }

    appendRevision(
      id,
      makeRevisionSnapshot(
        normalized,
        'Restored from Knowledge backup bundle',
        ctx.identity.name,
        ctx.identity.uid ?? ctx.identity.id
      )
    );
    touchedSources.push(normalized);
  }

  persistKnowledgeStore();

  recordAuditEvent({
    action: 'backup.import',
    actorUid: ctx.identity.uid ?? ctx.identity.id,
    actorName: ctx.identity.name,
    propertyId: ctx.property?.id ?? 'ORG',
    targetId: 'KNOWLEDGE-BACKUP',
    targetTitle: 'Knowledge Backup Restore',
    detail: `Imported ${importedCount} new, updated ${updatedCount}, skipped ${skippedCount} document(s).`,
  });

  return { importedCount, updatedCount, skippedCount, sources: touchedSources };
}

/**
 * Syncs authoritative Firestore cloud documents into the server's active retrieval registry
 * so grounded AI answers reflect the latest cloud-synced documents immediately.
 */
export function syncCloudKnowledgeToServer(
  ctx: ResolvedSecurityContext,
  cloudSources: KnowledgeSource[]
): { syncedCount: number } {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.view')) {
    throw new KnowledgeForbiddenError('Permission denied for cloud sync.');
  }

  let syncedCount = 0;
  for (const item of cloudSources.slice(0, 200)) {
    if (!item || typeof item.id !== 'string' || !SAFE_ID_REGEX.test(item.id)) continue;
    if (
      item.propertyScope !== 'Organisation-wide' &&
      !ctx.identity.assignedProperties.includes(item.propertyScope)
    ) {
      continue;
    }

    const idx = knowledgeRegistry.findIndex((s) => s.id === item.id);
    const safeGrounding =
      item.approvalStatus === 'Approved' && item.reviewStatus === 'Current' && item.groundingEligible;
    const merged: KnowledgeSource = {
      ...item,
      groundingEligible: safeGrounding,
      accessScope:
        Array.isArray(item.accessScope) && item.accessScope.length > 0
          ? item.accessScope
          : ['knowledge.view'],
    };

    ensureCategory(merged.category);
    if (idx >= 0) {
      const existing = knowledgeRegistry[idx];
      // Only overwrite if incoming cloud doc is newer or equal, while preserving local server-only file attachment metadata
      const localTs = Date.parse(existing.updatedAt || '0') || 0;
      const cloudTs = Date.parse(merged.updatedAt || '0') || 0;
      if (cloudTs >= localTs) {
        knowledgeRegistry[idx] = {
          ...merged,
          hasOriginalFile: merged.hasOriginalFile ?? existing.hasOriginalFile,
          originalFileName: merged.originalFileName ?? existing.originalFileName,
          mimeType: merged.mimeType ?? existing.mimeType,
          pageCount: merged.pageCount ?? existing.pageCount,
          sheetCount: merged.sheetCount ?? existing.sheetCount,
          rowCount: merged.rowCount ?? existing.rowCount,
          fileSizeBytes: merged.fileSizeBytes ?? existing.fileSizeBytes,
          fileSearchDocumentName: merged.fileSearchDocumentName ?? existing.fileSearchDocumentName,
        };
        syncedCount++;
      }
    } else {
      knowledgeRegistry.unshift(merged);
      syncedCount++;
    }
  }

  if (syncedCount > 0) {
    persistKnowledgeStore();
  }
  return { syncedCount };
}

function formatAiAssistError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.toLowerCase().includes('quota') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'AI editing service is currently rate-limited (quota exceeded). Please try again shortly or edit the document manually.';
  }
  if (raw.includes('401') || raw.includes('403') || raw.toLowerCase().includes('api key')) {
    return 'AI service credentials could not be verified. Check GEMINI_API_KEY configuration.';
  }
  return 'AI document assistance encountered an error. You can still edit and save the document manually.';
}

export async function generateKnowledgeAiDraft(
  ctx: ResolvedSecurityContext,
  sourceId: string,
  instruction: string,
  currentDraftText?: string
): Promise<{ sourceId: string; proposedContent: string; aiNote: string }> {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.identity.capabilities.includes('knowledge.manage')) {
    throw new KnowledgeForbiddenError(
      'Permission denied: knowledge.manage capability is required for AI document assistance.'
    );
  }

  const source = getPermittedKnowledgeSourceById(ctx, sourceId);
  if (!source) {
    throw new KnowledgeNotFoundError();
  }

  const cleanInstruction = instruction.trim().slice(0, 1500);
  if (!cleanInstruction) {
    throw new Error('AI instruction is required.');
  }

  const ai = getGeminiClient();
  if (!isGeminiConfigured() || !ai) {
    throw new Error('AI service is not configured. Configure GEMINI_API_KEY in Settings > Secrets.');
  }

  const baseBody = (currentDraftText ?? source.contentText ?? source.summary).slice(0, 100000);

  const promptText = `You are HBA AI Knowledge Editor, an expert hospitality business and resort operations editor.
We are drafting a proposed amendment to an official HBA Knowledge Library document for human review.

DOCUMENT METADATA:
- ID: ${source.id}
- Title: ${source.title}
- Category: ${source.category}
- Authority: ${source.authority}
- Version: ${source.version}
- Approval State: ${source.approvalStatus}
- Summary: ${source.summary}

CURRENT DOCUMENT CONTENT:
${baseBody}

OPERATOR INSTRUCTION FOR AI ASSISTANCE:
"${cleanInstruction}"

TASK:
Draft the amended document content according to the operator instruction. Maintain a professional, authoritative Australian hospitality operations standard (incorporating WHS, guest service standards, and operational clarity). Do not invent fake statistics or legal citations. Return ONLY the proposed document text content in clean markdown format, without conversational preamble.`;

  try {
    const fileData = source.hasOriginalFile ? getPermittedKnowledgeFile(ctx, sourceId) : null;
    const attachInlinePart =
      fileData &&
      (fileData.mimeType.startsWith('image/') || fileData.mimeType === 'application/pdf') &&
      fileData.bytes.length > 0 &&
      fileData.bytes.length <= 4 * 1024 * 1024;

    const response = await ai.models.generateContent({
      model: KNOWLEDGE_AI_MODEL,
      contents: attachInlinePart
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: fileData.mimeType,
                  data: fileData.bytes.toString('base64'),
                },
              },
              { text: promptText },
            ],
          }
        : promptText,
      config: {
        systemInstruction:
          'You are an expert hospitality operations document editor for HBA Admin Hub. Output clean, professional markdown content only.',
      },
    });

    const generatedText = response.text?.trim();
    if (!generatedText) {
      throw new Error('AI assistant did not return updated content.');
    }

    const shortLabel =
      cleanInstruction.length > 64 ? `${cleanInstruction.slice(0, 61)}...` : cleanInstruction;

    recordAuditEvent({
      action: 'knowledge.ai_draft',
      actorUid: ctx.identity.uid ?? ctx.identity.id,
      actorName: ctx.identity.name,
      propertyId: ctx.property?.id ?? 'ORG',
      targetId: source.id,
      targetTitle: source.title,
      detail: `Generated AI review draft: "${shortLabel}"`,
    });

    return {
      sourceId: source.id,
      proposedContent: generatedText,
      aiNote: `Draft generated for "${shortLabel}". Review the proposed text below and click Save Changes to apply.`,
    };
  } catch (err) {
    console.error('[KnowledgeStore] AI assist error:', err instanceof Error ? err.message : err);
    throw new Error(formatAiAssistError(err));
  }
}

export function retrieveApprovedKnowledge(
  query: string,
  ctx: ResolvedSecurityContext,
  options: { maxResults?: number } = {}
): {
  citations: CitationReference[];
  approvedSourceIds: string[];
  fileSearchStoreName: string | null;
  hasFileSearchIndexedSources: boolean;
} {
  const maxResults = options.maxResults ?? 4;

  const eligibleSources = knowledgeRegistry.filter((src) =>
    isKnowledgeSourceGroundingEligible(ctx, src)
  );

  if (eligibleSources.length === 0) {
    return {
      citations: [],
      approvedSourceIds: [],
      fileSearchStoreName: null,
      hasFileSearchIndexedSources: false,
    };
  }

  const QUERY_STOPWORDS = new Set([
    'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
    'our', 'the', 'and', 'for', 'with', 'from', 'this', 'that', 'these', 'those',
    'are', 'was', 'were', 'have', 'has', 'had', 'can', 'could', 'would', 'should',
    'will', 'shall', 'may', 'might', 'must', 'does', 'did', 'about', 'into', 'onto',
    'upon', 'over', 'under', 'after', 'before', 'policy', 'policies', 'procedure',
    'procedures', 'protocol', 'protocols', 'rule', 'rules', 'guidance', 'guideline',
    'guidelines', 'standard', 'standards', 'manual', 'manuals', 'clause', 'clauses',
    'reference', 'references', 'document', 'documents', 'explain', 'tell', 'give',
    'show', 'list', 'please', 'used', 'answer', 'applies', 'apply', 'need', 'needs',
    'summarise', 'summarize',
  ]);

  const rawTokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  const domainTerms = rawTokens.filter(
    (t) => !QUERY_STOPWORDS.has(t) && t !== 'source' && t !== 'sources' && t !== 'approved'
  );

  const isBroadOperationalQuery = domainTerms.some((t) =>
    ['today', 'attention', 'priority', 'priorities', 'operational', 'operations'].includes(t)
  );

  const isMetaSourceQuery =
    domainTerms.length === 0 &&
    rawTokens.some((t) =>
      ['source', 'sources', 'approved', 'guidance', 'reference', 'references'].includes(t)
    );

  const matchesWordOrStem = (words: string[], term: string): boolean => {
    for (const w of words) {
      if (w === term) return true;
      if (term.length >= 4 && w.length >= 4) {
        const stem = term.endsWith('s') ? term.slice(0, -1) : term;
        const wordStem = w.endsWith('s') ? w.slice(0, -1) : w;
        if (stem.length >= 4 && stem === wordStem) return true;
      }
    }
    return false;
  };

  const scored = eligibleSources.map((src) => {
    const titleWords = `${src.title} ${src.originalFileName ?? ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const categoryWords = src.category.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const allWords = [
      src.title,
      src.originalFileName ?? '',
      src.category,
      src.authority,
      src.summary,
      src.contentText ?? '',
      src.propertyScope,
    ]
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);

    let score = 0;
    for (const term of domainTerms) {
      if (matchesWordOrStem(titleWords, term)) score += 4;
      if (matchesWordOrStem(categoryWords, term)) score += 3;
      if (matchesWordOrStem(allWords, term)) score += 1;
    }

    if (
      isBroadOperationalQuery &&
      ['Guest Service', 'WHS', 'Operations', 'HBA System Guidance'].includes(src.category)
    ) {
      score += 2;
    }

    if (isMetaSourceQuery) {
      score += 1;
    }

    return { src, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const finalSources = scored
    .filter((entry) => entry.score > 0)
    .slice(0, maxResults)
    .map((entry) => entry.src);

  const citations: CitationReference[] = finalSources.map((src) => ({
    citationId: src.citationId,
    sourceId: src.id,
    title: src.title,
    authority: src.authority,
    version: src.version,
    propertyScope:
      src.propertyScope === 'Organisation-wide'
        ? 'Organisation-wide'
        : `${src.propertyScope} (${ctx.property?.name ?? src.propertyScope})`,
    approvalStatus: src.approvalStatus,
    whyRelevant: `Matched permitted ${src.category} guidance (${src.propertyScope}).`,
    extract: src.contentText ?? src.summary,
    retrievalMethod:
      src.retrievalStatus === 'Indexed (Gemini File Search)'
        ? 'HBA Governance Filter + Gemini File Search'
        : 'HBA Governance Filter + Local',
  }));

  const hasFileSearchIndexedSources = finalSources.some(
    (s) => s.retrievalStatus === 'Indexed (Gemini File Search)'
  );

  return {
    citations,
    approvedSourceIds: eligibleSources.map((s) => s.id),
    fileSearchStoreName: hasFileSearchIndexedSources ? activeFileSearchStoreName : null,
    hasFileSearchIndexedSources,
  };
}
