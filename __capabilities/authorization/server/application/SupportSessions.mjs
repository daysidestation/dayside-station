import { randomUUID } from 'node:crypto';

const denied = Object.freeze({ ok: false });
const action = 'sessions.count';

export class SupportSessions {
  #sessions = new Map();

  constructor({ clock = Date.now, audit, isAdmin, requireRecentProof }) {
    Object.assign(this, { clock, audit, isAdmin, requireRecentProof });
  }

  #record(session, effect, policyRevision) {
    const { requester, approver, subject, reason, expiresAt } = session;
    try {
      return typeof this.audit({
        realActor: requester?.actor.id ?? approver?.actor.id, effectiveActor: subject?.accountId, approver: approver?.actor.id,
        householdId: subject?.householdId ?? session.householdId ?? requester?.householdId ?? approver?.householdId,
        action, reason: effect === 'deny' ? 'support_denied' : reason, effect,
        expiresAt: Number.isSafeInteger(expiresAt) ? expiresAt : undefined, policyRevision,
        membershipRevision: subject?.revision, approverRevision: approver?.membership.revision,
        requesterRevision: requester?.membership.revision,
      }) === 'string';
    } catch {
      return false;
    }
  }

  deny(session, policyRevision) {
    this.#record(session, 'deny', policyRevision);
    return denied;
  }

  denyUse(id, requester, policyRevision) {
    return this.deny({ ...this.#sessions.get(id), requester }, policyRevision);
  }

  eligible(requester, subject, actions, reason, expiresAt) {
    const now = this.clock();
    return subject?.accountId && subject.householdId && requester?.actor?.id !== subject.accountId
      && this.isAdmin(requester) && this.requireRecentProof(requester.session, 'support', now) === 'allow'
      && Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= now + 900000
      && reason === 'session_diagnostics' && Array.isArray(actions) && actions.length === 1 && actions[0] === action;
  }

  startSupport({ requester, approver, subject, actions, reason, expiresAt }) {
    const session = { requester, approver, subject, reason, expiresAt };
    if (!this.eligible(requester, subject, actions, reason, expiresAt)
        || approver?.membership?.ageClass !== 'adult' || approver.householdId !== subject.householdId
        || requester.actor.id === approver.actor.id || !approver.actor.id
        || this.requireRecentProof(approver.session, 'support', this.clock()) !== 'allow') return this.deny(session);
    const adult = subject.ageClass === 'adult' && approver.actor.id === subject.accountId;
    const representative = ['child', 'teen'].includes(subject.ageClass)
      && approver.membership.roles.includes('guardian.' + subject.personId);
    if (!adult && !representative) return this.deny(session);
    if (!this.#record(session, 'approved')) return this.deny(session);
    for (const [id, row] of this.#sessions) if (row.expiresAt <= this.clock()) this.#sessions.delete(id);
    const supportId = randomUUID();
    this.#sessions.set(supportId, session);
    return { ok: true, supportId };
  }

  lookup(id, requester) {
    const row = this.#sessions.get(id);
    if (row && row.expiresAt > this.clock() && row.requester.actor.id === requester?.actor.id
        && row.requester.session.id === requester.session.id) return row;
    return null;
  }

  perform({ supportId, requester, householdId, action: requested, policyRevision }, effect) {
    const row = this.lookup(supportId, requester);
    if (!row || requested !== action || householdId !== row.subject.householdId
        || !this.isAdmin(requester) || !this.#record(row, 'allow', policyRevision)
        || row.expiresAt <= this.clock()) return this.denyUse(supportId, requester, policyRevision);
    return { ok: true, result: effect(row.subject) };
  }
}
