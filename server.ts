import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Type } from '@google/genai';
import type {
  KnowledgeSource,
  ReportExportFormat,
  SystemConnectionState,
} from './src/types/hba.ts';
import { resolveAssistantAgent } from './src/config/assistantAgents.ts';
import { HBA_PROPERTIES } from './server/data/hbaSyntheticData.ts';
import {
  HBA_TEXT_MODEL,
  streamHbaAssistantResponse,
  streamHbaSpeechTts,
  type ChatTurnInput,
} from './server/services/aiProvider.ts';
import { listPermittedAuditEvents } from './server/services/auditLogStore.ts';
import {
  buildStructuredReportFromMarkdown,
  ChatReportForbiddenError,
  ChatReportNotFoundError,
  generateAiStructuredReport,
  loadPermittedReportSpec,
  renderReportBinary,
  toGeneratedChatReportSummary,
} from './server/services/chatReportService.ts';
import {
  addManualAutomation,
  BriefingForbiddenError,
  BriefingNotFoundError,
  captureDailyDashboardSnapshot,
  computeBriefingScheduleStatus,
  deleteManualAutomation,
  generateDailyBriefingFromReports,
  getLatestDailyBriefing,
  listDailyDashboardReportsForProperty,
  restorePersistedOperationalSnapshot,
  setPropertyFullParkSites,
  updateArrivalCheckInStatus,
  updateAttentionItemResolution,
  updateBriefingScheduleConfig,
  updateDepartureCheckOutStatus,
  updateSurveyIssueResolution,
  updateTaskItemResolution,
} from './server/services/dailyBriefingStore.ts';
import { startAutomatedBriefingScheduler } from './server/services/briefingScheduler.ts';
import { isFirebaseConfiguredOnServer } from './server/services/firebaseTokenVerifier.ts';
import {
  approveCaptureMapping,
  changeMappedUser,
  listCaptureMappings,
  listPendingCaptureProjections,
  registerCaptureAuthorizationEndpoint,
  retryCaptureProjection,
  revokeCaptureMapping,
} from './server/services/captureIdentityManagement.ts';
import { getGeminiClient, getGeminiLiveClient, isGeminiConfigured } from './server/services/geminiClient.ts';
import {
  getModelUsageSnapshot,
  setModelQuotaTier,
} from './server/services/modelUsageTracker.ts';
import {
  addAuthorizedUser,
  listAuthorizedUsers,
  removeAuthorizedUser,
  updateAuthorizedUser,
  listOrganisationMemberships,
  upsertOrganisationMembership,
  provisionCaptureOrganisation,
  listCaptureOrganisations,
  UserDirectoryForbiddenError,
  UserDirectoryValidationError,
} from './server/services/userDirectoryStore.ts';
import {
  bulkUpdateKnowledgeGovernance,
  exportKnowledgeBackup,
  generateKnowledgeAiDraft,
  getFileSearchStoreStatus,
  getKnowledgeCategories,
  getKnowledgePersistenceStatus,
  getPermittedKnowledgeFile,
  getPermittedKnowledgePreview,
  getPermittedKnowledgeSourceById,
  importKnowledgeBackup,
  KnowledgeForbiddenError,
  KnowledgeNotFoundError,
  listKnowledgeRevisions,
  listPermittedKnowledgeSources,
  registerChatAttachmentInKnowledge,
  registerKnowledgeSource,
  rollbackKnowledgeSource,
  syncCloudKnowledgeToServer,
  updateKnowledgeContent,
  updateKnowledgeGovernance,
} from './server/services/knowledgeStore.ts';
import {
  attachVoiceWebSocketServer,
  HBA_VOICE_MODEL,
} from './server/services/liveVoiceBridge.ts';
import {
  canManageReports,
  countActiveReportsForProperty,
  deleteReportFromDirectory,
  getPermittedReportByIdAsync,
  getPermittedReportDownload,
  listPermittedReportsAsync,
  ReportForbiddenError,
  ReportNotFoundError,
  saveReportToDirectory,
  scanPropertyReportDirectoryAsync,
  updateReportMetadata,
} from './server/services/reportDirectoryStore.ts';
import {
  getAuthorisedOperationalContext,
  hasCapability,
  resolveSecurityContextFromRequest,
} from './server/services/securityGate.ts';
import {
  getSurveyAnalysisSummary,
  runAiSurveyDeepAnalysis,
  updateSurveyIssueState,
} from './server/services/surveyReportAnalyzer.ts';
import {
  addManualOperationalLogEntry,
  getMaintenanceLogSummary,
  getStaffCommunicationSummary,
  OperationalLogForbiddenError,
  OperationalLogNotFoundError,
  runAiOperationalLogAnalysis,
  syncOperationalLogFromSharePoint,
  updateOperationalLogEntryState,
  uploadOperationalLogSpreadsheet,
} from './server/services/operationalLogsAnalyzer.ts';
import {
  BscpMirrorForbiddenError,
  configureRuntimeBscpStaffPassword,
  getBscpStaffCommsMirror,
  ingestBscpMasterSnapshot,
  pullFromBscpNavigator,
  runManualBscpJsonDownload,
  updateBscpAutoSyncConfig,
  updateBscpMirrorUrl,
} from './server/services/bscpMirrorStore.ts';
import type { OperationalLogType } from './src/types/hba.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const isolatedCaptureEmulator = process.env.NODE_ENV === 'test'
    && process.env.HBA_CAPTURE_ADMIN_MODE === 'emulator'
    && process.env.GCLOUD_PROJECT === 'demo-hba-capture'
    && Boolean(process.env.HBA_CAPTURE_FIXTURE_DIR);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/status', (_req, res) => {
    const geminiReady = isGeminiConfigured();
    const fileSearchStatus = getFileSearchStoreStatus();
    const firebaseReady = isFirebaseConfiguredOnServer();

    const status: SystemConnectionState = {
      aiService: geminiReady ? 'Connected' : 'Not configured',
      voiceService: geminiReady ? 'Connected' : 'Not configured',
      webSearch: geminiReady ? 'Connected' : 'Not configured',
      knowledgeBase: 'Connected',
      fileSearchStore: geminiReady
        ? fileSearchStatus.storeName
          ? 'Connected'
          : 'Not configured'
        : 'Not configured',
      firestoreDb: firebaseReady ? 'Connected' : 'Not configured',
      firebaseAuth: firebaseReady ? 'Connected' : 'Not configured',
      hbaBackend: 'Connected',
      operationalData: 'Live (Daily Reports)',
      microsoftAuth: 'Not connected',
      pmsIntegration: 'Not connected',
      details: {
        aiModelText: HBA_TEXT_MODEL,
        aiModelVoice: HBA_VOICE_MODEL,
        fileSearchStoreName: fileSearchStatus.storeName,
      },
    };

    res.json(status);
  });

  const APP_BUILD_TIMESTAMP = Date.now();
  const APP_BUILD_ID = process.env.BUILD_ID?.trim() || String(APP_BUILD_TIMESTAMP);
  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      version: 'v2.2.0-hba-live',
      buildId: APP_BUILD_ID,
      buildTimestamp: APP_BUILD_TIMESTAMP,
      persistence: getKnowledgePersistenceStatus(),
    });
  });

  app.get('/api/ai/usage', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      getModelUsageSnapshot({
        configured: isGeminiConfigured(),
        primaryModelId: HBA_TEXT_MODEL,
      })
    );
  });

  app.post('/api/ai/usage/tier', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized) {
      res.status(403).json({ error: 'Authorized HBA account required to change quota tier.' });
      return;
    }
    const requestedTier = req.body?.quotaTier === 'paid_tier_1' ? 'paid_tier_1' : 'free';
    setModelQuotaTier(requestedTier);
    res.json(
      getModelUsageSnapshot({
        configured: isGeminiConfigured(),
        primaryModelId: HBA_TEXT_MODEL,
      })
    );
  });

  app.get('/api/hba/bootstrap', (_req, res) => {
    res.json({
      properties: HBA_PROPERTIES,
      identities: [],
      categories: getKnowledgeCategories(),
    });
  });

  app.post('/api/hba/context', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({
        authorized: false,
        denialReason: ctx.denialReason,
        identity: ctx.identity,
        property: ctx.property,
        operational: null,
      });
      return;
    }

    const operational = getAuthorisedOperationalContext(ctx);
    res.json({
      authorized: true,
      denialReason: null,
      identity: ctx.identity,
      property: ctx.property,
      operational,
    });
  });

  // Knowledge Library Backup Export & Import (registered BEFORE /api/knowledge/:id)
  app.get('/api/knowledge/backup/export', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'knowledge.view')) {
      res.status(403).json({ error: 'Access denied: knowledge.view capability is required.' });
      return;
    }

    try {
      const bundle = exportKnowledgeBackup(ctx);
      res.json({ bundle });
    } catch (err) {
      const status = err instanceof KnowledgeForbiddenError ? 403 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Backup export failed.' });
    }
  });

  app.post('/api/knowledge/backup/import', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({ error: 'Access denied: knowledge.manage capability is required.' });
      return;
    }

    try {
      const result = importKnowledgeBackup(ctx, req.body?.bundle);
      res.json({
        ...result,
        categories: getKnowledgeCategories(),
      });
    } catch (err) {
      const status = err instanceof KnowledgeForbiddenError ? 403 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Backup import failed.' });
    }
  });

  app.post('/api/knowledge/cloud-sync', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.view')) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const sources = Array.isArray(req.body?.sources) ? (req.body.sources as KnowledgeSource[]) : [];
    try {
      const result = syncCloudKnowledgeToServer(ctx, sources);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cloud sync failed.' });
    }
  });

  app.get('/api/knowledge', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const approvalStatus =
      typeof req.query.approvalStatus === 'string' ? req.query.approvalStatus : '';
    const propertyScope =
      typeof req.query.propertyScope === 'string' ? req.query.propertyScope : '';
    const format = typeof req.query.format === 'string' ? req.query.format : '';

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'knowledge.view')) {
      res.status(403).json({
        authorized: false,
        error:
          ctx.denialReason ??
          'Access denied: knowledge.view capability and property assignment are required.',
        sources: [],
        categories: [],
        metrics: {
          totalVisible: 0,
          approvedGrounding: 0,
          reviewRequired: 0,
        },
      });
      return;
    }

    const allPermittedForContext = listPermittedKnowledgeSources(ctx, {});
    const filteredSources = listPermittedKnowledgeSources(ctx, {
      q,
      category,
      approvalStatus,
      propertyScope,
      format,
    });

    const approvedGrounding = allPermittedForContext.filter(
      (s) => s.approvalStatus === 'Approved' && s.groundingEligible && s.reviewStatus === 'Current'
    ).length;

    const reviewRequired = allPermittedForContext.filter(
      (s) => s.approvalStatus === 'Review due' || s.reviewStatus === 'Review due'
    ).length;

    res.json({
      authorized: true,
      sources: filteredSources,
      categories: getKnowledgeCategories(),
      metrics: {
        totalVisible: allPermittedForContext.length,
        approvedGrounding,
        reviewRequired,
      },
    });
  });

  app.get('/api/knowledge/:id', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    const source = getPermittedKnowledgeSourceById(ctx, req.params.id);

    if (!source) {
      res.status(404).json({ error: 'Knowledge source unavailable or not found.' });
      return;
    }

    res.json({ source });
  });

  app.get('/api/knowledge/:id/file', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const asDownload = req.query.download === '1';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    const file = getPermittedKnowledgeFile(ctx, req.params.id);

    if (!file) {
      res.status(404).json({ error: 'Attached document file unavailable or not found.' });
      return;
    }

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${asDownload ? 'attachment' : 'inline'}; filename="${file.fileName.replace(/"/g, '')}"`
    );
    res.send(file.bytes);
  });

  app.get('/api/knowledge/:id/preview', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const preview = await getPermittedKnowledgePreview(ctx, req.params.id);
      if (!preview) {
        res.status(404).json({ error: 'Knowledge document preview unavailable or not found.' });
        return;
      }
      res.json({ preview });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not build document preview.',
      });
    }
  });

  app.get('/api/knowledge/:id/revisions', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const revisions = listKnowledgeRevisions(ctx, req.params.id);
      res.json({ revisions });
    } catch (err) {
      const status = err instanceof KnowledgeNotFoundError ? 404 : 403;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unavailable.' });
    }
  });

  app.post('/api/knowledge/:id/rollback', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const revisionId = typeof req.body?.revisionId === 'string' ? req.body.revisionId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required to roll back documents.',
      });
      return;
    }

    if (!revisionId.trim()) {
      res.status(400).json({ error: 'revisionId is required.' });
      return;
    }

    try {
      const result = rollbackKnowledgeSource(ctx, req.params.id, revisionId);
      res.json(result);
    } catch (err) {
      const status =
        err instanceof KnowledgeNotFoundError
          ? 404
          : err instanceof KnowledgeForbiddenError
          ? 403
          : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
    }
  });

  app.post('/api/knowledge/upload', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required to register Knowledge sources.',
      });
      return;
    }

    try {
      const { source, revision } = await registerKnowledgeSource(ctx, {
        title: String(req.body?.title ?? ''),
        category: String(req.body?.category ?? 'Operations'),
        authority: String(req.body?.authority ?? 'Pending Review'),
        sourceType: String(req.body?.sourceType ?? 'Uploaded Reference'),
        propertyScope:
          req.body?.propertyScope === 'Organisation-wide' ||
          req.body?.propertyScope === 'BSCP' ||
          req.body?.propertyScope === 'DEMO-RMS'
            ? req.body.propertyScope
            : 'Organisation-wide',
        accessScope: Array.isArray(req.body?.accessScope) ? req.body.accessScope : ['knowledge.view'],
        version: String(req.body?.version ?? 'v1.0'),
        owner: String(req.body?.owner ?? ctx.identity.name),
        summary: String(req.body?.summary ?? ''),
        contentText: typeof req.body?.contentText === 'string' ? req.body.contentText : undefined,
        fileBase64: typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : undefined,
        fileName: typeof req.body?.fileName === 'string' ? req.body.fileName : undefined,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
      });

      res.status(201).json({ source, revision, categories: getKnowledgeCategories() });
    } catch (err) {
      const status = err instanceof KnowledgeForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to register Knowledge source.',
      });
    }
  });

  app.patch('/api/knowledge/bulk-governance', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required for bulk governance updates.',
      });
      return;
    }

    try {
      const result = bulkUpdateKnowledgeGovernance(ctx, {
        sourceIds: Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : [],
        approvalStatus: req.body?.approvalStatus,
        reviewStatus: req.body?.reviewStatus,
        groundingEligible:
          typeof req.body?.groundingEligible === 'boolean'
            ? req.body.groundingEligible
            : undefined,
      });
      res.json(result);
    } catch (err) {
      const status =
        err instanceof KnowledgeNotFoundError
          ? 404
          : err instanceof KnowledgeForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Bulk governance update failed.',
      });
    }
  });

  app.patch('/api/knowledge/:id/governance', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required to modify governance state.',
      });
      return;
    }

    try {
      const result = updateKnowledgeGovernance(ctx, req.params.id, {
        approvalStatus: req.body?.approvalStatus,
        groundingEligible: req.body?.groundingEligible,
        reviewStatus: req.body?.reviewStatus,
        version: req.body?.version,
        owner: req.body?.owner,
      });
      res.json(result);
    } catch (err) {
      const status =
        err instanceof KnowledgeNotFoundError
          ? 404
          : err instanceof KnowledgeForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Governance update failed.',
      });
    }
  });

  app.patch('/api/knowledge/:id/content', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required to edit Knowledge documents.',
      });
      return;
    }

    try {
      const result = updateKnowledgeContent(ctx, req.params.id, {
        title: req.body?.title,
        category: req.body?.category,
        authority: req.body?.authority,
        version: req.body?.version,
        owner: req.body?.owner,
        summary: req.body?.summary,
        contentText: req.body?.contentText,
        changeSummary: req.body?.changeSummary,
      });
      res.json(result);
    } catch (err) {
      const status =
        err instanceof KnowledgeNotFoundError
          ? 404
          : err instanceof KnowledgeForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Document update failed.',
      });
    }
  });

  app.post('/api/knowledge/:id/ai-assist', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction : '';
    const currentDraftText =
      typeof req.body?.currentDraftText === 'string' ? req.body.currentDraftText : undefined;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !hasCapability(ctx, 'knowledge.manage')) {
      res.status(403).json({
        error: 'Access denied: knowledge.manage capability is required for AI document assistance.',
      });
      return;
    }

    if (!instruction.trim()) {
      res.status(400).json({ error: 'AI instruction is required.' });
      return;
    }

    try {
      const result = await generateKnowledgeAiDraft(ctx, req.params.id, instruction, currentDraftText);
      res.json(result);
    } catch (err) {
      const status =
        err instanceof KnowledgeNotFoundError
          ? 404
          : err instanceof KnowledgeForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'AI document assistance failed.',
      });
    }
  });

  // Governance Audit Logs
  app.get('/api/audit-logs', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const limit = Number(req.query.limit ?? 60);
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ entries: [], error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    const entries = listPermittedAuditEvents(ctx, Number.isFinite(limit) ? limit : 60);
    res.json({ entries });
  });

  // Saved NewBook / PMS Reports Directory (property-isolated disk folder accessible by HBA & AI)
  app.get('/api/reports', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const data = await listPermittedReportsAsync(ctx, { q, category });
      res.json({ authorized: true, ...data });
    } catch (err) {
      const status = err instanceof ReportForbiddenError ? 403 : 400;
      res.status(status).json({
        authorized: false,
        error: err instanceof Error ? err.message : 'Unable to access Reports Directory.',
        reports: [],
        summary: {
          directoryLabel: 'Restricted',
          totalFiles: 0,
          aiEnabledCount: 0,
          totalSizeBytes: 0,
        },
      });
    }
  });

  app.post('/api/reports/scan', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property || !hasCapability(ctx, 'reports.view')) {
      res.status(403).json({ error: 'Access denied: reports.view capability is required.' });
      return;
    }

    const discovered = await scanPropertyReportDirectoryAsync(ctx.property.id);
    const data = await listPermittedReportsAsync(ctx, {});
    res.json({ discovered, ...data });
  });

  app.post('/api/reports/upload', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const saved = await saveReportToDirectory(ctx, {
        fileName: String(req.body?.fileName ?? ''),
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        category: req.body?.category,
        reportDate: typeof req.body?.reportDate === 'string' ? req.body.reportDate : undefined,
        sourceTimestamp:
          typeof req.body?.sourceTimestamp === 'string' ? req.body.sourceTimestamp : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        fileBase64: typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : undefined,
        contentText: typeof req.body?.contentText === 'string' ? req.body.contentText : undefined,
        aiEnabled: typeof req.body?.aiEnabled === 'boolean' ? req.body.aiEnabled : true,
        sourceSystem: req.body?.sourceSystem === 'Manual Upload' ? 'Manual Upload' : 'NewBook',
      });
      res.status(201).json({ report: saved });
    } catch (err) {
      const status = err instanceof ReportForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to save report to directory.',
      });
    }
  });

  app.post('/api/reports/import-email-link', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!canManageReports(ctx) || !ctx.property) {
      res.status(403).json({
        error: 'Permission denied: manager/admin permissions are required to import emailed report links.',
      });
      return;
    }

    const rawUrl = typeof req.body?.reportUrl === 'string' ? req.body.reportUrl.trim() : '';
    const isAllowedReportHost = (rawCandidateUrl: string, allowS3Redirect: boolean): URL | null => {
      try {
        const parsed = new URL(rawCandidateUrl);
        if (parsed.protocol !== 'https:') return null;
        if (parsed.username || parsed.password) return null;
        if (parsed.port !== '' && parsed.port !== '443') return null;
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'localhost' ||
          /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
          host.startsWith('[')
        ) {
          return null;
        }
        if (/(^|\.)(newbook\.cloud|newbook\.com\.au|newbookpms\.com)$/i.test(host)) {
          return parsed;
        }
        if (allowS3Redirect && /^[a-z0-9.-]+\.s3[.-][a-z0-9.-]*\.amazonaws\.com$/i.test(host)) {
          return parsed;
        }
        return null;
      } catch {
        return null;
      }
    };

    const initialParsed = isAllowedReportHost(rawUrl, false);
    if (!initialParsed) {
      res.status(400).json({ error: 'Unsupported or untrusted report download URL.' });
      return;
    }

    try {
      let currentUrl = initialParsed.toString();
      let upstream: Response | null = null;

      for (let hop = 0; hop <= 3; hop++) {
        const resp = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000),
          headers: {
            Accept: 'application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*',
          },
        });

        if ([301, 302, 303, 307, 308].includes(resp.status)) {
          const loc = resp.headers.get('location');
          if (!loc || hop === 3) {
            throw new Error('Too many redirects while downloading emailed report link.');
          }
          const resolvedNext = new URL(loc, currentUrl).toString();
          const checkedNext = isAllowedReportHost(resolvedNext, true);
          if (!checkedNext) {
            throw new Error('Redirect target is outside the allowed NewBook report domain.');
          }
          currentUrl = checkedNext.toString();
          continue;
        }

        upstream = resp;
        break;
      }

      if (!upstream || !upstream.ok || !upstream.body) {
        throw new Error(`Report download link returned HTTP ${upstream?.status ?? 502}.`);
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('Report link requires interactive NewBook login rather than direct file download.');
      }

      const reader = upstream.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxBytes = 10 * 1024 * 1024;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error('Downloaded report exceeds the 10 MB size limit.');
          }
          chunks.push(Buffer.from(value));
        }
      }

      const bytes = Buffer.concat(chunks);
      if (bytes.length < 16) {
        throw new Error('Downloaded report file is empty.');
      }

      const isPdfBytes = bytes.subarray(0, 5).toString('ascii') === '%PDF-';
      const isZipXlsx = bytes[0] === 0x50 && bytes[1] === 0x4b;
      const isCsvOrText =
        !isPdfBytes &&
        !isZipXlsx &&
        (contentType.includes('text/csv') || contentType.includes('text/tab-separated-values'));

      if (!isPdfBytes && !isZipXlsx && !isCsvOrText) {
        throw new Error('Downloaded link did not return a PDF, XLSX, or CSV report.');
      }

      const cdHeader = upstream.headers.get('content-disposition') || '';
      const utf8CdMatch = cdHeader.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
      const plainCdMatch = cdHeader.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
      let fileName =
        (utf8CdMatch ? decodeURIComponent(utf8CdMatch[1].trim()) : '') ||
        (plainCdMatch ? plainCdMatch[1].trim() : '') ||
        (typeof req.body?.fallbackFileName === 'string' ? req.body.fallbackFileName.trim() : '') ||
        path.basename(initialParsed.pathname) ||
        'Stay list.pdf';

      const ext = isPdfBytes ? '.pdf' : isZipXlsx ? '.xlsx' : '.csv';
      if (!fileName.toLowerCase().endsWith(ext)) {
        fileName = `${fileName.replace(/\.[^.]+$/, '')}${ext}`;
      }

      const saved = await saveReportToDirectory(ctx, {
        fileName,
        title: fileName.replace(/\.[^.]+$/, ''),
        reportDate: typeof req.body?.reportDate === 'string' ? req.body.reportDate : undefined,
        sourceTimestamp:
          typeof req.body?.sourceTimestamp === 'string' ? req.body.sourceTimestamp : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        mimeType: isPdfBytes
          ? 'application/pdf'
          : isZipXlsx
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv',
        fileBase64: bytes.toString('base64'),
        aiEnabled: true,
        sourceSystem: 'NewBook',
      });

      res.status(201).json({ report: saved });
    } catch (err) {
      const status = err instanceof ReportForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to import emailed report link.',
      });
    }
  });

  app.get('/api/reports/:id', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    const report = await getPermittedReportByIdAsync(ctx, req.params.id);

    if (!report) {
      res.status(404).json({ error: 'Report unavailable or not found.' });
      return;
    }

    res.json({ report });
  });

  app.get('/api/reports/:id/download', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const inline = req.query.inline === '1';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    const file = getPermittedReportDownload(ctx, req.params.id);

    if (!file) {
      res.status(404).json({ error: 'Report unavailable or not found.' });
      return;
    }

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${file.fileName.replace(/"/g, '')}"`
    );
    res.send(file.bytes);
  });

  app.patch('/api/reports/:id', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const updated = updateReportMetadata(ctx, req.params.id, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        category: req.body?.category,
        reportDate: typeof req.body?.reportDate === 'string' ? req.body.reportDate : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        aiEnabled: typeof req.body?.aiEnabled === 'boolean' ? req.body.aiEnabled : undefined,
      });
      res.json({ report: updated });
    } catch (err) {
      const status =
        err instanceof ReportNotFoundError
          ? 404
          : err instanceof ReportForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update report.',
      });
    }
  });

  app.delete('/api/reports/:id', async (req, res) => {
    const userId =
      typeof req.query.userId === 'string'
        ? req.query.userId
        : typeof req.body?.userId === 'string'
        ? req.body.userId
        : '';
    const propertyId =
      typeof req.query.propertyId === 'string'
        ? req.query.propertyId
        : typeof req.body?.propertyId === 'string'
        ? req.body.propertyId
        : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const result = deleteReportFromDirectory(ctx, req.params.id);
      res.json(result);
    } catch (err) {
      const status =
        err instanceof ReportNotFoundError
          ? 404
          : err instanceof ReportForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to delete report.',
      });
    }
  });

  // Live Daily Report Briefing (07:00, 12:00 & 16:00 emailed reports -> auto-briefing +15m at 07:15, 12:15 & 16:15)
  app.get('/api/briefing/latest', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({
        error: ctx.denialReason ?? 'Access denied.',
        briefing: null,
        activeReportsCount: 0,
      });
      return;
    }

    const briefing = getLatestDailyBriefing(ctx.property.id);
    const activeReportsCount = countActiveReportsForProperty(ctx.property.id);
    const briefingSchedule = computeBriefingScheduleStatus(ctx.property);
    res.json({
      briefing,
      activeReportsCount,
      briefingSchedule,
      scheduleLabel:
        'Emailed reports at 07:00, 12:00 & 16:00 → Auto-Briefing at 07:15, 12:15 & 16:15 (+15m)',
    });
  });

  app.post('/api/briefing/generate', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const triggerSlot =
      typeof req.body?.triggerSlot === 'string' && req.body.triggerSlot.trim()
        ? req.body.triggerSlot.trim()
        : undefined;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const briefing = await generateDailyBriefingFromReports(ctx, { triggerSlot });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ briefing, operational });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to generate Daily Report Briefing.',
      });
    }
  });

  // Restore cloud-persisted Stay List / Arrivals / Departures snapshot after server restart
  app.post('/api/briefing/restore-snapshot', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const snapshot = req.body?.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : null;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    if (!snapshot) {
      res.status(400).json({ error: 'snapshot payload is required.' });
      return;
    }

    try {
      const result = restorePersistedOperationalSnapshot(ctx, snapshot);
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({
        restored: result.restored,
        reason: result.reason ?? null,
        operational,
      });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to restore operational stays snapshot.',
      });
    }
  });

  // Complete Daily Dashboard Snapshot Reports (07:00, 12:00 & 16:00 Archive for History & Comparison)
  app.get('/api/briefing/dashboard-reports', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (
      !ctx.authorized ||
      !ctx.propertyAccessGranted ||
      !ctx.property ||
      !hasCapability(ctx, 'dashboard.view')
    ) {
      res.status(403).json({
        error: ctx.denialReason ?? 'Access denied: dashboard.view capability is required.',
        reports: [],
      });
      return;
    }

    const reports = listDailyDashboardReportsForProperty(ctx.property);
    res.json({ reports });
  });

  app.post('/api/briefing/dashboard-reports/capture', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const rawSlot = typeof req.body?.slot === 'string' ? req.body.slot.trim() : '';
    const slot =
      rawSlot === '07:00' || rawSlot === '12:00' || rawSlot === '16:00' ? rawSlot : undefined;
    const reportDate =
      typeof req.body?.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.reportDate)
        ? req.body.reportDate
        : undefined;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const result = captureDailyDashboardSnapshot(ctx, { slot, reportDate });
      res.status(201).json(result);
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to capture complete daily dashboard snapshot.',
      });
    }
  });

  app.patch('/api/briefing/schedule', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const schedule = updateBriefingScheduleConfig(ctx, {
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        emailTimes: Array.isArray(req.body?.emailTimes) ? req.body.emailTimes : undefined,
        offsetMinutes:
          typeof req.body?.offsetMinutes === 'number' ? req.body.offsetMinutes : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ schedule, operational });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update automatic briefing schedule.',
      });
    }
  });

  app.patch('/api/briefing/attention/:id', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = updateAttentionItemResolution(ctx, req.params.id, {
        resolutionStatus: req.body?.resolutionStatus,
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
        receivedDate:
          typeof req.body?.receivedDate === 'string' ? req.body.receivedDate : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ item: result.item, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update attention item.',
      });
    }
  });

  app.patch('/api/briefing/arrivals/:id/check-in', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = updateArrivalCheckInStatus(ctx, req.params.id, {
        checkedIn: Boolean(req.body?.checkedIn),
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ arrival: result.item, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update arrival check-in status.',
      });
    }
  });

  app.patch('/api/briefing/departures/:id/check-out', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = updateDepartureCheckOutStatus(ctx, req.params.id, {
        checkedOut: Boolean(req.body?.checkedOut),
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ departure: result.item, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update departure check-out status.',
      });
    }
  });

  app.patch('/api/briefing/tasks/:id', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = updateTaskItemResolution(ctx, req.params.id, {
        resolutionStatus: req.body?.resolutionStatus,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        receivedDate:
          typeof req.body?.receivedDate === 'string' ? req.body.receivedDate : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ task: result.task, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update task.',
      });
    }
  });

  app.patch('/api/briefing/survey-issues/:id', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = updateSurveyIssueResolution(ctx, req.params.id, {
        resolutionStatus: req.body?.resolutionStatus,
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
        receivedDate:
          typeof req.body?.receivedDate === 'string' ? req.body.receivedDate : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ item: result.item, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update survey issue.',
      });
    }
  });

  // Dedicated Guest Survey Results List Analyzer (Issues to Look At, Guest Praises & All Survey Responses)
  app.get('/api/surveys', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const summary = await getSurveyAnalysisSummary(ctx);
      res.json({ summary });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to load Survey Results List.',
      });
    }
  });

  app.post('/api/surveys/analyze', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const summary = await runAiSurveyDeepAnalysis(ctx);
      res.json({ summary });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to run AI survey analysis.',
      });
    }
  });

  app.patch('/api/surveys/issues/:id', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = await updateSurveyIssueState(ctx, req.params.id, {
        resolutionStatus: req.body?.resolutionStatus,
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
      });
      res.json(result);
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update survey issue.',
      });
    }
  });

  // Staff Communication Log & Maintenance Log Spreadsheet Endpoints (SharePoint + .xlsx Upload + Daily Briefing)
  const parseLogTypeParam = (raw: string): OperationalLogType | null => {
    if (raw === 'communications' || raw === 'maintenance') return raw;
    return null;
  };

  app.get('/api/logs/:logType', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const summary =
        logType === 'communications'
          ? await getStaffCommunicationSummary(ctx)
          : await getMaintenanceLogSummary(ctx);
      res.json({ summary });
    } catch (err) {
      const status = err instanceof OperationalLogForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to load operational log.',
      });
    }
  });

  app.post('/api/logs/:logType/sync-sharepoint', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const sharePointUrl =
        typeof req.body?.sharePointUrl === 'string' ? req.body.sharePointUrl : undefined;
      const result = await syncOperationalLogFromSharePoint(ctx, logType, sharePointUrl);
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ ...result, operational });
    } catch (err) {
      const status = err instanceof OperationalLogForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to sync SharePoint workbook.',
      });
    }
  });

  app.post('/api/logs/:logType/upload', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
      const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
      if (!fileName || !fileBase64) {
        res.status(400).json({ error: 'fileName and fileBase64 are required.' });
        return;
      }
      const result = await uploadOperationalLogSpreadsheet(ctx, logType, {
        fileName,
        fileBase64,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.status(201).json({ ...result, operational });
    } catch (err) {
      const status =
        err instanceof OperationalLogForbiddenError || err instanceof ReportForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to upload operational log spreadsheet.',
      });
    }
  });

  app.post('/api/logs/:logType/entries', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const payload =
        req.body && typeof req.body === 'object'
          ? (req.body as Record<string, unknown>)
          : {};
      const summary = await addManualOperationalLogEntry(ctx, logType, payload);
      const operational = getAuthorisedOperationalContext(ctx);
      res.status(201).json({ summary, operational });
    } catch (err) {
      const status = err instanceof OperationalLogForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to create log entry.',
      });
    }
  });

  app.patch('/api/logs/:logType/entries/:entryId', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const summary = await updateOperationalLogEntryState(ctx, logType, req.params.entryId, {
        resolutionStatus: req.body?.resolutionStatus,
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
        completedDate:
          typeof req.body?.completedDate === 'string' ? req.body.completedDate : undefined,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ summary, operational });
    } catch (err) {
      const status =
        err instanceof OperationalLogForbiddenError
          ? 403
          : err instanceof OperationalLogNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update log entry.',
      });
    }
  });

  const applyBscpMirrorCors: express.RequestHandler = (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (origin === 'https://bscp-navigator.ai.studio') {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };

  app.use(['/api/hba-sync/exchange', '/api/bscp-mirror'], applyBscpMirrorCors);

  app.post('/api/hba-sync/exchange', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const logType =
      req.body?.logType === 'communications' || req.body?.logType === 'maintenance'
        ? req.body.logType
        : 'communications';
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      for (const entry of entries) {
        if (entry && typeof entry === 'object') {
          await addManualOperationalLogEntry(ctx, logType, entry as Record<string, unknown>);
        }
      }
      const mirror = ingestBscpMasterSnapshot(ctx, {
        source: 'BSCP Navigator Push',
        logType,
        entries: entries.length > 0 ? entries : undefined,
        officeEntries: Array.isArray(req.body?.officeEntries)
          ? req.body.officeEntries
          : Array.isArray(req.body?.officeCommunications)
          ? req.body.officeCommunications
          : undefined,
        maintenanceEntries: Array.isArray(req.body?.maintenanceEntries)
          ? req.body.maintenanceEntries
          : Array.isArray(req.body?.maintenanceCommunications)
          ? req.body.maintenanceCommunications
          : undefined,
      });
      const summary =
        logType === 'communications'
          ? await getStaffCommunicationSummary(ctx)
          : await getMaintenanceLogSummary(ctx);
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({
        success: true,
        message: `Exchanged ${entries.length} log entries with BSCP Navigator (https://bscp-navigator.ai.studio).`,
        summary,
        mirror,
        operational,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'HBA AI Hub data exchange failed.',
      });
    }
  });

  app.get('/api/bscp-mirror/staff-communications', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const mirror = await getBscpStaffCommsMirror(ctx);
      res.json({ mirror });
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to load BSCP Staff Communications mirror.',
      });
    }
  });

  app.post('/api/bscp-mirror/staff-communications', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const mirror = ingestBscpMasterSnapshot(ctx, {
        masterUrl: typeof req.body?.masterUrl === 'string' ? req.body.masterUrl : undefined,
        source: typeof req.body?.source === 'string' ? req.body.source : 'BSCP Navigator Push',
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        logType:
          req.body?.logType === 'communications' ||
          req.body?.logType === 'maintenance' ||
          req.body?.logType === 'all'
            ? req.body.logType
            : undefined,
        officeEmailId:
          typeof req.body?.officeEmailId === 'string' ? req.body.officeEmailId : undefined,
        maintenanceEmailId:
          typeof req.body?.maintenanceEmailId === 'string'
            ? req.body.maintenanceEmailId
            : undefined,
        emailSubject:
          typeof req.body?.emailSubject === 'string' ? req.body.emailSubject : undefined,
        emailReceivedAt:
          typeof req.body?.emailReceivedAt === 'string' ? req.body.emailReceivedAt : undefined,
        officeEntries: Array.isArray(req.body?.officeEntries) ? req.body.officeEntries : undefined,
        maintenanceEntries: Array.isArray(req.body?.maintenanceEntries)
          ? req.body.maintenanceEntries
          : undefined,
        officeCommunications: Array.isArray(req.body?.officeCommunications)
          ? req.body.officeCommunications
          : undefined,
        maintenanceCommunications: Array.isArray(req.body?.maintenanceCommunications)
          ? req.body.maintenanceCommunications
          : undefined,
        office: Array.isArray(req.body?.office) ? req.body.office : undefined,
        maintenance: Array.isArray(req.body?.maintenance) ? req.body.maintenance : undefined,
        entries: Array.isArray(req.body?.entries) ? req.body.entries : undefined,
      });
      res.json({ success: true, mirror });
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to save BSCP Staff Communications mirror.',
      });
    }
  });

  app.patch('/api/bscp-mirror/config', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const masterUrl = typeof req.body?.masterUrl === 'string' ? req.body.masterUrl : '';
    const scope =
      req.body?.scope === 'office' ||
      req.body?.scope === 'maintenance' ||
      req.body?.scope === 'full-app'
        ? req.body.scope
        : 'full-app';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const mirror = updateBscpMirrorUrl(ctx, masterUrl, scope);
      res.json({ mirror });
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update BSCP mirror URL.',
      });
    }
  });

  app.post('/api/bscp-mirror/staff-auth', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const staffPassword =
      typeof req.body?.staffPassword === 'string' ? req.body.staffPassword : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const mirror = await configureRuntimeBscpStaffPassword(ctx, staffPassword);
      res.json({ success: true, mirror });
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to save staff session credentials.',
      });
    }
  });

  app.patch('/api/bscp-mirror/schedule', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const mirror = updateBscpAutoSyncConfig(ctx, {
        autoSyncEnabled:
          typeof req.body?.autoSyncEnabled === 'boolean' ? req.body.autoSyncEnabled : undefined,
        autoSyncIntervalMinutes:
          typeof req.body?.autoSyncIntervalMinutes === 'number'
            ? req.body.autoSyncIntervalMinutes
            : undefined,
        officeJsonUrl:
          typeof req.body?.officeJsonUrl === 'string' ? req.body.officeJsonUrl : undefined,
        maintenanceJsonUrl:
          typeof req.body?.maintenanceJsonUrl === 'string'
            ? req.body.maintenanceJsonUrl
            : undefined,
        driveOfficeFileMatch:
          typeof req.body?.driveOfficeFileMatch === 'string'
            ? req.body.driveOfficeFileMatch
            : undefined,
        driveMaintenanceFileMatch:
          typeof req.body?.driveMaintenanceFileMatch === 'string'
            ? req.body.driveMaintenanceFileMatch
            : undefined,
        gmailInboxAddress:
          typeof req.body?.gmailInboxAddress === 'string' ? req.body.gmailInboxAddress : undefined,
      });
      res.json({ mirror });
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update 30-minute JSON auto-sync settings.',
      });
    }
  });

  app.post('/api/bscp-mirror/sync-json', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const scope =
      req.body?.scope === 'office' || req.body?.scope === 'maintenance' ? req.body.scope : 'all';
    const jsonUrl = typeof req.body?.jsonUrl === 'string' ? req.body.jsonUrl : undefined;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = await runManualBscpJsonDownload(ctx, scope, jsonUrl);
      res.json(result);
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to download and sync JSON file.',
      });
    }
  });

  app.post('/api/bscp-mirror/pull', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const scope =
      req.body?.scope === 'office' ||
      req.body?.scope === 'maintenance' ||
      req.body?.scope === 'full-app'
        ? req.body.scope
        : undefined;
    const staffPassword =
      typeof req.body?.staffPassword === 'string' ? req.body.staffPassword : undefined;
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = await pullFromBscpNavigator(ctx, scope, staffPassword);
      res.json(result);
    } catch (err) {
      const status = err instanceof BscpMirrorForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to pull data from BSCP Navigator.',
      });
    }
  });

  app.post('/api/logs/:logType/analyze', async (req, res) => {
    const logType = parseLogTypeParam(req.params.logType);
    if (!logType) {
      res.status(400).json({ error: 'Invalid log type. Expected communications or maintenance.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const summary = await runAiOperationalLogAnalysis(ctx, logType);
      res.json({ summary });
    } catch (err) {
      const status = err instanceof OperationalLogForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to run AI log summary.',
      });
    }
  });

  app.post('/api/briefing/automations', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const automation = addManualAutomation(ctx, {
        title: String(req.body?.title ?? ''),
        currentBehaviour: String(req.body?.currentBehaviour ?? ''),
        proposedBehaviour: String(req.body?.proposedBehaviour ?? ''),
        requiredModule: req.body?.requiredModule,
        evidenceNote:
          typeof req.body?.evidenceNote === 'string' ? req.body.evidenceNote : undefined,
        status: req.body?.status,
      });
      const operational = getAuthorisedOperationalContext(ctx);
      res.status(201).json({ automation, operational });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to add automation.',
      });
    }
  });

  app.delete('/api/briefing/automations/:id', async (req, res) => {
    const userId =
      typeof req.query.userId === 'string'
        ? req.query.userId
        : typeof req.body?.userId === 'string'
        ? req.body.userId
        : '';
    const propertyId =
      typeof req.query.propertyId === 'string'
        ? req.query.propertyId
        : typeof req.body?.propertyId === 'string'
        ? req.body.propertyId
        : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = deleteManualAutomation(ctx, req.params.id);
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ ...result, operational });
    } catch (err) {
      const status =
        err instanceof BriefingForbiddenError
          ? 403
          : err instanceof BriefingNotFoundError
          ? 404
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to delete automation.',
      });
    }
  });

  app.patch('/api/briefing/park-sites', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const totalParkSites = Number(req.body?.totalParkSites);
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    try {
      const result = setPropertyFullParkSites(ctx, totalParkSites);
      const operational = getAuthorisedOperationalContext(ctx);
      res.json({ fullParkSiteCount: result.fullParkSiteCount, operational });
    } catch (err) {
      const status = err instanceof BriefingForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to update full park site count.',
      });
    }
  });

  // Authorized User Setup Management (Admin-only)
  app.get('/api/users', async (req, res) => {
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const users = listAuthorizedUsers(ctx);
      res.json({ users });
    } catch (err) {
      const status = err instanceof UserDirectoryForbiddenError ? 403 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Access denied.' });
    }
  });

  app.post('/api/users', async (req, res) => {
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const user = addAuthorizedUser(ctx, {
        email: String(req.body?.email ?? ''),
        displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        role: req.body?.role,
        assignedProperties: Array.isArray(req.body?.assignedProperties)
          ? req.body.assignedProperties
          : undefined,
        capabilities: Array.isArray(req.body?.capabilities) ? req.body.capabilities : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      });
      res.status(201).json({ user });
    } catch (err) {
      const status =
        err instanceof UserDirectoryForbiddenError
          ? 403
          : err instanceof UserDirectoryValidationError
          ? 400
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to add user.' });
    }
  });

  app.patch('/api/users/:id', async (req, res) => {
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const user = await changeMappedUser(ctx, req.params.id, (revoked) => updateAuthorizedUser(ctx, req.params.id, {
        displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        role: req.body?.role,
        assignedProperties: Array.isArray(req.body?.assignedProperties)
          ? req.body.assignedProperties
          : undefined,
        capabilities: Array.isArray(req.body?.capabilities) ? req.body.capabilities : undefined,
        active: typeof req.body?.active === 'boolean' ? req.body.active : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      }, revoked));
      res.json({ user });
    } catch (err) {
      const status =
        err instanceof UserDirectoryForbiddenError
          ? 403
          : err instanceof UserDirectoryValidationError
          ? 400
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to update user.' });
    }
  });

  app.delete('/api/users/:id', async (req, res) => {
    const propertyId =
      typeof req.query.propertyId === 'string'
        ? req.query.propertyId
        : typeof req.body?.propertyId === 'string'
        ? req.body.propertyId
        : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const result = await changeMappedUser(ctx, req.params.id, (revoked) =>
        removeAuthorizedUser(ctx, req.params.id, revoked)
      );
      res.json(result);
    } catch (err) {
      const status =
        err instanceof UserDirectoryForbiddenError
          ? 403
          : err instanceof UserDirectoryValidationError
          ? 400
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to remove user.' });
    }
  });

  app.get('/api/users/organisation-memberships', async (req, res) => {
    const ctx = await resolveSecurityContextFromRequest(req, '', 'BSCP');
    try {
      await listCaptureMappings(ctx, captureBearerToken(req));
      res.json({ memberships: listOrganisationMemberships(ctx) });
    } catch (err) {
      const status = err instanceof UserDirectoryForbiddenError ? 403 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Access denied.' });
    }
  });

  app.get('/api/users/capture-organisations', async (req, res) => {
    const ctx = await resolveSecurityContextFromRequest(req, '', 'BSCP');
    try {
      await listCaptureMappings(ctx, captureBearerToken(req));
      res.json({ organisations: listCaptureOrganisations(ctx) });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to list Capture organisations.' });
    }
  });

  app.post('/api/users/capture-organisations', async (req, res) => {
    const ctx = await resolveSecurityContextFromRequest(req, '', 'BSCP');
    try {
      await listCaptureMappings(ctx, captureBearerToken(req));
      const organisationId = typeof req.body?.organisationId === 'string' ? req.body.organisationId.trim() : '';
      res.status(201).json({ organisation: provisionCaptureOrganisation(ctx, organisationId) });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403
        : error instanceof UserDirectoryValidationError ? 400 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to provision Capture organisation.' });
    }
  });

  app.put('/api/users/:id/organisation-memberships/:organisationId', async (req, res) => {
    const ctx = await resolveSecurityContextFromRequest(req, '', 'BSCP');
    try {
      await listCaptureMappings(ctx, captureBearerToken(req));
      if ((req.body?.membershipStatus !== 'ACTIVE' && req.body?.membershipStatus !== 'INACTIVE')
        || !Array.isArray(req.body?.propertyIds) || !Array.isArray(req.body?.captureCapabilities)
        || typeof req.body?.organisationWideCaptureAccess !== 'boolean') {
        throw new UserDirectoryValidationError('Invalid Capture organisation membership.');
      }
      const membership = await changeMappedUser(ctx, req.params.id, (revoked) =>
        upsertOrganisationMembership(ctx, req.params.id, req.params.organisationId, {
          membershipStatus: req.body.membershipStatus,
          propertyIds: req.body.propertyIds,
          captureCapabilities: req.body.captureCapabilities,
          organisationWideCaptureAccess: req.body.organisationWideCaptureAccess,
        }, revoked)
      );
      res.json({ membership });
    } catch (err) {
      const status =
        err instanceof UserDirectoryForbiddenError
          ? 403
          : err instanceof UserDirectoryValidationError
          ? 400
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to update membership.' });
    }
  });

  function captureBearerToken(req: express.Request): string {
    const header = req.headers.authorization;
    return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  }

  app.get('/api/users/firebase-mappings', async (req, res) => {
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      res.json({ mappings: await listCaptureMappings(ctx, captureBearerToken(req)) });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to list Firebase mappings.' });
    }
  });

  app.post('/api/users/:id/firebase-mapping', async (req, res) => {
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const uid = typeof req.body?.firebaseUid === 'string' ? req.body.firebaseUid.trim() : '';
      const organisationId = typeof req.body?.organisationId === 'string' ? req.body.organisationId.trim() : '';
      const mapping = await approveCaptureMapping(
        ctx, captureBearerToken(req), req.params.id, uid, organisationId, req.body?.bindingConfirmed === true
      );
      res.status(201).json({ mapping });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403
        : error instanceof UserDirectoryValidationError ? 400 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to approve Firebase mapping.' });
    }
  });

  app.delete('/api/users/:id/firebase-mapping', async (req, res) => {
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const mapping = await revokeCaptureMapping(ctx, captureBearerToken(req), req.params.id);
      res.json({ mapping });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403
        : error instanceof UserDirectoryValidationError ? 400 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to revoke Firebase mapping.' });
    }
  });

  app.post('/api/users/:id/firebase-mapping/retry', async (req, res) => {
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      await retryCaptureProjection(ctx, captureBearerToken(req), req.params.id);
      res.json({ updated: true });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403
        : error instanceof UserDirectoryValidationError ? 400 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to retry Capture projection.' });
    }
  });

  app.get('/api/users/:id/capture-projection-jobs', async (req, res) => {
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : 'BSCP';
    const ctx = await resolveSecurityContextFromRequest(req, '', propertyId);
    try {
      const jobs = await listPendingCaptureProjections(ctx, captureBearerToken(req), req.params.id);
      res.json({ jobs });
    } catch (error) {
      const status = error instanceof UserDirectoryForbiddenError ? 403 : 503;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Unable to list Capture projection jobs.' });
    }
  });

  registerCaptureAuthorizationEndpoint(app);

  // AI Assistant Chat Reference Attachments (automatically saved into Knowledge Library)
  app.post('/api/chat/attachments', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'assistant.view')) {
      res.status(403).json({
        error:
          ctx.denialReason ??
          'Access denied: assistant.view capability and property assignment are required.',
      });
      return;
    }

    try {
      const result = await registerChatAttachmentInKnowledge(ctx, {
        fileName: String(req.body?.fileName ?? ''),
        fileBase64: String(req.body?.fileBase64 ?? ''),
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        propertyScope:
          req.body?.propertyScope === 'Organisation-wide' ||
          req.body?.propertyScope === 'BSCP' ||
          req.body?.propertyScope === 'DEMO-RMS'
            ? req.body.propertyScope
            : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      });

      res.status(201).json({
        ...result,
        categories: getKnowledgeCategories(),
      });
    } catch (err) {
      const status = err instanceof KnowledgeForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to attach file in AI Assistant.',
      });
    }
  });

  // AI Assistant Full Report Generation & Export (.docx Word, .xlsx Excel, .csv, .html)
  app.post('/api/chat/reports/generate', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'assistant.view')) {
      res.status(403).json({
        error:
          ctx.denialReason ??
          'Access denied: assistant.view capability and property assignment are required.',
      });
      return;
    }

    const rawFormat = req.body?.primaryFormat;
    const primaryFormat: ReportExportFormat =
      rawFormat === 'xlsx' || rawFormat === 'csv' || rawFormat === 'html' ? rawFormat : 'docx';
    const generationMode = req.body?.mode === 'ai_full' ? 'ai_full' : 'instant';
    const titleHint = typeof req.body?.titleHint === 'string' ? req.body.titleHint : undefined;
    const userPrompt = typeof req.body?.userPrompt === 'string' ? req.body.userPrompt : '';
    const assistantText = typeof req.body?.assistantText === 'string' ? req.body.assistantText : '';
    const attachmentSourceIds = Array.isArray(req.body?.attachmentSourceIds)
      ? (req.body.attachmentSourceIds as unknown[]).filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      : [];

    try {
      const operational = getAuthorisedOperationalContext(ctx);
      let contextExcerpt = '';
      if (attachmentSourceIds.length > 0) {
        const blocks: string[] = [];
        for (const srcId of attachmentSourceIds.slice(0, 6)) {
          const src = getPermittedKnowledgeSourceById(ctx, srcId);
          if (src) {
            blocks.push(
              `[${src.citationId}] ${src.title}:\n${(src.contentText ?? src.summary).slice(0, 18000)}`
            );
          }
        }
        contextExcerpt = blocks.join('\n\n');
      }

      const spec =
        generationMode === 'ai_full'
          ? await generateAiStructuredReport({
              ctx,
              userPrompt:
                userPrompt ||
                `Produce a full executive ${primaryFormat.toUpperCase()} report based on this analysis.`,
              assistantDraftText: assistantText,
              primaryFormat,
              operational,
              contextExcerpt,
            })
          : buildStructuredReportFromMarkdown({
              ctx,
              markdownText: assistantText || userPrompt,
              titleHint,
              primaryFormat,
              operational,
            });

      res.status(201).json({ report: toGeneratedChatReportSummary(spec) });
    } catch (err) {
      const status = err instanceof ChatReportForbiddenError ? 403 : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to generate downloadable report.',
      });
    }
  });

  app.get('/api/chat/reports/:id/download', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const rawFormat = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'docx';
    const format: ReportExportFormat =
      rawFormat === 'xlsx' || rawFormat === 'csv' || rawFormat === 'html' ? rawFormat : 'docx';
    const inline = req.query.inline === '1' && format === 'html';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    try {
      const spec = loadPermittedReportSpec(ctx, req.params.id);
      const rendered = await renderReportBinary(spec, format);
      res.setHeader('Content-Type', rendered.mimeType);
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${rendered.fileName.replace(/"/g, '')}"`
      );
      res.send(rendered.bytes);
    } catch (err) {
      const status =
        err instanceof ChatReportNotFoundError
          ? 404
          : err instanceof ChatReportForbiddenError
          ? 403
          : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to download generated report.',
      });
    }
  });

  app.post('/api/chat/stream', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const mode = req.body?.mode === 'deep' ? 'deep' : 'fast';
    const selectedAgent = resolveAssistantAgent(req.body?.agentId);
    const webSearchEnabled = req.body?.webSearchEnabled !== false;
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const attachmentSourceIds = Array.isArray(req.body?.attachmentSourceIds)
      ? (req.body.attachmentSourceIds as unknown[]).filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      : [];
    const rawReportFmt = req.body?.requestedReportFormat;
    const requestedReportFormat: ReportExportFormat | null =
      rawReportFmt === 'docx' ||
      rawReportFmt === 'xlsx' ||
      rawReportFmt === 'csv' ||
      rawReportFmt === 'html'
        ? rawReportFmt
        : null;

    const messages: ChatTurnInput[] = rawMessages
      .filter(
        (m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
          typeof m === 'object' &&
          m !== null &&
          ((m as { role?: unknown }).role === 'user' ||
            (m as { role?: unknown }).role === 'assistant') &&
          typeof (m as { content?: unknown }).content === 'string'
      )
      .map((m: { role: 'user' | 'assistant'; content: string }) => ({
        role: m.role,
        content: m.content,
      }));

    if (messages.length === 0) {
      res.status(400).json({ error: 'At least one user message is required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);

    const writeEvent = (eventName: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    await streamHbaAssistantResponse({
      ctx,
      messages,
      mode,
      agentId: selectedAgent.id,
      webSearchEnabled,
      attachmentSourceIds,
      requestedReportFormat,
      abortSignal: abortController.signal,
      callbacks: {
        onProgress: (step) => {
          writeEvent('progress', { step });
        },
        onChunk: (text) => {
          writeEvent('chunk', { text });
        },
        onComplete: (meta) => {
          writeEvent('done', meta);
          if (!res.writableEnded) {
            res.end();
          }
        },
        onError: (message) => {
          writeEvent('error', { message });
          if (!res.writableEnded) {
            res.end();
          }
        },
      },
    });
  });

  app.post('/api/tts/stream', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'assistant.view')) {
      res.status(403).json({
        error:
          ctx.denialReason ??
          'Access denied: assistant.view capability and property assignment are required.',
      });
      return;
    }

    if (!text) {
      res.status(400).json({ error: 'Text content is required for speech synthesis.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeEvent = (eventName: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    await streamHbaSpeechTts({
      text,
      abortSignal: abortController.signal,
      onAudioChunk: (base64Pcm24k) => {
        writeEvent('audio', { data: base64Pcm24k });
      },
      onComplete: () => {
        writeEvent('done', { ok: true });
        if (!res.writableEnded) {
          res.end();
        }
      },
      onError: (message) => {
        writeEvent('error', { message });
        if (!res.writableEnded) {
          res.end();
        }
      },
    });
  });

  app.get('/api/maps/config', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }
    const apiKey = (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();
    res.json({ apiKey, configured: Boolean(apiKey) });
  });

  const PARK_VOCABULARY_HINT =
    'Domain terms: Bridport Seaside Caravan Park (BSCP), NewBook, Powered Site, Camp Site, Cabin, Short Stay, Long Stay, Annual, Foreshore, Boat Ramp, Camp Kitchen, Dump Point, Amenities Block, Reception, Entrance 1 to Entrance 6 (ENT 1–ENT 6), Sites 1 to 250.';

  const SUMMARY_TEMPLATE_INSTRUCTIONS: Record<string, string> = {
    quick_recap:
      'Write a crisp Quick Bullet Recap: 2-sentence overview followed by 3–6 concise, actionable bullet points covering key takeaways and site references. Use Australian English.',
    contractor_brief:
      'Format as a Contractor / Maintenance Brief with clear sections: Scope of Works, Affected Sites / Precincts, Materials or Access Notes, Quotes / Timelines, and Next Steps. Use Australian English.',
    meeting_minutes:
      'Format as Staff Meeting Minutes with: Attendees / Speakers, Key Topics Discussed, Decisions Agreed, and Action Items (owner + due date). Use Australian English.',
    site_inspection:
      'Format as a Site Inspection Report with: Location / Site Codes, Observed Condition / Issues, Safety or Compliance Flags, and Recommended Remediation. Use Australian English.',
    followup_draft:
      'Draft a clear, polite Follow-Up Email or SMS message ready to send to the guest, contractor, or team member referenced in this note. Include a concise Subject line and bulleted key points/dates. Use Australian English.',
  };

  function parseDiarizedTranscript(rawText: string): {
    transcript: string;
    speakerSegments: Array<{ id: string; speaker: string; timestamp: string; text: string }>;
  } {
    const cleaned = rawText.trim();
    if (!cleaned) return { transcript: '', speakerSegments: [] };

    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const segments: Array<{ id: string; speaker: string; timestamp: string; text: string }> = [];
    const tsSpeakerRe = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–—]?\s*([A-Za-z][A-Za-z0-9\s/().'-]{0,36}):\s*(.+)$/;
    const speakerOnlyRe = /^(Speaker\s*\d+|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?):\s*(.+)$/;

    for (const line of lines) {
      const m1 = line.match(tsSpeakerRe);
      if (m1) {
        segments.push({
          id: `seg-${segments.length + 1}`,
          timestamp: m1[1].trim().slice(0, 12),
          speaker: m1[2].trim().slice(0, 48),
          text: m1[3].trim().slice(0, 1200),
        });
        continue;
      }
      const m2 = line.match(speakerOnlyRe);
      if (m2) {
        segments.push({
          id: `seg-${segments.length + 1}`,
          timestamp: '00:00',
          speaker: m2[1].trim().slice(0, 48),
          text: m2[2].trim().slice(0, 1200),
        });
        continue;
      }
      if (segments.length > 0) {
        const last = segments[segments.length - 1];
        last.text = `${last.text} ${line}`.slice(0, 1200);
      } else {
        segments.push({
          id: `seg-${segments.length + 1}`,
          timestamp: '00:00',
          speaker: 'Speaker 1',
          text: line.slice(0, 1200),
        });
      }
    }

    const bounded = segments.slice(0, 80);
    const formattedTranscript = bounded
      .map((s) => `[${s.timestamp}] ${s.speaker}: ${s.text}`)
      .join('\n');

    return {
      transcript: formattedTranscript || cleaned,
      speakerSegments: bounded,
    };
  }

  app.post('/api/notes/transcribe', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const rawAudio = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
    const promptHint =
      typeof req.body?.promptHint === 'string' ? req.body.promptHint.trim().slice(0, 300) : '';
    const enableDiarization = req.body?.diarize !== false;

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    if (!rawAudio) {
      res.status(400).json({ error: 'Audio recording data is required.' });
      return;
    }

    const audioAi = getGeminiLiveClient();
    if (!audioAi) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    const baseMime = rawMime.split(';')[0].trim().toLowerCase();
    const allowedAudioMimes = new Set([
      'audio/webm',
      'audio/mp4',
      'audio/m4a',
      'audio/mpeg',
      'audio/mp3',
      'audio/ogg',
      'audio/wav',
      'audio/x-wav',
      'audio/aac',
      'audio/flac',
    ]);
    const safeMime = allowedAudioMimes.has(baseMime) ? baseMime : 'audio/webm';
    const cleanBase64 = rawAudio.includes(',') ? rawAudio.slice(rawAudio.indexOf(',') + 1) : rawAudio;

    if (cleanBase64.length > 22_000_000) {
      res.status(413).json({ error: 'Audio recording is too large (max ~15 MB per clip).' });
      return;
    }

    try {
      const instructionParts = [
        'Transcribe this hospitality and caravan park operations audio recording accurately in Australian English.',
        PARK_VOCABULARY_HINT,
      ];
      if (promptHint) {
        instructionParts.push(`Context hint: ${promptHint}.`);
      }
      if (enableDiarization) {
        instructionParts.push(
          'Separate speakers line-by-line using the exact format `[MM:SS] Speaker 1: <spoken text>` (use Speaker 1, Speaker 2, etc., or a speaker name if explicitly stated in the audio). Include accurate timestamps from the start of the clip. Return only the dialogue lines without commentary or markdown fences.'
        );
      } else {
        instructionParts.push('Return only the verbatim transcript without commentary.');
      }

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: cleanBase64,
            mime_type: safeMime,
          },
          {
            type: 'text',
            text: instructionParts.join(' '),
          },
        ],
      });

      const rawText = (interaction.output_text ?? '').trim();
      const parsed = enableDiarization
        ? parseDiarizedTranscript(rawText)
        : { transcript: rawText, speakerSegments: [] };

      res.json({
        transcript: parsed.transcript,
        speakerSegments: parsed.speakerSegments,
        model: 'gemini-3.5-transcribe',
      });
    } catch (err) {
      console.error('Audio transcription error:', err);
      const errMessage = err instanceof Error ? err.message : String(err);
      const sanitized = errMessage.replace(/AIza[0-9A-Za-z-_]{35}/g, '[REDACTED_API_KEY]');
      res.status(500).json({
        error: sanitized,
      });
    }
  });

  app.post('/api/notes/analyze', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    const textContent =
      typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 80000) : '';
    const transcript =
      typeof req.body?.transcript === 'string' ? req.body.transcript.trim().slice(0, 80000) : '';
    const rawDrawing =
      typeof req.body?.drawingImageBase64 === 'string' ? req.body.drawingImageBase64.trim() : '';
    const rawTemplate = typeof req.body?.template === 'string' ? req.body.template.trim() : 'quick_recap';
    const template = SUMMARY_TEMPLATE_INSTRUCTIONS[rawTemplate] ? rawTemplate : 'quick_recap';
    const todayIso =
      typeof req.body?.todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.todayIso.trim())
        ? req.body.todayIso.trim()
        : new Date().toISOString().slice(0, 10);

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    if (!textContent && !transcript && !rawDrawing) {
      res.status(400).json({ error: 'Provide typed notes, a transcript, or a handwritten sketch first.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    try {
      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (rawDrawing) {
        const mimeMatch = rawDrawing.match(/^data:(image\/(?:png|jpeg|webp));base64,/i);
        const imgMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/png';
        const imgData = rawDrawing.includes(',')
          ? rawDrawing.slice(rawDrawing.indexOf(',') + 1)
          : rawDrawing;
        if (imgData.length > 0 && imgData.length <= 6_000_000) {
          parts.push({
            inlineData: {
              mimeType: imgMime,
              data: imgData,
            },
          });
        }
      }

      const promptLines = [
        'You are an operational memory and note assistant for Bridport Seaside Caravan Park (Australian English).',
        `Today's date is ${todayIso}. Resolve relative dates like "tomorrow", "Thursday", "next Monday", or "this Friday" into concrete YYYY-MM-DD due dates based on ${todayIso}. If no date is mentioned, set dueDate to empty string "".`,
        `Summary formatting instruction (${template}): ${SUMMARY_TEMPLATE_INSTRUCTIONS[template]}`,
        'Extract:',
        '1. suggestedTitle: concise, clear 3–8 word title for this note.',
        '2. summary: structured summary following the template instruction above.',
        '3. detectedCategory: best fit from ["General", "Park Works", "Guest / Ops", "Meeting", "Inspection"].',
        '4. detectedSiteRef: primary site, cabin, or precinct code if mentioned (e.g. "Site 24", "Cabin 2", "ENT 4", "Camp Kitchen"), otherwise "".',
        '5. memories: keyDecisions (decisions/agreements made), peopleMentioned (names/roles/contractors), sitesMentioned (site numbers/cabins/areas), highlights (important facts, quotes, measurements, or numbers worth remembering).',
        '6. reminders: concrete follow-up tasks, commitments, calls, inspections, or checks mentioned. Never invent reminders that are not supported by the note.',
      ];
      if (title) promptLines.push(`Current Note Title: ${title}`);
      if (textContent) promptLines.push(`Typed Notes:\n${textContent}`);
      if (transcript) promptLines.push(`Voice Transcript:\n${transcript}`);

      parts.push({ text: promptLines.join('\n\n') });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: { type: Type.STRING },
              summary: { type: Type.STRING },
              detectedCategory: { type: Type.STRING },
              detectedSiteRef: { type: Type.STRING },
              memories: {
                type: Type.OBJECT,
                properties: {
                  keyDecisions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  peopleMentioned: { type: Type.ARRAY, items: { type: Type.STRING } },
                  sitesMentioned: { type: Type.ARRAY, items: { type: Type.STRING } },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['keyDecisions', 'peopleMentioned', 'sitesMentioned', 'highlights'],
              },
              reminders: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    dueDate: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    siteRef: { type: Type.STRING },
                    assignee: { type: Type.STRING },
                  },
                  required: ['text', 'dueDate', 'priority', 'siteRef', 'assignee'],
                },
              },
            },
            required: [
              'suggestedTitle',
              'summary',
              'detectedCategory',
              'detectedSiteRef',
              'memories',
              'reminders',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        suggestedTitle?: string;
        summary?: string;
        detectedCategory?: string;
        detectedSiteRef?: string;
        memories?: {
          keyDecisions?: string[];
          peopleMentioned?: string[];
          sitesMentioned?: string[];
          highlights?: string[];
        };
        reminders?: Array<{
          text?: string;
          dueDate?: string;
          priority?: string;
          siteRef?: string;
          assignee?: string;
        }>;
      };

      const validCategories = new Set([
        'General',
        'Park Works',
        'Guest / Ops',
        'Meeting',
        'Inspection',
      ]);
      const validPriorities = new Set(['Low', 'Medium', 'High', 'Urgent']);

      const cleanList = (arr: unknown, maxItems = 15, maxLen = 220): string[] =>
        Array.isArray(arr)
          ? arr
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              .map((item) => item.trim().slice(0, maxLen))
              .slice(0, maxItems)
          : [];

      const safeReminders = Array.isArray(parsed.reminders)
        ? parsed.reminders
            .filter((r) => typeof r?.text === 'string' && r.text.trim().length > 0)
            .slice(0, 15)
            .map((r, idx) => {
              const due =
                typeof r.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate.trim())
                  ? r.dueDate.trim()
                  : '';
              const prio =
                typeof r.priority === 'string' && validPriorities.has(r.priority.trim())
                  ? r.priority.trim()
                  : 'Medium';
              return {
                id: `rem-${Date.now()}-${idx + 1}`,
                text: String(r.text).trim().slice(0, 260),
                dueDate: due,
                priority: prio,
                siteRef: typeof r.siteRef === 'string' ? r.siteRef.trim().slice(0, 60) : '',
                assignee: typeof r.assignee === 'string' ? r.assignee.trim().slice(0, 80) : '',
                completed: false,
                snoozedUntil: '',
                pushedToMapNoteId: '',
              };
            })
        : [];

      res.json({
        suggestedTitle:
          typeof parsed.suggestedTitle === 'string'
            ? parsed.suggestedTitle.trim().slice(0, 140)
            : '',
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 20000) : '',
        detectedCategory:
          typeof parsed.detectedCategory === 'string' && validCategories.has(parsed.detectedCategory)
            ? parsed.detectedCategory
            : 'General',
        detectedSiteRef:
          typeof parsed.detectedSiteRef === 'string'
            ? parsed.detectedSiteRef.trim().slice(0, 80)
            : '',
        memories: {
          keyDecisions: cleanList(parsed.memories?.keyDecisions),
          peopleMentioned: cleanList(parsed.memories?.peopleMentioned, 15, 100),
          sitesMentioned: cleanList(parsed.memories?.sitesMentioned, 15, 60),
          highlights: cleanList(parsed.memories?.highlights),
        },
        reminders: safeReminders,
        template,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      console.error('Notes AI analysis error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to analyze note with AI.',
      });
    }
  });

  app.post('/api/notes/summarize', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const requestedMode = typeof req.body?.mode === 'string' ? req.body.mode : 'summary';
    const allowedModes = new Set([
      'summary',
      'actions',
      'cleanup',
      'handwriting',
      'quick_recap',
      'contractor_brief',
      'meeting_minutes',
      'site_inspection',
      'followup_draft',
    ]);
    const mode = allowedModes.has(requestedMode) ? requestedMode : 'summary';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    const textContent =
      typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 80000) : '';
    const transcript =
      typeof req.body?.transcript === 'string' ? req.body.transcript.trim().slice(0, 80000) : '';
    const rawDrawing =
      typeof req.body?.drawingImageBase64 === 'string' ? req.body.drawingImageBase64.trim() : '';

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    if (!textContent && !transcript && !rawDrawing) {
      res.status(400).json({ error: 'Provide typed notes, a transcript, or a handwritten sketch first.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    try {
      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (rawDrawing) {
        const mimeMatch = rawDrawing.match(/^data:(image\/(?:png|jpeg|webp));base64,/i);
        const imgMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/png';
        const imgData = rawDrawing.includes(',')
          ? rawDrawing.slice(rawDrawing.indexOf(',') + 1)
          : rawDrawing;
        if (imgData.length > 0 && imgData.length <= 6_000_000) {
          parts.push({
            inlineData: {
              mimeType: imgMime,
              data: imgData,
            },
          });
        }
      }

      const modeInstructions: Record<string, string> = {
        ...SUMMARY_TEMPLATE_INSTRUCTIONS,
        handwriting:
          'Read and transcribe all handwritten text, numbers, site codes, checklists, and diagram labels from the attached digital-pen sketch cleanly into structured plain text/markdown. If there is a simple sketch or diagram, briefly note what it shows in brackets. Return only the converted text.',
        actions:
          'Extract a crisp, prioritized Action Items checklist (using `- [ ]` checkboxes) from the provided field notes, voice transcript, and/or handwritten sketch. Include site numbers, owners, and target dates if mentioned. Use Australian English.',
        cleanup:
          'Organize and polish the provided field notes and/or voice transcript into a clean, well-structured operational note with clear headings and bullet points while preserving every factual detail, site number, date, and name. Use Australian English.',
        summary:
          'Write a concise executive summary of the provided field notes, voice transcript, and/or handwritten sketch. Structure it with: 1) Key Summary (2–4 sentences), 2) Key Points & Site References (bullets), and 3) Follow-up Actions (if any). Use Australian English.',
      };

      const contextBlocks: string[] = [modeInstructions[mode]];
      if (title) contextBlocks.push(`Note Title: ${title}`);
      if (textContent) contextBlocks.push(`Typed Notes:\n${textContent}`);
      if (transcript) contextBlocks.push(`Voice Recording Transcript:\n${transcript}`);

      parts.push({ text: contextBlocks.join('\n\n') });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts }],
      });

      const result = (response.text ?? '').trim();
      res.json({
        result,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      console.error('Notes AI processing error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to process note with AI.',
      });
    }
  });

  app.post('/api/notes/ask', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 600) : '';
    const rawNotes = Array.isArray(req.body?.notesContext) ? req.body.notesContext : [];

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    if (!question) {
      res.status(400).json({ error: 'Enter a question to search across your notes.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    const boundedNotes = rawNotes
      .slice(0, 45)
      .map((item: Record<string, unknown>) => ({
        id: typeof item?.id === 'string' ? item.id.slice(0, 80) : '',
        title: typeof item?.title === 'string' ? item.title.slice(0, 160) : '',
        category: typeof item?.category === 'string' ? item.category.slice(0, 40) : '',
        siteRef: typeof item?.siteRef === 'string' ? item.siteRef.slice(0, 80) : '',
        updatedAt: typeof item?.updatedAt === 'string' ? item.updatedAt.slice(0, 32) : '',
        summary: typeof item?.summary === 'string' ? item.summary.slice(0, 1200) : '',
        textExcerpt: typeof item?.textExcerpt === 'string' ? item.textExcerpt.slice(0, 1500) : '',
        transcriptExcerpt:
          typeof item?.transcriptExcerpt === 'string' ? item.transcriptExcerpt.slice(0, 1500) : '',
        memoriesText: typeof item?.memoriesText === 'string' ? item.memoriesText.slice(0, 800) : '',
        remindersText: typeof item?.remindersText === 'string' ? item.remindersText.slice(0, 600) : '',
      }))
      .filter((n: { id: string }) => Boolean(n.id));

    if (boundedNotes.length === 0) {
      res.json({
        answer: 'There are no saved notes yet for this property to search.',
        citedNoteIds: [],
        followUpSuggestions: [],
        model: 'gemini-4-hydrogen',
      });
      return;
    }

    const validNoteIds = new Set(boundedNotes.map((n: { id: string }) => n.id));

    try {
      const prompt = [
        'You are the "Ask My Notes" memory assistant for Bridport Seaside Caravan Park. Answer the user question strictly using the saved notes provided below.',
        'If the notes do not contain the answer, clearly state that it was not found in the saved notes. Do not fabricate quotes, dates, or commitments.',
        'Include specific dates, speaker names, site codes, and numbers where present, and list the exact note IDs you used in citedNoteIds.',
        'Provide 2–3 helpful short follow-up questions the user could ask next.',
        `User Question: ${question}`,
        `Saved Notes Index (JSON):\n${JSON.stringify(boundedNotes)}`,
      ].join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              citedNoteIds: { type: Type.ARRAY, items: { type: Type.STRING } },
              followUpSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['answer', 'citedNoteIds', 'followUpSuggestions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        answer?: string;
        citedNoteIds?: string[];
        followUpSuggestions?: string[];
      };

      const citedNoteIds = Array.isArray(parsed.citedNoteIds)
        ? Array.from(
            new Set(
              parsed.citedNoteIds.filter(
                (id): id is string => typeof id === 'string' && validNoteIds.has(id)
              )
            )
          ).slice(0, 10)
        : [];

      const followUpSuggestions = Array.isArray(parsed.followUpSuggestions)
        ? parsed.followUpSuggestions
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 120))
            .slice(0, 3)
        : [];

      res.json({
        answer:
          typeof parsed.answer === 'string' && parsed.answer.trim()
            ? parsed.answer.trim()
            : 'No matching detail was found in your saved notes.',
        citedNoteIds,
        followUpSuggestions,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      console.error('Ask My Notes error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to search your notes with AI.',
      });
    }
  });

  app.post('/api/notes/digest', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const rangeLabel =
      typeof req.body?.rangeLabel === 'string' ? req.body.rangeLabel.trim().slice(0, 60) : 'Today';
    const rawNotes = Array.isArray(req.body?.notesContext) ? req.body.notesContext : [];

    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    const boundedNotes = rawNotes
      .slice(0, 35)
      .map((item: Record<string, unknown>) => ({
        id: typeof item?.id === 'string' ? item.id.slice(0, 80) : '',
        title: typeof item?.title === 'string' ? item.title.slice(0, 160) : '',
        category: typeof item?.category === 'string' ? item.category.slice(0, 40) : '',
        siteRef: typeof item?.siteRef === 'string' ? item.siteRef.slice(0, 80) : '',
        updatedAt: typeof item?.updatedAt === 'string' ? item.updatedAt.slice(0, 32) : '',
        summary: typeof item?.summary === 'string' ? item.summary.slice(0, 1200) : '',
        textExcerpt: typeof item?.textExcerpt === 'string' ? item.textExcerpt.slice(0, 1200) : '',
        memoriesText: typeof item?.memoriesText === 'string' ? item.memoriesText.slice(0, 600) : '',
        remindersText: typeof item?.remindersText === 'string' ? item.remindersText.slice(0, 600) : '',
      }))
      .filter((n: { id: string }) => Boolean(n.id));

    if (boundedNotes.length === 0) {
      res.status(400).json({ error: `No notes found for "${rangeLabel}" to digest.` });
      return;
    }

    try {
      const prompt = [
        `Create a concise operational handover Digest for Bridport Seaside Caravan Park covering "${rangeLabel}" in Australian English.`,
        'Roll up everything captured across the provided notes into: a clear headline, a 2–4 sentence executiveBrief, topDecisions, openFollowUps (with due dates or owners if present), activeSites (sites/cabins/precincts discussed), and patterns (recurring themes or watch-items).',
        `Notes (${boundedNotes.length}):\n${JSON.stringify(boundedNotes)}`,
      ].join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              executiveBrief: { type: Type.STRING },
              topDecisions: { type: Type.ARRAY, items: { type: Type.STRING } },
              openFollowUps: { type: Type.ARRAY, items: { type: Type.STRING } },
              activeSites: { type: Type.ARRAY, items: { type: Type.STRING } },
              patterns: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'headline',
              'executiveBrief',
              'topDecisions',
              'openFollowUps',
              'activeSites',
              'patterns',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        headline?: string;
        executiveBrief?: string;
        topDecisions?: string[];
        openFollowUps?: string[];
        activeSites?: string[];
        patterns?: string[];
      };

      const cleanArr = (arr: unknown): string[] =>
        Array.isArray(arr)
          ? arr
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.trim().slice(0, 240))
              .slice(0, 12)
          : [];

      res.json({
        headline:
          typeof parsed.headline === 'string' && parsed.headline.trim()
            ? parsed.headline.trim().slice(0, 140)
            : `${rangeLabel} Operational Digest`,
        executiveBrief:
          typeof parsed.executiveBrief === 'string' ? parsed.executiveBrief.trim().slice(0, 2000) : '',
        topDecisions: cleanArr(parsed.topDecisions),
        openFollowUps: cleanArr(parsed.openFollowUps),
        activeSites: cleanArr(parsed.activeSites),
        patterns: cleanArr(parsed.patterns),
        noteCount: boundedNotes.length,
        rangeLabel,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      console.error('Notes Digest error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate operational digest.',
      });
    }
  });

  // =========================================================================
  // PARK PLANNING MAP — AI WORKS PLANNER & STATIC SATELLITE MAP PROXY
  // =========================================================================
  app.post('/api/planning-map/ai-plan', async (req, res) => {
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const propertyId = typeof req.body?.propertyId === 'string' ? req.body.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted) {
      res.status(403).json({ error: ctx.denialReason ?? 'Access denied.' });
      return;
    }
    if (!hasCapability(ctx, 'today.view')) {
      res.status(403).json({ error: 'Permission denied: today.view capability is required.' });
      return;
    }

    const promptText =
      typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 2500) : '';
    if (!promptText) {
      res.status(400).json({ error: 'Please describe the job, work plan, or map question.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI service is not configured on the server.' });
      return;
    }

    const todayIso =
      typeof req.body?.todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.todayIso)
        ? req.body.todayIso
        : new Date().toISOString().slice(0, 10);
    const propertyName =
      typeof req.body?.propertyName === 'string' && req.body.propertyName.trim()
        ? req.body.propertyName.trim().slice(0, 120)
        : ctx.property?.name ?? 'Bridport Seaside Caravan Park';

    const selectedFeature =
      req.body?.selectedFeature && typeof req.body.selectedFeature === 'object'
        ? {
            id: String(req.body.selectedFeature.id ?? '').slice(0, 80),
            code: String(req.body.selectedFeature.code ?? '').slice(0, 32),
            label: String(req.body.selectedFeature.label ?? '').slice(0, 120),
            categoryOrType: String(req.body.selectedFeature.categoryOrType ?? '').slice(0, 60),
            precinct: String(req.body.selectedFeature.precinct ?? '').slice(0, 120),
            lat: Number(req.body.selectedFeature.lat),
            lng: Number(req.body.selectedFeature.lng),
            status: String(req.body.selectedFeature.status ?? '').slice(0, 32),
            occupancySummary: String(req.body.selectedFeature.occupancySummary ?? '').slice(0, 120),
          }
        : null;

    const history = Array.isArray(req.body?.conversationHistory)
      ? req.body.conversationHistory
          .slice(-6)
          .map((m: Record<string, unknown>) => ({
            role: m?.role === 'assistant' ? 'assistant' : 'user',
            text: typeof m?.text === 'string' ? m.text.trim().slice(0, 800) : '',
          }))
          .filter((m: { text: string }) => m.text.length > 0)
      : [];

    const existingWorks = Array.isArray(req.body?.existingWorks)
      ? req.body.existingWorks.slice(0, 45).map((f: Record<string, unknown>) => ({
          id: String(f?.id ?? '').slice(0, 80),
          code: String(f?.code ?? '').slice(0, 24),
          label: String(f?.label ?? '').slice(0, 120),
          type: String(f?.featureType ?? '').slice(0, 40),
          geometry: String(f?.geometryType ?? 'point').slice(0, 12),
          status: String(f?.status ?? '').slice(0, 24),
          priority: String(f?.priority ?? '').slice(0, 16),
          startDate: String(f?.startDate ?? '').slice(0, 10),
          endDate: String(f?.endDate ?? '').slice(0, 10),
          precinct: String(f?.precinct ?? '').slice(0, 80),
          notes: String(f?.notes ?? '').slice(0, 200),
        }))
      : [];

    const existingNotes = Array.isArray(req.body?.existingNotes)
      ? req.body.existingNotes.slice(0, 40).map((n: Record<string, unknown>) => ({
          featureCode: String(n?.featureCode ?? '').slice(0, 24),
          featureLabel: String(n?.featureLabel ?? '').slice(0, 100),
          title: String(n?.title ?? '').slice(0, 120),
          workType: String(n?.workType ?? '').slice(0, 40),
          status: String(n?.status ?? '').slice(0, 24),
          priority: String(n?.priority ?? '').slice(0, 16),
          targetDate: String(n?.targetDate ?? '').slice(0, 10),
          body: String(n?.body ?? '').slice(0, 200),
        }))
      : [];

    const parkSitesCatalog = Array.isArray(req.body?.parkSites)
      ? req.body.parkSites.slice(0, 260).map((s: Record<string, unknown>) => ({
          id: String(s?.id ?? '').slice(0, 40),
          code: String(s?.code ?? '').slice(0, 20),
          label: String(s?.label ?? '').slice(0, 80),
          cat: String(s?.category ?? '').slice(0, 24),
          precinct: String(s?.precinct ?? '').slice(0, 60),
          lat: Number(Number(s?.lat ?? 0).toFixed(6)),
          lng: Number(Number(s?.lng ?? 0).toFixed(6)),
          occ: typeof s?.occ === 'string' && s.occ ? s.occ.slice(0, 32) : undefined,
        }))
      : [];

    const plumbingSummary =
      typeof req.body?.plumbingSummary === 'string'
        ? req.body.plumbingSummary.trim().slice(0, 4500)
        : '';

    try {
      const systemInstruction = [
        `You are the Park Planning & Works AI Engineer for ${propertyName} (Tasmania, Australia). Today is ${todayIso} (Australia/Hobart).`,
        'Use concise Australian English. Help park managers add mapped jobs/works (points, utility/trench lines, or works area polygons), attach maintenance/planning notes to existing park sites/facilities, and produce structured work plans ready to print or export to PDF.',
        'GROUNDING RULES:',
        '1. ALWAYS use exact real coordinates (lat, lng) and exact feature IDs/codes from the provided parkSites catalog or selectedFeature. NEVER invent random coordinates outside the park.',
        '2. For a "line" feature (e.g. trench, conduit, water pipe, fence, access path between sites), provide 2 to 8 ordered vertices in polygon using exact coordinates of the start, intermediate, and end sites/entrances.',
        '3. For an "area" feature (e.g. works zone, turf renovation, tree felling exclusion zone around multiple sites), provide 3 to 8 polygon vertices forming a sensible perimeter around the referenced sites (you may offset slightly by ±0.00006° around a single site to form a realistic work zone rectangle if only one site is named).',
        '4. For a "point" feature (new standalone job marker/hazard/upgrade pin), use the exact coordinate of the referenced site/facility or selectedFeature.',
        '5. If the user asks to log a job/issue/note ON an existing site or facility (e.g. "Site 149 power head faulty", "Camp Kitchen fridge leak"), propose a "create_note" action attached to that existing featureId (and optionally also a "create_feature" if they want a dedicated works marker/zone/line on the map).',
        '6. Check the "occ" (live occupancy) tag on referenced sites! If a site is Occupied, Arriving, or Turnover today, explicitly warn the manager in the reply and rationale and suggest scheduling around checkout or flagging guest impact.',
        '7. Allowed featureType values: "Works Zone", "Infrastructure", "Utility / Service", "Hazard / Tree", "Upgrade Plan", "Signage / Access", "Custom Marker".',
        '8. Allowed feature status values: "Planned", "In Progress", "On Hold", "Completed". Allowed note status values: "Open", "Planned", "In Progress", "On Hold", "Completed".',
        '9. Allowed priority values: "Low", "Medium", "High", "Urgent".',
        '10. Allowed workType values for notes: "Maintenance", "Civil / Earthworks", "Electrical / Power", "Plumbing / Water", "Landscaping / Trees", "Planning / Upgrade", "Inspection", "General Note".',
        '11. Keep dates in YYYY-MM-DD format (or empty string "" if unscheduled). Keep short job codes concise (e.g. "WRK-14", "ELC-04", "TRN-02", "HAZ-09").',
        '12. When plumbing, water shutoffs, or excavation/trenching are mentioned, cross-check the Collated Plumbing Mains & Stop Valves reference and cite the exact SV / GV / FC valves required to isolate water safely.',
      ].join('\n');

      const userPayload = [
        selectedFeature ? `Currently Selected Map Feature:\n${JSON.stringify(selectedFeature)}` : 'Currently Selected Map Feature: None',
        `Existing Custom Works Features (${existingWorks.length}):\n${JSON.stringify(existingWorks)}`,
        `Existing Park Works Notes (${existingNotes.length}):\n${JSON.stringify(existingNotes)}`,
        plumbingSummary ? `Collated Park Plumbing Mains & Stop Valves:\n${plumbingSummary}` : '',
        `Park Sites, Entrances & Facilities Catalog (${parkSitesCatalog.length} items, occ shows live stay status):\n${JSON.stringify(parkSitesCatalog)}`,
        history.length > 0 ? `Recent Conversation:\n${JSON.stringify(history)}` : '',
        `Manager Request:\n${promptText}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userPayload,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Helpful, concise operational response to the manager explaining the plan, jobs, and any occupancy/safety notes.',
              },
              planTitle: {
                type: Type.STRING,
                description: 'Optional crisp title if a multi-step work plan or contractor brief was requested, otherwise empty string.',
              },
              planSummary: {
                type: Type.STRING,
                description: 'Optional printable work plan / contractor brief notes (phased sequence, WHS/guest impact, materials/prep) ready to drop onto the PDF map export, otherwise empty string.',
              },
              proposedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    actionType: {
                      type: Type.STRING,
                      description: 'One of: create_feature, create_note, focus_feature',
                    },
                    rationale: {
                      type: Type.STRING,
                      description: 'Short 1-sentence reason or occupancy/safety note for this action.',
                    },
                    occupancyWarning: {
                      type: Type.STRING,
                      description: 'Warning if the target site has live guests today, otherwise empty string.',
                    },
                    // create_feature fields
                    code: { type: Type.STRING },
                    label: { type: Type.STRING },
                    featureType: { type: Type.STRING },
                    geometryType: { type: Type.STRING },
                    status: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    startDate: { type: Type.STRING },
                    endDate: { type: Type.STRING },
                    lat: { type: Type.NUMBER },
                    lng: { type: Type.NUMBER },
                    precinct: { type: Type.STRING },
                    notes: { type: Type.STRING },
                    polygon: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          lat: { type: Type.NUMBER },
                          lng: { type: Type.NUMBER },
                        },
                        required: ['lat', 'lng'],
                      },
                    },
                    // create_note / focus_feature fields
                    featureId: { type: Type.STRING },
                    featureCode: { type: Type.STRING },
                    featureLabel: { type: Type.STRING },
                    noteTitle: { type: Type.STRING },
                    noteBody: { type: Type.STRING },
                    workType: { type: Type.STRING },
                    noteStatus: { type: Type.STRING },
                    targetDate: { type: Type.STRING },
                  },
                  required: ['actionType', 'rationale'],
                },
              },
            },
            required: ['reply', 'planTitle', 'planSummary', 'proposedActions'],
          },
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim()) as {
        reply?: string;
        planTitle?: string;
        planSummary?: string;
        proposedActions?: Array<Record<string, unknown>>;
      };

      const validFeatureTypes = new Set([
        'Works Zone',
        'Infrastructure',
        'Utility / Service',
        'Hazard / Tree',
        'Upgrade Plan',
        'Signage / Access',
        'Custom Marker',
      ]);
      const validFeatureStatuses = new Set(['Planned', 'In Progress', 'On Hold', 'Completed']);
      const validNoteStatuses = new Set(['Open', 'Planned', 'In Progress', 'On Hold', 'Completed']);
      const validPriorities = new Set(['Low', 'Medium', 'High', 'Urgent']);
      const validWorkTypes = new Set([
        'Maintenance',
        'Civil / Earthworks',
        'Electrical / Power',
        'Plumbing / Water',
        'Landscaping / Trees',
        'Planning / Upgrade',
        'Inspection',
        'General Note',
      ]);
      const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;

      const cleanActions = (Array.isArray(raw.proposedActions) ? raw.proposedActions : [])
        .slice(0, 12)
        .map((a, idx) => {
          const actionType =
            a.actionType === 'create_feature' ||
            a.actionType === 'create_note' ||
            a.actionType === 'focus_feature'
              ? a.actionType
              : null;
          if (!actionType) return null;

          const geom =
            a.geometryType === 'area' || a.geometryType === 'line' || a.geometryType === 'point'
              ? a.geometryType
              : 'point';

          const rawPoly = Array.isArray(a.polygon)
            ? a.polygon
                .slice(0, 30)
                .map((pt: unknown) => {
                  const p = pt as { lat?: unknown; lng?: unknown };
                  const lat = Number(p?.lat);
                  const lng = Number(p?.lng);
                  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
                    ? { lat, lng }
                    : null;
                })
                .filter((p): p is { lat: number; lng: number } => Boolean(p))
            : [];

          let lat = Number(a.lat);
          let lng = Number(a.lng);
          if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && rawPoly.length > 0) {
            lat = rawPoly.reduce((sum, pt) => sum + pt.lat, 0) / rawPoly.length;
            lng = rawPoly.reduce((sum, pt) => sum + pt.lng, 0) / rawPoly.length;
          }

          return {
            id: `ai_act_${Date.now()}_${idx}`,
            actionType,
            rationale: typeof a.rationale === 'string' ? a.rationale.trim().slice(0, 300) : '',
            occupancyWarning:
              typeof a.occupancyWarning === 'string' ? a.occupancyWarning.trim().slice(0, 240) : '',
            code: typeof a.code === 'string' ? a.code.trim().slice(0, 24) : '',
            label: typeof a.label === 'string' ? a.label.trim().slice(0, 140) : '',
            featureType:
              typeof a.featureType === 'string' && validFeatureTypes.has(a.featureType)
                ? a.featureType
                : 'Works Zone',
            geometryType: geom,
            status:
              typeof a.status === 'string' && validFeatureStatuses.has(a.status)
                ? a.status
                : 'Planned',
            priority:
              typeof a.priority === 'string' && validPriorities.has(a.priority)
                ? a.priority
                : 'Medium',
            startDate:
              typeof a.startDate === 'string' && isoDateRe.test(a.startDate.trim())
                ? a.startDate.trim()
                : '',
            endDate:
              typeof a.endDate === 'string' && isoDateRe.test(a.endDate.trim())
                ? a.endDate.trim()
                : '',
            lat: Number.isFinite(lat) ? lat : undefined,
            lng: Number.isFinite(lng) ? lng : undefined,
            precinct: typeof a.precinct === 'string' ? a.precinct.trim().slice(0, 120) : '',
            notes: typeof a.notes === 'string' ? a.notes.trim().slice(0, 3000) : '',
            polygon: rawPoly,
            featureId: typeof a.featureId === 'string' ? a.featureId.trim().slice(0, 80) : '',
            featureCode: typeof a.featureCode === 'string' ? a.featureCode.trim().slice(0, 32) : '',
            featureLabel: typeof a.featureLabel === 'string' ? a.featureLabel.trim().slice(0, 140) : '',
            noteTitle: typeof a.noteTitle === 'string' ? a.noteTitle.trim().slice(0, 160) : '',
            noteBody: typeof a.noteBody === 'string' ? a.noteBody.trim().slice(0, 4000) : '',
            workType:
              typeof a.workType === 'string' && validWorkTypes.has(a.workType)
                ? a.workType
                : 'Maintenance',
            noteStatus:
              typeof a.noteStatus === 'string' && validNoteStatuses.has(a.noteStatus)
                ? a.noteStatus
                : 'Open',
            targetDate:
              typeof a.targetDate === 'string' && isoDateRe.test(a.targetDate.trim())
                ? a.targetDate.trim()
                : '',
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      res.json({
        reply:
          typeof raw.reply === 'string' && raw.reply.trim()
            ? raw.reply.trim().slice(0, 3000)
            : 'Here are the suggested map jobs and planning actions.',
        planTitle: typeof raw.planTitle === 'string' ? raw.planTitle.trim().slice(0, 160) : '',
        planSummary: typeof raw.planSummary === 'string' ? raw.planSummary.trim().slice(0, 5000) : '',
        proposedActions: cleanActions,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      console.error('Planning Map AI error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate planning map response.',
      });
    }
  });

  // Same-origin proxy for Google Static Satellite Map image (for crisp satellite PDF/Print canvas export)
  app.get('/api/planning-map/static-map', async (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : '';
    const ctx = await resolveSecurityContextFromRequest(req, userId, propertyId);
    if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'today.view')) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const mapsKey = (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();
    if (!mapsKey) {
      res.status(503).json({ error: 'Google Maps API key is not configured.' });
      return;
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.max(14, Math.min(20, Math.round(Number(req.query.zoom) || 17)));
    const width = Math.max(320, Math.min(640, Math.round(Number(req.query.width) || 640)));
    const height = Math.max(240, Math.min(640, Math.round(Number(req.query.height) || 400)));
    const maptype =
      req.query.maptype === 'hybrid' || req.query.maptype === 'roadmap' || req.query.maptype === 'terrain'
        ? req.query.maptype
        : 'satellite';

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    try {
      const staticUrl = new URL('https://maps.googleapis.com/maps/api/staticmap');
      staticUrl.searchParams.set('center', `${lat.toFixed(6)},${lng.toFixed(6)}`);
      staticUrl.searchParams.set('zoom', String(zoom));
      staticUrl.searchParams.set('size', `${width}x${height}`);
      staticUrl.searchParams.set('scale', '2');
      staticUrl.searchParams.set('maptype', maptype);
      staticUrl.searchParams.set('key', mapsKey);

      const upstream = await fetch(staticUrl.toString());
      if (!upstream.ok) {
        res.status(502).json({
          error: `Google Static Maps returned HTTP ${upstream.status}.`,
        });
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'image/png';
      if (!contentType.startsWith('image/')) {
        res.status(502).json({ error: 'Static Maps API did not return an image.' });
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(buf);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch static satellite imagery.',
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);
  attachVoiceWebSocketServer(httpServer);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      ...(isolatedCaptureEmulator ? {
        root: __dirname,
        configFile: path.join(__dirname, 'vite.config.ts'),
        envDir: process.env.HBA_CAPTURE_FIXTURE_DIR,
      } : {}),
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  const host = isolatedCaptureEmulator ? '127.0.0.1' : '0.0.0.0';
  httpServer.listen(port, host, () => {
    console.log(`HBA AI server listening on http://${host}:${port}`);
    if (!isolatedCaptureEmulator) startAutomatedBriefingScheduler();
  });
}

startServer().catch((err) => {
  console.error('Failed to start HBA AI server:', err);
  process.exit(1);
});
