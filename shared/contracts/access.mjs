/** Common vocabulary used by operation descriptors and UI projections. */
export const accessEffects = Object.freeze(['allow', 'deny', 'challenge', 'unavailable']);
export const accessSurfaces = Object.freeze(['browser', 'kiosk', 'room', 'service', 'job']);
export const accessCallerKinds = Object.freeze(['account', 'device', 'service', 'anonymous']);
export const accessActionScopes = Object.freeze(['system', 'person', 'household']);
export const accessGrantScopes = Object.freeze(['system', 'self', 'resource', 'household']);
export const accessProofKinds = Object.freeze([
  'session', 'device', 'self_claim', 'biometric_self', 'biometric_user', 'biometric_admin', 'service', 'open',
]);

/** Membership in the household permission catalog, before role eligibility checks. */
export function isHouseholdPermission(permission) {
  return permission.scope !== 'system'
    && !permission.effects.some(effect => ['impersonate', 'inject', 'clock', 'provision'].includes(effect));
}
