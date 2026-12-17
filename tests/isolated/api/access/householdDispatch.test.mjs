import { it, expect } from 'vitest';
import { householdTargetAllowed } from '#composition/access/householdDispatch.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';

const member = { householdId: 'home', storageKey: 'ada', active: true };
const retired = { ...member, storageKey: 'old', active: false };
const directory = {
  snapshot: () => ({ members: [member, retired] }),
  storageOwner: (id, key) => id === 'home' && key === 'ada' ? member : null,
};
function allowed(method, path, body, username = 'ada') {
  const policy = policyForHttp(method, '/api/v1/' + path);
  const req = { method, params: { username }, body, authIdentity: { membership: member } };
  return householdTargetAllowed(req, policy, directory, 'home');
}

it('restricts profile writes to an existing local identity and non-authority fields', () => {
  const path = 'admin/household/members/:username';
  expect(allowed('PUT', path, { display_name: 'Ada' })).toBe(true);
  expect(allowed('PUT', path, { roles: ['owner'] })).toBe(false);
  expect(allowed('PUT', path, { type: 'owner' })).toBe(false);
  expect(allowed('PUT', 'admin/household', { head: 'ada' })).toBe(false);
  expect(allowed('POST', 'admin/household/members', { username: 'other' })).toBe(false);
  expect(allowed('GET', path, {}, 'other')).toBe(false);
  expect(allowed('DELETE', path, {})).toBe(false);
  expect(allowed('DELETE', path, {}, 'old')).toBe(true);
});

it('rejects a forged issuer or foreign recipient on arcade grants', () => {
  const issue = body => allowed('POST', 'arcade-game-sessions/grants', body);
  expect(issue({ by: 'ada', userId: 'ada' })).toBe(true);
  expect(issue({ by: 'other', userId: 'ada' })).toBe(false);
  expect(issue({ userId: 'other' })).toBe(false);
});
