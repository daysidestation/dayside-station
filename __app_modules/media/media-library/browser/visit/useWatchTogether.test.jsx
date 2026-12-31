// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setSkipCardPaused } from '../content-filter/skipCardState.js';
import { useWatchTogether } from './useWatchTogether.js';

const START = 1e12, item = { id: 'plex:7', title: 'Sample Film' };
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); });
afterEach(() => { setSkipCardPaused(false); vi.useRealTimers(); });

/** A video element that plays by the fake clock while it has something to play. */
function film() {
  const element = document.createElement('video'), log = [];
  let time = 0, paused = true, ready = 4, last = Date.now();
  const run = () => { const now = Date.now(); if (!paused && ready >= 3) time += (now - last) / 1000; last = now; return time; };
  Object.defineProperties(element, {
    currentTime: { get: run, set(to) { run(); time = to; } },
    paused: { get: () => paused }, readyState: { get: () => ready }, duration: { get: () => 600 }, seeking: { get: () => false },
  });
  const api = {
    getMediaElement: () => element, seek(to) { log.push(['seek', to]); element.currentTime = to; },
    async play() { run(); log.push(['play']); paused = false; }, pause() { run(); log.push(['pause']); paused = true; },
  };
  return { element, api, log, seeks: () => log.filter(([did]) => did === 'seek').length, ready(state) { run(); ready = state; } };
}

/** Both ends, joined by a station that answers at once. */
function together(place = { playing: false, position: 0, at: 0 }) {
  const ends = [film(), film()], said = [];
  const move = next => { said.push(next); place = next; queueMicrotask(() => hooks.forEach(hook => hook.rerender({ place }))); };
  const hooks = ends.map((end, n) => renderHook(now => {
    const watch = useWatchTogether({ item, place: now.place, leading: n === 0, onMove: move });
    watch.player.current = end.api;
    return watch;
  }, { initialProps: { place } }));
  const apart = () => Math.abs(ends[0].element.currentTime - ends[1].element.currentTime);
  return { leader: ends[0], follower: ends[1], said, apart };
}
const pass = async (ms, each) => { for (let gone = 0; gone < ms; gone += 50) { await act(() => vi.advanceTimersByTimeAsync(50)); each?.(); } };

it('starts both, and a leader that stalls does not pull the other back', async () => {
  const { leader, follower, said, apart } = together();
  await pass(10_000);
  expect(apart()).toBeLessThan(1);
  const spoken = said.length, seeks = follower.seeks();
  leader.ready(2);
  await pass(20_000);
  expect(said).toHaveLength(spoken);
  expect(follower.seeks()).toBe(seeks);
  expect(follower.element.currentTime).toBeGreaterThan(25);
  leader.ready(4);
  await pass(2_000);
  expect(apart()).toBeLessThan(1);
  expect(follower.seeks()).toBeLessThanOrEqual(seeks + 2);
});

it('lets the filter at each end skip a scene once', async () => {
  const { leader, follower, apart } = together({ playing: true, position: 98, at: START });
  await pass(1_000);
  let skips = 0;
  const filter = end => { const now = end.element.currentTime; if (now >= 100 && now < 130) { skips += 1; end.element.currentTime = 130.05; } };
  await pass(6_000, () => { filter(follower); filter(leader); });
  expect(skips).toBe(2);
  expect(apart()).toBeLessThan(1);
  expect(leader.element.currentTime).toBeGreaterThan(133);
});

it('leaves the picture held behind a card, and says where it is after it', async () => {
  const { leader, said, apart } = together();
  await pass(3_000);
  setSkipCardPaused(true);
  leader.element.currentTime = 40; leader.api.pause();
  const did = leader.log.length;
  await pass(3_000);
  expect(leader.log).toHaveLength(did);
  setSkipCardPaused(false);
  await pass(1_500);
  expect(said.at(-1).position).toBeGreaterThan(39);
  expect(leader.element.currentTime).toBeGreaterThan(40);
  expect(apart()).toBeLessThan(1);
});

it('goes back to the place when the Player opens the stream again, before it says where it is', async () => {
  const { leader, follower, said } = together();
  await pass(12_000);
  leader.ready(0); leader.element.currentTime = 0;
  await pass(500);
  leader.ready(4);
  await pass(5_000);
  expect(Math.min(...said.slice(2).map(place => place.position))).toBeGreaterThan(3);
  expect(leader.element.currentTime).toBeGreaterThan(15);
  expect(follower.element.currentTime).toBeGreaterThan(15);
});
