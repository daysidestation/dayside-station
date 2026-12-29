import { AccessDecision } from '../value-objects/AccessDecision.mjs';

const baseProof = { account: 'session', device: 'device', service: 'service' };
// An instructional account cannot acquire general household rights from
// defaults, an inherited role, or a broad policy. Self is session proof for WS.
const instructionAccountActions = new Set(['access.sessions.self', 'instruct.enter', 'instruct.assigned.read', 'instruct.activity.read', 'instruct.guidance.write', 'instruct.media.read', 'instruct.media.write', 'instruct.assessment.read']);
const challengeProofs = new Set(['biometric_self', 'biometric_user', 'biometric_admin']);
const adultAdmin = membership => membership?.ageClass === 'adult'
  && (membership.roles?.includes('owner') || membership.roles?.includes('admin'));
const matchesTarget = (target, resource) => !target || (target.type === resource.type && target.id === resource.id);

function delegationMatches(ctx, action, resource) {
  const delegated = ctx.delegation;
  return delegated?.householdId === ctx.householdId && delegated.personId === resource.ownerId
    && delegated.actor?.kind === ctx.actor.kind && delegated.actor?.id === ctx.actor.id
    && delegated.actions?.includes(action.id) && Number.isFinite(delegated.expiresAt) && delegated.expiresAt > ctx.now
    && matchesTarget(delegated.resource, resource);
}

/**
 * Evaluate a single registered action over a verified caller and an owned resource.
 *
 * `fenced` is a deliberate exception for a test run inside a synthetic installation: the
 * grant alone decides, without the caller, authority, relationship and proof rules. The
 * installation's fence stands in for them. Nothing in a real installation can set it.
 */
export function decideAccess(ctx, action, resource, policy, evaluator, resolveGrants, reviewWithoutSession = false, fenced = false) {
  const revision = Number.isSafeInteger(policy?.revision) ? policy.revision : null;
  const decision = (effect, reason) => new AccessDecision({ effect, reason, policyRevision: revision });
  if (!action?.id) return decision('deny', 'unknown_action');
  const system = action.scope === 'system';
  if (!resource || (system ? resource.householdId !== null : !ctx.householdId || resource.householdId !== ctx.householdId)) {
    return decision('deny', 'foreign_resource');
  }
  if (action.scope === 'person' && !resource.ownerId) return decision('deny', 'foreign_resource');

  const { actor, membership } = ctx;
  if (fenced) {
    if (!actor?.id || !policy || !Array.isArray(policy.grants)) return decision('deny', 'forbidden');
    const { effect, reason } = resolveGrants(ctx, action, resource, policy, evaluator);
    return decision(effect, reason);
  }
  if (actor?.kind === 'anonymous' && !action.callerKinds.includes('anonymous')) return decision('deny', 'unauthenticated');
  if (!actor?.id || !action.callerKinds.includes(actor.kind) || !action.surfaces.includes(ctx.surface)) {
    return decision('deny', 'invalid_caller');
  }
  const hasProof = kind => (ctx.evidence ?? []).some(proof => proof.kind === kind
    && Number.isFinite(ctx.now) && Number.isFinite(proof.expiresAt) && proof.expiresAt > ctx.now);
  const missingBaseProof = baseProof[actor.kind] && !hasProof(baseProof[actor.kind]);
  // A remote account review can establish independent denials with current
  // membership and policy. Missing session evidence still prevents any allow.
  if (missingBaseProof && !(reviewWithoutSession && actor.kind === 'account')) return decision('deny', 'unauthenticated');
  if (!system && actor.kind === 'account'
    && (!membership?.active || membership.householdId !== ctx.householdId || membership.accountId !== actor.id)) {
    return decision('deny', 'forbidden');
  }
  if (actor.kind === 'account' && membership?.roles?.includes('instruct-only')
      && !instructionAccountActions.has(action.id)) return decision('deny', 'forbidden');
  if ((action.authority === 'admin' || action.id.startsWith('admin.')) && (actor.kind !== 'account' || !adultAdmin(membership))) {
    // An administrator-level permission is an adult administrator's. The one other way
    // to it is a household role holding a pattern that covers it: the role carries that
    // permission to an adult of the household, and makes them an administrator of nothing.
    const usable = actor.kind === 'account' && membership?.ageClass === 'adult' && Array.isArray(policy?.grants)
      && (!Object.hasOwn(policy, 'householdId') || policy.householdId === resource.householdId);
    if (!usable || resolveGrants(ctx, action, resource, policy, evaluator).delegated !== true) return decision('deny', 'forbidden');
  }
  if (action.authority === 'owner' && (actor.kind !== 'account' || !adultAdmin(membership)
    || !membership.roles.includes('owner'))) return decision('deny', 'forbidden');
  if (action.relationship === 'subject' && resource.ownerId !== membership?.personId
    && !delegationMatches(ctx, action, resource)) return decision('deny', 'forbidden');
  if (action.relationship === 'device-owner' && (!membership?.active || membership.householdId !== ctx.householdId
      || membership.personId !== resource.ownerId || (actor.kind === 'device' &&
        (ctx.deviceOwner?.personId !== membership.personId || ctx.deviceOwner?.accountId !== membership.accountId)))) {
    return decision('deny', 'forbidden');
  }
  if (['device', 'service'].includes(actor.kind) && !(ctx.credentialGrants ?? []).some(grant => grant.action === action.id
    && matchesTarget(grant.resource, resource))) return decision('deny', 'forbidden');

  if (!policy || !Array.isArray(policy.grants)) return decision('unavailable', 'policy_adapter_unavailable');
  if (Object.hasOwn(policy, 'householdId') && policy.householdId !== resource.householdId) {
    return decision('unavailable', 'policy_adapter_unavailable');
  }
  const grants = resolveGrants(ctx, action, resource, policy, evaluator);
  const open = actor.kind === 'anonymous' && action.proof.includes('open');
  if (grants.effect === 'deny' && !(open && grants.reason === 'forbidden')) return decision('deny', grants.reason);

  if (missingBaseProof) return decision('deny', 'unauthenticated');
  if (open || action.proof.some(kind => kind !== 'open' && hasProof(kind))) return decision('allow', 'granted');
  const expectedChallenges = action.proof.filter(kind => challengeProofs.has(kind));
  if (expectedChallenges.length) {
    return expectedChallenges.some(kind => ctx.availableProofs?.includes(kind))
      ? decision('challenge', 'approval_required')
      : decision('unavailable', 'policy_adapter_unavailable');
  }
  return decision('deny', 'forbidden');
}
