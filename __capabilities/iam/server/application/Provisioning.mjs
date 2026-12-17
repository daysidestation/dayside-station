import { resolveGrants } from '../domain/resolveGrants.mjs';
import { requireRecentProof } from './RecentProof.mjs';

const denied = Object.freeze({ ok: false });
const valid = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(value);

export class Provisioning {
  constructor({ delegation, authenticate, factorRevision, ceilings, clock, installationRolesFor, writeRole, policyFor = () => ({ revision: 0, grants: [] }) }) {
    Object.assign(this, { delegation, authenticate, factorRevision, ceilings, clock, installationRolesFor, writeRole, policyFor });
  }

  async #withActor(request, effect) {
    const first = this.authenticate(request);
    if (!first?.session?.id) return denied;
    const revision = await this.factorRevision(first.actor.id);
    const current = this.authenticate(request);
    if (!current || current.session.id !== first.session.id || first.actor.id !== current.actor.id
        || !Number.isSafeInteger(revision) || revision < 1 || current.session.factorRevision !== revision
        || requireRecentProof(current.session, 'grants.change', this.clock()) !== 'allow') return denied;
    const state = this.delegation.snapshot();
    const membership = this.delegation.member(state, current.membership.personId);
    const { actor } = current;
    if (actor.kind !== 'account' || membership?.ageClass !== 'adult' || membership.accountId !== actor.id
        || membership.householdId !== current.membership.householdId) return denied;
    const primary = state.homes.find(home => home.primary);
    const installationRoles = this.installationRolesFor(membership, primary?.householdId);
    return effect({ actor, state, membership, installationRoles, householdId: membership.householdId });
  }

  #allowed(ctx, action, resource, roles, system = false) {
    const role = roles.find(id => (system ? ctx.installationRoles : ctx.membership.roles).includes(id));
    if (!role) return false;
    const scope = system ? 'system' : 'household';
    const householdId = system ? null : ctx.householdId;
    const policy = this.policyFor(householdId);
    const baseline = { id: 'launch', action, scope, effect: 'allow', grantee: { kind: 'role', id: role } };
    return resolveGrants(ctx, { id: action, scope }, { ...resource, householdId },
      { ...policy, grants: [...policy.grants, baseline] }).effect === 'allow';
  }

  #supported(service, mode, state) {
    const ceilings = this.ceilings();
    const limit = state?.ceilings?.find(row => row.service === service);
    if (limit && mode !== 'disabled' && !limit.modes.includes(mode)) return false;
    return valid(service) && Object.hasOwn(ceilings, service) && Array.isArray(ceilings[service])
      && (mode === 'disabled' || (['own', 'shared'].includes(mode) && ceilings[service].includes(mode)));
  }

  assign(request, personId, role, revision, { dependentId, enabled = true } = {}) {
    return this.#withActor(request, ctx => {
      const member = this.delegation.member(ctx.state, personId);
      if (!member?.accountId || member.ageClass !== 'adult' || member.householdId !== ctx.householdId
          || member.accountId === ctx.actor.id || typeof enabled !== 'boolean') return denied;
      const target = { type: 'person', id: personId };
      if (role === 'installation-admin') {
        if (!this.#allowed(ctx, 'installation.assign', target, ['installation-owner'], true)) return denied;
      } else {
        if (!['admin', 'guardian'].includes(role)
            || !this.#allowed(ctx, 'household.assign', target, ['owner'])) return denied;
        if (role === 'guardian') {
          const dependent = this.delegation.member(ctx.state, dependentId);
          if (dependent?.householdId !== ctx.householdId || !['child', 'teen'].includes(dependent.ageClass)) return denied;
          role = `guardian.${dependentId}`;
        }
      }
      return valid(role) ? this.writeRole(member, role, enabled, revision) : denied;
    });
  }

  sharedFor(householdId, service) {
    const state = this.delegation.snapshot();
    return !!state?.homes.some(home => home.householdId === householdId)
      && this.#supported(service, 'shared', state)
      && state.integrations?.some(row => row.householdId === householdId && row.service === service && row.mode === 'shared') === true;
  }

  provision(request, householdId, service, mode, revision) {
    return this.#withActor(request, ctx => {
      if (!ctx.state.homes.some(home => home.householdId === householdId) || !this.#supported(service, mode, ctx.state)
          || !this.#allowed(ctx, 'integration.provision', { type: 'service', id: service },
            ['installation-owner', 'installation-admin'], true)) return denied;
      const integrations = (ctx.state.integrations ?? []).filter(row => row.householdId !== householdId || row.service !== service);
      integrations.push({ householdId, service, mode });
      return this.delegation.update(ctx.state, revision, ctx.actor, { integrations });
    });
  }

  async canConfigure(request, householdId, service) {
    const result = await this.#withActor(request, ctx => ({
      ok: ctx.householdId === householdId && this.#supported(service, 'own', ctx.state)
        && !!ctx.state.integrations?.some(row => row.householdId === householdId && row.service === service && row.mode === 'own')
        && this.#allowed(ctx, 'integration.configure', { type: 'service', id: service }, ['owner', 'admin']),
    }));
    return result.ok;
  }

  setCeiling(request, service, modes, revision) {
    return this.#withActor(request, ctx => {
      if (!this.#supported(service, 'disabled') || !Array.isArray(modes)
          || modes.some(mode => !this.#supported(service, mode))
          || !this.#allowed(ctx, 'integration.ceiling', { type: 'service', id: service },
            ['installation-owner'], true)) return denied;
      const ceilings = (ctx.state.ceilings ?? []).filter(row => row.service !== service);
      ceilings.push({ service, modes: [...new Set(modes)] });
      const integrations = (ctx.state.integrations ?? []).filter(row => row.service !== service || modes.includes(row.mode));
      return this.delegation.update(ctx.state, revision, ctx.actor, { ceilings, integrations });
    });
  }

  revokeShare(request, { hostId, personId, resource, action }, revision) {
    return this.#withActor(request, ctx => {
      if (hostId !== ctx.householdId
          || !this.#allowed(ctx, 'participation.share', { type: 'resource', id: resource }, ['owner'])) return denied;
      const shares = (ctx.state.shares ?? []).filter(row => row.hostId !== hostId || row.personId !== personId
        || row.action !== action || row.resource !== resource);
      if (shares.length === (ctx.state.shares ?? []).length) return denied;
      return this.delegation.update(ctx.state, revision, ctx.actor, { shares });
    });
  }

  share(request, { hostId, personId, resource, action, expiresAt }, revision) {
    return this.#withActor(request, ctx => {
      const member = this.delegation.member(ctx.state, personId);
      if (!member || hostId !== ctx.householdId || member.householdId === hostId || !valid(resource)
          || !['use', 'curate'].includes(action) || !Number.isSafeInteger(expiresAt) || expiresAt <= this.clock()
          || !this.#allowed(ctx, 'participation.share', { type: 'resource', id: resource }, ['owner'])) return denied;
      const shares = (ctx.state.shares ?? []).filter(row => row.hostId !== hostId || row.personId !== personId
        || row.action !== action || row.resource !== resource);
      shares.push({ hostId, personId, resource, action, expiresAt, homeId: member.householdId,
        memberRevision: member.revision, grantedBy: ctx.actor.id });
      return this.delegation.update(ctx.state, revision, ctx.actor, { shares });
    });
  }
}
