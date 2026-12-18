import type {
  HbaCapability,
  HbaIdentity,
  KnowledgeSource,
  PropertyId,
  SavedReportFile,
} from '../types/hba.ts';

export interface SyntheticSecurityContext {
  identity: HbaIdentity | null;
  propertyId: PropertyId;
}

export function resolvePropertyAccess(context: SyntheticSecurityContext): boolean {
  if (!context.identity || context.identity.identityMode === 'Unauthenticated') return false;
  if (context.identity.id === 'unknown') return false;
  return context.identity.assignedProperties.includes(context.propertyId);
}

export function isActiveAuthorizedUser(identity: HbaIdentity | null, active: boolean): boolean {
  return Boolean(identity && active && identity.identityMode !== 'Unauthenticated');
}

export function hasCapability(
  identity: HbaIdentity | null,
  capability: HbaCapability,
  active = true
): boolean {
  return Boolean(identity && active && identity.capabilities.includes(capability));
}

export function canApproveKnowledge(identity: HbaIdentity | null, active = true): boolean {
  return hasCapability(identity, 'knowledge.manage', active);
}

export function isKnowledgeGroundingEligible(
  context: SyntheticSecurityContext,
  source: KnowledgeSource,
  active = true
): boolean {
  return (
    isActiveAuthorizedUser(context.identity, active) &&
    resolvePropertyAccess(context) &&
    source.approvalStatus === 'Approved' &&
    source.reviewStatus === 'Current' &&
    source.groundingEligible
  );
}

export function deduplicateReports(reports: SavedReportFile[]): SavedReportFile[] {
  const seen = new Set<string>();
  return reports.filter((report) => {
    const key = `${report.propertyId}:${report.category}:${report.fileName.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function selectLatestReportSeries(
  reports: SavedReportFile[],
  propertyId: PropertyId
): SavedReportFile[] {
  const latest = new Map<string, SavedReportFile>();
  for (const report of reports.filter((item) => item.propertyId === propertyId)) {
    const seriesKey = report.reportSeriesKey || `${report.category}:${report.fileName
      .replace(/[_-]?\\d{4}[_-]?\\d{2}[_-]?\\d{2}/gi, '')
      .trim()
      .toLowerCase()}`;
    const current = latest.get(seriesKey);
    if (!current || report.reportDate > current.reportDate) latest.set(seriesKey, report);
  }
  return Array.from(latest.values());
}

export function filterMappingRecordsByProperty<T extends { organisationId: string; propertyId?: string }>(
  records: T[],
  organisationId: string,
  propertyId?: string
): T[] {
  return records.filter(
    (record) =>
      record.organisationId === organisationId &&
      (!record.propertyId || !propertyId || record.propertyId === propertyId)
  );
}
