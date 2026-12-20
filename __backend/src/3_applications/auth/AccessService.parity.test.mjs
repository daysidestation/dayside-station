import { expect, it, vi } from 'vitest';
import { AccessService } from './AccessService.mjs';
import { ActionCatalog } from './ActionCatalog.mjs';

function fixture() {
  const action = 'device.configure';
  const catalog = new ActionCatalog([{
    id: action, scope: 'household', callerKinds: ['account'], surfaces: ['browser'],
    proof: ['biometric_admin'], authority: 'admin', checks: ['device-eligibility'],
  }]);
  catalog.registerAction({ id: 'device.read', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] });
  const allow = { id: 'member-grant', action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'member' } };
  const deny = { ...allow, id: 'mandatory-denial', effect: 'deny', mandatory: true };
  let policy = { householdId: 'house', revision: 1, grants: [allow, { ...allow, id: 'read-grant', action: 'device.read' }] };
  const membership = { personId: 'person', accountId: 'account', householdId: 'house', roles: ['admin', 'member'], ageClass: 'adult', active: true, revision: 1 };
  const memberships = { forAccount: vi.fn(() => membership) };
  const ctx = { actor: { kind: 'account', id: 'account' }, householdId: 'house', surface: 'browser',
    evidence: [{ kind: 'session', expiresAt: 30 }] };
  const resource = { householdId: 'house', id: 'device', type: 'device' };
  const consume = vi.fn(async () => ({ status: 'consumed' }));
  const domainConsume = vi.fn(() => true);
  const inspect = vi.fn(async input => input.operationId === 'invocation'
    ? { kind: 'biometric_admin', expiresAt: 30, approverId: 'person' } : null);
  const audit = vi.fn(() => true);
  const logger = { sampled: vi.fn(), info: vi.fn() };
  const strongSignIn = vi.fn(async () => null);
  const check = vi.fn(async () => ({ effect: 'allow', reason: 'eligible', consume: domainConsume }));
  const service = new AccessService({
    catalog, policies: { readForDecision: () => policy }, memberships, clock: () => 10,
    approvals: { kinds: ['biometric_admin'], inspect, consume }, audit, logger, strongSignIn,
    domains: { 'device-eligibility': { check } },
    selectPolicy: () => ({ evaluator: 'baseline' }),
  });
  return { service, action, ctx, resource, membership, memberships, allow, deny, consume, inspect, domainConsume, audit, logger, strongSignIn, check,
    policy: () => policy, update: next => { policy = next; } };
}

it('grant alone never proves access', async () => {
  const f = fixture();
  const { service, ctx, action, resource, consume, domainConsume, logger, membership, memberships } = f;
  async function compare(context, target, expected) {
    const live = await service.authorize(context, action, target);
    const preview = await service.explain({ ctx: context, action, resource: target });
    expect(preview).toMatchObject({ effect: live.effect, reason: live.reason, policyRevision: live.policyRevision });
    expect(preview).toMatchObject(expected);
    return preview;
  }
  const read = await service.authorize(ctx, 'device.read', resource);
  expect(await service.explain({ ctx, action: 'device.read', resource })).toMatchObject({
    effect: read.effect, reason: read.reason, policyRevision: read.policyRevision, sources: ['read-grant'], conditional: false,
  });
  expect(read.effect).toBe('allow');
  const noProof = await compare(ctx, resource, { effect: 'challenge', sources: ['member-grant'] });
  expect(noProof.effect).not.toBe('allow');
  const request = { ctx: { ...ctx, approval: 'bound-handle' }, action, resource, operationId: 'invocation' };
  logger.info.mockClear();
  f.audit.mockClear();
  logger.sampled.mockClear();
  const preview = await service.explain(request);
  expect(preview).toMatchObject({ effect: 'allow', reason: 'granted', policyRevision: 1, sources: ['member-grant'], conditional: false });
  expect(logger.info.mock.calls).toEqual([
    ['iam.decision', expect.objectContaining({ effect: 'allow', mode: 'simulation' })],
    ['iam.outcome', expect.objectContaining({ effect: 'allow', mode: 'simulation', outcome: 'simulated' })],
  ]);
  expect(logger.sampled).not.toHaveBeenCalled();
  expect(f.audit).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
  expect(domainConsume).not.toHaveBeenCalled();
  const effect = vi.fn(({ decision }) => decision);
  const live = await service.runAuthorized(request, effect);
  expect(preview).toMatchObject({ effect: live.effect, reason: live.reason, policyRevision: live.policyRevision });
  expect(consume).toHaveBeenCalledTimes(1);
  expect(domainConsume).toHaveBeenCalledTimes(1);
  consume.mockClear();
  domainConsume.mockClear();

  // Both paths enforce mandatory denies, wrong household and refreshed membership.
  f.update({ ...f.policy(), revision: 2, grants: [f.allow, f.deny] });
  await compare(ctx, resource, { effect: 'deny', reason: 'explicit_denial', sources: ['mandatory-denial'] });
  await compare(ctx, { ...resource, householdId: 'other' }, { effect: 'deny', reason: 'foreign_resource' });
  f.update({ ...f.policy(), revision: 3, grants: [f.allow] });
  memberships.forAccount.mockReturnValue({ ...membership, roles: [], active: false, revision: 2 });
  await compare({ ...ctx, membership }, resource, { effect: 'deny', reason: 'forbidden' });
  memberships.forAccount.mockReturnValue(membership);

  const incomplete = await service.explain({ ctx, action, resource: { ...resource, id: null } });
  expect(incomplete.conditional).toBe(true);
  expect(incomplete.effect).not.toBe('allow');
  const remote = await service.explain({ ctx: { ...ctx, evidence: [], membership }, action, resource });
  expect(remote).toMatchObject({ effect: 'deny', reason: 'unauthenticated', conditional: true, sources: ['member-grant'] });
  expect(consume).not.toHaveBeenCalled();
  expect(domainConsume).not.toHaveBeenCalled();
});

it('explains an internal candidate using the same evaluator and strong sign-in', async () => {
  const f = fixture();
  const input = { ctx: { ...f.ctx, approval: 'bound-handle' }, action: f.action, resource: f.resource, operationId: 'invocation' };
  f.strongSignIn.mockResolvedValue('strong_sign_in_required');
  const preview = await f.service.explain(input);
  expect(preview).toMatchObject({ effect: 'deny', reason: 'strong_sign_in_required', sources: ['member-grant'] });
  f.strongSignIn.mockResolvedValue(null);
  f.check.mockResolvedValue({ effect: 'deny', reason: 'device_ineligible' });
  expect(await f.service.explain(input)).toMatchObject({ effect: 'deny', reason: 'device_ineligible', conditional: false });
  await expect(f.service.runAuthorized(input, vi.fn())).rejects.toMatchObject({
    accessDecision: { effect: 'deny', reason: 'device_ineligible' },
  });
  const candidate = { ...f.policy(), grants: [f.deny] };
  expect(await f.service.explain({ ...input, policy: candidate })).toMatchObject({ effect: 'deny', reason: 'explicit_denial', sources: ['mandatory-denial'] });
  expect(f.policy().grants).toEqual([f.allow, expect.objectContaining({ id: 'read-grant' })]);
  expect(f.consume).not.toHaveBeenCalled();
  expect(f.domainConsume).not.toHaveBeenCalled();
});

it('keeps definitive policy denials when a remote account has no verified session', async () => {
  const f = fixture();
  const ctx = { ...f.ctx, evidence: [] };
  const input = { ctx, action: f.action, resource: f.resource };
  expect(await f.service.explain(input)).toMatchObject({
    effect: 'deny', reason: 'unauthenticated', conditional: true, sources: ['member-grant'],
  });
  f.update({ ...f.policy(), grants: [f.allow, f.deny] });
  expect(await f.service.explain(input)).toMatchObject({
    effect: 'deny', reason: 'explicit_denial', conditional: false, sources: ['mandatory-denial'],
  });
  f.update({ ...f.policy(), grants: [] });
  expect(await f.service.explain(input)).toMatchObject({
    effect: 'deny', reason: 'forbidden', conditional: false, sources: [],
  });
  f.update({ ...f.policy(), grants: [f.allow] });
  f.memberships.forAccount.mockReturnValue({ ...f.membership, roles: ['member'], revision: 2 });
  expect(await f.service.explain(input)).toMatchObject({
    effect: 'deny', reason: 'forbidden', conditional: false, sources: ['member-grant'],
  });
  expect(await f.service.authorize(ctx, f.action, f.resource)).toMatchObject({
    effect: 'deny', reason: 'unauthenticated',
  });
  expect(f.strongSignIn).not.toHaveBeenCalled();
  expect(f.check).not.toHaveBeenCalled();
  expect(f.inspect).not.toHaveBeenCalled();
  expect(f.consume).not.toHaveBeenCalled();
});
