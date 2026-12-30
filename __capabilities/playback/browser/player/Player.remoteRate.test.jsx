import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A remote sets a screen's playback speed: transport `rate` -> media:set-rate
// -> the playback owner's `set-rate` op. Ref: media-app-technical §4.3, §9.2.
const state = vi.hoisted(() => ({ args: null, frame: null, frames: [] }));
vi.mock('./components/SinglePlayer.jsx', () => ({ SinglePlayer: props => { state.frame = props; state.frames.push(props); return <div />; } }));
vi.mock('./hooks/useMediaResilience.js', async original => ({ ...(await original()), useMediaResilience: args => {
  state.args = args;
  return { overlayProps: {}, cancelDeadline: () => {}, requestRecovery: () => {} };
} }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockRejectedValue(new Error('offline')) }));
import Player from './Player.jsx';
import { getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';
import { getActionBus } from '../../../../frontend/src/lib/input/ActionBus.js';
import { createPlayerSessionRegistry } from '../sessions/playerSessionRegistry.js';
import { createPlayerSessionBridge } from '../sessions/playerSessionBridge.js';

// Rates are remembered per item in memory: each test uses its own item.
const fresh = (n) => ({ contentId: `share:s00000000010${n}`, format: 'video', mediaType: 'video', duration: 1609, title: `Shared ${n}` });
const share = { contentId: 'share:s000000000001', format: 'video', mediaType: 'video', duration: 1609, title: 'A shared video' };
const film = { contentId: 'plex:662169', format: 'video', mediaType: 'video', duration: 5895, title: 'A film' };
const clip = { contentId: 'files:video/clips/intro.mp4', format: 'video', mediaType: 'video', duration: 60, title: 'Intro' };
const live = { contentId: 'plex-live:news', format: 'hls_video', mediaType: 'hls_video', isLive: true, title: 'News' };
const embed = { contentId: 'youtube:abc', format: 'webview', mediaType: 'webview', title: 'An embed' };

let events;
let unsubs;
beforeEach(() => {
  state.args = null; state.frame = null; state.frames = [];
  events = [];
  const bus = getActionBus();
  unsubs = ['media:session-control-applied', 'command-handler-error'].map(name => bus.subscribe(name, (payload) => events.push({ name, ...payload })));
});
afterEach(() => { unsubs.forEach(u => u?.()); cleanup(); });

const setRate = (value, commandId = 'r1') => act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'set-rate', value, commandId }); });

describe('Player: remote playback rate', () => {
  it.each([['a shared video', share], ['a Plex video', film], ['a file', clip]])('sets the rate on %s and acks it applied', async (_name, item) => {
    const ref = React.createRef();
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    setRate(1.5);
    expect(ref.current.getPlaybackRate()).toBe(1.5);
    expect(state.frame.playbackRate).toBe(1.5);
    expect(events).toEqual([{ name: 'media:session-control-applied', commandId: 'r1' }]);
  });

  it('the session snapshot publishes the real rate (config.playbackRate)', async () => {
    const ref = React.createRef();
    const item = fresh(1);
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    const bridge = createPlayerSessionBridge({ getPlayerHandle: () => ref.current, registry: createPlayerSessionRegistry() });
    expect(bridge.player.getConfig().playbackRate).toBe(1);
    setRate(1.25);
    expect(bridge.player.getConfig().playbackRate).toBe(1.25);
    bridge.stop();
  });

  // The phone's speed chip reads this: it must be what the screen plays at, so a
  // speed the screen did not apply shows as not applied.
  it('reports the rate the mounted media element plays at, not only the one asked for', async () => {
    const ref = React.createRef();
    const item = fresh(7);
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    const el = document.createElement('video');
    act(() => { state.frame.onMediaRef?.(el, { contentId: item.contentId }); });
    setRate(1.5);
    expect(state.frame.playbackRate).toBe(1.5);
    expect(ref.current.getPlaybackRate()).toBe(1);
    el.playbackRate = 1.5;
    expect(ref.current.getPlaybackRate()).toBe(1.5);
  });

  // A paused hand-off: the item starts where the phone was and is held paused there.
  it('a paused hand-off item is paused the first time it plays, once', async () => {
    const item = { ...fresh(8), loadPaused: true };
    render(<Player play={[item]} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    const el = document.createElement('video');
    el.pause = vi.fn();
    act(() => { state.frame.onMediaRef?.(el, { contentId: item.contentId }); });
    act(() => { el.dispatchEvent(new Event('playing')); });
    expect(el.pause).toHaveBeenCalledTimes(1);
    act(() => { el.dispatchEvent(new Event('playing')); });
    expect(el.pause).toHaveBeenCalledTimes(1);
  });

  it('an item without the flag is never paused by it', async () => {
    const item = fresh(9);
    render(<Player play={[item]} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    const el = document.createElement('video');
    el.pause = vi.fn();
    act(() => { state.frame.onMediaRef?.(el, { contentId: item.contentId }); });
    act(() => { el.dispatchEvent(new Event('playing')); });
    expect(el.pause).not.toHaveBeenCalled();
  });

  it.each([['a live stream', live], ['an embed', embed]])('refuses %s with a plain error and leaves the rate alone', async (_name, item) => {
    const ref = React.createRef();
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    setRate(1.5);
    expect(ref.current.getPlaybackRate()).toBe(1);
    expect(events).toEqual([expect.objectContaining({ name: 'command-handler-error', commandId: 'r1', code: 'RATE_UNSUPPORTED' })]);
    expect(events[0].error).toMatch(/speed/i);
  });

  // Only a native video or audio renderer applies a rate; a readalong
  // scroller, a singalong, an image or an app would ignore it while the ack
  // said it applied.
  it.each([
    ['a readalong chapter', { contentId: 'readalong:scripture/nt/nirv/26046', format: 'readalong', mediaType: 'audio', duration: 300, title: 'John 1' }],
    ['a singalong', { contentId: 'singalong:hymn/2', format: 'singalong', mediaType: 'audio', duration: 180, title: 'Hymn' }],
    ['an image', { contentId: 'immich:p', format: 'image', mediaType: 'image', title: 'Photo' }],
  ])('refuses %s (no native renderer applies a rate)', async (_name, item) => {
    const ref = React.createRef();
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    setRate(1.5);
    expect(ref.current.getPlaybackRate()).toBe(1);
    expect(events).toEqual([expect.objectContaining({ name: 'command-handler-error', code: 'RATE_UNSUPPORTED', error: "Playback speed can't change for this item" })]);
  });

  // A moved game swaps in before /play answers: it is a game from the first frame.
  it.each([
    ['its format', { contentId: 'x:1', item: { format: 'game' } }],
    ['its type', { contentId: 'x:2', item: { type: 'game' } }],
    ['its id alone', { contentId: 'retroarch:gb/sample-usa' }],
  ])('a game moved here is a game by %s, before anything is fetched', async (_name, payload) => {
    const ref = React.createRef();
    render(<Player ref={ref} play={fresh(6)} clear={() => {}} />);
    await waitFor(() => expect(state.frame).toBeTruthy());
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'play-now', moveId: 'move-1', startSeconds: '0', ...payload }); });
    await waitFor(() => expect(state.frame.contentId).toBe(payload.contentId));
    expect(ref.current.getQueueSnapshot().items.find(item => item.contentId === payload.contentId).format).toBe('game');
    setRate(1.5);
    expect(events).toEqual([expect.objectContaining({ code: 'RATE_UNSUPPORTED' })]);
  });

  it('refuses a rate off the contract (a bad value never reaches the element)', async () => {
    const ref = React.createRef();
    const item = fresh(2);
    render(<Player ref={ref} play={item} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    setRate(7);
    expect(ref.current.getPlaybackRate()).toBe(1);
    expect(events).toEqual([expect.objectContaining({ name: 'command-handler-error', code: 'INVALID_RATE' })]);
  });

  it('keeps the rate across a recovery remount of the same item, and starts the next item at its own rate', async () => {
    const ref = React.createRef();
    const item = fresh(3);
    const next = { ...film, contentId: 'plex:662170' };
    render(<Player ref={ref} play={[item, next]} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
    setRate(1.5);
    const before = state.frames.length;
    act(() => state.args.onReload({ reason: 'stall-recovery', target: ref.current.getRecoveryTarget() }));
    await waitFor(() => expect(state.frames.length).toBeGreaterThan(before));
    expect(state.frame.contentId).toBe(item.contentId);
    expect(state.frame.playbackRate).toBe(1.5);
    expect(ref.current.getPlaybackRate()).toBe(1.5);

    act(() => ref.current.advance());
    await waitFor(() => expect(state.frame?.contentId).toBe(next.contentId));
    expect(state.frame.playbackRate).toBe(1);
    expect(ref.current.getPlaybackRate()).toBe(1);
  });
});

it('keeps an owner speed lock and watched boundary on remote commands', async () => {
  const item = fresh(21);
  const ref = React.createRef();
  let watched = 45;
  const policy = { allowSpeed: false, seekCeiling: () => watched };
  const view = render(<Player ref={ref} play={item} controlPolicy={policy} clear={() => {}} />);
  await waitFor(() => expect(state.frame?.contentId).toBe(item.contentId));
  const el = document.createElement('video');
  el.currentTime = 30;
  act(() => state.frame.onMediaRef(el, { contentId: item.contentId }));
  const bridge = createPlayerSessionBridge({ getPlayerHandle: () => ref.current, registry: createPlayerSessionRegistry() });
  try {
    expect(bridge.player.getConfig().locked).toEqual(['rate']);
    const send = (op, value, setting) => act(() => {
      getPlayerQueueOpRegistry().dispatch({ op, value, setting, commandId: op });
    });
    setRate(2);
    send('set-config', 2, 'playbackRate');
    act(() => ref.current.setPlaybackRate(2));
    act(() => window.dispatchEvent(new Event('player:cycle-playback-rate')));
    expect(state.frame.playbackRate).toBe(1);
    send('seek-abs', 55);
    send('seek-rel', 20);
    send('skip-next');
    expect(events.map(e => e.code)).toEqual(['RATE_UNSUPPORTED', 'RATE_UNSUPPORTED',
      'SEEK_RESTRICTED', 'SEEK_RESTRICTED', 'SEEK_RESTRICTED']);
    expect(el.currentTime).toBe(30);
    send('seek-abs', 12);
    expect(el.currentTime).toBe(12);
    watched = 60;
    send('seek-abs', 55);
    expect(el.currentTime).toBe(55);
    view.rerender(<Player ref={ref} play={item} controlPolicy={{ allowSpeed: true }} clear={() => {}} />);
    expect(bridge.player.getConfig().locked).toBeUndefined();
    setRate(1.5);
    expect(state.frame.playbackRate).toBe(1.5);
  } finally {
    bridge.stop();
  }
});
