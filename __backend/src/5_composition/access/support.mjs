import { randomUUID } from 'node:crypto';
import { SupportSessions, runSupportCount } from '../../../../__capabilities/authorization/server/public.mjs';
import { requireRecentProof } from '../../../../__capabilities/iam/server/public.mjs';
import { installationRolesFor } from '#domains/access/services/OwnerSuccession.mjs';

export function createSupport({ foundation, sessionStore, accountFactors, credentialRevision, primary, clock, enabled, eligibilityConflicts }) {
  const pending = new Map();
  const sessions = new SupportSessions({
    clock, audit: foundation.audit, requireRecentProof,
    isAdmin: ({ membership }) => installationRolesFor(membership, primary(),
      foundation.delegation.snapshot()?.installationOwner).includes('installation-admin'),
  });

  function live({ householdId, actor, session, membership, evidence }) {
    const member = foundation.directory.forAccount(householdId, actor.id);
    return enabled.has(householdId) && member?.active && member.revision === membership.revision
      && member.personId === membership.personId && !eligibilityConflicts(householdId, member)
      && evidence.some(item => item.kind === 'session' && item.ref === session.id && item.expiresAt > clock())
      && credentialRevision(actor.id) === session.credentialRevision
      && !!sessionStore.resolve({ householdId, accountId: actor.id, sid: session.id });
  }

  async function current({ requester, approver, subject }) {
    const actors = approver ? [requester, approver] : [requester];
    if (!accountFactors) return false;
    const revisions = await Promise.all(actors.map(identity => accountFactors.currentRevision(identity.actor.id)));
    if (!actors.every((identity, i) => revisions[i] > 0 && revisions[i] === identity.session.factorRevision && live(identity))) return false;
    const member = foundation.directory.member(subject.householdId, subject.personId);
    return enabled.has(subject.householdId) && member?.active && member.accountId === subject.accountId
      && member.revision === subject.revision;
  }

  return {
    async request(requester, { householdId, personId, actions, reason, expiresAt }) {
      for (const [id, row] of pending) if (row.expiresAt <= clock()) pending.delete(id);
      if (!sessions.isAdmin(requester) || !enabled.has(householdId) || typeof personId !== 'string') {
        return sessions.deny({ requester, householdId: enabled.has(householdId) ? householdId : undefined });
      }
      const subject = foundation.directory.member(householdId, personId);
      if (!sessions.eligible(requester, subject, actions, reason, expiresAt) || !await current({ requester, subject })) {
        return sessions.deny({ requester, subject, householdId });
      }
      const requestId = randomUUID();
      pending.set(requestId, { requester, subject, actions, reason, expiresAt });
      return { ok: true, requestId };
    },
    async approve(approver, { requestId, requesterId, personId, actions, reason, expiresAt }) {
      const row = pending.get(requestId);
      if (!row || row.requester.actor.id !== requesterId || row.subject.personId !== personId
          || row.subject.householdId !== approver.householdId || row.reason !== reason || row.expiresAt !== expiresAt
          || !Array.isArray(actions) || actions.length !== 1 || actions[0] !== row.actions[0]
          || !await current({ ...row, approver }) || !pending.delete(requestId)) {
        return sessions.deny({ ...row, approver });
      }
      return sessions.startSupport({ ...row, approver });
    },
    count(requester, { supportId }) {
      return runSupportCount({
        sessions, requester, supportId, current,
        runAuthorized: (input, effect) => foundation.accessService.runAuthorized(input, effect),
        count: scope => sessionStore.list(scope).length,
      });
    },
  };
}
