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
  return current && ['instruct.courses.read', 'instruct.today.read', 'instruct.people.read'].includes(action) ? 'allow' : 'deny';
}

// The SPA decision and the specific read must both be current. The handler
// also runs when inherited HTTP authorization is only observing requests.
export async function mayRead(iam, identity, action, target) {
  if (!iam || authorize(identity, action, target) !== 'allow') return false;
  const { householdId } = target;
  const ctx = { ...identity, surface: 'browser' };
  const entry = await iam.accessService.authorize(ctx, 'admin.enter', { type: 'app', id: 'admin', householdId });
  if (entry.effect !== 'allow') return false;
  const read = await iam.accessService.authorize(ctx, action, { type: 'router', id: 'instruct', householdId });
  return read.effect === 'allow' && Number.isSafeInteger(entry.policyRevision)
    && entry.policyRevision === read.policyRevision && await iam.current(identity) === true;
}
