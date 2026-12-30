// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SendGame } from './SendGame.mjs';
import { createSentGames } from './sentGames.mjs';
import { createStartForMember } from './startForMember.mjs';

const roster = { 'child-a': 'child', 'adult-a': 'adult', 'adult-b': 'adult', 'child-b': 'child' };
const link = (gameId, more = {}) => ({ system: 'gb', gameId, saveMode: 'battery', savesHere: true, saveOwner: null, ...more });
const LINKS = {
  'gb/sample-game': link('sample-game'),
  'gb/plain-game': link('plain-game', { saveMode: 'none', savesHere: false }),
  'gb/owned-game': link('owned-game', { saveOwner: 'Child-A' }),
  'nes/owned-console-game': link('owned-console-game', { system: 'nes', savesHere: false, saveOwner: 'Child-A' }),
};
const refusal = (code, status = 409) => Object.assign(new Error(`words for ${code}`), { code, status });

let sentGames, authorizeStart, send, page, logger;
beforeEach(() => {
  sentGames = createSentGames();
  authorizeStart = vi.fn(async () => {});
  page = 'sample-tv';
  logger = { info: vi.fn(), warn: vi.fn() };
  const item = (id) => (LINKS[id.localId] || id.localId === 'n64/no-copy' ? { title: 'Sample Game', metadata: {
    console: id.localId.split('/')[0], parentTitle: 'Game Boy', runtimes: ['native', 'library'],
  } } : null);
  send = new SendGame({
    catalogSource: 'retroarch',
    contentCatalog: { resolve: (id) => (id.startsWith('retroarch:') ? { localId: id.slice(10) } : null), getItem: async (id) => item(id) },
    libraryLink: (id) => LINKS[id] ?? null,
    players: createStartForMember({
      members: () => Object.keys(roster), isMember: (id) => id in roster, ageClassOf: (id) => roster[id],
      rolesOf: () => [], isGuardian: (adult, child) => adult === 'adult-a' && child === 'child-a',
    }),
    sentGames, authorizeStart, pageOf: () => page, logger,
  });
});

let sends = 0;
const ask = (more = {}) => send.admit({ deviceId: 'tv', contentId: 'retroarch:gb/sample-game', senderId: 'adult-a', sendId: `send-${++sends}`, ...more });
const OWNED = 'retroarch:gb/owned-game';
const PLAIN = 'retroarch:gb/plain-game';

describe('whose game a send opens', () => {
  it.each([
    ['the sender, when nobody is named', {}, 'adult-a'],
    ['the player who is named', { player: 'child-a' }, 'child-a'],
    ['nobody, when nobody is known to send it', { senderId: null }, null],
    ['nobody, for a sender who is no member', { senderId: 'guest' }, null],
    ['nobody, when asked for', { player: 'nobody' }, null],
    ['nobody, for a game that keeps nothing here', { contentId: PLAIN }, null],
    ['nobody, for such a game even with a player named', { contentId: PLAIN, player: 'child-a' }, null],
    ['nobody, for an owned game that cannot save here', { contentId: 'retroarch:nes/owned-console-game' }, null],
    ['the owner, sent by a guardian', { contentId: OWNED, player: 'child-a' }, 'child-a'],
    ['the owner, sending it', { contentId: OWNED, senderId: 'child-a' }, 'child-a'],
    ['the player who is named, by nobody known at home', { senderId: null, asker: { account: null, atHome: true }, player: 'child-a' }, 'child-a'],
    ['nobody, when nobody is known at home and nobody is named', { senderId: null, asker: { account: null, atHome: true } }, null],
    ['the player who is named, by their guardian signed in on a shared screen', { senderId: null, asker: { account: 'adult-a', atHome: true }, player: 'child-a' }, 'child-a'],
  ])('%s', async (_name, input, player) => {
    expect(await ask(input)).toEqual({ ok: true, player });
    expect(sentGames.newest('sample-tv')).toMatchObject({ player, startedBy: input.senderId === undefined ? 'adult-a' : input.senderId });
  });

  it.each([
    ['an unknown player', { player: 'stranger' }, 'PLAYER_UNKNOWN'],
    ['two players', { player: ['child-a', 'child-b'] }, 'PLAYER_UNKNOWN'],
    ['another adult', { player: 'adult-b' }, 'PLAYER_NOT_YOURS'],
    ["somebody else's child", { player: 'child-b' }, 'PLAYER_NOT_YOURS'],
    ['a player, from nobody known', { senderId: null, player: 'child-a' }, 'PLAYER_NOT_YOURS'],
    ['a player, from nobody known elsewhere', { senderId: null, asker: { account: null, atHome: false }, player: 'child-a' }, 'PLAYER_NOT_YOURS'],
    ['a sibling, from a child who is known, also at home', { senderId: 'child-a', asker: { account: 'child-a', atHome: true }, player: 'child-b' }, 'PLAYER_NOT_YOURS'],
    ['a sibling, from a child signed in on a shared screen at home', { senderId: null, asker: { account: 'child-a', atHome: true }, player: 'child-b' }, 'PLAYER_NOT_YOURS'],
    ['an owned game for another player', { contentId: OWNED, player: 'adult-a' }, 'GAME_OWNED'],
    ['an owned game for nobody', { contentId: OWNED, player: 'nobody' }, 'GAME_OWNED'],
    ['an owned game from someone who is not its owner', { contentId: OWNED }, 'GAME_OWNED'],
    ['a new game for nobody', { player: 'nobody', start: 'new' }, 'BAD_START'],
    ['a new game where nothing is kept', { contentId: PLAIN, start: 'new' }, 'BAD_START'],
    ['a start that is no start', { start: 'over' }, 'BAD_START'],
  ])('refuses %s, and leaves no grant', async (_name, input, code) => {
    expect(await ask(input)).toEqual({ ok: false, code, error: expect.any(String) });
    expect(sentGames.newest('sample-tv')).toBeNull();
    expect(authorizeStart).not.toHaveBeenCalled();
  });

  it.each(['PLAY_TIME_NEEDED', 'NOT_ELIGIBLE', 'OUTSIDE_SCHEDULE', 'SCHEDULE_UNREADABLE'])('%s: that code, and no grant', async (code) => {
    authorizeStart.mockRejectedValue(refusal(code));
    expect(await ask()).toEqual({ ok: false, code, error: `words for ${code}` });
    expect(sentGames.newest('sample-tv')).toBeNull();
  });

  it('a refusal by supervision, in words', async () => {
    authorizeStart.mockRejectedValue(Object.assign(new Error('SUPERVISION_BLOCKED'), { code: 'SUPERVISION_BLOCKED', status: 403 }));
    expect(await ask()).toEqual({ ok: false, code: 'SUPERVISION_BLOCKED', error: 'Games are not allowed on this screen right now' });
    expect(sentGames.newest('sample-tv')).toBeNull();
  });

  it('a fault that is no refusal is not turned into one', async () => {
    authorizeStart.mockRejectedValue(new Error('disk'));
    await expect(ask()).rejects.toThrow('disk');
    expect(sentGames.newest('sample-tv')).toBeNull();
  });
});

describe('what a send leaves behind', () => {
  it('asks whether play may start on the page that shows the game, for the sender', async () => {
    await ask({ player: 'child-a' });
    expect(authorizeStart).toHaveBeenCalledWith({ contentId: 'retroarch:gb/sample-game', deviceId: 'sample-tv', senderId: 'adult-a' });
  });

  it('records the grant for the page that shows it now', async () => {
    await ask();
    page = 'sample-desk';
    await ask({ sendId: 'on-the-desk', start: 'new' });
    expect(sentGames.newest('sample-tv')).toMatchObject({ screenId: 'sample-tv', start: 'resume' });
    expect(sentGames.newest('sample-desk')).toMatchObject({ sendId: 'on-the-desk', screenId: 'sample-desk', start: 'new',
      system: 'gb', gameId: 'sample-game', catalogId: 'gb/sample-game', player: 'adult-a', startedBy: 'adult-a' });
    expect(sentGames.newest('tv')).toBeNull();
  });

  it('a send taken back leaves nothing', async () => {
    await ask({ sendId: 'one' });
    send.release('one');
    expect(sentGames.newest('sample-tv')).toBeNull();
  });
});

describe('what a game is to a load', () => {
  it('names the game, its console, its place in the web library and the ids a screen reports it by', async () => {
    expect(await send.describe('retroarch:gb/sample-game')).toEqual({
      contentId: 'retroarch:gb/sample-game', opensAs: 'app:game/gb/sample-game', title: 'Sample Game', catalogSystem: 'gb', systemLabel: 'Game Boy',
      library: { system: 'gb', gameId: 'sample-game' }, reportsAs: ['arcade:gb/sample-game', 'retroarch:gb/sample-game'],
    });
  });
  it('takes the id a screen reports it by', async () => {
    expect(await send.describe('arcade:gb/sample-game')).toMatchObject({ contentId: 'retroarch:gb/sample-game' });
  });
  it('a game the web library does not have, one nobody has, and what is no game', async () => {
    expect(await send.describe('retroarch:n64/no-copy')).toMatchObject({ library: null });
    expect(await send.describe('retroarch:gb/gone')).toBeNull();
    expect(await send.describe('art:sample')).toBeNull();
  });
});
