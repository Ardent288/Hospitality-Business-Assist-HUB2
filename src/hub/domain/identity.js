import {
  getAccessibleModules,
  getAccessibleProperties,
  getUserById,
} from './accessControl.js';

/**
 * @typedef {Object} HbaIdentity
 * @property {string|null} provider
 * @property {string|null} subjectId
 * @property {string} displayName
 * @property {string} authenticationState
 * @property {string|null} authenticationMethod
 * @property {Readonly<Record<string, unknown>>} claims
 * @property {string|null} resolvedHbaUserId
 */

/**
 * @typedef {Object} IdentityMapping
 * @property {string} provider
 * @property {string} subjectId
 * @property {string} hbaUserId
 * @property {boolean} synthetic
 */

export const IDENTITY_MODE = Object.freeze({
  DEMONSTRATION: 'DEMONSTRATION',
  AUTHENTICATED: 'AUTHENTICATED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  CONFIGURATION_REQUIRED: 'CONFIGURATION_REQUIRED',
  ERROR: 'ERROR',
});

export const IDENTITY_PROVIDER = Object.freeze({
  DEMONSTRATION: 'HBA_DEMONSTRATION',
  MICROSOFT: 'MICROSOFT_ENTRA',
});

const DEMONSTRATION_SUBJECTS = Object.freeze(
  [
    'HBA-DEMO-USER-1001',
    'HBA-DEMO-USER-1002',
    'HBA-DEMO-USER-1003',
    'HBA-DEMO-USER-1004',
    'HBA-DEMO-USER-1005',
    'HBA-DEMO-USER-1006',
  ].map((id) => ({
    provider: IDENTITY_PROVIDER.DEMONSTRATION,
    subjectId: `subject:${id}`,
    hbaUserId: id,
    synthetic: true,
  }))
);

export const IDENTITY_MAPPINGS = Object.freeze([]);

/** @param {string} hbaUserId @returns {HbaIdentity} */
export function createDemonstrationIdentity(hbaUserId) {
  const mapping = DEMONSTRATION_SUBJECTS.find((item) => item.hbaUserId === hbaUserId);
  if (!mapping) {
    return {
      provider: IDENTITY_PROVIDER.DEMONSTRATION,
      subjectId: null,
      displayName: 'Demonstration user unavailable',
      authenticationState: IDENTITY_MODE.ERROR,
      authenticationMethod: null,
      claims: Object.freeze({}),
      resolvedHbaUserId: null,
    };
  }
  const user = getUserById(mapping.hbaUserId);
  return {
    provider: mapping.provider,
    subjectId: mapping.subjectId,
    displayName: user.name,
    authenticationState: IDENTITY_MODE.DEMONSTRATION,
    authenticationMethod: 'Synthetic demonstration profile',
    claims: Object.freeze({ synthetic: true }),
    resolvedHbaUserId: mapping.hbaUserId,
  };
}

export function resolveIdentityMapping(identity) {
  if (!identity || !identity.provider || !identity.subjectId) return null;
  const mapping =
    identity.provider === IDENTITY_PROVIDER.DEMONSTRATION
      ? DEMONSTRATION_SUBJECTS.find((item) =>
          item.provider === identity.provider && item.subjectId === identity.subjectId
        )
      : IDENTITY_MAPPINGS.find((item) =>
          item.provider === identity.provider && item.subjectId === identity.subjectId
        );
  return mapping ? getUserById(mapping.hbaUserId) : null;
}

export function resolveSecurityContext(identity) {
  const resolvedUser = resolveIdentityMapping(identity);
  if (!identity) {
    return {
      identity: null,
      mode: IDENTITY_MODE.ERROR,
      resolvedUser: null,
      accessibleProperties: [],
      accessibleModules: [],
      permitted: false,
      reason: 'Authentication identity is unavailable.',
    };
  }
  if (identity.authenticationState !== IDENTITY_MODE.DEMONSTRATION &&
      identity.authenticationState !== IDENTITY_MODE.AUTHENTICATED) {
    return {
      identity,
      mode: identity.authenticationState,
      resolvedUser: null,
      accessibleProperties: [],
      accessibleModules: [],
      permitted: false,
      reason: identity.authenticationState === IDENTITY_MODE.CONFIGURATION_REQUIRED
        ? 'Microsoft authentication is not configured.'
        : identity.authenticationState === IDENTITY_MODE.UNAUTHENTICATED
          ? 'Authentication is required.'
          : 'The authenticated identity could not be resolved.',
    };
  }
  if (!resolvedUser) {
    return {
      identity,
      mode: identity.authenticationState,
      resolvedUser: null,
      accessibleProperties: [],
      accessibleModules: [],
      permitted: false,
      reason: 'The identity is not mapped to an HBA access profile.',
    };
  }
  return {
    identity,
    mode: identity.authenticationState,
    resolvedUser,
    accessibleProperties: getAccessibleProperties(resolvedUser),
    accessibleModules: getAccessibleModules(resolvedUser),
    permitted: true,
    reason: null,
  };
}
