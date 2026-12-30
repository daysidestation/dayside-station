export { RevokeInstructionAccess } from './usecases/RevokeInstructionAccess.mjs';
export { ResolveInstructionAccess } from './usecases/ResolveInstructionAccess.mjs';

// Only IAM's authenticated account identity, never a selected School profile.
export function authorize(ctx, action, target) {
  const { actor, membership, session, householdId, evidence } = ctx ?? {};
  const current = target?.householdId && householdId === target.householdId
    && actor?.kind === 'account' && actor.id && membership?.accountId === actor.id
    && membership.householdId === householdId && membership.active === true
    && membership.ageClass === 'adult' && Array.isArray(membership.roles)
    && !membership.roles.includes('instruct-only') && membership.roles.some(role => role === 'owner' || role === 'admin')
    && session?.id && Array.isArray(evidence) && evidence.some(proof =>
      proof?.kind === 'session' && proof.ref === session.id && Number.isFinite(proof.expiresAt)
      && proof.expiresAt > target.now);
  return current && ['grants.change', 'instruct.relationships.read', 'instruct.revoke.write', 'instruct.consent.write',
    'instruct.courses.read', 'instruct.today.read', 'instruct.people.read',
    'instruct.scores.read', 'instruct.scores.write', 'instruct.library.read', 'instruct.draft.write', 'instruct.publish.write', 'instruct.adopt.write', 'instruct.retire.write',
    'instruct.assignments.read', 'instruct.enrollments.read', 'instruct.enroll.write',
    'instruct.release.write', 'instruct.edit.write', 'instruct.launch.write', 'instruct.adjust.write',
    'instruct.observe.read', 'instruct.direct.write', 'instruct.sessions.read', 'instruct.sessions.write', 'instruct.reviews.read', 'instruct.resolve.write',
    'instruct.calls.read', 'instruct.calls.write'].includes(action) ? 'allow' : 'deny';
}

// The SPA decision and the specific operation must both be current. The handler
// also runs when inherited HTTP authorization is only observing requests.
export async function mayAccess(iam, identity, actions, target) {
  if (!iam || !actions.length || actions.some(action => authorize(identity, action, target) !== 'allow')) return false;
  const { householdId } = target;
  const ctx = { ...identity, surface: 'browser' };
  const entry = await iam.accessService.authorize(ctx, 'admin.enter', { type: 'app', id: 'admin', householdId });
  if (entry.effect !== 'allow' || !Number.isSafeInteger(entry.policyRevision)) return false;
  const app = await iam.accessService.authorize(ctx, 'instruct.enter', { type: 'app', id: 'instruct', householdId });
  if (app.effect !== 'allow' || app.policyRevision !== entry.policyRevision) return false;
  for (const action of actions) {
    const resource = action === 'grants.change' ? { type: 'policy', id: householdId, householdId }
      : { type: 'router', id: 'instruct', householdId };
    const decision = await iam.accessService.authorize(ctx, action, resource);
    if (decision.effect !== 'allow' || entry.policyRevision !== decision.policyRevision) return false;
  }
  return await iam.current(identity) === true;
}

export function mayRead(iam, identity, action, target) {
  return mayAccess(iam, identity, [action], target);
}
