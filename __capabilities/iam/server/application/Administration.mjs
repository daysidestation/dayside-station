import { requireRecentProof } from './RecentProof.mjs';

const denied = { status: 403 };
const stale = { status: 409 };

export function createAdministration({ hash, policies, directory, accessService, current, audit, actions, services, history, permissions = () => [], clock = Date.now }) {
  const pending = new Map();

  async function authorized(identity, action, effect, dispatch) {
    if (!identity?.householdId || identity.actor?.kind !== 'account'
        || identity.membership?.householdId !== identity.householdId
        || !identity.membership.roles.some(role => ['admin', 'owner'].includes(role))) return denied;
    const { householdId } = identity;
    try {
      const ctx = { ...identity, surface: 'browser' };
      const revalidate = () => current(identity);
      if (dispatch) return await dispatch({ ctx, revalidate, invoke: effect });
      return await accessService.runAuthorized({
        ctx, action,
        resource: action === 'admin.enter' ? { type: 'app', id: 'admin', householdId } : { type: 'policy', id: householdId, householdId },
        revalidate,
      }, effect);
    } catch (error) {
      return error.code === 'stale_revision' ? stale : denied;
    }
  }

  function review(identity, action, effect) {
    return authorized(identity, action, async () => {
      const { householdId } = identity;
      const policy = policies.readForDecision(householdId);
      const members = directory.snapshot(householdId).members.filter(m => m.active && m.householdId === householdId
        && directory.member(householdId, m.personId)?.personId === m.personId);
      const delegated = services(householdId);
      const enabled = actions(householdId, delegated);
      const changeDecision = await accessService.explain({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, policy,
      });
      const canChange = changeDecision.effect === 'allow' && !changeDecision.conditional
        && requireRecentProof(identity.session, 'grants.change', clock()) === 'allow';
      const editable = (member, descriptor) => canChange && descriptor?.editable === true && member.ageClass === 'adult'
        && !!member.accountId && member.accountId !== identity.actor.id
        && directory.forAccount(householdId, member.accountId)?.personId === member.personId;
      const permission = async (membership, descriptor, snapshot = policy) => {
        // Only the authenticated viewer has a verified session. Remote member reviews
        // supply no session or membership evidence to the shared evaluator.
        const ctx = membership.accountId === identity.actor.id
          ? { ...identity, surface: 'browser' }
          : { householdId, actor: { kind: 'account', id: membership.accountId }, surface: 'browser' };
        const resource = descriptor.resolveResource
          ? await descriptor.resolveResource(ctx) ?? descriptor.resource
          : { ...descriptor.resource, ownerId: descriptor.relationship === 'subject' ? membership.personId : null };
        const effective = await accessService.explain({ ctx, action: descriptor.id, resource, policy: snapshot });
        const grant = effective.matchedGrants ?? { effect: 'deny', reason: effective.reason, sources: [], revision: effective.policyRevision };
        const access = !membership.accountId || membership.ageClass !== 'adult' ? 'unavailable'
          : effective.conditional || effective.effect === 'challenge' ? 'conditional'
            : effective.effect === 'allow' ? 'allowed' : effective.effect === 'unavailable' ? 'unavailable' : 'denied';
        return { ...grant, access, effective: {
          effect: effective.effect, reason: effective.reason, policyRevision: effective.policyRevision, conditional: effective.conditional,
        } };
      };
      return effect({ householdId, policy, members, enabled, permission, editable, delegated });
    });
  }

  function inspect(identity) {
    return review(identity, 'admin.enter', async ({ householdId, policy, members, enabled, permission, editable, delegated }) => ({
      householdId, revision: policy.revision, services: delegated, history: history(householdId),
      permissions: await Promise.all(members.flatMap(member => enabled.map(async descriptor => ({
        personId: member.personId, editable: editable(member, descriptor), action: descriptor.id,
        service: descriptor.resource.type === 'service' ? descriptor.resource.id : null,
        ...(descriptor.serviceId ? { serviceId: descriptor.serviceId, effects: descriptor.effects } : {}),
        ...await permission(member, descriptor),
        exceptions: policy.grants.filter(g => g.action === descriptor.id && g.grantee.kind === 'person'
          && g.grantee.id === member.personId).map(g => ({ id: g.id, effect: g.effect })),
      })))),
    }));
  }

  function change(identity, candidate, revision, expectedDigest) {
    return review(identity, 'grants.change', async ({ householdId, policy, members, enabled, permission, editable }) => {
      if (revision !== policy.revision) return stale;
      if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
      const { personId, action, effect } = candidate ?? {};
      const member = members.find(m => m.personId === personId);
      const descriptor = enabled.find(row => row.id === action);
      if (!member || !editable(member, descriptor) || householdId !== candidate.householdId
          || !['allow', 'deny', 'inherit'].includes(effect)) return denied;
      const id = 'personal.' + hash([householdId, personId, action]);
      const previous = policy.grants.find(g => g.id === id);
      if (previous && (previous.mandatory || previous.resource || previous.scope !== 'household'
          || previous.action !== action || previous.grantee.kind !== 'person' || previous.grantee.id !== personId)) return denied;
      const grants = policy.grants.filter(g => g.id !== id);
      if (effect !== 'inherit') grants.push({
        id, action, effect, grantee: { kind: 'person', id: personId }, scope: 'household', mandatory: false,
      });
      const next = { ...policy, grants };
      const diff = { personId, action, effect, before: await permission(member, descriptor), after: await permission(member, descriptor, next) };
      const digest = hash([identity.actor.id, identity.session.id, householdId, revision, policy.installationRevision, member.accountId, member.revision, diff]);
      if (expectedDigest === undefined) {
        if (pending.size >= 256) pending.delete(pending.keys().next().value);
        pending.set(digest, { householdId, personId, action, effect });
        return { digest, diff };
      }
      if (digest !== expectedDigest) return stale;
      // Explanation can await proof and domain lookups. Reauthorize at the
      // actual write boundary and reject a changed snapshot or member.
      return accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, revalidate: () => current(identity),
      }, () => {
        const latest = policies.readForDecision(householdId);
        const target = directory.forAccount(householdId, member.accountId);
        if (latest.revision !== revision || latest.installationRevision !== policy.installationRevision
            || target?.personId !== member.personId || target.revision !== member.revision) return stale;
        if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
        if (!audit({ householdId, realActor: identity.actor.id, effectiveActor: identity.actor.id,
          action: 'grants.change', effect: 'allow', reason: 'granted', policyRevision: revision })) return denied;
        const updated = policies.activate(householdId, revision, next);
        pending.delete(digest);
        return { revision: updated.revision };
      });
    });
  }

  return {
    inspect,
    catalog: (identity, dispatch) => authorized(identity, 'admin.enter', () => ({ permissions: permissions(identity.householdId) }), dispatch),
    preview: (identity, candidate, revision) => change(identity, candidate, revision),
    activate: (identity, digest, revision) => pending.has(digest)
      ? change(identity, pending.get(digest), revision, digest) : stale,
  };
}
