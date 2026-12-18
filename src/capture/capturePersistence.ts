import type { CaptureProject, CaptureRecord } from './captureTypes.ts';

const RECORDS_KEY = 'hba.capture.dev.records.v1';
const PROJECTS_KEY = 'hba.capture.dev.projects.v1';

export interface CapturePersistenceSnapshot {
  records: CaptureRecord[];
  projects: CaptureProject[];
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCapturePersistence(): CapturePersistenceSnapshot {
  const storage = getStorage();
  if (!storage) return { records: [], projects: [] };
  try {
    const recordsRaw = storage.getItem(RECORDS_KEY);
    const projectsRaw = storage.getItem(PROJECTS_KEY);
    return {
      records: recordsRaw ? JSON.parse(recordsRaw) as CaptureRecord[] : [],
      projects: projectsRaw ? JSON.parse(projectsRaw) as CaptureProject[] : seedDevelopmentProjects(),
    };
  } catch {
    return { records: [], projects: seedDevelopmentProjects() };
  }
}

export function saveCaptureRecords(records: CaptureRecord[]): void {
  getStorage()?.setItem(RECORDS_KEY, JSON.stringify(records));
}

export function saveCaptureProjects(projects: CaptureProject[]): void {
  getStorage()?.setItem(PROJECTS_KEY, JSON.stringify(projects));
}

export function seedDevelopmentProjects(): CaptureProject[] {
  const now = new Date('2026-12-18T00:00:00.000Z').toISOString();
  return [
    {
      projectId: 'DEV-PROJECT-NO-PROPERTY',
      organisationId: 'DEV-ORG',
      name: 'Organisation-wide Development Project',
      description: 'Synthetic project without a hospitality property.',
      projectType: 'Development',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    },
    {
      projectId: 'DEV-PROJECT-BSCP',
      organisationId: 'DEV-ORG',
      name: 'BSCP Field Capture',
      description: 'Synthetic BSCP development capture context.',
      projectType: 'Field Capture',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
      propertyIds: ['BSCP'],
    },
  ];
}
