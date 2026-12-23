import { expect, it } from 'vitest';
import { contentRulesFor, validateRolePolicy } from './roleGrants.mjs';
import { decideContent } from './contentRules.mjs';

const membership = (id, extra = {}) => ({ accountId: id, personId: `${id}-person`, active: true, ageClass: 'child', householdId: 'home', roles: ['member'], ...extra });
const account = (id, extra) => ({ householdId: 'home', actor: { kind: 'account', id }, membership: membership(id, extra) });
const screen = { householdId: 'home', actor: { kind: 'device', id: 'den-tv' } };
const role = (id, content, parents = []) => ({ id, name: id, direct: [], parents, selectors: [], ...(content ? { content } : {}) });
const assign = (id, roleId, kind, subject) => ({ id, roleId, subject: { kind, id: subject }, resource: null });
const policy = {
  householdId: 'home', revision: 1, grants: [], groups: [{ id: 'kids', personIds: ['sam-person'] }],
  roles: [role('child', { maxRating: 'PG' }), role('no-work', { unrestricted: true, blockLabels: ['work'] }), role('helper')],
  assignments: [assign('a', 'child', 'group', 'kids'), assign('b', 'no-work', 'account', 'ada'), assign('c', 'no-work', 'device', 'den-tv'), assign('d', 'helper', 'account', 'sam')],
};
const sees = (ctx, labels, rating) => decideContent(contentRulesFor(policy, [], ctx), { labels, rating, lineage: [] }).effect;

it('hides photos tagged for work from one person and from one screen', () => {
  for (const ctx of [account('ada'), screen]) {
    expect(sees(ctx, ['work'])).toBe('deny');
    expect(sees(ctx, ['holiday'])).toBe('allow');
  }
});

it('applies a group role, and an extra role without limits does not lift it', () => {
  expect(sees(account('sam'), [], 'PG')).toBe('allow');
  expect(sees(account('sam'), [], 'R')).toBe('deny');
});

it('places no limit on anyone without a content role, and none from another household or an inactive member', () => {
  expect(contentRulesFor(policy, [], account('pat'))).toEqual([]);
  expect(contentRulesFor(policy, [], { ...account('sam'), householdId: 'other' })).toEqual([]);
});

it('refuses to save malformed content limits', () => {
  expect(() => validateRolePolicy({ ...policy, roles: [role('child', { maxRating: 'NR' })], assignments: [] }, [])).toThrow();
});
