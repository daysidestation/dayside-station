import { describeRoles } from '../domain/roleGrants.mjs';
import { requireRecentProof } from './RecentProof.mjs';

const denied = { status: 403 };
const stale = { status: 409 };
const unavailable = { status: 503 };

export function createAdministration({ hash, policies, directory, accessService, current, audit, actions, services, history, permissions = () => [], catalogVersion = () => null, clock = Date.now }) {
  const pending = new Map();

  async function authorized(identity, action, effect, dispatch, mode = 'live') {
    if (!identity?.householdId || identity.actor?.kind !== 'account'
        || identity.membership?.householdId !== identity.householdId
        || !identity.membership.roles.some(role => ['admin', 'owner'].includes(role))) return denied;
    const { householdId } = identity;
    try {
      const ctx = { ...identity, surface: 'browser' };
      const revalidate = () => current(identity);
      if (dispatch) return await dispatch({ ctx, revalidate, invoke: effect });
      const trace = accessService.telemetry.start({ mode });
      return await trace.run(() => accessService.runAuthorized({
        ctx, action,
        resource: action === 'admin.enter' ? { type: 'app', id: 'admin', householdId } : { type: 'policy', id: householdId, householdId },
        revalidate, telemetryTrace: trace,
      }, input => effect(input, trace)), result => {
        if (result?.status === 409) return { effect: 'deny', reason: 'stale_revision' };
        if (result?.status === 403) return { effect: 'deny', reason: 'forbidden' };
        if (result?.status === 503) return { effect: 'unavailable', reason: 'store_unreadable' };
      });
    } catch (error) {
      if (error.code === 'stale_revision') return stale;
      if (error.code === 'store_unreadable') return unavailable;
      return denied;
    }
  }

  function reviewState(householdId) {
    const policy = policies.readForDecision(householdId);
    const roster = directory.snapshot(householdId);
    const members = roster.members.filter(m => m.active && m.householdId === householdId
      && directory.member(householdId, m.personId)?.personId === m.personId);
    const delegated = services(householdId);
    const enabled = actions(householdId, delegated);
    const version = hash([policy, roster.revision, members, delegated, enabled, permissions(householdId), catalogVersion()]);
    return { policy, members, enabled, delegated, version };
  }

  function review(identity, action, effect, mode) {
    return authorized(identity, action, async (_input, trace) => {
      const { householdId } = identity;
      const state = reviewState(householdId);
      const { policy, members } = state;
      const changeDecision = await accessService.explain({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, policy,
      });
      const canChange = changeDecision.effect === 'allow' && !changeDecision.conditional
        && requireRecentProof(identity.session, 'grants.change', clock()) === 'allow';
      const editable = (member, descriptor) => canChange && descriptor?.editable === true && member.ageClass === 'adult'
        && !!member.accountId && member.accountId !== identity.actor.id
        && directory.forAccount(householdId, member.accountId)?.personId === member.personId;
      const contextFor = membership => {
        // Only the authenticated viewer has a verified session. Remote member reviews
        // supply no session or membership evidence to the shared evaluator.
        return membership.accountId === identity.actor.id
          ? { ...identity, surface: 'browser' }
          : { householdId, actor: { kind: 'account', id: membership.accountId }, surface: 'browser' };
      };
      const resourceFor = async (membership, descriptor) => descriptor.resolveResource
        ? await descriptor.resolveResource(contextFor(membership)) ?? descriptor.resource
        : { ...descriptor.resource, ownerId: descriptor.relationship === 'subject' ? membership.personId : null };
      const permission = async (membership, descriptor, snapshot = policy, resource) => {
        const ctx = contextFor(membership);
        resource ??= await resourceFor(membership, descriptor);
        const effective = await accessService.explain({ ctx, action: descriptor.id, resource, policy: snapshot });
        const grant = effective.matchedGrants ?? { effect: 'deny', reason: effective.reason, sources: [], revision: effective.policyRevision };
        const access = !membership.accountId || membership.ageClass !== 'adult' ? 'unavailable'
          : effective.conditional || effective.effect === 'challenge' ? 'conditional'
            : effective.effect === 'allow' ? 'allowed' : effective.effect === 'unavailable' ? 'unavailable' : 'denied';
        return { ...grant, access, effective: {
          effect: effective.effect, reason: effective.reason, policyRevision: effective.policyRevision, conditional: effective.conditional,
        } };
      };
      return effect({ householdId, ...state, permission, editable, resourceFor, canChange, trace });
    }, null, mode);
  }

  function inspect(identity, { catalogAvailable = false } = {}) {
    return review(identity, 'admin.enter', async ({ householdId, policy, members, enabled, permission, editable, delegated, canChange }) => ({
      householdId, revision: policy.revision, canChange, catalogAvailable,
      ...(catalogAvailable ? { roles: describeRoles(policy, permissions(householdId), { validatePermissions: false }) } : {}),
      services: delegated, history: history(householdId),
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

  const same = (left, right) => hash(left) === hash(right);

  function personalChange(policy, member, action, effect) {
    const id = 'personal.' + hash([policy.householdId ?? member.householdId, member.personId, action]);
    const previous = policy.grants.find(g => g.id === id);
    if (previous && (previous.mandatory || previous.resource || previous.scope !== 'household'
        || previous.action !== action || previous.grantee.kind !== 'person' || previous.grantee.id !== member.personId)) return null;
    const grants = policy.grants.filter(g => g.id !== id);
    if (effect !== 'inherit') grants.push({
      id, action, effect, grantee: { kind: 'person', id: member.personId }, scope: 'household', mandatory: false,
    });
    return { ...policy, grants };
  }

  async function prepare(identity, candidate, state) {
    const { householdId, policy, members, enabled, permission, editable, resourceFor } = state;
    if (!candidate || candidate.householdId !== householdId
        || requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
    const restore = candidate.kind === 'restore';
    let next = policy;
    let normalized;
    const edits = [];
    if (restore) {
      if (Object.keys(candidate).some(key => !['householdId', 'kind', 'sourceRevision'].includes(key))
          || !Number.isSafeInteger(candidate.sourceRevision) || candidate.sourceRevision < 0) return denied;
      normalized = { householdId, kind: 'restore', sourceRevision: candidate.sourceRevision };
      const snapshot = policies.recoverySnapshot?.(householdId, candidate.sourceRevision);
      if (!snapshot) return stale;
      // Every changed editable field must pass its current mutation validator.
      // Personal exceptions are the supported edit at this point; other fields
      // have their own authority and target validators when enabled.
      if (['bindings', 'groupProfiles', 'roles', 'assignments', 'groups'].some(field => !same(policy[field] ?? [], snapshot[field] ?? []))) return denied;
      const old = new Map(policy.grants.map(g => [g.id, g]));
      const wanted = new Map(snapshot.grants.map(g => [g.id, g]));
      for (const id of new Set([...old.keys(), ...wanted.keys()])) {
        const before = old.get(id), after = wanted.get(id);
        if (same(before ?? null, after ?? null)) continue;
        const grant = after ?? before;
        if ([before, after].some(g => g && (g.mandatory || g.resource || g.scope !== 'household' || g.grantee.kind !== 'person'
            || g.id !== 'personal.' + hash([householdId, g.grantee.id, g.action])))) return denied;
        edits.push({ personId: grant.grantee.id, action: grant.action, effect: after?.effect ?? 'inherit' });
      }
    } else {
      if (Object.keys(candidate).some(key => !['householdId', 'personId', 'action', 'effect'].includes(key))) return denied;
      const { personId, action, effect } = candidate;
      normalized = { householdId, personId, action, effect };
      edits.push({ personId, action, effect });
    }
    const affected = [];
    for (const { personId, action, effect } of edits) {
      const member = members.find(m => m.personId === personId);
      const descriptor = enabled.find(row => row.id === action);
      if (!member || !editable(member, descriptor) || !['allow', 'deny', 'inherit'].includes(effect)) return denied;
      next = personalChange(next, member, action, effect);
      if (!next) return denied;
      affected.push({ member, descriptor });
    }
    const changes = [];
    for (const { member, descriptor } of affected) {
      const resource = await resourceFor(member, descriptor);
      changes.push({ subject: { kind: 'person', id: member.personId }, action: descriptor.id, resource,
        before: await permission(member, descriptor, policy, resource), after: await permission(member, descriptor, next, resource) });
    }
    const diff = restore ? { kind: 'restore', sourceRevision: candidate.sourceRevision }
      : { personId: candidate.personId, action: candidate.action, effect: candidate.effect, before: changes[0].before, after: changes[0].after };
    return { normalized, next, diff, changes };
  }

  function change(identity, candidate, revision, expectedDigest) {
    return review(identity, 'grants.change', async state => {
      const { householdId, policy, version, trace } = state;
      if (revision !== policy.revision) return stale;
      if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
      if (expectedDigest !== undefined && pending.get(expectedDigest)?.version !== version) return stale;
      const prepared = await prepare(identity, candidate, state);
      if (prepared.status) return prepared;
      const { normalized, next, diff, changes } = prepared;
      const actor = { realActor: identity.actor.id, effectiveActor: identity.actor.id };
      const digest = hash([actor, identity.session.id, householdId, version, normalized, next, changes]);
      if (expectedDigest === undefined) {
        if (reviewState(householdId).version !== version) return stale;
        if (pending.size >= 256) pending.delete(pending.keys().next().value);
        pending.set(digest, { candidate: normalized, version });
        return { digest, diff, changes };
      }
      if (digest !== expectedDigest) return stale;
      // Explanation can await proof and domain lookups. Reauthorize at the
      // actual write boundary and reject any changed policy or directory.
      return accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, revalidate: () => current(identity), telemetryTrace: trace,
      }, () => {
        if (reviewState(householdId).version !== version) return stale;
        if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
        const receipt = audit({ householdId, ...actor, action: 'grants.change', effect: 'allow', reason: 'granted', policyRevision: revision });
        if (typeof receipt !== 'string' || !receipt) return denied;
        if (current(identity) !== true || requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
        if (reviewState(householdId).version !== version) return stale;
        const updated = policies.activate(householdId, revision, next, {
          receipt, at: clock(), ...actor,
          subjects: [...new Map(changes.map(row => [hash(row.subject), row.subject])).values()],
          actions: [...new Set(changes.map(row => row.action))],
          scopes: changes.map(({ action, resource }) => ({ action, resource })),
          ...(normalized.kind === 'restore' ? { sourceRevision: normalized.sourceRevision } : {}),
        });
        pending.delete(digest);
        return { revision: updated.revision };
      });
    }, expectedDigest === undefined ? 'simulation' : 'live');
  }

  return {
    inspect,
    catalog: (identity, dispatch) => authorized(identity, 'admin.enter', () => ({ permissions: permissions(identity.householdId) }), dispatch),
    preview: (identity, candidate, revision) => change(identity, candidate, revision),
    activate: (identity, digest, revision) => change(identity, pending.get(digest)?.candidate, revision, digest ?? null),
  };
}
