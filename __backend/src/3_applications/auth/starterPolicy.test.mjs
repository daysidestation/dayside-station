import { expect, it } from 'vitest';
import { AccessService } from './AccessService.mjs';
import { createFoundationActionCatalog } from './ActionCatalog.mjs';
import { MembershipDirectory } from './MembershipDirectory.mjs';
import { starterPolicy } from './starterPolicy.mjs';

const action = (id, overrides = {}) => ({ id, scope: 'household', authority: null, callerKinds: ['account'], ...overrides });
const roles = (policy, id) => policy.grants.filter(row => row.action === id).map(row => row.grantee.id);

it('gives owners and administrators every household action and members none of them', () => {
  const { household: policy, installation, omitted } = starterPolicy({ actions: [action('calendar.read'), action('admin.apps.read', { authority: 'admin' }),
    action('admin.roster.write', { authority: 'owner' }), action('explorer.assume'), action('health.unreviewed', { scope: 'person' }),
    action('installation.config.read', { scope: 'system' }), action('installation.assign', { scope: 'system' }), action('fitness.webhook', { callerKinds: ['service'] }), action('admin.enter')] });
  expect(roles(policy, 'calendar.read')).toEqual(['owner', 'admin']);
  expect(roles(policy, 'admin.apps.read')).toEqual(['owner', 'admin']);
  expect(roles(policy, 'admin.roster.write')).toEqual(['owner']);
  expect(roles(policy, 'admin.enter')).toEqual(['owner', 'admin']);
  for (const id of ['explorer.assume', 'health.unreviewed', 'installation.config.read', 'fitness.webhook']) expect(roles(policy, id)).toEqual([]);
  expect(omitted.map(row => row.action)).toEqual(['explorer.assume', 'health.unreviewed', 'installation.assign']);
  expect(installation.grants.map(row => [row.action, row.scope, row.grantee.id])).toEqual([['installation.config.read', 'system', 'installation-owner']]);
  expect(policy.grants.filter(row => row.grantee.id === 'member' && row.scope !== 'self')).toEqual([]);
  expect(new Set(policy.grants.map(row => row.id)).size).toBe(policy.grants.length);
});

// The grant only. Scoped sign-in admits adults alone (`tokenResolver.mjs`), so there no child gets as far as using it.
it('grants every member, whatever their age, the question whose game they may start, and only for themselves', async () => {
  const { household: policy } = starterPolicy({ actions: [] });
  const child = { householdId: 'home', personId: 'child-a', storageKey: 'child-a', accountId: 'account-a', ageClass: 'child', active: true, roles: ['member'] };
  const service = new AccessService({ catalog: createFoundationActionCatalog(), clock: () => 1, audit: () => true,
    policies: { read: () => ({ householdId: 'home', ...policy }) }, memberships: new MembershipDirectory({ memberships: { read: () => ({ members: [child] }) } }) });
  const ctx = { householdId: 'home', surface: 'browser', actor: { kind: 'account', id: 'account-a' }, membership: child, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
  const effect = async id => (await service.authorize(ctx, 'emulator.players.read', { type: 'person', id, ownerId: id, householdId: 'home' })).effect;
  expect(await effect('child-a')).toBe('allow');
  expect(await effect('child-b')).toBe('deny');
});
