import { resolveBindings, validateBindings } from '#domains/access/services/PolicyBindingResolver.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

export class ScopedPolicyBindings {
  #cache = new Map();

  constructor({ policies, memberships, catalogFor, guestFor = null }) {
    Object.assign(this, { policies, memberships, catalogFor, guestFor });
  }

  #audience(ctx, roster, audience) {
    const canonical = [];
    for (const participant of audience) {
      if (!participant || (participant.householdId !== undefined && participant.householdId !== ctx.householdId)) return null;
      const person = participant.person;
      if (person === null || person?.kind === 'anonymous') {
        canonical.push({ guestKind: 'unnamed' });
      } else if (person?.kind === 'user') {
        const current = roster?.members.find(member => member.active && member.householdId === ctx.householdId && member.personId === person.id);
        if (!current) return null;
        canonical.push(current);
      } else if (person?.kind === 'guest' && isAccessIdentifier(person.id) && this.guestFor?.(ctx.householdId, person.id)?.active) {
        canonical.push({ guestId: person.id, guestKind: 'named' });
      } else {
        return null;
      }
    }
    return canonical;
  }

  resolve({ ctx, action, resource = null, audience = ctx.participants ?? [] }) {
    const { householdId } = ctx;
    const policy = this.policies.read(householdId);
    const installationPolicy = this.policies.read(null);
    const roster = this.memberships.snapshot(householdId);
    const canonical = this.#audience(ctx, roster, audience);
    if (!canonical) return Object.freeze({ effect: 'deny', reason: 'audience_unavailable', revision: policy.revision });
    const members = canonical.map(member => [member.personId ?? null, member.revision ?? null, member.guestKind ?? null, member.guestId ?? null]);
    const key = JSON.stringify([
      householdId, policy.revision, installationPolicy.revision, roster?.revision ?? 0, action, ctx.surface ?? null,
      Boolean(resource), resource?.householdId ?? null, resource?.type ?? null, resource?.id ?? null, resource?.ownerId ?? null,
      ctx.deviceId ?? null, ctx.roomId ?? null, ctx.activity?.id ?? null, ctx.activity?.revision ?? null, members,
    ]);
    if (this.#cache.has(key)) return this.#cache.get(key);
    const resolved = resolveBindings({ ctx, action, resource, audience: canonical, policy, installationPolicy });
    const resolution = Object.freeze({ ...resolved, rosterRevision: roster?.revision ?? 0 });
    if (this.#cache.size >= 512) this.#cache.delete(this.#cache.keys().next().value);
    this.#cache.set(key, resolution);
    return resolution;
  }

  // Compare only validated candidates. Reuse one installation snapshot for all
  // rows and keep unpublished results out of the live decision cache.
  impact({ policy, candidate, members, scopes, includeGroup }) {
    const { householdId } = policy;
    const installationPolicy = this.policies.read(null);
    const decisions = [];
    for (const { action, resource: selector, target } of scopes) {
      const resource = selector ? { ...selector, householdId } : null;
      const ctx = { householdId, roomId: target?.kind === 'room' ? target.id : null,
        deviceId: target?.kind === 'device' ? target.id : null };
      const compare = (personId, audience) => {
        const params = { ctx, action, resource, audience, installationPolicy };
        decisions.push({ personId, action, resource,
          before: resolveBindings({ ...params, policy }),
          after: resolveBindings({ ...params, policy: { ...policy, ...candidate, revision: policy.revision + 1 } }),
        });
      };
      for (const member of members) compare(member.personId, [member]);
      if (includeGroup && members.length > 1) compare(null, members);
    }
    return decisions;
  }

  isCurrent(householdId, resolution) {
    return resolution.revision === this.policies.read(householdId).revision
      && resolution.installationRevision === this.policies.read(null).revision
      && resolution.rosterRevision === (this.memberships.snapshot(householdId)?.revision ?? 0);
  }

  invalidate(householdId) {
    const prefix = '[' + JSON.stringify(householdId) + ',';
    for (const key of this.#cache.keys()) {
      if (key.startsWith(prefix)) this.#cache.delete(key);
    }
  }

  validateCandidate(candidate, roster = this.memberships.snapshot(candidate.householdId)) {
    if (!candidate.bindings?.length && !candidate.groupProfiles?.length) return validateBindings(candidate);
    const catalog = this.catalogFor?.(candidate.householdId, roster);
    if (!catalog) return [{ field: 'bindings', code: 'invalid_binding' }];
    return validateBindings(candidate, catalog);
  }

  assertValidCandidate(candidate, roster) {
    const errors = this.validateCandidate(candidate, roster);
    if (errors.length) {
      const code = errors.some(error => error.code === 'ambiguous_binding') ? 'ambiguous_binding' : 'invalid_binding';
      throw new ValidationError('Invalid policy assignments', { code, details: errors });
    }
  }

  assertValidMembership(householdId, proposed) {
    this.assertValidCandidate(this.policies.read(householdId), proposed);
  }
}
