import { createSupport } from '#composition/access/support.mjs';
import { requireRecentProof } from '../../../../__capabilities/iam/server/public.mjs';
import { it, expect, vi } from 'vitest';
import { SupportSessions } from '../../../../__capabilities/authorization/server/public.mjs';
import { createAccessAudit } from '../../../../__capabilities/authorization/server/adapters/AccessAudit.mjs';

it('Audit and bound support', async () => {
  let now = 20;
  const secret = 'private-data';
  const records = [];
  const audit = createAccessAudit(record => records.push(record), () => now);
  const actor = id => ({ actor: { id }, householdId: 'home', membership: { personId: id, ageClass: 'adult', revision: 2 },
    session: { id: secret + id, authMethod: 'passkey', proofAt: 10 } });
  const requester = actor('operator');
  const approver = actor('subject');
  const subject = { ...approver.membership, householdId: 'home', accountId: 'subject' };
  const service = new SupportSessions({ clock: () => now, audit, requireRecentProof, isAdmin: a => a.actor.id === 'operator' });
  const input = { requester, approver, subject, reason: 'session_diagnostics', actions: ['sessions.count'], expiresAt: 100 };
  expect(service.startSupport({ ...input, approver: requester }).ok).toBe(false);
  expect(service.startSupport({ ...input, expiresAt: now }).ok).toBe(false);
  expect(service.startSupport({ ...input, expiresAt: now + 900001 }).ok).toBe(false);
  expect(service.startSupport({ ...input, actions: ['*'] }).ok).toBe(false);
  const { supportId } = service.startSupport(input);
  const effect = vi.fn(() => secret);
  const use = { supportId, requester, householdId: 'home', action: 'sessions.count', policyRevision: 3 };
  expect(service.perform({ ...use, householdId: 'other' }, effect).ok).toBe(false);
  expect(records.at(-1)).toMatchObject({ effect: 'deny', realActor: 'operator', effectiveActor: 'subject', householdId: 'home' });
  expect(service.perform(use, effect).ok).toBe(true);
  expect(records.at(-1)).toMatchObject({ realActor: 'operator', effectiveActor: 'subject', policyRevision: 3 });
  expect(JSON.stringify(records)).not.toContain(secret);
  service.audit = () => { throw Error('offline'); };
  expect(service.perform(use, effect).ok).toBe(false);
  now = 100;
  expect(service.perform(use, effect).ok).toBe(false);
  expect(effect).toHaveBeenCalledTimes(1);
});


it('binds consent to independently authenticated accounts and rechecks revocation at the count', async () => {
  const actor = (id, householdId, roles) => ({
    householdId, actor: { id, kind: 'account' },
    membership: { personId: id, accountId: id, householdId, roles, active: true, revision: 2, ageClass: 'adult' },
    session: { id, credentialRevision: 1, factorRevision: 1, authMethod: 'passkey', proofAt: 10 },
    evidence: [{ kind: 'session', ref: id, expiresAt: 100 }],
  });
  const operator = actor('operator', 'primary', ['installation-admin']);
  const subject = actor('subject', 'other', ['member']);
  const members = [operator.membership, subject.membership];
  const list = vi.fn(() => [{ private: 'hidden' }]);
  const resolve = vi.fn(() => true);
  const records = [];
  let policyError;
  const denied = { effect: 'deny', reason: 'support_denied', realActor: 'operator', effectiveActor: 'subject',
    householdId: 'other', requesterRevision: 2, membershipRevision: 2 };
  const support = createSupport({
    primary: () => 'primary', enabled: new Set(['primary', 'other']), clock: () => 20,
    credentialRevision: () => 1, accountFactors: { currentRevision: () => 1 }, eligibilityConflicts: () => false,
    sessionStore: { list, resolve },
    foundation: {
      audit: createAccessAudit(record => records.push(record)), delegation: { snapshot: () => null },
      directory: {
        forAccount: (home, id) => members.find(m => m.householdId === home && m.accountId === id),
        member: (home, id) => members.find(m => m.householdId === home && m.personId === id),
      },
      accessService: {
        async runAuthorized({ revalidate, action }, effect) {
          if (policyError) throw policyError;
          expect(action).toBe('access.sessions.self');
          return await revalidate() ? effect({ decision: { policyRevision: 3 } }) : { ok: false };
        },
      },
    },
  });
  const input = { householdId: 'other', personId: 'subject', actions: ['sessions.count'], reason: 'session_diagnostics', expiresAt: 99 };
  expect((await support.request(operator, { ...input, reason: 'private' })).ok).toBe(false);
  expect(records.at(-1)).toMatchObject(denied);
  const { requestId } = await support.request(operator, input);
  const consent = { ...input, requestId, requesterId: 'operator' };
  expect((await support.approve(operator, consent)).ok).toBe(false);
  expect(records.at(-1)).toMatchObject({ ...denied, approver: 'operator' });
  const grant = await support.approve(subject, consent);
  expect(await support.count(operator, grant)).toEqual({ ok: true, result: 1 });
  expect(list).toHaveBeenCalledWith({ householdId: 'other', accountId: 'subject' });
  policyError = Object.assign(Error('private'), { accessDecision: { effect: 'deny', policyRevision: 7 } });
  await expect(support.count(operator, grant)).rejects.toBe(policyError);
  expect(records.at(-1)).toMatchObject({ ...denied, approver: 'subject', approverRevision: 2, policyRevision: 7 });
  policyError = null;
  resolve.mockReturnValue(false);
  expect((await support.count(operator, grant)).ok).toBe(false);
  expect(records.at(-1)).toMatchObject(denied);
  expect(JSON.stringify(records)).not.toContain('private');
  expect(list).toHaveBeenCalledTimes(1);
});
