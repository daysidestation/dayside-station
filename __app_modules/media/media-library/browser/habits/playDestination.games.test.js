// A game goes to a screen that says it runs games, or asks where. It never opens on this page.
import { describe, it, expect } from 'vitest';
import { canPlayOn, resolvePlayDestination, unableWords } from './playDestination.js';
import { createHabitsStore, itemKind } from './mediaHabits.js';
import { itemsForPick, leftOutNote, makePick } from '../search/pickFor.js';

const DEN = { id: 'den-tv', name: 'Den TV', content_control: {} };
const OLD = { id: 'old-tv', name: 'Old TV', content_control: {} };
const SPEAKER = { id: 'den-speaker', name: 'Den speaker', type: 'speaker', content_control: {} };
const devices = [DEN, OLD, SPEAKER];
const screens = new Map([['fleet:den-tv', { capabilities: { load: ['play', 'display'], reading: ['pages'], games: ['gb:web'] } }]]);
const GAME = { id: 'retroarch:gb/sample-game', type: 'game', mediaType: 'video', title: 'Sample Game' };
const FILM = { id: 'plex:1', type: 'movie', title: 'A film' };
const to = (rest) => resolvePlayDestination({ devices, screens, kind: 'game', localId: 'browser:me', ...rest });

describe('where a game goes', () => {
  it('is its own kind of thing, whatever an old record calls it', () => {
    expect(itemKind(GAME)).toBe('game');
    expect(itemKind({ contentId: 'arcade:gb/sample-game', format: 'video' })).toBe('game');
  });

  it('is offered only to a device whose own words say so', () => {
    const words = { games: ['gb:web'] };
    expect(canPlayOn(DEN, 'game', words)).toBe(true);
    expect(canPlayOn(DEN, 'game', words, 'nes')).toBe(false);
    expect(canPlayOn(OLD, 'game', null)).toBe(false);
    expect(canPlayOn({ id: 'browser:x', type: 'browser' }, 'game', null)).toBe(false);
    expect(canPlayOn(SPEAKER, 'game', null)).toBe(false);
  });

  it('goes to the chosen screen when that runs it, and asks otherwise', () => {
    expect(to({ aimIds: ['den-tv'] })).toMatchObject({ targetIds: ['den-tv'], source: 'aim' });
    expect(to({ aimIds: ['old-tv'] })).toMatchObject({ targetIds: [], source: 'ask' });
    expect(to({ aimIds: ['den-tv', 'old-tv'] })).toMatchObject({ source: 'ask' });
  });

  it('says why it asks: the chosen screen cannot run it, also when only its system does not fit', () => {
    expect(unableWords(to({ aimIds: ['old-tv'] }), 'game')).toBe('Old TV can’t run this game');
    expect(unableWords(to({ aimIds: ['den-tv'], system: 'nes' }), 'game')).toBe('Den TV can’t run this game');
    expect(unableWords(to({ aimIds: ['den-tv'], system: 'gb' }), 'game')).toBeNull();
  });

  it('asks for one of two screens that both run it', () => {
    const both = new Map([...screens, ['fleet:old-tv', { capabilities: { games: ['gb:web'] } }]]);
    const asked = to({ aimIds: ['den-tv', 'old-tv'], screens: both });
    expect(asked).toMatchObject({ targetIds: [], source: 'ask' });
    expect(unableWords(asked, 'game')).toBeNull();
  });

  it('never opens here, chosen or learned', () => {
    expect(to({ here: true })).toMatchObject({ source: 'ask' });
    expect(to({ learnedIds: [] })).toMatchObject({ source: 'ask' });
    expect(to({})).toMatchObject({ source: 'ask' });
    expect(to({ learnedIds: ['den-tv'] })).toMatchObject({ targetIds: ['den-tv'], source: 'learned' });
  });

  it('remembers the screen games go to, apart from films', () => {
    const kept = new Map();
    const store = createHabitsStore({ getStorage: () => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }) });
    expect(store.recordScreen('game', ['den-tv'])).toBe(true);
    expect(store.screenFor('game')).toEqual(['den-tv']);
    expect(store.screenFor('video')).toBeNull();
  });
});

describe('"Pick for" and games', () => {
  const pickFor = (deviceId) => makePick({ deviceId }, { devices, screens, localId: 'browser:me' });
  it('keeps games for a screen that runs them, and leaves them out of the rest and of this page', () => {
    expect(itemsForPick([GAME, FILM], pickFor('den-tv'))).toEqual([GAME, FILM]);
    expect(itemsForPick([GAME, FILM], pickFor('old-tv'))).toEqual([FILM]);
    expect(itemsForPick([GAME, FILM], pickFor('browser:me'))).toEqual([FILM]);
    const nes = { ...GAME, metadata: { runtimes: ['native', 'library'], library: { system: 'nes', gameId: 'x', saves: true } } };
    expect(itemsForPick([nes], pickFor('den-tv'))).toEqual([]);
  });

  it('says that games are left out, only in a house where a screen runs them', () => {
    expect(leftOutNote(pickFor('den-tv'))).toBeNull();
    expect(leftOutNote(pickFor('old-tv'))).toBe('Games are left out: Old TV can’t run them.');
    expect(leftOutNote(makePick({ deviceId: 'old-tv' }, { devices: [OLD], screens: new Map() }))).toBeNull();
  });
});
