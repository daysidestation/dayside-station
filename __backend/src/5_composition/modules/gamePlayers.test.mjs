import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { Membership } from '#domains/access/value-objects/Membership.mjs';
import { unscopedHousehold } from '../../../../tests/isolated/api/access/_unscopedHousehold.mjs';
import { createGamePlayers } from './gamePlayers.mjs';

const year = new Date().getUTCFullYear();
const profile = (age, rest = {}) => ({ household_id: 'home', ...(age && { birthyear: year - age }), type: 'family_member', ...rest });
const people = {
  'adult-a': profile(45, { type: 'owner' }),
  'adult-b': profile(43, { roles: ['parent'] }),
  'adult-c': profile(30, { roles: ['member'] }),
  'teen-a': profile(15),
  'child-a': profile(9),
  'child-b': profile(6),
  'someone': profile(null),
};

describe('a household without scoped sign-in', () => {
  let house;
  let players;
  beforeEach(() => {
    house = unscopedHousehold(null, people);
    players = createGamePlayers({ householdId: 'home', configService: house.configService, dataService: house.dataService });
  });
  afterEach(() => house.remove());

  it('lets a parent and the owner start a child\'s or a teen\'s game, by the profiles', () => {
    expect(players.startableBy('adult-b')).toEqual(['adult-b', 'teen-a', 'child-a', 'child-b']);
    expect(players.startableBy('adult-a')).toEqual(['adult-a', 'teen-a', 'child-a', 'child-b']);
  });

  it('gives everyone else their own game only', () => {
    for (const id of ['adult-c', 'teen-a', 'child-a', 'someone']) expect(players.startableBy(id)).toEqual([id]);
    expect(players.mayStartFor('adult-b', 'someone')).toBe(false);
    expect(players.mayStartFor('visitor', 'visitor')).toBe(false);
    expect(players.mayStartFor(null, 'child-a')).toBe(false);
  });

  it.each([['blank', ''], ['broken', '{ not: [yaml']])('a %s profile refuses only what depends on it', (_case, text) => {
    writeFileSync(house.dataService.user.resolvePath('profile', 'child-b'), text);
    const logger = { warn: vi.fn() };
    const start = createGamePlayers({ householdId: 'home', configService: house.configService, dataService: house.dataService, logger });
    expect(start.startableBy('adult-b')).toEqual(['adult-b', 'teen-a', 'child-a']);
    expect(start.startableBy('child-b')).toEqual(['child-b']);
    expect(logger.warn.mock.calls).toEqual([['games.member_record_unreadable', expect.objectContaining({ memberId: 'child-b' })]]);
  });

  it('knows the parents by the profiles, and asks again once a broken profile is repaired', () => {
    expect(Object.keys(people).filter(players.isParent)).toEqual(['adult-a', 'adult-b']);
    const path = house.dataService.user.resolvePath('profile', 'adult-b');
    const whole = readFileSync(path, 'utf8');
    let now = 0;
    const later = createGamePlayers({ householdId: 'home', configService: house.configService, dataService: house.dataService, clock: () => now });
    writeFileSync(path, '');
    expect(later.isParent('adult-b')).toBe(false);
    writeFileSync(path, whole);
    now += 60_000;
    expect(later.isParent('adult-b')).toBe(true);
  });

  it('gives a parent whose own profile is broken their own game only', () => {
    writeFileSync(house.dataService.user.resolvePath('profile', 'adult-b'), '');
    expect(players.startableBy('adult-b')).toEqual(['adult-b']);
  });

  it('signs people in by their id', () => {
    expect(players.memberForLogin('adult-b')).toBe('adult-b');
    expect(players.memberForLogin(null)).toBeNull();
  });

  it('answers no when the profiles cannot be read', () => {
    const broken = createGamePlayers({ householdId: 'home', configService: house.configService, dataService: {} });
    expect(broken.mayStartFor('adult-b', 'child-a')).toBe(false);
    expect(broken.startableBy('adult-b')).toBeNull();
    expect(players.startableBy('visitor')).toEqual([]);
  });
});

describe('a household with scoped sign-in', () => {
  const member = (personId, ageClass, roles = [], rest = {}) => new Membership({
    householdId: 'home', personId, storageKey: personId, ageClass, roles: ['member', ...roles], active: true, revision: 1, ...rest,
  });
  const members = [
    member('adult-a', 'adult', ['owner'], { accountId: 'account-a' }),
    member('adult-b', 'adult', ['guardian.child-a', 'guardian.child-c']),
    member('adult-c', 'adult', ['parent']), member('adult-d', 'adult', [], { alias: 'pat', accountId: 'account-d' }), member('teen-a', 'teen', ['parent']),
    member('adult-e', 'adult', ['owner'], { active: false }),
    member('child-a', 'child'), member('child-b', 'child'), member('child-c', 'child', [], { active: false }),
  ];
  const players = createGamePlayers({
    householdId: 'home',
    // The profiles would say yes for the owner; they must not be asked.
    configService: null, dataService: null,
    scopedAuth: {
      routes: { enabledFor: ({ householdId }) => householdId === 'home' },
      directory: new MembershipDirectory({ memberships: { read: () => ({ members }) } }),
    },
  });

  it('lets a guardian start their own child\'s game and no other', () => {
    expect(players.mayStartFor('adult-b', 'child-a')).toBe(true);
    expect(players.mayStartFor('adult-b', 'child-b')).toBe(false);
    expect(players.startableBy('adult-b')).toEqual(['adult-b', 'child-a']);
  });

  it('gives an owner who is no guardian, and a child, their own game only', () => {
    expect(players.startableBy('adult-a')).toEqual(['adult-a']);
    expect(players.startableBy('child-a')).toEqual(['child-a']);
  });

  it('counts someone who has left as no member', () => {
    expect(players.mayStartFor('child-c', 'child-c')).toBe(false);
    expect(players.startableBy('child-c')).toEqual([]);
  });

  it('counts a guardian, an owner and a parent as a parent; never a child, a teen or someone who has left', () => {
    const parents = members.map(row => row.personId).filter(players.isParent);
    expect(parents).toEqual(['adult-a', 'adult-b', 'adult-c']);
  });

  it('knows a member by the name they sign in with, which need not be their id', () => {
    expect(players.memberForLogin('pat')).toBe('adult-d');
    for (const name of ['adult-d', 'nobody', null]) expect(players.memberForLogin(name)).toBeNull();
  });

  it('gives a parent by role alone no child\'s game', () => {
    expect(players.startableBy('adult-c')).toEqual(['adult-c']);
  });
});
