import type { ActiveWorkspaceView } from '../types/hba';

export type StudioThemeMode = 'dark' | 'light';

export const STUDIO_THEME_STORAGE_KEY = 'hba_studio_theme_v1';
export const STUDIO_NAV_COLLAPSED_STORAGE_KEY = 'hba_studio_nav_collapsed_v1';

export const STUDIO_DEFAULT_THEME: StudioThemeMode = 'dark';

export interface StudioViewMeta {
  id: ActiveWorkspaceView;
  title: string;
  group: string;
  description: string;
}

export const STUDIO_VIEW_METADATA: Record<ActiveWorkspaceView, StudioViewMeta> = {
  dashboard: {
    id: 'dashboard',
    title: 'Dashboard',
    group: 'Operations',
    description: 'Executive property overview, daily operations briefing, and priority highlights.',
  },
  today: {
    id: 'today',
    title: 'Today',
    group: 'Operations',
    description: 'Arrivals, departures, in-house status, and operational attention items.',
  },
  history: {
    id: 'history',
    title: 'History & Comparison',
    group: 'Operations',
    description: 'Daily snapshot archive and multi-day property performance comparisons.',
  },
  enquiries: {
    id: 'enquiries',
    title: 'Enquiries',
    group: 'Operations',
    description: 'Guest booking enquiries, threads, and draft operational responses.',
  },
  guests: {
    id: 'guests',
    title: 'Guests',
    group: 'Operations',
    description: 'Guest directory, stay history, notes, and linked operational tasks.',
  },
  tasks: {
    id: 'tasks',
    title: 'Tasks',
    group: 'Operations',
    description: 'Daily operational task queue, assignments, and follow-up tracking.',
  },
  'park-map': {
    id: 'park-map',
    title: 'Park Planning Map',
    group: 'Park & Field',
    description: 'Authoritative park site map, works planning, annual sites, layers, and plumbing.',
  },
  notes: {
    id: 'notes',
    title: 'Notes & Voice Pad',
    group: 'Park & Field',
    description: 'Field notes, digital ink sketches, voice transcripts, and action reminders.',
  },
  capture: {
    id: 'capture',
    title: 'HBA Capture',
    group: 'Park & Field',
    description: 'Offline-first field evidence capture, projects, and export bundles.',
  },
  mapping: {
    id: 'mapping',
    title: 'Drone & Mapping',
    group: 'Park & Field',
    description: 'Aerial mapping deliverables, site surveys, and spatial planning services.',
  },
  communications: {
    id: 'communications',
    title: 'Office Communication',
    group: 'Communications',
    description: 'Front office communication stream and operational handovers.',
  },
  maintenance: {
    id: 'maintenance',
    title: 'Maintenance Communication',
    group: 'Communications',
    description: 'Maintenance team updates, fault logs, and site works coordination.',
  },
  'bscp-navigator': {
    id: 'bscp-navigator',
    title: 'BSCP Navigator',
    group: 'Communications',
    description: 'Embedded Bridport Seaside Caravan Park staff navigator workspace.',
  },
  surveys: {
    id: 'surveys',
    title: 'Survey Results',
    group: 'Communications',
    description: 'Guest feedback ratings, sentiment trends, and review responses.',
  },
  assistant: {
    id: 'assistant',
    title: 'AI Assistant',
    group: 'Intelligence & Business',
    description: 'Grounded HBA operational AI assistant with citations, voice, and reports.',
  },
  workspace: {
    id: 'workspace',
    title: 'Gmail & Drive',
    group: 'Intelligence & Business',
    description: 'Connected Google Workspace inbox sync and Drive document bridge.',
  },
  knowledge: {
    id: 'knowledge',
    title: 'Knowledge Library',
    group: 'Intelligence & Business',
    description: 'Governed policies, procedures, revisions, and AI grounding sources.',
  },
  reports: {
    id: 'reports',
    title: 'Reports & NewBook',
    group: 'Intelligence & Business',
    description: 'Operational reports, NewBook exports, and structured spreadsheet logs.',
  },
  'budget-recommendations': {
    id: 'budget-recommendations',
    title: 'Budget Recommendations',
    group: 'Intelligence & Business',
    description: 'Capital works, maintenance priorities, and financial recommendations.',
  },
  automations: {
    id: 'automations',
    title: 'Automations',
    group: 'Intelligence & Business',
    description: 'Operational workflow recommendations and automated rule previews.',
  },
  marketing: {
    id: 'marketing',
    title: 'Marketing',
    group: 'Intelligence & Business',
    description: 'Campaign planning, guest engagement, and seasonal marketing initiatives.',
  },
  status: {
    id: 'status',
    title: 'Settings & Status',
    group: 'Administration',
    description: 'Account access, system health, model usage, PMS integrations, and preferences.',
  },
};

export function readStoredStudioTheme(): StudioThemeMode {
  if (typeof window === 'undefined') return STUDIO_DEFAULT_THEME;
  try {
    const stored = window.localStorage.getItem(STUDIO_THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Ignore storage failures
  }
  return STUDIO_DEFAULT_THEME;
}

export function applyStudioThemeToDocument(theme: StudioThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0B1220' : '#FFFFFF');
  }
}
