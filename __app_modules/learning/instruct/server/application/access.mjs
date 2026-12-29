// Only IAM's authenticated account identity, never a selected School profile.
export function authorize(ctx, action, target) {
  const { actor, membership, session, householdId, evidence } = ctx ?? {};
  const current = target?.householdId && householdId === target.householdId
    && actor?.kind === 'account' && actor.id && membership?.accountId === actor.id
    && membership.householdId === householdId && membership.active === true
    && membership.ageClass === 'adult' && Array.isArray(membership.roles)
    && membership.roles.some(role => role === 'owner' || role === 'admin')
    && session?.id && Array.isArray(evidence) && evidence.some(proof =>
      proof?.kind === 'session' && proof.ref === session.id && Number.isFinite(proof.expiresAt)
      && proof.expiresAt > target.now);
  return current && ['instruct.today.read', 'instruct.people.read'].includes(action) ? 'allow' : 'deny';
}
