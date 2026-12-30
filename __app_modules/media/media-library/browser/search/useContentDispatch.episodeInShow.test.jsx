import React from "react";
// A TV episode restarted from Carry on or History plays in its show (2026-12-09:
// a bare episode on the TV had no Next and no route to its show): the show
// begun at the episode, its later episodes after it, as one queue.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ view: 'today', params: {}, push: vi.fn() }) }));
const dispatchToTarget = vi.fn(() => Promise.resolve(['d-1']));
vi.mock("../cast/useDispatch.js", () => ({
  useDispatch: () => ({ dispatchToTarget, dispatches: new Map(), retry: vi.fn(), recordLocal: vi.fn(() => 'a-1'), resolveLocal: vi.fn() }),
}));
let controller;
// An older embedder: a queue facade with no session owner (runAction's fallback).
let facadeOnly = null;
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => (facadeOnly
    ? { controller: null, queue: facadeOnly.queue, config: facadeOnly.config }
    : { controller, queue: controller?.queue, config: controller?.config }),
}));
let aim = { targetIds: [], mode: 'fork' };
vi.mock("../cast/useCastTarget.js", () => ({ useCastTarget: () => aim }));
const playSent = vi.fn();
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (k === 'playSent' ? playSent : (t[k] ??= vi.fn())) });
  return { default: stub, mediaLog: stub };
});

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { createLocalSessionController } from "../session/LocalSessionController.js";
import { useContentDispatch } from "./useContentDispatch.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";

const DEVICES = [{ id: 'office-tv', name: 'Office TV', content_control: { type: 'websocket' } }];
const withFleet = ({ children }) => <FleetContext.Provider value={{ devices: DEVICES, store: null }}>{children}</FleetContext.Provider>;
const episode = (n) => ({ contentId: `plex:${n}`, title: `Episode ${n}`, thumbnail: `/t/${n}` });
const SHOW = { items: [1, 2, 3, 4].map(episode), startIndex: 1 };
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

beforeEach(() => {
  vi.clearAllMocks();
  facadeOnly = null;
  aim = { targetIds: [], mode: 'fork' };
  controller = createLocalSessionController({ clientId: 'show-client' });
  controller.setPlayerHandle({ play: vi.fn(), pause: vi.fn(), seek: vi.fn() });
  DaysideAPI.mockResolvedValue(SHOW);
});

async function play(id, item, opts) {
  const { result } = renderHook(() => useContentDispatch(), { wrapper: withFleet });
  let route;
  await act(async () => { route = result.current.dispatchLeafVerb('playNow', id, item, opts); await flush(); });
  return route;
}

describe('an episode played in its show', () => {
  it('asks the show begun at the episode', async () => {
    await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493', targetIds: [] });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/queue/plex:59493?start=plex%3A2');
  });

  it('here: the episode plays first and the later episodes follow', async () => {
    expect(await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493', targetIds: [] })).toBe('local');
    const snap = controller.getSnapshot();
    expect(snap.currentItem.contentId).toBe('plex:2');
    expect(snap.queue.items.map((entry) => entry.contentId)).toEqual(['plex:2', 'plex:3', 'plex:4']);
  });

  it('on a screen: one item action whose collection is the episode and the ones after it', async () => {
    aim = { targetIds: ['office-tv'], mode: 'fork' };
    expect(await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493' })).toBe('cast');
    const call = dispatchToTarget.mock.calls.at(-1)[0];
    expect(call.play).toBe('plex:2');
    expect(call.itemAction.collectionItems.map((entry) => entry.contentId)).toEqual(['plex:2', 'plex:3', 'plex:4']);
  });

  it('a film nobody chose a screen for still asks where, before reading the show', async () => {
    expect(await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493' })).toBe('ask');
    expect(DaysideAPI).not.toHaveBeenCalled();
  });

  it('Start over keeps its start on the episode', async () => {
    aim = { targetIds: ['office-tv'], mode: 'fork' };
    await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493', startAt: 0 });
    const call = dispatchToTarget.mock.calls.at(-1)[0];
    expect(call.itemAction.item).toMatchObject({ contentId: 'plex:2', seconds: 0, resume: false });
  });

  it('a show that cannot be read plays the episode alone', async () => {
    DaysideAPI.mockRejectedValueOnce(new Error('HTTP 502'));
    await play('plex:2', { title: 'Episode 2', type: 'episode' }, { showId: 'plex:59493', targetIds: [] });
    expect(controller.getSnapshot().queue.items.map((entry) => entry.contentId)).toEqual(['plex:2']);
  });
});
