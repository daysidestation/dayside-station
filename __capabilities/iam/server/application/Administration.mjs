import { requireRecentProof } from './RecentProof.mjs';
import { resolveGrants } from '../domain/resolveGrants.mjs';

const denied = { status: 403 };
const stale = { status: 409 };

export function createAdministration({ hash, policies, directory, accessService, current, audit, actions, services, history, enrollments = () => [], credentialReady = () => false, hasEligibleSuccessor, transferOwnership, clock = Date.now }) {
  const pending = new Map();

  async function authorized(identity, action, effect) {
    if (!identity?.householdId || identity.actor?.kind !== 'account'
        || identity.membership?.householdId !== identity.householdId
        || !identity.membership.roles.some(role => ['admin', 'owner'].includes(role))) return denied;
    const { householdId } = identity;
    try {
      return await accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action,
        resource: action === 'admin.enter' ? { type: 'app', id: 'admin', householdId } : { type: 'policy', id: householdId, householdId },
        revalidate: () => current(identity),
      }, () => {
        const policy = policies.readForDecision(householdId);
        const members = directory.snapshot(householdId).members.filter(m => m.active && m.householdId === householdId
          && directory.member(householdId, m.personId)?.personId === m.personId);
        const delegated = services(householdId);
        const enabled = actions(householdId, delegated);
        const canChange = action === 'grants.change' || resolveGrants(identity,
          { id: 'grants.change', scope: 'household' }, { type: 'policy', id: householdId, householdId }, policy).effect === 'allow';
        const editable = (member, descriptor) => canChange && descriptor?.editable === true && member.ageClass === 'adult'
          && !!member.accountId && member.accountId !== identity.actor.id
          && directory.forAccount(householdId, member.accountId)?.personId === member.personId;
        const permission = (membership, descriptor, snapshot = policy) => {
          const ctx = { householdId, membership, actor: { kind: 'account', id: membership.accountId } };
          const resource = { ...descriptor.resource, ownerId: descriptor.relationship === 'subject' ? membership.personId : null };
          const grant = resolveGrants(ctx, descriptor, resource, snapshot);
          // A grant cannot establish session, resource, proof or domain checks for another person.
          const unavailable = !membership.accountId || membership.ageClass !== 'adult';
          const roleBlocked = descriptor.authority && !membership.roles.some(role =>
            role === 'owner' || (descriptor.authority === 'admin' && role === 'admin'));
          const conditional = grant.effect === 'allow' || (grant.reason === 'forbidden'
            && (!resource.id || descriptor.id === 'integration.configure'));
          const access = unavailable ? 'unavailable' : roleBlocked || !conditional ? 'denied' : 'conditional';
          return { ...grant, access };
        };
        return effect({ householdId, policy, members, enabled, permission, editable, delegated });
      });
    } catch (error) {
      if (error.code === 'stale_revision') return stale;
      if (error.code === 'store_unreadable') return { status: 503 };
      return denied;
    }
  }

  function inspect(identity) {
    return authorized(identity, 'admin.enter', async ({ householdId, policy, members, enabled, permission, editable, delegated }) => {
      let roster;
      try { roster = await enrollments(identity); } catch { return { status: 503 }; }
      const membershipRoster = directory.snapshot(householdId);
      return {
        householdId, enrollments: roster, revision: policy.revision, services: delegated, history: history(householdId),
        membershipRevision: membershipRoster.revision,
        canAssignMembership: identity.membership.roles.includes('owner'),
        memberships: membershipRoster.members.filter(member => member.active).map(member => ({
          personId: member.personId, alias: member.alias, ageClass: member.ageClass, roles: [...member.roles],
          eligibleOwner: member.ageClass === 'adult' && Boolean(member.accountId && credentialReady(householdId, member)),
        })),
        permissions: members.flatMap(member => enabled.map(descriptor => ({
          personId: member.personId, editable: editable(member, descriptor), action: descriptor.id,
          service: descriptor.resource.type === 'service' ? descriptor.resource.id : null,
          ...permission(member, descriptor),
          exceptions: policy.grants.filter(g => g.action === descriptor.id && g.grantee.kind === 'person'
            && g.grantee.id === member.personId).map(g => ({ id: g.id, effect: g.effect })),
        }))),
      };
    });
  }

  function change(identity, candidate, revision, expectedDigest) {
    return authorized(identity, 'grants.change', ({ householdId, policy, members, enabled, permission, editable }) => {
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
      const diff = { personId, action, effect, before: permission(member, descriptor), after: permission(member, descriptor, next) };
      const digest = hash([identity.actor.id, identity.session.id, householdId, revision, policy.installationRevision, member.accountId, member.revision, diff]);
      if (expectedDigest === undefined) {
        if (pending.size >= 256) pending.delete(pending.keys().next().value);
        pending.set(digest, { householdId, personId, action, effect });
        return { digest, diff };
      }
      if (digest !== expectedDigest) return stale;
      if (!audit({ householdId, realActor: identity.actor.id, effectiveActor: identity.actor.id,
        action: 'grants.change', effect: 'allow', reason: 'granted', policyRevision: revision })) return denied;
      const updated = policies.activate(householdId, revision, next);
      pending.delete(digest);
      return { revision: updated.revision };
    });
  }

  async function assignMembership(identity, input = {}) {
    const { personId, roles, expectedRevision, successorId = null } = input;
    const householdId = identity?.householdId;
    if (!householdId || typeof personId !== 'string' || !Array.isArray(roles)
        || !roles.every(role => typeof role === 'string') || !Number.isSafeInteger(expectedRevision)
        || (successorId !== null && typeof successorId !== 'string')) return denied;
    if (!identity || identity.actor?.kind !== 'account' || identity.membership?.active !== true
        || identity.membership.ageClass !== 'adult' || identity.membership.householdId !== householdId
        || identity.membership.accountId !== identity.actor.id || !identity.membership.roles.includes('owner')) return denied;
    try {
      return await accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'household.assign',
        resource: { type: 'person', id: personId, ownerId: personId, householdId },
        revalidate: () => current(identity),
      }, () => {
        if (requireRecentProof(identity.session, 'household.assign', clock()) !== 'allow') return denied;
        const roster = directory.snapshot(householdId);
        if (!roster || roster.revision !== expectedRevision) return stale;
        const target = roster.members.find(member => member.personId === personId && member.active);
        if (!target || target.householdId !== householdId) return denied;
        const nextRoles = [...new Set(roles)];
        const allowedRole = role => ['member', 'admin', 'owner'].includes(role)
          || /^guardian\.[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(role);
        if (nextRoles.some(role => !allowedRole(role)) || nextRoles.includes('installation-owner')
            || nextRoles.includes('installation-admin')) return denied;
        if (nextRoles.some(role => ['admin', 'owner'].includes(role))
            && (target.ageClass !== 'adult' || !target.accountId || !credentialReady(householdId, target))) return denied;

        const revision = roster.revision + 1;
        let members = roster.members.map(member => member.personId === personId
          ? { ...member, roles: nextRoles, revision } : { ...member });
        if (successorId !== null) {
          const successor = members.find(member => member.personId === successorId && member.active);
          if (!target.roles.includes('owner') || nextRoles.includes('owner') || !successor
              || successor.ageClass !== 'adult' || !successor.accountId
              || !credentialReady(householdId, successor)) return denied;
          members = transferOwnership(roster.members, target, successor, revision)
            .map(member => member.personId === personId ? { ...member, roles: nextRoles } : member);
        }
        if (target.roles.includes('owner') && !nextRoles.includes('owner')
            && !hasEligibleSuccessor?.(members, personId)) return denied;
        directory.memberships.write(householdId, { ...roster, revision, members });
        return { revision };
      });
    } catch (error) {
      if (error.code === 'stale_revision') return stale;
      if (error.code === 'store_unreadable') return { status: 503 };
      return denied;
    }
  }

  return {
    inspect,
    assignMembership,
    preview: (identity, candidate, revision) => change(identity, candidate, revision),
    activate: (identity, digest, revision) => pending.has(digest)
      ? change(identity, pending.get(digest), revision, digest) : stale,
  };
}
