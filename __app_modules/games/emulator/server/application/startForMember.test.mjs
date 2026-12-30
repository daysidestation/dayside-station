import { describe, expect, it, vi } from 'vitest';
import { createStartForMember } from './startForMember.mjs';

const people = {
  'adult-a': { age: 'adult', roles: ['owner'] },
  'adult-b': { age: 'adult', roles: ['parent', 'member'] },
  'adult-c': { age: 'adult', roles: ['member'] },
  'teen-a': { age: 'teen', roles: ['member'] },
  'child-a': { age: 'child', roles: [] },
  'child-b': { age: 'child', roles: [] },
  'someone': { age: 'unknown', roles: [] },
};
const known = {
  members: () => Object.keys(people),
  isMember: id => Object.hasOwn(people, id),
  ageClassOf: id => people[id]?.age,
  rolesOf: id => people[id]?.roles,
  isGuardian: () => false,
};
/** As with scoped sign-in: no roles are asked, only who is whose guardian. */
const guardians = { ...known, rolesOf: () => [], isGuardian: (adult, child) => adult === 'adult-c' && child === 'child-a' };

describe('who may start whose game', () => {
  it.each([
    ['a member', 'child-a', 'child-a', true],
    ['a parent, a child\'s', 'adult-b', 'child-a', true],
    ['a parent, a teen\'s', 'adult-b', 'teen-a', true],
    ['the owner, a child\'s', 'adult-a', 'child-b', true],
    ['a parent, another adult\'s', 'adult-b', 'adult-c', false],
    ['a parent, one whose age is unknown', 'adult-b', 'someone', false],
    ['an adult who is not a parent', 'adult-c', 'child-a', false],
    ['a child, a sibling\'s', 'child-a', 'child-b', false],
    ['nobody signed in', null, 'child-a', false],
    ['nobody signed in, for nobody', null, null, false],
    ['a parent, someone who is not a member', 'adult-b', 'visitor', false],
    ['a visitor, their own', 'visitor', 'visitor', false],
    ['a visitor, a child\'s', 'visitor', 'child-a', false],
  ])('by role: %s', (_case, sender, player, answer) => {
    expect(createStartForMember(known).mayStartFor(sender, player)).toBe(answer);
  });

  it.each([
    ['their child\'s', 'adult-c', 'child-a', true],
    ['another child\'s', 'adult-c', 'child-b', false],
    ['their own', 'adult-c', 'adult-c', true],
  ])('by guardianship: %s', (_case, sender, player, answer) => {
    expect(createStartForMember(guardians).mayStartFor(sender, player)).toBe(answer);
  });

  it.each(['child', 'teen'])('a %s starts only their own, whatever their roles or guardianship', (age) => {
    const start = createStartForMember({ ...known, ageClassOf: id => (id === 'adult-b' ? age : people[id].age), isGuardian: () => true });
    expect(start.mayStartFor('adult-b', 'child-a')).toBe(false);
    expect(start.startableBy('adult-b')).toEqual(['adult-b']);
  });

  it.each(['owner', 'parent'])('takes the role %s of someone whose age is unknown', (role) => {
    const start = createStartForMember({ ...known, rolesOf: id => (id === 'someone' ? [role] : people[id].roles) });
    expect(start.mayStartFor('someone', 'child-a')).toBe(true);
    expect(start.mayStartFor('someone', 'adult-c')).toBe(false);
  });

  it('lists the sender and everyone they may start for', () => {
    expect(createStartForMember(known).startableBy('adult-b')).toEqual(['adult-b', 'teen-a', 'child-a', 'child-b']);
    expect(createStartForMember(guardians).startableBy('adult-c')).toEqual(['adult-c', 'child-a']);
    expect(createStartForMember(known).startableBy('child-a')).toEqual(['child-a']);
    expect(createStartForMember(known).startableBy('visitor')).toEqual([]);
    expect(createStartForMember(known).startableBy(null)).toEqual([]);
  });

  it('at home it lets nobody known start any member\'s game, and changes nothing for somebody known', () => {
    const start = createStartForMember(known), home = { atHome: true };
    expect(start.startableBy(null, home)).toEqual(known.members());
    expect(start.mayStartFor(null, 'child-a', home)).toBe(true);
    expect(start.mayStartFor(null, 'visitor', home)).toBe(false);
    expect(start.mayStartFor('child-a', 'child-b', home)).toBe(false);
    expect(start.startableBy('child-a', home)).toEqual(['child-a']);
    expect(start.startableBy('visitor', home)).toEqual([]);
  });

  it.each(['members', 'isMember', 'ageClassOf', 'rolesOf', 'isGuardian'])('answers no when %s fails', (name) => {
    const logger = { warn: vi.fn() };
    const start = createStartForMember({ ...known, [name]: () => { throw new Error('unreadable'); }, logger });
    if (name !== 'members') expect(start.mayStartFor('adult-b', 'child-a')).toBe(false);
    // Without the member list there is no answer at all, which is not the empty list of a visitor.
    expect(start.startableBy('adult-b')).toEqual(['members', 'isMember'].includes(name) ? null : ['adult-b']);
    expect(logger.warn).toHaveBeenCalledWith('games.start_for_member.unavailable', expect.objectContaining({ error: 'unreadable' }));
  });

  it('counts as a parent whoever may start a child\'s game, even in a home without children', () => {
    const start = createStartForMember({ ...known, members: () => ['adult-a', 'adult-b', 'adult-c'] });
    expect(['adult-a', 'adult-b'].map(start.isParent)).toEqual([true, true]);
    for (const id of ['adult-c', 'teen-a', 'child-a', 'someone', 'visitor', null]) expect(start.isParent(id)).toBe(false);
    expect(['adult-a', 'adult-c'].map(createStartForMember(guardians).isParent)).toEqual([false, true]);
  });

  it('counts no child or teen as a parent, whatever their roles or guardianship', () => {
    const start = createStartForMember({ ...known, rolesOf: () => ['parent'], isGuardian: () => true });
    expect(['teen-a', 'child-a'].map(start.isParent)).toEqual([false, false]);
  });

  it.each(['isMember', 'ageClassOf', 'rolesOf'])('counts nobody as a parent while %s fails', (name) => {
    const start = createStartForMember({ ...known, [name]: () => { throw new Error('unreadable'); } });
    expect(start.isParent('adult-b')).toBe(false);
  });

  it('takes only a plain yes: a promise is not an answer', () => {
    const start = createStartForMember({ ...guardians, isGuardian: async () => false });
    expect(start.mayStartFor('adult-c', 'child-b')).toBe(false);
    expect(createStartForMember({ ...known, isMember: async () => false }).mayStartFor('child-a', 'child-a')).toBe(false);
  });
});
