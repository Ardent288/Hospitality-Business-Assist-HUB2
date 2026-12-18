import fs from 'node:fs';
import path from 'node:path';
import type { AuditLogAction, AuditLogEntry } from '../../src/types/hba.ts';
import type { ResolvedSecurityContext } from './securityGate.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AUDIT_FILE_PATH = path.join(DATA_DIR, 'hba-audit-log.json');
const MAX_AUDIT_ENTRIES = 500;

function loadAuditLog(): AuditLogEntry[] {
  try {
    if (!fs.existsSync(AUDIT_FILE_PATH)) return [];
    const raw = fs.readFileSync(AUDIT_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AuditLogEntry =>
        Boolean(item && typeof item === 'object' && typeof (item as AuditLogEntry).id === 'string')
    );
  } catch {
    return [];
  }
}

const auditEntries: AuditLogEntry[] = loadAuditLog();

function persistAuditLog(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${AUDIT_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(auditEntries.slice(0, MAX_AUDIT_ENTRIES), null, 2), 'utf-8');
    fs.renameSync(tmpPath, AUDIT_FILE_PATH);
  } catch (err) {
    console.error('[AuditLog] Failed to persist audit log:', err instanceof Error ? err.message : err);
  }
}

export function recordAuditEvent(params: {
  action: AuditLogAction;
  actorUid: string;
  actorName: string;
  propertyId: string;
  targetId: string;
  targetTitle: string;
  detail: string;
}): AuditLogEntry {
  const id = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const entry: AuditLogEntry = {
    id,
    action: params.action,
    actorUid: params.actorUid.slice(0, 128),
    actorName: params.actorName.slice(0, 120),
    propertyId: params.propertyId.slice(0, 40) || 'ORG',
    targetId: params.targetId.slice(0, 80),
    targetTitle: params.targetTitle.slice(0, 200),
    detail: params.detail.slice(0, 500),
    createdAt: new Date().toISOString(),
  };

  auditEntries.unshift(entry);
  if (auditEntries.length > MAX_AUDIT_ENTRIES) {
    auditEntries.length = MAX_AUDIT_ENTRIES;
  }
  persistAuditLog();
  return entry;
}

export function listPermittedAuditEvents(
  ctx: ResolvedSecurityContext,
  limit = 60
): AuditLogEntry[] {
  if (!ctx.authorized || !ctx.propertyAccessGranted) {
    return [];
  }

  const isManagerOrAdmin = ctx.identity.capabilities.includes('knowledge.manage');
  const maxItems = Math.max(1, Math.min(200, limit));

  return auditEntries
    .filter((entry) => {
      if (isManagerOrAdmin) {
        return (
          entry.propertyId === 'ORG' ||
          entry.propertyId === 'Organisation-wide' ||
          ctx.identity.assignedProperties.includes(entry.propertyId)
        );
      }
      return entry.actorUid === (ctx.identity.uid ?? ctx.identity.id);
    })
    .slice(0, maxItems);
}
