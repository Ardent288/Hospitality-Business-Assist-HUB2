/**
 * HBA V1.1 frontend authorisation demonstration.
 *
 * This registry and its policy helpers are a browser-side demonstration
 * boundary only. They are not trusted security for live PMS or sensitive data.
 * Future live integrations must repeat and enforce authorisation on a trusted
 * backend/server boundary.
 */

import { getPropertyById } from './parks.js';

export const MODULE_PERMISSION = Object.freeze({
  Dashboard: 'dashboard.view',
  Today: 'today.view',
  Enquiries: 'enquiries.view',
  Guests: 'guests.view',
  Tasks: 'tasks.view',
  Reports: 'reports.view',
  'AI Assistant': 'assistant.view',
  Automations: 'automations.view',
  Knowledge: 'knowledge.view',
  Settings: 'settings.view',
  'Drone & Mapping': 'mapping.view',
  Marketing: 'marketing.view',
});

const ALL_MODULES = Object.keys(MODULE_PERMISSION);
const ALL_PERMISSIONS = Object.values(MODULE_PERMISSION);

export const SYNTHETIC_USERS = Object.freeze([
  {
    id: 'HBA-DEMO-USER-1001',
    name: 'Phil',
    role: 'Administrator / Manager',
    description: 'Full current-module access across assigned demonstration properties.',
    propertyIds: ['bridport-seaside', 'demo-rms-park'],
    permissions: ALL_PERMISSIONS,
  },
  {
    id: 'HBA-DEMO-USER-1002',
    name: 'Morgan',
    role: 'Operations user',
    description: 'BSCP operational modules without Marketing or Drone & Mapping.',
    propertyIds: ['bridport-seaside'],
    permissions: [
      'dashboard.view', 'today.view', 'enquiries.view', 'guests.view', 'tasks.view',
      'reports.view', 'assistant.view', 'automations.view', 'knowledge.view', 'settings.view',
    ],
  },
  {
    id: 'HBA-DEMO-USER-1003',
    name: 'Casey',
    role: 'Reception user',
    description: 'BSCP guest-facing operational modules.',
    propertyIds: ['bridport-seaside'],
    permissions: [
      'dashboard.view', 'today.view', 'enquiries.view', 'guests.view', 'tasks.view',
      'knowledge.view', 'settings.view',
    ],
  },
  {
    id: 'HBA-DEMO-USER-1004',
    name: 'Riley',
    role: 'Reporting-only user',
    description: 'Property aggregate reporting for both demonstration properties.',
    propertyIds: ['bridport-seaside', 'demo-rms-park'],
    permissions: ['reports.view', 'settings.view'],
  },
  {
    id: 'HBA-DEMO-USER-1005',
    name: 'Jamie',
    role: 'Planning-only user',
    description: 'BSCP Assistant and Automation planning access without operational source modules.',
    propertyIds: ['bridport-seaside'],
    permissions: ['assistant.view', 'automations.view', 'settings.view'],
  },
  {
    id: 'HBA-DEMO-USER-1006',
    name: 'Avery',
    role: 'No property assignment',
    description: 'Demonstration deny-by-default profile with no property access.',
    propertyIds: [],
    permissions: ['settings.view'],
  },
]);

export const DEFAULT_USER_ID = SYNTHETIC_USERS[0].id;

export function getUserById(userId) {
  return SYNTHETIC_USERS.find((user) => user.id === userId) || null;
}

export function getAccessibleProperties(user) {
  if (!user) return [];
  return user.propertyIds
    .map((propertyId) => getPropertyById(propertyId))
    .filter(Boolean);
}

export function canAccessProperty(user, propertyId) {
  return Boolean(user && propertyId && user.propertyIds.includes(propertyId));
}

export function canAccessModule(user, module) {
  const permission = MODULE_PERMISSION[module];
  return Boolean(user && permission && user.permissions.includes(permission));
}

export function canAccessView(user, module, propertyId) {
  if (!canAccessModule(user, module)) return false;
  if (module === 'Settings') return true;
  return Boolean(propertyId) && canAccessProperty(user, propertyId);
}

export function canAccessEntity(user, module, propertyId) {
  return canAccessView(user, module, propertyId);
}

export function getAccessibleModules(user) {
  return ALL_MODULES.filter((module) => canAccessModule(user, module));
}

export function getDefaultModule(user) {
  const accessible = getAccessibleModules(user);
  return accessible.includes('Dashboard') ? 'Dashboard' : accessible[0] || null;
}

export function canAccessAssistantAnswer(user, answer) {
  if (!answer || !user) return false;
  if (answer.state !== 'ok') return true;
  return answer.sources.every((source) => canAccessModule(user, source));
}

export function filterAssistantAnswer(user, answer) {
  if (!answer || answer.state !== 'ok') return answer;
  if (!canAccessAssistantAnswer(user, answer)) {
    return {
      question: answer.question,
      intent: answer.intent,
      state: 'denied',
      operationalDate: answer.operationalDate,
      headline: 'This question includes operational data outside your access.',
      summary: 'No protected records are included. A user with the relevant module permissions is required.',
      count: 0,
      records: [],
      sources: [],
      actions: [],
    };
  }
  return {
    ...answer,
    records: answer.records.filter((record) => canAccessModule(user, record.navigation.module)),
    actions: answer.actions.filter((action) => canAccessModule(user, action.module)),
  };
}

export function filterAutomationRecords(user, records) {
  return records.filter((record) => canAccessModule(user, record.module));
}
