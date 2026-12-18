import type {
  ActiveWorkspaceView,
  HbaCapability,
  HbaIdentity,
  PropertyId,
} from '../types/hba';
import { getPropertyById } from './domain/parks.js';

export interface HubProperty {
  id: string;
  organisationId: string;
  name: string;
  shortName: string;
  propertyType: string;
  pmsProvider: 'newbook' | 'rms' | 'none';
  timezone: string;
  status: string;
  connectionEnvironment: string;
  connectionStatus: string;
  isSynthetic?: boolean;
}

export interface HubPropertyContext {
  organisationId: string;
  propertyId: string;
  pmsProvider: 'newbook' | 'rms' | 'none';
}

export interface HubUserAdapter {
  id: string;
  name: string;
  role: string;
  description: string;
  propertyIds: string[];
  permissions: string[];
}

const CANONICAL_TO_HUB_PROPERTY: Record<string, string> = {
  BSCP: 'bridport-seaside',
  'DEMO-RMS': 'demo-rms-park',
  'bridport-seaside': 'bridport-seaside',
  'demo-rms-park': 'demo-rms-park',
};

export function toHubPropertyId(propertyId: PropertyId | null | undefined): string | null {
  if (!propertyId) return null;
  return CANONICAL_TO_HUB_PROPERTY[propertyId] ?? null;
}

export function getHubPropertyForCanonical(propertyId: PropertyId | null | undefined): HubProperty | null {
  const hubId = toHubPropertyId(propertyId);
  if (!hubId) return null;
  return (getPropertyById(hubId) as HubProperty | null) ?? null;
}

export function getHubPropertyContext(
  propertyId: PropertyId | null | undefined
): HubPropertyContext | null {
  const prop = getHubPropertyForCanonical(propertyId);
  if (!prop) return null;
  return {
    organisationId: prop.organisationId,
    propertyId: prop.id,
    pmsProvider: prop.pmsProvider,
  };
}

export function toHubUser(identity: HbaIdentity): HubUserAdapter {
  const mappedPropertyIds = identity.assignedProperties
    .map((pid) => toHubPropertyId(pid))
    .filter((id): id is string => Boolean(id));

  return {
    id: identity.id,
    name: identity.name,
    role: identity.profileTitle,
    description: identity.note,
    propertyIds: Array.from(new Set(mappedPropertyIds)),
    permissions: [...identity.capabilities],
  };
}

export const HUB_MODULE_NAME_TO_VIEW: Record<string, ActiveWorkspaceView> = {
  Dashboard: 'dashboard',
  Today: 'today',
  'History & Comparison': 'history',
  Enquiries: 'enquiries',
  Guests: 'guests',
  Tasks: 'tasks',
  'Office Communication': 'communications',
  'Staff Communication': 'communications',
  'Staff Communication Log': 'communications',
  'Maintenance Communication': 'maintenance',
  'Maintenance Log': 'maintenance',
  'BSCP Navigator': 'bscp-navigator',
  'BSCP Navigator (Full App)': 'bscp-navigator',
  'Survey Results': 'surveys',
  Reports: 'reports',
  'AI Assistant': 'assistant',
  Automations: 'automations',
  Knowledge: 'knowledge',
  Marketing: 'marketing',
  'Drone & Mapping': 'mapping',
  Settings: 'status',
};

export const VIEW_REQUIRED_CAPABILITY: Partial<Record<ActiveWorkspaceView, HbaCapability>> = {
  dashboard: 'dashboard.view',
  today: 'today.view',
  history: 'dashboard.view',
  enquiries: 'enquiries.view',
  guests: 'guests.view',
  tasks: 'tasks.view',
  communications: 'today.view',
  maintenance: 'tasks.view',
  'bscp-navigator': 'today.view',
  surveys: 'reports.view',
  assistant: 'assistant.view',
  knowledge: 'knowledge.view',
  reports: 'reports.view',
  automations: 'automations.view',
  marketing: 'marketing.view',
  mapping: 'mapping.view',
};
