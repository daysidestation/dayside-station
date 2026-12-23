// @vitest-environment node
//
// A rotation (shuffle without repeat) must not serve the same unfinished item
// every day: an item started within ROTATION_SERVED_WINDOW_DAYS has been
// served for this cycle, and a stored skip is heard. Once every candidate is
// heard or served, the exhausted cycle still plays the least recently played.
import { describe, it, expect } from 'vitest';
import { ItemSelectionService, ROTATION_SERVED_WINDOW_DAYS } from './ItemSelectionService.mjs';

const NOW = new Date('2026-12-23T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const localStamp = (date) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
};
const daysAgo = (n) => localStamp(new Date(NOW.getTime() - n * DAY));

// Seeded random so a failure reproduces.
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const rotate = (items, seed, now = NOW) => ItemSelectionService.select(
  items, { now }, { strategy: 'rotation', allowFallback: true, random: seeded(seed) },
);

function pool({ itemA, n = 6 }) {
  const items = [{ id: 'item-a', duration: 120, ...itemA }];
  for (let i = 1; i < n; i++) {
    items.push({ id: `item-${i}`, duration: 120, percent: 100, lastPlayed: daysAgo(30 + i) });
  }
  return items;
}

describe('rotation: a recently served or skipped item leaves the cycle', () => {
  it('names a two-week served window', () => {
    expect(ROTATION_SERVED_WINDOW_DAYS).toBe(14);
  });

  it('an unfinished item started yesterday is not picked again', () => {
    const items = pool({ itemA: { percent: 15, lastPlayed: daysAgo(1) } });
    for (let seed = 1; seed <= 100; seed++) {
      const [picked] = rotate(items, seed);
      expect(picked.id).not.toBe('item-a');
    }
  });

  it('an unfinished item last started 20 days ago is picked (the only unheard one)', () => {
    const items = pool({ itemA: { percent: 15, lastPlayed: daysAgo(20) } });
    for (let seed = 1; seed <= 20; seed++) {
      expect(rotate(items, seed)[0].id).toBe('item-a');
    }
  });

  it('compares ISO and local stamps as instants', () => {
    const iso = new Date(NOW.getTime() - 2 * DAY).toISOString();
    const items = pool({ itemA: { percent: 15, lastPlayed: iso } });
    for (let seed = 1; seed <= 20; seed++) {
      expect(rotate(items, seed)[0].id).not.toBe('item-a');
    }
  });

  it('a stored skip on an unfinished item is heard until the cycle exhausts', () => {
    const items = [
      { id: 'item-a', duration: 120, percent: 15, skipped: true, lastPlayed: daysAgo(40) },
      { id: 'item-b', duration: 120, percent: 0, lastPlayed: null },
      { id: 'item-c', duration: 120, percent: 0, lastPlayed: null },
    ];
    for (let seed = 1; seed <= 50; seed++) {
      expect(rotate(items, seed)[0].id).not.toBe('item-a');
    }
    // Every other item heard: the cycle is exhausted and the skipped item,
    // the least recently played, comes round again.
    const exhausted = [
      { ...items[0] },
      { id: 'item-b', duration: 120, percent: 100, lastPlayed: daysAgo(10) },
      { id: 'item-c', duration: 120, percent: 100, lastPlayed: daysAgo(5) },
    ];
    expect(rotate(exhausted, 7)[0].id).toBe('item-a');
  });

  it('when every item is served or heard the slot still plays the least recently played', () => {
    const items = [
      { id: 'item-a', duration: 120, percent: 15, lastPlayed: daysAgo(1) },
      { id: 'item-b', duration: 120, percent: 20, lastPlayed: daysAgo(3) },
      { id: 'item-c', duration: 120, percent: 100, lastPlayed: daysAgo(9) },
    ];
    for (let seed = 1; seed <= 20; seed++) {
      expect(rotate(items, seed)[0].id).toBe('item-c');
    }
  });

  it('other strategies ignore the served window', () => {
    const items = [
      { id: 'item-a', percent: 15, lastPlayed: daysAgo(1) },
      { id: 'item-b', percent: 0, lastPlayed: null },
    ];
    const [picked] = ItemSelectionService.select(items, { now: NOW }, { strategy: 'sequential' });
    expect(picked.id).toBe('item-a');
  });

  describe('real shape: 74 items, 73 heard, one unfinished and completed long ago', () => {
    const build = () => {
      const items = [];
      for (let n = 1; n <= 74; n++) {
        const id = `item-${String(n).padStart(2, '0')}`;
        if (n === 45) {
          items.push({ id, duration: 133, percent: 15, completedAt: '2026-05-19 08:15:15', lastPlayed: daysAgo(1) });
        } else {
          items.push({ id, duration: 60, percent: 100, lastPlayed: daysAgo(2 + ((n * 37) % 300)) });
        }
      }
      return items;
    };

    it('never picks the served item over 200 picks', () => {
      const items = build();
      for (let seed = 1; seed <= 200; seed++) {
        const result = rotate(items, seed);
        expect(result).toHaveLength(1);
        expect(result[0].id).not.toBe('item-45');
      }
    });

    it('varies across the heard items day by day via least recently played', () => {
      const items = build();
      const picks = [];
      for (let day = 0; day < 13; day++) {
        const now = new Date(NOW.getTime() + day * DAY);
        const [picked] = rotate(items, day + 1, now);
        picks.push(picked.id);
        items.find((it) => it.id === picked.id).lastPlayed = localStamp(now);
      }
      expect(picks).not.toContain('item-45');
      expect(new Set(picks).size).toBe(13);
    });
  });
});
