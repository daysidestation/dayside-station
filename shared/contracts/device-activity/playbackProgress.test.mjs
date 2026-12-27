import { expect, it } from 'vitest';
import { playbackProgress } from './playbackProgress.mjs';
import { validProgress } from './contexts.mjs';

const at = (item, more) => playbackProgress({ state: 'playing', position: 90, currentItem: item && { contentId: 'x', ...item }, config: { playbackRate: 1.5 }, ...more }, 1000);

it('says how far a film or a song is in seconds', () => {
  expect(at({ duration: 200 })).toEqual({ key: 'playback', kind: 'elapsed', unit: 'seconds', direction: 'up',
    current: 90, total: 200, rate: 1.5, advancing: true, sampledAt: 1000 });
  expect(at({ duration: 200 }, { state: 'paused' })).toMatchObject({ rate: 1.5, advancing: false });
  expect(at({ duration: 80 })).toMatchObject({ current: 80, total: 80 });
});

it('has no end for a live item or one of unknown length, and nothing without an item', () => {
  for (const item of [{ duration: 200, isLive: true }, { duration: null }, { duration: 0 }]) expect(at(item)).not.toHaveProperty('total');
  expect(at({}, { config: { playbackRate: null } })).toMatchObject({ rate: 1 });
  expect(['image', 'readable_paged', 'app'].map(format => at({ format, duration: 9 }))).toEqual([null, null, null]);
  expect([at(null), playbackProgress(), at({}, { position: NaN })]).toEqual([null, null, null]);
});

it('is a valid progress in every state', () => {
  for (const state of ['playing', 'paused', 'buffering', 'loading']) expect(validProgress([at({ duration: 200 }, { state })])).toBe(true);
});
