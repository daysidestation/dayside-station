import { requireRecentProof } from './RecentProof.mjs';
import { resolveGrants } from '../domain/resolveGrants.mjs';

const denied = { status: 403 };
const stale = { status: 409 };

export function previewBindings({ candidate, roster, bindings, period = null, currentPeriod = null }) {
  const valid = value => value === null || (value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 2 && typeof value.kind === 'string' && typeof value.id === 'string');
  if (!valid(period) || !valid(currentPeriod) || period?.kind !== currentPeriod?.kind || period?.id !== currentPeriod?.id) {
    return { ok: false, reason: 'period_changed' };
  }
  const errors = bindings.validateCandidate(candidate, roster);
  return errors?.length ? { ok: false, reason: 'invalid_candidate', errors } : { ok: true };
}

export function createAdministration({ hash, policies, directory, accessService, bindings, catalog, current, audit, actions, services, history, enrollments = () => [], credentialReady = () => false, hasEligibleSuccessor, transferOwnership, clock = Date.now }) {
  const pending = new Map();
  const pendingBindings = new Map();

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

  const groupId = group => 'group.' + hash([...group.profiles].sort());

  function choices(householdId, members, roster) {
    const refs = bindings?.catalogFor?.(householdId, roster);
    if (!refs || !catalog) return null;
    return {
      people: members.map(m => m.personId),
      roles: [...new Set(members.flatMap(m => m.roles))].sort(),
      actions: catalog.inventory().actions.filter(row => row.scope !== 'system' && !row.authority).map(row => row.id).sort(),
      profiles: refs.profiles ?? [], entitlements: refs.entitlements ?? [],
      gatesRevision: refs.gatesRevision, gatesDigest: refs.gatesDigest,
    };
  }

  function inspect(identity) {
    return authorized(identity, 'admin.enter', async ({ householdId, policy, members, enabled, permission, editable, delegated }) => {
      let roster;
      try { roster = await enrollments(identity); } catch { return { status: 503 }; }
      const membershipRoster = directory.snapshot(householdId);
      return {
        householdId, enrollments: roster, revision: policy.revision, services: delegated, history: history(householdId),
        bindings: policy.bindings ?? [], groupProfiles: (policy.groupProfiles ?? []).map(group => ({ ...group, id: groupId(group) })),
        bindingCatalog: choices(householdId, members, membershipRoster),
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

  function assignmentDraft(identity, operation, revision) {
    const { householdId } = identity;
    const policy = policies.readForDecision(householdId);
    if (revision !== policy.revision) return stale;
    const roster = directory.snapshot(householdId);
    const members = roster.members.filter(m => m.active && m.householdId === householdId
      && directory.member(householdId, m.personId)?.personId === m.personId);
    const options = choices(householdId, members, roster);
    if (!options || !operation || Object.keys(operation).some(k => !['kind', 'bindingId', 'binding', 'group'].includes(k))) return denied;
    const { kind, bindingId, binding, group } = operation;
    const candidate = { householdId, bindings: [...policy.bindings], groupProfiles: [...policy.groupProfiles] };
    let before = null;
    let after = null;
    let scopes;
    const currentPeriodFor = rule => {
      if (!rule?.period) return null;
      const definition = options.entitlements.find(row => row.capabilityId === rule.requiredEntitlement);
      return definition?.periods.find(row => row.kind === rule.period.kind && row.id === rule.period.id) ?? null;
    };
    if (group !== undefined) {
      if (kind !== 'add' || binding || bindingId !== undefined || !Array.isArray(group?.profiles)
          || ![...group.profiles, group.use].every(id => options.profiles.includes(id))) return denied;
      candidate.groupProfiles.push(group);
      after = group;
      const actions = new Map();
      for (const { action, resource, target } of policy.bindings) {
        const ambient = ['room', 'device'].includes(target.kind) ? target : undefined;
        actions.set(JSON.stringify([action, resource, ambient]), { action, resource, target: ambient });
      }
      scopes = [...actions.values()];
    } else {
      if (!bindingId || !['add', 'replace', 'remove'].includes(kind)) return denied;
      const index = candidate.bindings.findIndex(row => row.id === bindingId);
      if ((kind === 'add') !== (index < 0)) return denied;
      before = candidate.bindings[index] ?? null;
      if (kind === 'remove') {
        if (binding !== undefined) return denied;
        candidate.bindings.splice(index, 1);
      } else {
        if (binding?.id !== bindingId || !options.actions.includes(binding.action)) return denied;
        const { target, profileId, floorProfileId, requiredEntitlement, period } = binding;
        if (target?.kind === 'role' ? !options.roles.includes(target.id)
          : target?.kind !== 'person' || !options.people.includes(target.id)) return denied;
        if (binding.overridable !== undefined || (kind === 'add' && binding.resource !== undefined)) return denied;
        if (before && (before.action !== binding.action || before.target.kind !== target.kind || before.target.id !== target.id
            || JSON.stringify(before.resource) !== JSON.stringify(binding.resource))) return denied;
        if (requiredEntitlement) {
          if (!period) return denied;
          if (!options.entitlements.some(row => row.capabilityId === requiredEntitlement)) return denied;
        } else if (!options.profiles.includes(profileId ?? floorProfileId)) return denied;
        if (kind === 'add') candidate.bindings.push(binding);
        else candidate.bindings[index] = binding;
        after = binding;
      }
      scopes = [after ?? before];
    }
    const validation = previewBindings({ candidate, roster, bindings,
      period: binding?.period ?? null, currentPeriod: currentPeriodFor(binding) });
    if (!validation.ok) return validation.reason === 'period_changed' ? stale : { ...denied, errors: validation.errors };
    const decisions = bindings.impact({ policy, candidate, members, scopes, includeGroup: !!group });
    const diff = { kind, bindingId: bindingId ?? groupId(group), before, after };
    const digest = hash([identity.actor.id, identity.session.id, householdId, revision, policy.installationRevision,
      roster.revision, members.map(m => [m.personId, m.revision]), options.gatesRevision, options.gatesDigest,
      // A removal or replacement reviewed while an entitlement was current
      // needs a new review after expiry. An already expired rule can still be removed.
      currentPeriodFor(before), candidate, diff, decisions]);
    return { digest, revision, diff, decisions, candidate: { ...candidate, grants: policy.grants } };
  }

  function validEditor(identity) {
    return !!identity?.householdId && identity.actor?.kind === 'account' && !!identity.session?.id
      && identity.membership?.householdId === identity.householdId && identity.membership.active
      && identity.membership.accountId === identity.actor.id && identity.membership.ageClass === 'adult'
      && identity.membership.roles.some(role => ['admin', 'owner'].includes(role))
      && requireRecentProof(identity.session, 'grants.change', clock()) === 'allow' && current(identity);
  }

  async function previewAssignment(identity, operation, revision) {
    try {
      if (!validEditor(identity)) return denied;
      const decision = await accessService.previewPolicyChange({ ...identity, surface: 'browser' });
      if (!validEditor(identity) || decision.effect !== 'allow') return denied;
      if (decision.policyRevision !== revision) return stale;
      const draft = assignmentDraft(identity, operation, revision);
      if (draft.status) return draft;
      const { digest, diff, decisions } = draft;
      if (pendingBindings.size >= 256) pendingBindings.delete(pendingBindings.keys().next().value);
      pendingBindings.set(digest, { householdId: identity.householdId, actor: identity.actor.id, session: identity.session.id,
        revision, operation: structuredClone(operation) });
      return { digest, revision, diff, decisions };
    } catch (error) {
      return assignmentError(error);
    }
  }

  function assignmentError(error) {
    if (error.code === 'stale_revision') return stale;
    if (error.accessDecision?.effect === 'deny' || error.accessDecision?.effect === 'challenge') return denied;
    return { status: 503 };
  }

  async function activateAssignment(identity, digest, revision) {
    const staged = pendingBindings.get(digest);
    if (!staged || staged.revision !== revision || staged.householdId !== identity?.householdId
        || staged.actor !== identity.actor?.id || staged.session !== identity.session?.id) return stale;
    const { householdId, actor, operation } = staged;
    try {
      if (!validEditor(identity)) return denied;
      return await accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId },
        revalidate() {
          if (!validEditor(identity)) return false;
          // Reject changed impact before spending an approval.
          if (assignmentDraft(identity, operation, revision).digest !== digest) throw Object.assign(Error(), { code: 'stale_revision' });
          return true;
        },
      }, () => {
        // Revalidation may have yielded. Compare again in the synchronous write turn.
        const draft = assignmentDraft(identity, operation, revision);
        if (draft.digest !== digest || !validEditor(identity)) return stale;
        if (!audit({ householdId, realActor: actor, effectiveActor: actor, action: 'grants.change',
          effect: 'allow', reason: 'granted', policyRevision: revision })) return denied;
        const updated = policies.activate(householdId, revision, draft.candidate);
        pendingBindings.delete(digest);
        return { revision: updated.revision };
      });
    } catch (error) {
      return assignmentError(error);
    }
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
    const validateRoster = () => {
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
      let successor = null;
      if (successorId !== null) {
        successor = roster.members.find(member => member.personId === successorId && member.active);
        if (successorId === personId || !target.roles.includes('owner') || nextRoles.includes('owner') || !successor
            || successor.ageClass !== 'adult' || !successor.accountId
            || !credentialReady(householdId, successor)) return denied;
      }
      const members = roster.members.map(member => member.personId === personId
        ? { ...member, roles: nextRoles } : { ...member });
      if (target.roles.includes('owner') && !nextRoles.includes('owner')
          && !(successorId !== null && successor) && !hasEligibleSuccessor?.(members, personId)) return denied;
      return { roster, target, nextRoles };
    };
    const revalidateRoster = () => {
      if (!current(identity)) return false;
      const checked = validateRoster();
      if (checked.status) {
        const code = checked.status === stale.status ? 'stale_revision' : 'forbidden';
        throw Object.assign(new Error('Membership change is no longer eligible'), { code });
      }
      return checked.roster;
    };
    try {
      return await accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'household.assign',
        resource: { type: 'person', id: personId, ownerId: personId, householdId },
        revalidate: revalidateRoster,
      }, () => {
        if (requireRecentProof(identity.session, 'household.assign', clock()) !== 'allow') return denied;
        const checked = validateRoster();
        if (checked.status) return checked;
        const { roster, target, nextRoles } = checked;

        const revision = roster.revision + 1;
        let members = roster.members.map(member => member.personId === personId
          ? { ...member, roles: nextRoles, revision } : { ...member });
        if (successorId !== null) {
          const successor = members.find(member => member.personId === successorId && member.active);
          if (successorId === personId || !target.roles.includes('owner') || nextRoles.includes('owner') || !successor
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
    previewAssignment,
    activateAssignment,
    preview: (identity, candidate, revision) => change(identity, candidate, revision),
    activate: (identity, digest, revision) => pending.has(digest)
      ? change(identity, pending.get(digest), revision, digest) : stale,
  };
}
