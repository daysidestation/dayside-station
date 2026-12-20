import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { requireRecentProof } from './RecentProof.mjs';

const currentScopes = new WeakMap();

export function isCurrentExplorerAssumption(scope) {
  return currentScopes.get(scope)?.() === true;
}

const harnessRoles = ['oculusDei', 'spiritusDei', 'manusDei', 'incarnatioDei', 'angelusDei', 'tempusDei', 'verbumDei', 'opusDei'];
const sameResource = (a, b) => ['type', 'id', 'householdId', 'ownerId', 'binding'].every(key => (a?.[key] ?? null) === (b?.[key] ?? null));
const sameActor = (a, b) => a?.householdId === b?.householdId && a?.actor?.id === b?.actor?.id
  && a?.session?.id === b?.session?.id && a?.membership?.revision === b?.membership?.revision;

export class ExplorerAssumption {
  #sessions = new Map();

  constructor({ clock = Date.now, revision, environment, current, authorize, audit }) {
    Object.assign(this, { clock, revision, environment, current, authorize, audit });
  }

  #record(row, effect, reason, identity) {
    try {
      const receipt = this.audit({ realActor: identity?.actor?.id,
        effectiveActor: row?.subject?.accountId, householdId: identity?.householdId ?? row?.identity?.householdId,
        approver: row?.approver, requesterRevision: identity?.membership?.revision,
        membershipRevision: row?.subject?.revision, action: 'explorer.assume', effect, reason,
        policyRevision: row?.revision, expiresAt: row?.expiresAt });
      return typeof receipt === 'string' && !!receipt;
    } catch { return false; }
  }

  #end(handle, row, reason, identity) {
    if (this.#sessions.get(handle) !== row) return true;
    // Withdraw authority immediately and retain attribution for retrying the
    // exact end event if the restricted audit sink is temporarily unavailable.
    row.end ??= { reason, identity };
    if (!this.#record(row, 'ended', row.end.reason, row.end.identity)) return false;
    this.#sessions.delete(handle);
    return true;
  }

  #expire(handle, row) {
    return !row || (!row.end && row.expiresAt > this.clock())
      || this.#end(handle, row, 'assumption_expired', row.identity);
  }

  #prune() {
    let complete = true;
    for (const [handle, row] of this.#sessions) {
      if (!this.#expire(handle, row)) complete = false;
    }
    return complete;
  }

  refuse(identity, handle) {
    const row = this.#sessions.get(handle);
    this.#expire(handle, row);
    this.#record(row, 'deny', 'assumption_refused', identity);
    return null;
  }

  #eligible(identity, expiresAt) {
    const now = this.clock();
    return identity?.actor?.kind === 'account' && identity.membership?.active && identity.membership.ageClass === 'adult'
      && identity.membership.accountId === identity.actor.id && identity.membership.householdId === identity.householdId
      && identity.session?.id && Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= now + 900000
      && identity.evidence?.some(proof => proof.kind === 'session' && proof.ref === identity.session.id && proof.expiresAt >= expiresAt)
      && requireRecentProof(identity.session, 'support', now) === 'allow' && this.current(identity);
  }

  async #approval(row, identity) {
    const approval = await this.authorize({ ...row, identity });
    if (!approval?.subject?.active || approval.subject.ageClass !== 'adult' || approval.subject.accountId !== row.subjectId
        || approval.subject.householdId !== identity.householdId || (row.resource.ownerId && row.resource.ownerId !== approval.subject.personId)
        || !approval.actions?.length
        || !Number.isSafeInteger(approval.expiresAt) || row.expiresAt > approval.expiresAt
        || (row.subjectId !== identity.actor.id && approval.approver !== row.subjectId)) return null;
    return approval;
  }

  async issue({ identity, roleId, subjectId, resource, reason, expiresAt }) {
    const row = { identity, roleId, subjectId, resource, reason, expiresAt };
    const deny = () => { this.#record(row, 'deny', 'assumption_refused', identity); return null; };
    try {
      if (!this.#eligible(identity, expiresAt) || !isAccessIdentifier(roleId) || harnessRoles.includes(roleId)
          || !isAccessIdentifier(subjectId) || typeof reason !== 'string' || !reason.trim() || reason.length > 256) return deny();
      row.resource = new ResourceRef(resource);
      if (row.resource.householdId !== identity.householdId || ['device', 'service'].includes(row.resource.type)) return deny();
      row.revision = this.revision(identity.householdId);
      row.environment = this.environment();
      if (!Number.isSafeInteger(row.revision) || !row.environment) return deny();
      const approval = await this.#approval(row, identity);
      if (!approval || !this.#eligible(identity, expiresAt) || this.revision(identity.householdId) !== row.revision
          || this.environment() !== row.environment) return deny();
      Object.assign(row, { subject: approval.subject, actions: Object.freeze([...approval.actions]), approver: approval.approver });
      if (!this.#prune() || !this.#record(row, 'approved', 'assumption_issued', identity)) return deny();
      const handle = globalThis.crypto.randomUUID();
      this.#sessions.set(handle, row);
      return handle;
    } catch { return deny(); }
  }

  async resolve({ identity, handle, resource, action }) {
    const row = this.#sessions.get(handle);
    const deny = () => {
      this.#expire(handle, row);
      this.#record(row, 'deny', 'assumption_refused', identity);
      return null;
    };
    try {
      const fresh = () => !row.end && this.#sessions.get(handle) === row && this.#eligible(identity, row.expiresAt)
        && this.revision(identity.householdId) === row.revision && this.environment() === row.environment;
      if (!row || !sameActor(identity, row.identity) || !sameResource(row.resource, resource) || (action && !row.actions.includes(action)) || !fresh()) return deny();
      const approval = await this.#approval(row, identity);
      if (!approval || approval.subject.revision !== row.subject.revision || approval.approver !== row.approver
          || !row.actions.every(action => approval.actions.includes(action)) || !fresh()
          || !this.#record(row, 'allow', 'assumption_used', identity)) return deny();
      const assumption = Object.freeze({ roleId: row.roleId, actions: row.actions, resource: row.resource,
        realActor: identity.actor.id, revision: row.revision, expiresAt: row.expiresAt });
      currentScopes.set(assumption, () => this.#expire(handle, row) && fresh());
      return { householdId: row.resource.householdId, actor: { kind: 'account', id: row.subjectId },
        session: identity.session, membership: approval.subject, surface: 'browser',
        evidence: identity.evidence.filter(proof => proof.kind === 'session'),
        assumption };
    } catch { return deny(); }
  }

  revoke(handle, identity = this.#sessions.get(handle)?.identity) {
    const row = this.#sessions.get(handle);
    if (!row || !sameActor(identity, row.identity)) {
      this.refuse(identity, handle);
      return false;
    }
    const expired = row.expiresAt <= this.clock();
    return this.#end(handle, row, expired ? 'assumption_expired' : 'assumption_revoked', expired ? row.identity : identity);
  }
}
