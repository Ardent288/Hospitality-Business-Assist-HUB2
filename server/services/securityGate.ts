import type { Request } from 'express';
import type {
  HbaCapability,
  HbaIdentity,
  HbaProperty,
  KnowledgeSource,
  OperationalSummary,
} from '../../src/types/hba.ts';
import { HBA_PROPERTIES } from '../data/hbaSyntheticData.ts';
import { buildLiveOperationalSummary } from './dailyBriefingStore.ts';
import {
  buildVerifiedFirebaseIdentity,
  verifyFirebaseIdToken,
} from './firebaseTokenVerifier.ts';

export interface ResolvedSecurityContext {
  authorized: boolean;
  identity: HbaIdentity;
  property: HbaProperty | null;
  propertyAccessGranted: boolean;
  denialReason: string | null;
}

const UNAUTHENTICATED_IDENTITY: HbaIdentity = {
  id: 'unknown',
  name: 'Unauthenticated Session',
  profileTitle: 'Sign In Required',
  note: 'Sign in with an authorised Google account to access HBA Admin Hub.',
  identityMode: 'Unauthenticated',
  assignedProperties: [],
  capabilities: [],
};

function buildContextForIdentity(
  matchedIdentity: HbaIdentity,
  propertyId: string | undefined | null
): ResolvedSecurityContext {
  if (matchedIdentity.identityMode === 'Unauthenticated') {
    return {
      authorized: false,
      identity: matchedIdentity,
      property: null,
      propertyAccessGranted: false,
      denialReason:
        matchedIdentity.note ||
        'Account is not authorised in HBA Admin Hub. Ask your Administrator to add your email under Settings → User Setup.',
    };
  }

  const normalizedPropId = typeof propertyId === 'string' ? propertyId.trim() : '';
  const matchedProperty = HBA_PROPERTIES.find((p) => p.id === normalizedPropId) ?? null;

  if (!matchedProperty) {
    return {
      authorized: false,
      identity: matchedIdentity,
      property: null,
      propertyAccessGranted: false,
      denialReason: normalizedPropId
        ? `Property "${normalizedPropId}" is unknown or unregistered. Unknown properties fail closed.`
        : 'No property selected or user has no assigned property.',
    };
  }

  const hasProperty = matchedIdentity.assignedProperties.includes(matchedProperty.id);
  if (!hasProperty) {
    return {
      authorized: false,
      identity: matchedIdentity,
      property: matchedProperty,
      propertyAccessGranted: false,
      denialReason: `Account "${matchedIdentity.email ?? matchedIdentity.name}" is not assigned to ${matchedProperty.name} (${matchedProperty.id}). Property boundary enforced.`,
    };
  }

  return {
    authorized: true,
    identity: matchedIdentity,
    property: matchedProperty,
    propertyAccessGranted: true,
    denialReason: null,
  };
}

/**
 * Fail-closed synchronous resolver (no synthetic demo identities permitted).
 */
export function resolveSecurityContext(
  _userId: string | undefined | null,
  _propertyId: string | undefined | null
): ResolvedSecurityContext {
  return {
    authorized: false,
    identity: UNAUTHENTICATED_IDENTITY,
    property: null,
    propertyAccessGranted: false,
    denialReason:
      'Authentication required. Sign in with an authorised Google account to access HBA Admin Hub.',
  };
}

/**
 * Authoritative live server-side security gate.
 * Requires a valid verified Firebase Auth ID token and checks the server's
 * live Authorized User Directory + property assignment. Fails closed otherwise.
 */
export async function resolveSecurityContextWithToken(
  bearerToken: string | undefined | null,
  _userId: string | undefined | null,
  propertyId: string | undefined | null
): Promise<ResolvedSecurityContext> {
  const trimmedToken = typeof bearerToken === 'string' ? bearerToken.trim() : '';
  if (!trimmedToken) {
    return {
      authorized: false,
      identity: UNAUTHENTICATED_IDENTITY,
      property: null,
      propertyAccessGranted: false,
      denialReason:
        'Authentication required. Sign in with an authorised Google account.',
    };
  }

  const verified = await verifyFirebaseIdToken(trimmedToken);
  if (!verified) {
    return {
      authorized: false,
      identity: {
        id: 'unknown',
        name: 'Unverified Session',
        profileTitle: 'Invalid or Expired Token',
        note: 'Firebase ID token could not be verified.',
        identityMode: 'Unauthenticated',
        assignedProperties: [],
        capabilities: [],
      },
      property: null,
      propertyAccessGranted: false,
      denialReason: 'Authentication token is invalid, expired, or unverified. Access denied.',
    };
  }

  const identity = buildVerifiedFirebaseIdentity(verified);
  return buildContextForIdentity(identity, propertyId);
}

/**
 * Request-aware security gate: verifies Firebase Google Sign-In Bearer token
 * on every live API request.
 */
export async function resolveSecurityContextFromRequest(
  req: Request,
  userId: string | undefined | null,
  propertyId: string | undefined | null
): Promise<ResolvedSecurityContext> {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  return resolveSecurityContextWithToken(bearerToken, userId, propertyId);
}

export function hasCapability(
  ctx: ResolvedSecurityContext,
  capability: HbaCapability
): boolean {
  if (!ctx.authorized || !ctx.propertyAccessGranted) {
    return false;
  }
  return ctx.identity.capabilities.includes(capability);
}

/**
 * Filters a KnowledgeSource for Library visibility (viewing in Knowledge Library).
 * Fail-closed: user must have knowledge.view, property assignment (if property-scoped),
 * and every required audience capability in accessScope.
 */
export function canViewKnowledgeSource(
  ctx: ResolvedSecurityContext,
  source: KnowledgeSource
): boolean {
  if (!hasCapability(ctx, 'knowledge.view')) {
    return false;
  }

  if (source.propertyScope !== 'Organisation-wide') {
    if (!ctx.property || ctx.property.id !== source.propertyScope) {
      return false;
    }
    if (!ctx.identity.assignedProperties.includes(source.propertyScope)) {
      return false;
    }
  }

  for (const reqCap of source.accessScope) {
    if (!ctx.identity.capabilities.includes(reqCap)) {
      return false;
    }
  }

  return true;
}

/**
 * Strict AI Grounding Governance Gate:
 * 1. user may access source
 * 2. user may access relevant property
 * 3. source is approved
 * 4. source is approved for AI grounding
 * 5. source is current enough according to its governance status
 */
export function isKnowledgeSourceGroundingEligible(
  ctx: ResolvedSecurityContext,
  source: KnowledgeSource
): boolean {
  if (!ctx.authorized || !ctx.propertyAccessGranted) {
    return false;
  }

  if (!ctx.identity.capabilities.includes('assistant.view')) {
    return false;
  }

  if (source.propertyScope !== 'Organisation-wide') {
    if (!ctx.property || ctx.property.id !== source.propertyScope) {
      return false;
    }
    if (!ctx.identity.assignedProperties.includes(source.propertyScope)) {
      return false;
    }
  }

  for (const reqCap of source.accessScope) {
    if (!ctx.identity.capabilities.includes(reqCap)) {
      return false;
    }
  }

  if (source.approvalStatus !== 'Approved') {
    return false;
  }
  if (!source.groundingEligible) {
    return false;
  }
  if (source.reviewStatus !== 'Current') {
    return false;
  }

  return true;
}

/**
 * Produces strictly permission-filtered LIVE operational context derived
 * purely from the property's Daily Report Briefing (zero synthetic data).
 */
export function getAuthorisedOperationalContext(
  ctx: ResolvedSecurityContext
): OperationalSummary | null {
  if (!ctx.authorized || !ctx.propertyAccessGranted || !ctx.property) {
    return null;
  }

  return buildLiveOperationalSummary(ctx.property, ctx);
}
