import { describe, expect, it } from 'vitest';
import { lastPlayedBy, stoppedPartway, whenWords } from './stoppedPartway.js';

const NOW = new Date(2026, 5, 17, 12, 0); // a Wednesday
const clock = (h, m) => new Date(2026, 5, 17, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (d) => new Date(2026, 5, d).toLocaleDateString([], { weekday: 'long' });
const devices = [{ id: 'den', type: 'shield-tv' }, { id: 'study', type: 'speaker' }];
const deviceFor = (id) => devices.find((device) => `fleet:${device.id}` === id) ?? null;
const entry = (title, over = {}) => ({
  contentId: `plex:1-${title}`, title, type: 'movie', reason: 'unfinished', finished: false, lastPlayed: '2026-06-16 21:00:00',
  spots: [{ deviceId: 'fleet:den', playhead: 3000, duration: 3600, open: true, lastPlayed: '2026-06-16 21:00:00' }], ...over,
});
const partway = (entries, over) => stoppedPartway(entries, { deviceFor, isOn: () => false, takes: () => true, now: NOW, ...over });

describe('whenWords', () => {
  it.each([
    ['2026-06-17 07:05:00', clock(7, 5), `at ${clock(7, 5)}`], ['2026-06-16 21:00:00', 'last night', 'last night'],
    ['2026-06-16 09:00:00', 'yesterday', 'yesterday'], ['2026-06-14 21:00:00', day(14), `on ${day(14)}`],
  ])('%s', (value, said, joined) => expect(whenWords(value, NOW)).toEqual({ said, joined }));
  it('knows no time from nothing', () => expect(whenWords(null, NOW)).toBeNull());
});

describe('stoppedPartway', () => {
  it('says of no game that some minutes of it are left', () => {
    expect(partway([entry('Sample Game', { contentId: 'retroarch:gb/sample-game', type: 'game' })])).toEqual([]);
  });
  it('names the thing, what is left and when it stopped, and goes on from that device\'s own place', () => {
    const [found] = partway([entry('Low Tide')]);
    expect(found).toMatchObject({ device: { id: 'den' }, title: 'Low Tide', line: '10 min left · Stopped last night' });
    expect(found.resume.spots).toEqual([expect.objectContaining({ playhead: 3000 })]);
  });

  it.each([
    ['finished', { finished: true }], ['a next episode, never begun', { reason: 'next-episode', spots: [] }], ['no name yet', { title: null }],
    ['no place of its own', { spots: [] }], ['a place kept from before devices were told apart', { spots: [{ deviceId: 'legacy', playhead: 60, duration: 600 }] }],
    ['a device the house no longer has', { spots: [{ deviceId: 'fleet:gone', playhead: 60, duration: 600 }] }],
    ['at its very end', { spots: [{ deviceId: 'fleet:den', playhead: 3599, duration: 3600 }] }],
  ])('leaves out: %s', (_why, over) => expect(partway([entry('x', over)])).toEqual([]));

  it('leaves out a device that has something on, and one that cannot take the thing', () => {
    expect(partway([entry('x')], { isOn: ({ id }) => id === 'den' })).toEqual([]);
    expect(partway([entry('x')], { takes: () => false })).toEqual([]);
  });

  it('a book goes on from the household\'s place in it, on the device it was last heard on', () => {
    const book = entry('book', { spots: undefined, continueListening: true, remainingSec: 7200, playedOn: { deviceId: 'fleet:study' } });
    expect(partway([book])).toEqual([expect.objectContaining({ device: devices[1], resume: book, line: '2 h left · Stopped last night' })]);
  });

  it('three at most', () => expect(partway(['a', 'b', 'c', 'd'].map((id) => entry(id)))).toHaveLength(3));
});

describe('lastPlayedBy', () => {
  it('tells each device\'s newest play, never by a bare number', () => {
    const last = lastPlayedBy([
      { contentId: 'files:news/20261222.mp4', title: '20261222', parentTitle: 'Morning News', type: 'video', playedOn: { deviceId: 'fleet:den' }, lastPlayed: '2026-06-16 21:00:00' },
      { contentId: 'plex:1', title: 'Older', lastPlayed: '2026-06-14 21:00:00', plays: [{ deviceId: 'fleet:den', startedAt: '2026-06-14 21:00:00' }, { deviceId: 'fleet:study', startedAt: '2026-06-14 21:00:00' }] },
      { contentId: 'plex:2', title: null, playedOn: { deviceId: 'fleet:study' }, lastPlayed: '2026-06-17 07:00:00' },
    ], { deviceFor, now: NOW });
    expect(last.get('den')).toMatchObject({ title: 'Morning News, Dec 22, 2026', when: 'last night' });
    expect(last.get('study')).toMatchObject({ title: 'Older', when: day(14) });
  });
});
