import { expect, it } from 'vitest';
import { playbackActions, playbackProgress } from './playbackProgress.mjs';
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

it('says nothing of a place that was not read, and 0 of one that is the start', () => {
  expect(at({ duration: 200 }, { position: 0, positionKnown: false })).toBeNull();
  expect(at({ duration: 200 }, { position: 0 })).toMatchObject({ current: 0 });
});

it('is a valid progress in every state', () => {
  for (const state of ['playing', 'paused', 'buffering', 'loading']) expect(validProgress([at({ duration: 200 }, { state })])).toBe(true);
});

describe('what may be done to playback', () => {
  const film = { state: 'playing', currentItem: { contentId: 'a', format: 'video' }, queue: { items: [], currentIndex: -1, upNextCount: 0 } };
  const owner = { playbackOwner: { ownerInstanceId: 'tv', playbackRevision: 2 } };
  it('follows its state, its queue and whether it can be handed over', () => {
    expect(playbackActions(film)).toEqual(['pause', 'skipPrev']);
    expect(playbackActions({ ...film, state: 'paused', upNext: { contentId: 'b' }, meta: owner })).toEqual(['play', 'skipNext', 'skipPrev', 'move']);
  });
  it('says that a title still being opened stays here, also while it loads', () => {
    const opening = { ...film, meta: owner, queue: { items: [{ contentId: 'a', unopened: true }], currentIndex: 0, upNextCount: 0 } };
    for (const state of ['loading', 'playing']) expect(playbackActions({ ...opening, state })).toEqual(['pause', 'skipPrev']);
    expect(playbackActions({ ...film, state: 'loading', meta: owner })).toEqual([]);
  });
  it('offers no pause for what takes no time, and nothing once it ended', () => {
    expect(playbackActions({ ...film, state: 'paused', currentItem: { contentId: 'k', format: 'readable_paged' }, meta: owner })).toEqual(['move']);
    expect(playbackActions({ ...film, state: 'ended' })).toEqual([]);
    expect(playbackActions()).toEqual([]);
  });
});
