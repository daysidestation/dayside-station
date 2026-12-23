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
