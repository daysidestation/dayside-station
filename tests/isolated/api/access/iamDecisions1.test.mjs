// @vitest-environment node
import { expect, it } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { resolveGrants } from '../../../../__capabilities/iam/server/public.mjs';
import { decideAccess } from '#domains/access/services/AccessPolicy.mjs';
import { Membership } from '#domains/access/value-objects/Membership.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';

const action = { id: 'menu.read', scope: 'household', proof: ['session'], callerKinds: ['account'], surfaces: ['browser'] };
const resource = { householdId: 'home', type: 'menu', id: 'main' };
const ctx = {
  actor: { kind: 'account', id: 'acct' }, householdId: 'home', now: 1, surface: 'browser',
  evidence: [{ kind: 'session', expiresAt: 3 }],
  membership: new Membership({ householdId: 'home', accountId: 'acct', personId: 'person', storageKey: 'p',
    ageClass: 'teen', active: true, revision: 1, roles: ['member'], groups: ['a', 'b'] }),
};
function grant(kind, id, effect = 'allow') {
  return { id, action: action.id, grantee: { kind, id }, scope: 'household', effect, mandatory: false };
}
const groups = [grant('group', 'a'), grant('group', 'b', 'deny')];
const individual = grant('person', 'person');
const resolve = grants => resolveGrants(ctx, action, resource, { revision: 4, grants });

it('Resolve grants by tier', () => {
  const limits = { ...grant('role', 'member', 'deny'), mandatory: true };
  expect([groups, [...groups, individual], [limits, individual], []].map(rows => resolve(rows).effect))
    .toEqual(['deny', 'allow', 'deny', 'deny']);
  expect(resolve(groups)).toMatchObject({ revision: 4, sources: ['a', 'b'] });
  expect(resolve([groups[0], { ...limits, mandatory: false }]).effect).toBe('allow');
  expect(resolve([grant('role', 'teen')]).effect).toBe('deny');
  expect(resolve([{ ...individual, resource: { type: 'menu', id: 'other' } }]).effect).toBe('deny');
  expect(decideAccess(ctx, { ...action, authority: 'admin' }, resource, { revision: 1, grants: [individual] }, undefined, resolveGrants).effect).toBe('deny');
});

it('imports denies as mandatory and enforces live installation restrictions', () => {
  const legacy = grant('group', 'b', 'deny');
  delete legacy.mandatory;
  const data = (schema, grants) => ({ readStrictEntry: () => ({ found: true, value: { schema, grants, revision: 3 } }) });
  const installation = [];
  const store = new YamlAccessPolicyStore({ catalog: { action: () => action }, dataService: {
    household: data('household-access/v1', [individual, legacy]), system: data('installation-access/v1', installation),
  } });
  const evaluate = () => decideAccess(ctx, action, resource, store.readForDecision('home'), undefined, resolveGrants).effect;
  expect(evaluate()).toBe('deny');
  legacy.mandatory = false;
  expect(evaluate()).toBe('allow');
  installation.push({ ...grant('age', 'teen', 'deny'), mandatory: true, scope: 'system' });
  expect(evaluate()).toBe('deny');
});

it.each([['age', 'teen'], ['group', 'a'], ['person', 'person']])(
  'rejects a system action policy that depends on household %s', async (kind, id) => {
    const catalog = { action: () => ({ ...action, scope: 'system' }) };
    const grants = [{ ...grant('account', 'acct'), scope: 'system' }];
    const system = { readStrictEntry: () => ({
      found: true, value: { schema: 'installation-access/v1', revision: 1, grants },
    }) };
    const policies = new YamlAccessPolicyStore({ catalog, dataService: { system } });
    const service = new AccessService({ audit: () => 'fixture-receipt', catalog, policies, clock: () => 1 });
    const authorize = () => service.authorize(ctx, action.id, { ...resource, householdId: null });
    expect(await authorize()).toMatchObject({ effect: 'allow' });
    grants.push({ ...grant(kind, id, 'deny'), mandatory: true, scope: 'system' });
    expect(await authorize()).toMatchObject({ effect: 'unavailable', reason: 'store_unreadable' });
  },
);
