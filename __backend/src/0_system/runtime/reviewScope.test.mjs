import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { currentReview, runReview } from './reviewScope.mjs';

function fixture() {
  const catalog = createFoundationActionCatalog();
  const member = { householdId: 'home', personId: 'p', storageKey: 'owner', accountId: 'a', roles: ['admin'], ageClass: 'adult', active: true, revision: 1 };
  const policy = { householdId: 'home', revision: 1, grants: [
    { id: 'enter', action: 'admin.enter', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } }] };
  const logger = { info: vi.fn() };
  const selectPolicy = vi.fn(() => ({ evaluator: 'candidate' }));
  const service = new AccessService({ catalog, clock: () => 1, logger, selectPolicy, audit: () => true, policies: { read: () => policy },
    memberships: new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } }) });
  const ctx = { householdId: 'home', actor: { kind: 'account', id: 'a' }, surface: 'browser', evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
  const resource = { type: 'app', id: 'admin', householdId: 'home' };
  return { service, policy, logger, selectPolicy, ctx, resource, member,
    explain: () => service.explain({ ctx, policy, action: 'admin.enter', resource }) };
}

it('shares lookups within one review and forgets them afterwards', async () => {
  expect(currentReview()).toBeNull();
  const [first, joined] = await runReview(async () => [currentReview(), await runReview(async () => currentReview())]);
  expect(joined).toBe(first);
  expect(currentReview()).toBeNull();
  expect(await runReview(async () => currentReview())).not.toBe(first);
});

it('gives the same explanation inside a review, without a log line for each one', async () => {
  const { service, explain, logger } = fixture();
  const alone = await explain();
  expect(alone).toMatchObject({ effect: 'allow' });
  expect(logger.info).toHaveBeenCalled();
  logger.info.mockClear();
  expect(await service.review(async () => [await explain(), await explain()])).toEqual([alone, alone]);
  expect(logger.info).not.toHaveBeenCalled();
});

it('never uses a shared lookup to let something happen', async () => {
  const { service, explain, selectPolicy, ctx, resource, member, logger } = fixture();
  await service.review(async () => {
    expect((await explain()).effect).toBe('allow');
    expect(selectPolicy.mock.lastCall[0].review).toBeInstanceOf(Map);
    member.roles = ['member'];
    member.revision = 2;
    logger.info.mockClear();
    expect((await service.authorize(ctx, 'admin.enter', resource)).effect).toBe('deny');
    expect(selectPolicy.mock.lastCall[0].review ?? null).toBeNull();
    expect(logger.info).toHaveBeenCalled();
  });
});

it('explains every kind of grant inside a review as it does alone', async () => {
  const catalog = createFoundationActionCatalog();
  const members = [['p', 'a', ['admin'], []], ['q', 'b', ['member'], ['cooks']], ['r', 'c', ['parent'], []]].map(([personId, accountId, roles, groups]) => (
    { householdId: 'home', personId, storageKey: personId, accountId, roles, groups, ageClass: 'adult', active: true, revision: 1 }));
  const actions = ['admin.enter', 'finance.enter', 'grants.change', 'access.sessions.manage'];
  const row = (action, kind, id, effect, extra = {}) => ({ id: [action, kind, id, effect].join('.'), action, scope: 'household', effect, grantee: { kind, id }, ...extra });
  const grants = actions.flatMap((action, index) => [
    row(action, 'role', 'admin', 'allow'), row(action, 'role', 'parent', index % 2 ? 'allow' : 'deny', { mandatory: false }),
    row(action, 'group', 'cooks', 'allow'), row(action, 'person', 'q', index % 2 ? 'deny' : 'allow', { mandatory: false }),
    ...(index === 2 ? [row(action, 'age', 'adult', 'deny')] : []), ...(index === 1 ? [row(action, 'account', 'c', 'allow', { mandatory: false })] : []),
  ]);
  const policy = { householdId: 'home', revision: 1, grants, installationLimits: [row('access.sessions.manage', 'role', 'member', 'deny', { mandatory: true })] };
  for (const evaluator of ['candidate', 'baseline']) {
    const service = new AccessService({ catalog, clock: () => 1, logger: { info() {} }, selectPolicy: () => ({ evaluator }), audit: () => true, policies: { read: () => policy },
      memberships: new MembershipDirectory({ memberships: { read: () => ({ members }) } }) });
    const everything = async () => {
      const found = [];
      for (const { accountId } of members) for (const action of actions) {
        found.push(await service.explain({ policy, action, resource: { type: 'app', id: 'admin', householdId: 'home' },
          ctx: { householdId: 'home', actor: { kind: 'account', id: accountId }, surface: 'browser', evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] } }));
      }
      return found;
    };
    const alone = await everything();
    expect(new Set(alone.map(({ effect }) => effect)).size).toBeGreaterThan(1);
    expect(JSON.stringify(await service.review(everything))).toBe(JSON.stringify(alone));
  }
});

it('decides for real from the grants as they stand, not from the ones a review has sorted', async () => {
  const { service, explain, policy, ctx, resource } = fixture();
  await service.review(async () => {
    expect((await explain()).effect).toBe('allow');
    policy.grants.push({ id: 'stop', action: 'admin.enter', scope: 'household', effect: 'deny', grantee: { kind: 'person', id: 'p' } });
    expect((await service.authorize(ctx, 'admin.enter', resource)).effect).toBe('deny');
    const work = vi.fn();
    await service.runAuthorized({ ctx, action: 'admin.enter', resource }, work).catch(() => {});
    expect(work).not.toHaveBeenCalled();
  });
});

it('explains a policy published meanwhile by its own grants, in the same review and in the next', async () => {
  const { service, policy, ctx, resource } = fixture();
  const under = saved => service.explain({ ctx, policy: saved, action: 'admin.enter', resource });
  const published = { ...policy, revision: 2, grants: [{ ...policy.grants[0], id: 'stop', effect: 'deny' }] };
  await service.review(async () => {
    expect(await under(policy)).toMatchObject({ effect: 'allow', policyRevision: 1, sources: ['enter'] });
    expect(await under(published)).toMatchObject({ effect: 'deny', policyRevision: 2, sources: ['stop'] });
  });
  expect(await service.review(() => under(published))).toMatchObject({ effect: 'deny', policyRevision: 2, sources: ['stop'] });
});

it('never allows by a policy without a list of grants, and answers the same inside a review', async () => {
  const { service, policy, ctx, resource } = fixture();
  const under = grants => service.explain({ ctx, policy: { ...policy, grants }, action: 'admin.enter', resource });
  for (const grants of [undefined, null]) {
    const alone = await under(grants);
    expect(alone).toMatchObject({ effect: 'unavailable', reason: 'policy_adapter_unavailable', sources: [] });
    expect(await service.review(() => under(grants))).toEqual(alone);
  }
  // Text or an object in place of the list is an error, with or without a review.
  for (const grants of ['admin.enter', { 0: policy.grants[0], length: 1 }]) {
    await expect(under(grants)).rejects.toThrow(TypeError);
    await expect(service.review(() => under(grants))).rejects.toThrow(TypeError);
  }
});
