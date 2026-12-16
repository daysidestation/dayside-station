import { describe, expect, it, vi } from 'vitest';
import { AccessService } from './AccessService.mjs';
import { ActionCatalog } from './ActionCatalog.mjs';

function fixture({ policyChange, consume } = {}) {
  const browser = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const catalog = new ActionCatalog([
    { id: 'health.read', scope: 'person', relationship: 'subject', ...browser },
    { id: 'health.write', scope: 'person', relationship: 'subject', ...browser },
    { id: 'home.summary', scope: 'household', ...browser },
    { id: 'room.display', scope: 'household', callerKinds: ['anonymous'], surfaces: ['room'], proof: ['open'] },
    { id: 'piano.learn', scope: 'person', callerKinds: ['device'], surfaces: ['kiosk'], proof: ['self_claim'] },
    { id: 'game.startProtected', scope: 'person', callerKinds: ['device'], surfaces: ['kiosk'], proof: ['biometric_user'] },
    { id: 'policy.bound', scope: 'household', policyDomain: 'content-filter', ...browser },
  ]);
  for (const [action, id, audience] of [
    ['health.read', 'health.own', 'actor'], ['home.summary', 'home.summary', 'actor'],
    ['room.display', 'room.public', 'room'], ['piano.learn', 'piano.lesson', 'participants'],
  ]) catalog.registerProjection({ id, action, audience });
  const grants = [
    { action: 'health.read', scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' },
    { action: 'home.summary', scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' },
    { action: 'piano.learn', scope: 'household', grantee: { kind: 'device', id: 'piano' }, effect: 'allow' },
    { action: 'game.startProtected', scope: 'household', grantee: { kind: 'device', id: 'piano' }, effect: 'allow' },
    { action: 'policy.bound', scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' },
  ];
  let revision = 1;
  const policies = { read: () => ({ householdId: 'a', revision, grants }) };
  const owner = { accountId: 'adult', personId: 'sam', householdId: 'a', ageClass: 'adult', active: true, roles: ['member'], revision: 1 };
  const patient = { ...owner, accountId: null, personId: 'kid', ageClass: 'child' };
  const members = { forAccount: vi.fn(() => owner), member: vi.fn((_hid, person) => ({ sam: owner, kid: patient })[person]) };
  const nextRevision = () => { revision += 1; };
  const logger = { sampled: vi.fn(), info: vi.fn() };
  const approvals = {
    kinds: ['biometric_user'],
    inspect: vi.fn(async input => input.approvalId === 'private-handle'
      ? { kind: 'biometric_user', expiresAt: 20, approverId: 'sam' } : null),
    consume: consume ?? vi.fn(async () => ({ status: 'consumed' })),
  };
  const domains = policyChange ? { 'content-filter': { check: async () => {
    nextRevision();
    return { allowed: true };
  } } } : {};
  const service = new AccessService({ catalog, policies, memberships: members, clock: () => 10, logger, approvals, domains });
  const account = {
    surface: 'browser', householdId: 'a', actor: { kind: 'account', id: 'adult' },
    evidence: [{ kind: 'session', ref: 'never-log-session-proof', expiresAt: 100 }],
  };
  const kiosk = {
    surface: 'kiosk', householdId: 'a', actor: { kind: 'device', id: 'piano' }, deviceId: 'piano',
    credentialGrants: [{ action: 'piano.learn' }, { action: 'game.startProtected' }],
    participants: [{ kind: 'user', id: 'kid' }],
    evidence: [{ kind: 'device', expiresAt: 50 }, { kind: 'self_claim', expiresAt: 30 }],
  };
  const record = { householdId: 'a', type: 'record', id: 'health-1', ownerId: 'sam' };
  const room = { householdId: 'a', type: 'room', id: 'kitchen' };
  return { service, members, account, kiosk, record, room, logger, approvals };
}

describe('AccessService', () => {
  it('projects the verified subject for self, delegated, household, kiosk and open room data', async () => {
    const { service, members, account, kiosk, record, room } = fixture();
    const own = await service.resolveDataContext(account, 'health.read', record, 'health.own');
    expect(own).toMatchObject({ subjectPersonId: 'sam', projectionId: 'health.own', audience: { kind: 'actor' } });

    const delegated = { ...account, delegation: {
      householdId: 'a', personId: 'kid', actor: account.actor, actions: ['health.read'], expiresAt: 40,
      resource: { type: 'record', id: 'health-1' },
    } };
    const patientRecord = { ...record, ownerId: 'kid' };
    const patient = await service.resolveDataContext(delegated, 'health.read', patientRecord, 'health.own');
    expect(patient.subjectPersonId).toBe('kid');
    await expect(service.resolveDataContext(account, 'health.read', patientRecord, 'health.own'))
      .rejects.toMatchObject({ code: 'forbidden' });
    const scoped = await service.resolveDataContext(account, 'home.summary', room, 'home.summary');
    expect(scoped).toMatchObject({ subjectPersonId: null, projectionId: 'home.summary' });
    const piano = await service.resolveDataContext(kiosk, 'piano.learn', patientRecord, 'piano.lesson');
    expect(piano).toMatchObject({ subjectPersonId: 'kid', audience: { kind: 'participants' } });
    const display = await service.resolveDataContext({
      householdId: 'a', surface: 'room', actor: { kind: 'anonymous', id: 'open-display' }, roomId: 'kitchen',
    }, 'room.display', room, 'room.public');
    expect(display).toMatchObject({ subjectPersonId: null, audience: { kind: 'room', roomId: 'kitchen' } });

    members.member.mockClear();
    await expect(service.resolveDataContext(account, 'health.read', record, 'health.all'))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(members.member).not.toHaveBeenCalled();
    expect((await service.authorize(account, 'health.write', record)).effect).toBe('deny');
  });

  it('strips unverified biometric evidence and consumes the bound approval before effects', async () => {
    const { service, approvals, kiosk, room, logger } = fixture();
    const resource = { ...room, ownerId: 'kid' };
    const effect = vi.fn(() => 'ran');
    const ctx = { ...kiosk, evidence: [...kiosk.evidence, { kind: 'biometric_user', expiresAt: 900 }] };
    const request = { ctx, resource, action: 'game.startProtected', operationId: 'op1' };
    await expect(service.runAuthorized(request, effect)).rejects.toMatchObject({ code: 'approval_required' });
    expect(effect).not.toHaveBeenCalled();
    expect(approvals.consume).not.toHaveBeenCalled();
    const scoped = { ...request, ctx: { ...ctx, approval: 'private-handle' } };
    await expect(service.runAuthorized(scoped, effect)).resolves.toBe('ran');
    expect(approvals.consume).toHaveBeenCalledWith(expect.objectContaining({ operationId: 'op1', resource, approvalId: 'private-handle' }));
    expect(approvals.consume.mock.invocationCallOrder[0]).toBeLessThan(effect.mock.invocationCallOrder[0]);
    const audit = JSON.stringify([logger.sampled.mock.calls, logger.info.mock.calls]);
    expect(audit).not.toContain('private-handle');
    approvals.consume.mockResolvedValueOnce({ status: 'replay', result: 'previous' });
    await expect(service.runAuthorized(scoped, effect)).resolves.toBe('previous');
    expect(effect).toHaveBeenCalledTimes(1);
  });

  it('refuses an unavailable policy domain and a revision that changed before the effect', async () => {
    const { service, account, room } = fixture();
    expect(await service.authorize(account, 'policy.bound', room)).toMatchObject({
      effect: 'unavailable', reason: 'policy_adapter_unavailable',
    });
    const evolving = fixture({ policyChange: true });
    const effect = vi.fn();
    await expect(evolving.service.runAuthorized({
      ctx: evolving.account, action: 'policy.bound', resource: evolving.room,
    }, effect)).rejects.toMatchObject({ code: 'stale_revision' });
    expect(effect).not.toHaveBeenCalled();
  });
});
