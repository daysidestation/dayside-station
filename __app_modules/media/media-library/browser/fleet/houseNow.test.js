import { describe, expect, it } from 'vitest';
import { houseNow, houseWords } from './houseNow.js';

const film = { state: 'playing', currentItem: { contentId: 'plex:1', title: 'The Paper Kite' } };
const lesson = { id: 'l', schema: 'learning.session', version: 1, label: 'Fractions', primary: true, payload: {} };
const read = (rows, extra) => ({ revision: 3, status: { reachable: true }, activities: rows, ...extra });
const app = { id: 'a', schema: 'app.running', version: 1, label: 'Recipes', primary: true, payload: { appId: 'recipes' } };

function house(rows, connection) {
  const devices = rows.map(([id, state]) => ({ id, state }));
  const entries = new Map(rows.map(([id, , entry]) => [id, entry]));
  const activities = new Map(rows.filter((row) => row[3]).map(([id, , , activity]) => [id, activity]));
  return houseNow(devices, { entryOf: ({ id }) => entries.get(id) ?? null, activities, connection });
}

describe('what is on in the house', () => {
  it('nothing on: no count and no title', () => {
    const now = house([['den', 'idle'], ['hall', 'off'], ['porch', 'unknown']]);
    expect(now).toMatchObject({ total: 0, title: null });
    expect(houseWords(now)).toBe('');
  });

  it('an old report is remembered and never counted', () => {
    const now = house([['den', 'playing', { snapshot: film, isStale: true }], ['hall', 'idle', null, read([lesson], { stale: true })]]);
    expect(now).toMatchObject({ playing: 0, inUse: 0, total: 0, title: null });
    expect([...now.on]).toEqual([['den', expect.objectContaining({ kind: 'playing', sure: false })], ['hall', expect.objectContaining({ kind: 'inUse', sure: false })]]);
  });

  it('one device in use without media is named by what it is used for', () => {
    expect(house([['hall', 'idle', null, read([lesson])]])).toMatchObject({ inUse: 1, total: 1, title: 'Fractions' });
  });

  it('an app that is only open is not on', () => {
    expect(house([['kitchen', 'idle', null, read([app])]])).toMatchObject({ total: 0 });
  });

  it('mixed: each device once, by its kind', () => {
    const now = house([
      ['den', 'playing', { snapshot: film }, read([lesson])], ['study', 'paused', { snapshot: { ...film, state: 'paused' } }],
      ['hall', 'idle', null, read([lesson])], ['porch', 'playing', { snapshot: film, isStale: true }],
    ]);
    expect(now).toMatchObject({ playing: 1, paused: 1, inUse: 1, total: 3, title: null });
    expect(houseWords(now)).toBe('1 playing, 1 paused, 1 in use');
  });

  it('a fresh read that nothing is on outweighs an old report; an old one does not', () => {
    const den = (activity) => house([['den', 'playing', { snapshot: film, isStale: true }, activity]]).on.size;
    expect(den(read([]))).toBe(0);
    expect(den(read([], { stale: true }))).toBe(1);
  });

  it('without a link to the house only what plays in this page is sure', () => {
    const entry = { snapshot: film };
    const now = houseNow([{ id: 'den', state: 'playing' }, { id: 'browser:me', state: 'playing', isLocal: true }], { entryOf: () => entry, connection: 'lost' });
    expect(now).toMatchObject({ playing: 1, total: 1 });
  });

  it('a device that reported off has nothing on, whatever was read before', () => {
    expect(house([['den', 'off', { offline: true }, read([lesson], { stale: true })]]).on.size).toBe(0);
  });

  it('says what it does not know: no link, nobody heard of, or some not heard of', () => {
    const known = (rows, connection) => house(rows, connection).unknown;
    expect(known([['den', 'idle'], ['hall', 'off']])).toBeNull();
    expect(known([['den', 'idle'], ['hall', 'off']], 'lost')).toBe('lost');
    expect(known([['den', 'unknown'], ['hall', 'unknown']])).toBe('all');
    expect(known([['den', 'idle'], ['hall', 'unknown']])).toBe('some');
    expect(known([['den', 'idle'], ['hall', 'uncertain']])).toBe('some');
    expect(known([['den', 'unknown', null, read([], { lastContactAt: 1 })]])).toBeNull();
    expect(known([])).toBeNull();
    // Nobody has been asked yet: that is waiting, not a fault to show in the header.
    expect(houseNow([{ id: 'den', state: 'unknown' }], { entryOf: () => null, asked: false }).unknown).toBeNull();
  });
});

describe('a screen ending its queue between activity reads', () => {
  const player = { id: 'p', schema: 'media.playback', version: 1, primary: true, payload: film };
  const idle = { snapshot: { state: 'idle' }, receivedAt: new Date(2000).toISOString() };

  it('drops the earlier player immediately but retains another open activity', () => {
    expect(house([['den', 'idle', idle, read([player], { readAt: 1000 })]]).total).toBe(0);
    expect(house([['den', 'idle', idle, read([player, lesson], { readAt: 1000 })]]))
      .toMatchObject({ inUse: 1, playing: 0, title: 'Fractions' });
  });

  it('keeps playback reported after idle, or when only a stale idle report is available', () => {
    expect(house([['den', 'idle', idle, read([player], { readAt: 3000 })]]).playing).toBe(1);
    expect(house([['den', 'idle', { ...idle, isStale: true }, read([player], { readAt: 1000 })]]).playing).toBe(1);
  });
});
