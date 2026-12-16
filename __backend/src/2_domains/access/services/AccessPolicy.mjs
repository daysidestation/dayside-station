import { AccessDecision } from '../value-objects/AccessDecision.mjs';

const baseProof = { account: 'session', device: 'device', service: 'service' };
const challengeProofs = new Set(['biometric_self', 'biometric_user', 'biometric_admin']);
const adultAdmin = membership => membership?.ageClass === 'adult'
  && (membership.roles?.includes('owner') || membership.roles?.includes('admin'));
const matchesTarget = (target, resource) => !target || (target.type === resource.type && target.id === resource.id);

function matchingGrantee(grantee, ctx, system) {
  const { actor, membership } = ctx;
  if (grantee.kind === actor.kind) return grantee.id === actor.id;
  if (actor.kind !== 'account') return false;
  if (grantee.kind === 'role') {
    return (system ? ctx.installationRoles : membership?.roles)?.includes(grantee.id) === true;
  }
  return !system && grantee.kind === 'person' && membership?.personId === grantee.id;
}

function matchingGrant(grant, ctx, action, resource) {
  const system = action.scope === 'system';
  if (grant.action !== action.id || (grant.scope === 'system') !== system
    || !matchesTarget(grant.resource, resource) || !matchingGrantee(grant.grantee, ctx, system)) return false;
  if (grant.scope === 'self') return Boolean(resource.ownerId && resource.ownerId === ctx.membership?.personId);
  return true;
}

function delegationMatches(ctx, action, resource) {
  const delegated = ctx.delegation;
  return delegated?.householdId === ctx.householdId && delegated.personId === resource.ownerId
    && delegated.actor?.kind === ctx.actor.kind && delegated.actor?.id === ctx.actor.id
    && delegated.actions?.includes(action.id) && Number.isFinite(delegated.expiresAt) && delegated.expiresAt > ctx.now
    && matchesTarget(delegated.resource, resource);
}

/** Evaluate a single registered action over a verified caller and an owned resource. */
export function decideAccess(ctx, action, resource, policy) {
  const revision = Number.isSafeInteger(policy?.revision) ? policy.revision : null;
  const decision = (effect, reason) => new AccessDecision({ effect, reason, policyRevision: revision });
  if (!action?.id) return decision('deny', 'unknown_action');
  const system = action.scope === 'system';
  if (!resource || (system ? resource.householdId !== null : !ctx.householdId || resource.householdId !== ctx.householdId)) {
    return decision('deny', 'foreign_resource');
  }
  if (action.scope === 'person' && !resource.ownerId) return decision('deny', 'foreign_resource');

  const { actor, membership } = ctx;
  if (actor?.kind === 'anonymous' && !action.callerKinds.includes('anonymous')) return decision('deny', 'unauthenticated');
  if (!actor?.id || !action.callerKinds.includes(actor.kind) || !action.surfaces.includes(ctx.surface)) {
    return decision('deny', 'invalid_caller');
  }
  const hasProof = kind => (ctx.evidence ?? []).some(proof => proof.kind === kind
    && Number.isFinite(ctx.now) && Number.isFinite(proof.expiresAt) && proof.expiresAt > ctx.now);
  if (baseProof[actor.kind] && !hasProof(baseProof[actor.kind])) return decision('deny', 'unauthenticated');
  if (!system && actor.kind === 'account'
    && (!membership?.active || membership.householdId !== ctx.householdId || membership.accountId !== actor.id)) {
    return decision('deny', 'forbidden');
  }
  if ((action.authority === 'admin' || action.id.startsWith('admin.'))
    && (actor.kind !== 'account' || !adultAdmin(membership))) return decision('deny', 'forbidden');
  if (action.authority === 'owner' && (actor.kind !== 'account' || !adultAdmin(membership)
    || !membership.roles.includes('owner'))) return decision('deny', 'forbidden');
  if (action.relationship === 'subject' && resource.ownerId !== membership?.personId
    && !delegationMatches(ctx, action, resource)) return decision('deny', 'forbidden');
  if (['device', 'service'].includes(actor.kind) && !(ctx.credentialGrants ?? []).some(grant => grant.action === action.id
    && matchesTarget(grant.resource, resource))) return decision('deny', 'forbidden');

  if (!policy || !Array.isArray(policy.grants)) return decision('unavailable', 'policy_adapter_unavailable');
  if (Object.hasOwn(policy, 'householdId') && policy.householdId !== resource.householdId) {
    return decision('unavailable', 'policy_adapter_unavailable');
  }
  const matching = policy.grants.filter(grant => matchingGrant(grant, ctx, action, resource));
  if (matching.some(grant => grant.effect === 'deny')) return decision('deny', 'explicit_denial');
  const open = actor.kind === 'anonymous' && action.proof.includes('open');
  if (!open && !matching.some(grant => grant.effect === 'allow')) return decision('deny', 'forbidden');

  if (open || action.proof.some(kind => kind !== 'open' && hasProof(kind))) return decision('allow', 'granted');
  const expectedChallenges = action.proof.filter(kind => challengeProofs.has(kind));
  if (expectedChallenges.length) {
    return expectedChallenges.some(kind => ctx.availableProofs?.includes(kind))
      ? decision('challenge', 'approval_required')
      : decision('unavailable', 'policy_adapter_unavailable');
  }
  return decision('deny', 'forbidden');
}
