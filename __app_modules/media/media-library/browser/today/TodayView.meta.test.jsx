import { describe, it, expect } from 'vitest';
import { tileMeta, tileWhen, tileDay } from "../browse/useHomeTiles.jsx";

describe('tileMeta', () => {
  it('a favourite names its next part', () => {
    expect(tileMeta('favourites', { continue: { contentId: 'plex:2', title: 'Keepy Uppy' } }, null, () => null)).toBe('Next: Keepy Uppy');
    expect(tileMeta('favourites', {}, null, () => null)).toBeNull();
  });
  it('differing spots give one line per spot, never "Stopped in N places"', () => {
    const entry = { spots: [
      { deviceId: 'a', playhead: 720, at: '2026-10-01T10:00:00Z' },
      { deviceId: 'b', playhead: 4800, at: '2026-10-02T10:00:00Z' },
    ] };
    const out = tileMeta('carry-on', { reason: 'in-progress' }, entry, (id) => `Screen ${id}`);
    expect(Array.isArray(out)).toBe(true);
    expect(out).toHaveLength(2);
    expect(out.join(' ')).not.toMatch(/Stopped in/);
  });

  it('a book in Continue says its part and the time left in the whole book', () => {
    const entry = { playContentId: 'plex:902', partIndex: 2, partCount: 5, remainingSec: 11100, playhead: 900, duration: 3000 };
    expect(tileMeta('carry-on', { id: 'plex:900', type: 'audiobook' }, entry, () => null)).toEqual(['Part 2 of 5 · 3 h 5 min left']);
  });

  it('something to read says its page, a game that it is under way', () => {
    expect(tileMeta('carry-on', { id: 'komga:1', type: 'issue' }, { playhead: 41, duration: 212 }, () => null)).toEqual(['Page 41 of 212']);
    expect(tileMeta('carry-on', { id: 'retroarch:1', type: 'game' }, { playhead: 300, duration: 900 }, () => null)).toEqual(['In progress']);
  });
});

describe('tileWhen and tileDay (Up next opened whole)', () => {
  const now = new Date(2026, 11, 25, 22, 0, 0);
  it('a row under its day says the time alone; without a heading it says the day too', () => {
    const entry = { lastPlayed: '2026-12-25 17:31:32' };
    expect(tileWhen(entry, { now })).toMatch(/^Today /);
    expect(tileWhen(entry, { short: true, now })).not.toMatch(/Today/);
    expect(tileWhen(entry, { short: true, now })).toMatch(/5:31/);
  });
  it('a next episode says when the one before ended', () => {
    const entry = { reason: 'next-episode', lastPlayed: null, afterPlayedAt: '2026-12-24 17:00:13' };
    expect(tileWhen(entry, { now })).toMatch(/^Last one Yesterday /);
    expect(tileWhen(entry, { short: true, now })).toMatch(/^Last one \d/);
  });
  it('groups by the day it was last on', () => {
    expect(tileDay({ lastPlayed: '2026-12-25 09:00:00' }, now)).toBe('Today');
    expect(tileDay({ lastPlayed: '2026-12-24 09:00:00' }, now)).toBe('Yesterday');
    expect(tileDay({ lastPlayed: '2026-12-22 09:00:00' }, now)).toBe('This week');
    expect(tileDay({ lastPlayed: '2026-11-02 09:00:00' }, now)).toBe('Earlier');
    expect(tileDay({ reason: 'next-episode', afterPlayedAt: '2026-12-25 09:00:00' }, now)).toBe('Today');
    expect(tileDay(null, now)).toBe('Earlier');
  });
});
