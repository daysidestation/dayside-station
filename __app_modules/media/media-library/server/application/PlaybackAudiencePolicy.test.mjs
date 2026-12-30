import { expect, it } from 'vitest';
import { PlaybackAudiencePolicy, playbackRuleFor } from './PlaybackAudiencePolicy.mjs';

const rule = (audience, itemId, operations = ['play'], requirements = []) => ({ audience, itemId, operations, requirements });
const member = { householdId: 'home', membership: { personId: 'pat' } };
const screen = { householdId: 'home', stationId: 'den' };
const visitor = { householdId: 'east', membership: { personId: 'sam' } };

function play(entry, actor, itemId = '/plex/film', operation = 'play') {
  const policy = new PlaybackAudiencePolicy({
    ownerId: 'home', current: () => true, clock: () => 1000,
    participationFor: () => ({ expiresAt: 9000 }),
    runAuthorized: async ({ revalidate }, effect) => await revalidate() && effect(),
    evaluator: { check: async input => {
      const requirements = playbackRuleFor(entry, input)?.requirements;
      return requirements && { effect: requirements.length ? 'deny' : 'allow' };
    } },
  });
  const audience = actor.stationId ? 'station:' + actor.stationId : actor.membership.personId;
  return policy.authorizePlayback({ actor, itemId, operation, audience }).then(grant => grant.ok);
}

it('plays anything for a member or a screen that has no rules', async () => {
  for (const entry of [undefined, null, { rules: [] }, { rules: [rule('kim', '/plex/other')] }]) {
    expect(await play(entry, member)).toBe(true);
    expect(await play(entry, member, 'plex:1', 'cast')).toBe(true);
    expect(await play(entry, member, '/queue', 'queue')).toBe(true);
    expect(await play(entry, screen)).toBe(true);
  }
});

it('plays only the listed items after the first rule', async () => {
  const entry = { rules: [rule('pat', '/plex/film'), rule('station:den', '/plex/film'), rule('pat', '/plex/later', ['play'], ['chores'])] };
  for (const actor of [member, screen]) {
    expect(await play(entry, actor)).toBe(true);
    expect(await play(entry, actor, '/plex/film?variant=two')).toBe(false);
    expect(await play(entry, actor, '/plex/film', 'range')).toBe(false);
  }
  expect(await play(entry, member, '/plex/later')).toBe(false);
});

it('a rule for the household limits what a member casts to it', async () => {
  const entry = { rules: [rule('household:home', '/plex/film', ['cast'])] };
  expect(await play(entry, member, '/plex/film', 'cast')).toBe(true);
  expect(await play(entry, member, '/plex/other', 'cast')).toBe(false);
});

it('needs a rule for a visitor, and refuses rules it cannot read', async () => {
  expect(await play(undefined, visitor)).toBe(false);
  expect(await play({ rules: [rule('sam', '/plex/film')] }, visitor)).toBe(true);
  for (const entry of [{}, { rules: 'all' }, { rules: [{ ...rule('pat', '/plex/film'), requirements: undefined }] },
    { rules: [rule('pat', '/plex/film'), rule('pat', '/plex/film')] }]) expect(await play(entry, member)).toBe(false);
});

it('tells rules that cannot be read from rules that say no', async () => {
  const ask = error => new PlaybackAudiencePolicy({ ownerId: 'home', current: () => true, clock: () => 1000,
    runAuthorized: async () => { throw error; }, evaluator: { check: async () => ({ effect: 'allow' }) },
  }).authorizePlayback({ actor: member, itemId: '/history', operation: 'history', audience: 'pat' });
  expect(await ask(Object.assign(new Error('no'), { accessDecision: { effect: 'deny' } }))).toEqual({ ok: false });
  for (const fault of [new Error('disk'), Object.assign(new Error('down'), { accessDecision: { effect: 'unavailable' } })]) {
    expect(await ask(fault)).toEqual({ ok: false, unavailable: true });
  }
});
