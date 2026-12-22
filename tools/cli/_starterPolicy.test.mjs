import { expect, it } from 'vitest';
import { starterPolicy } from './_starterPolicy.mjs';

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
