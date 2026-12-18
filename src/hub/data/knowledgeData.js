import { canAccessProperty, canAccessModule } from '../domain/accessControl.js';

export const KNOWLEDGE_APPROVAL = Object.freeze({
  APPROVED: 'Approved',
  DRAFT: 'Draft',
  REFERENCE_ONLY: 'Reference only',
  REVIEW_DUE: 'Review due',
  SUPERSEDED: 'Superseded',
});

export const KNOWLEDGE_SOURCES = Object.freeze([
  {
    id: 'HBA-KNOW-ACCESS-001',
    title: 'HBA access-control architecture reference',
    category: 'HBA system guidance',
    summary: 'Demonstration metadata describing the separation of identity, property assignment and capability authorization in HBA.',
    sourceType: 'HBA technical reference',
    authority: 'Hospitality Business Assist',
    propertyScope: 'organisation',
    propertyIds: [],
    audiencePermissions: ['knowledge.view', 'settings.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.APPROVED,
    reviewStatus: 'Reviewed for this demonstration',
    reviewDate: null,
    owner: 'HBA system governance',
    version: '1.1',
    citationId: 'HBA-REF-ACCESS-1.1',
    citationLabel: 'HBA access-control architecture v1.1',
    retrievalStatus: 'Local demonstration metadata',
    futureExternalSource: 'None configured',
    groundingEligible: true,
    keywords: ['access control', 'capability', 'property', 'authorization', 'security'],
  },
  {
    id: 'HBA-KNOW-IDENTITY-002',
    title: 'HBA identity and trusted-backend foundation',
    category: 'HBA system guidance',
    summary: 'Demonstration metadata describing provider-neutral identity resolution and the requirement for trusted backend enforcement.',
    sourceType: 'HBA architecture reference',
    authority: 'Hospitality Business Assist',
    propertyScope: 'organisation',
    propertyIds: [],
    audiencePermissions: ['knowledge.view', 'settings.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.APPROVED,
    reviewStatus: 'Reviewed for this demonstration',
    reviewDate: null,
    owner: 'HBA system governance',
    version: '1.2',
    citationId: 'HBA-REF-IDENTITY-1.2',
    citationLabel: 'HBA identity and trusted-backend foundation v1.2',
    retrievalStatus: 'Local demonstration metadata',
    futureExternalSource: 'None configured',
    groundingEligible: true,
    keywords: ['identity', 'authentication', 'backend', 'trust boundary', 'mapping'],
  },
  {
    id: 'HBA-KNOW-ASSISTANT-003',
    title: 'HBA Assistant read-only boundary',
    category: 'HBA system guidance',
    summary: 'Demonstration metadata describing grounded operational questions, unsupported actions and the requirement for source citations.',
    sourceType: 'HBA system reference',
    authority: 'Hospitality Business Assist',
    propertyScope: 'organisation',
    propertyIds: [],
    audiencePermissions: ['knowledge.view', 'assistant.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.APPROVED,
    reviewStatus: 'Reviewed for this demonstration',
    reviewDate: null,
    owner: 'HBA system governance',
    version: '1.0',
    citationId: 'HBA-REF-ASSISTANT-1.0',
    citationLabel: 'HBA Assistant read-only boundary v1.0',
    retrievalStatus: 'Local demonstration metadata',
    futureExternalSource: 'None configured',
    groundingEligible: true,
    keywords: ['assistant', 'read only', 'citation', 'grounding', 'action'],
  },
  {
    id: 'HBA-KNOW-BSCP-WHS-004',
    title: 'BSCP WHS source register',
    category: 'WHS',
    summary: 'Synthetic metadata-only register reserved for a future approved BSCP work-health and safety reference. No policy clauses or procedures are connected.',
    sourceType: 'Future property reference',
    authority: 'HBA demonstration register',
    propertyScope: 'property',
    propertyIds: ['bridport-seaside'],
    audiencePermissions: ['knowledge.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.DRAFT,
    reviewStatus: 'Review required before use',
    reviewDate: null,
    owner: 'Property operations owner (future)',
    version: 'Demonstration draft',
    citationId: 'HBA-DEMO-BSCP-WHS-DRAFT',
    citationLabel: 'BSCP WHS source register — demonstration draft',
    retrievalStatus: 'Content not connected',
    futureExternalSource: 'Microsoft 365 / approved source not connected',
    groundingEligible: false,
    keywords: ['whs', 'safety', 'bridport', 'bscp'],
  },
  {
    id: 'HBA-KNOW-BSCP-SERVICE-005',
    title: 'BSCP guest-service reference index',
    category: 'Guest service',
    summary: 'Synthetic reference index identifying where future approved guest-service material would be governed. No operational instructions are included.',
    sourceType: 'Future property reference',
    authority: 'HBA demonstration register',
    propertyScope: 'property',
    propertyIds: ['bridport-seaside'],
    audiencePermissions: ['knowledge.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.REFERENCE_ONLY,
    reviewStatus: 'Available as reference only',
    reviewDate: null,
    owner: 'Property service owner (future)',
    version: 'Reference only',
    citationId: 'HBA-DEMO-BSCP-SERVICE-REF',
    citationLabel: 'BSCP guest-service reference index',
    retrievalStatus: 'Content not connected',
    futureExternalSource: 'Approved work source not connected',
    groundingEligible: false,
    keywords: ['guest service', 'reception', 'bridport', 'bscp'],
  },
  {
    id: 'HBA-KNOW-BSCP-PMS-006',
    title: 'BSCP PMS integration guidance register',
    category: 'PMS guidance',
    summary: 'Synthetic metadata for a future approved HBA PMS guidance source. It contains no NewBook instructions, credentials or live connection details.',
    sourceType: 'Future property reference',
    authority: 'HBA demonstration register',
    propertyScope: 'property',
    propertyIds: ['bridport-seaside'],
    audiencePermissions: ['knowledge.view', 'reports.view'],
    approvalStatus: KNOWLEDGE_APPROVAL.REVIEW_DUE,
    reviewStatus: 'Review due before grounding use',
    reviewDate: null,
    owner: 'HBA integration governance (future)',
    version: 'Demonstration metadata',
    citationId: 'HBA-DEMO-BSCP-PMS-REVIEW',
    citationLabel: 'BSCP PMS integration guidance register',
    retrievalStatus: 'Content not connected',
    futureExternalSource: 'NewBook documentation not connected',
    groundingEligible: false,
    keywords: ['newbook', 'pms', 'integration', 'bridport', 'bscp'],
  },
]);

export function canAccessKnowledgeItem(user, item, propertyId) {
  if (!user || !item || !canAccessModule(user, 'Knowledge')) return false;
  if (!propertyId) return false;
  if (!canAccessProperty(user, propertyId)) return false;
  if (item.propertyScope !== 'organisation' && !item.propertyIds.includes(propertyId)) return false;
  return item.audiencePermissions.every((permission) => user.permissions.includes(permission));
}

export function getAccessibleKnowledge(user, propertyId) {
  return KNOWLEDGE_SOURCES.filter((item) => canAccessKnowledgeItem(user, item, propertyId));
}

function matches(item, query) {
  const term = query.trim().toLowerCase();
  if (!term) return true;
  const values = [item.title, item.category, item.summary, item.authority, item.sourceType, ...item.keywords];
  return values.some((value) => value.toLowerCase().includes(term));
}

export function searchKnowledge({ user, propertyId, query = '', groundingOnly = false }) {
  return getAccessibleKnowledge(user, propertyId)
    .filter((item) => !groundingOnly || (item.groundingEligible && item.approvalStatus === KNOWLEDGE_APPROVAL.APPROVED))
    .filter((item) => matches(item, query));
}

export function retrieveApprovedKnowledge({ user, propertyId, query = '' }) {
  return searchKnowledge({ user, propertyId, query, groundingOnly: true }).map((item) => ({
    citationId: item.citationId,
    citationLabel: item.citationLabel,
    title: item.title,
    authority: item.authority,
    version: item.version,
    sourceType: item.sourceType,
    summary: item.summary,
  }));
}
