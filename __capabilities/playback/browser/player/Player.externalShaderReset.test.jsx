// A Player launched with a shader (music sent with `shader=dark`, i.e. blackout)
// must not keep that shader once something else replaces what it plays. On the
// living-room TV (2026-12-17) a cartoon cast from the Media app played behind
// the music's blackout: sound, black picture. A remote "shader: default" was
// acked but never reached the Player. These pin the rules:
//   - an external load/replace retires the launch's play.shader / queue.shader;
//     the new content takes the request's shader, else its own item shader,
//     else default;
//   - a remote `config shader` sets the Player's shader as a user override and is
//     acked by its outcome;
//   - a fresh launch still honours its own shader.
import React, { createRef } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';

vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId, shader }) => <div data-testid="single-player" data-content-id={contentId} data-shader={shader} />,
}));

const episode = (n, extra = {}) => ({ id: `plex:ep${n}`, contentId: `plex:ep${n}`, title: `Episode ${n}`, mediaType: 'dash_video', mediaUrl: `/v/${n}`, ...extra });

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => {
    const [bare] = String(path).split('?');
    if (bare === 'api/v1/queue/plex:show') return { items: [episode(1), episode(2)] };
    if (bare === 'api/v1/queue/plex:slideshow') return { items: [episode(3, { shader: 'focused' }), episode(4, { shader: 'focused' })] };
    if (bare.startsWith('api/v1/queue/')) return { items: [] };
    const contentId = bare.replace(/^api\/v1\/play\//, '');
    return {
      contentId, id: contentId, title: contentId, mediaUrl: `/stream/${contentId}`,
      ...(contentId === 'plex:focused-leaf' ? { shader: 'focused' } : {}),
    };
  }),
}));

import Player from './Player.jsx';
import { getActionBus, resetActionBus } from '../../../screen-host/browser/input/ActionBus.js';
import { createPlayerSessionBridge } from '../sessions/playerSessionBridge.js';
import { createPlayerSessionRegistry } from '../sessions/playerSessionRegistry.js';
import { createRegistrySessionSource } from '../sessions/registrySessionSource.js';

const shown = () => screen.getByTestId('single-player');

function darkQueue(contentId = 'plex:music') {
  const queue = [{ contentId }];
  queue.shader = 'dark';
  return queue;
}

async function launchedDark() {
  const ref = createRef();
  render(<Player ref={ref} queue={darkQueue()} />);
  await waitFor(() => expect(shown().dataset.contentId).toBe('plex:music'));
  expect(shown().dataset.shader).toBe('blackout');
  return ref;
}

async function dispatch(payload) {
  await act(async () => {
    expect(getPlayerQueueOpRegistry().dispatch(payload)).toBe(true);
    await Promise.resolve();
  });
}

describe('an external load retires the launch shader', () => {
  beforeEach(() => { __resetPlayerQueueOpRegistryForTests(); resetActionBus?.(); });
  afterEach(() => cleanup());

  it('a container load with no shader plays at default, not the launch blackout', async () => {
    await launchedDark();
    await dispatch({ op: 'play-now', contentId: 'plex:show' });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:ep1'));
    expect(shown().dataset.shader).toBe('default');
  });

  it('a container load keeps the new items\' own shader (focused)', async () => {
    await launchedDark();
    await dispatch({ op: 'play-now', contentId: 'plex:slideshow' });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:ep3'));
    expect(shown().dataset.shader).toBe('focused');
  });

  it('a container load that names a shader plays with it', async () => {
    await launchedDark();
    await dispatch({ op: 'play-now', contentId: 'plex:show', shader: 'night' });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:ep1'));
    expect(shown().dataset.shader).toBe('night');
  });

  it('a single-item play-now with no shader plays at default; its own item shader still applies', async () => {
    await launchedDark();
    await dispatch({ op: 'play-now', contentId: 'plex:leaf', clearRest: false });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:leaf'));
    expect(shown().dataset.shader).toBe('default');
    await dispatch({ op: 'play-now', contentId: 'plex:focused-leaf', clearRest: false });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:focused-leaf'));
    await waitFor(() => expect(shown().dataset.shader).toBe('focused'));
  });

  // An item action (the Media app's Play now / Shuffle on a screen) replaces playback
  // by adopting a built snapshot; the screen strips its shader (screenItemActions), so
  // the adopt carries none and must not leave the launch blackout in place.
  it('an adopt that carries no shader plays at default', async () => {
    const ref = await launchedDark();
    const adopted = {
      sessionId: 's', state: 'playing', position: 0,
      currentItem: { contentId: 'plex:ep1', format: 'video', title: 'Episode 1' },
      queue: { items: [{ queueItemId: 'q1', contentId: 'plex:ep1', format: 'video', priority: 'queue' }], currentIndex: 0, upNextCount: 0, executionOrder: ['q1'] },
      config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
      meta: { ownerId: 's', updatedAt: '2026-12-17T00:00:00.000Z' },
    };
    act(() => { expect(ref.current.adoptSessionSnapshot(adopted, { autoplay: false })).toEqual({ ok: true }); });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:ep1'));
    expect(shown().dataset.shader).toBe('default');
  });

  it('an adopt with no shader keeps the adopted item\'s own shader; one with a shader keeps that', async () => {
    const ref = await launchedDark();
    const snapshot = (shader, itemShader) => ({
      sessionId: 's', state: 'playing', position: 0,
      currentItem: { contentId: 'plex:ep3', format: 'video', title: 'Episode 3' },
      queue: { items: [{ queueItemId: `q-${shader}`, contentId: 'plex:ep3', format: 'video', priority: 'queue', shader: itemShader }], currentIndex: 0, upNextCount: 0, executionOrder: [`q-${shader}`] },
      config: { shuffle: false, repeat: 'off', shader, volume: 50, playbackRate: 1 },
      meta: { ownerId: 's', updatedAt: '2026-12-17T00:00:00.000Z' },
    });
    act(() => { expect(ref.current.adoptSessionSnapshot(snapshot(null, 'focused'), { autoplay: false })).toEqual({ ok: true }); });
    await waitFor(() => expect(shown().dataset.shader).toBe('focused'));
    // A move or a restore carries the shader the session had: it is kept.
    act(() => { expect(ref.current.adoptSessionSnapshot(snapshot('night', 'focused'), { autoplay: false })).toEqual({ ok: true }); });
    await waitFor(() => expect(shown().dataset.shader).toBe('night'));
  });

  it('a fresh launch still honours its own shader', async () => {
    await launchedDark();
    await dispatch({ op: 'play-now', contentId: 'plex:show' });
    await waitFor(() => expect(shown().dataset.shader).toBe('default'));
    cleanup();
    __resetPlayerQueueOpRegistryForTests();
    const queue = [{ contentId: 'plex:other' }];
    queue.shader = 'night';
    render(<Player queue={queue} />);
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:other'));
    expect(shown().dataset.shader).toBe('night');
  });
});

// The launch's shader belongs to what the launch loaded, not to the queue: an item
// added later (a Media app Add / Play next) plays with its own shader, else default.
describe('items added after the launch', () => {
  beforeEach(() => { __resetPlayerQueueOpRegistryForTests(); resetActionBus?.(); });
  afterEach(() => cleanup());

  it('an added video plays at default while the launched music stays dark', async () => {
    const ref = createRef();
    const queue = [{ contentId: 'plex:music' }, { contentId: 'plex:music2' }];
    queue.shader = 'dark';
    render(<Player ref={ref} queue={queue} />);
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:music'));
    expect(shown().dataset.shader).toBe('blackout');
    await dispatch({ op: 'add', contentId: 'plex:cartoon' });
    await waitFor(() => expect(ref.current.getQueueSnapshot().items).toHaveLength(3));
    act(() => { ref.current.advance(); });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:music2'));
    expect(shown().dataset.shader).toBe('blackout');
    act(() => { ref.current.advance(); });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:cartoon'));
    expect(shown().dataset.shader).toBe('default');
  });
});

// A session is saved, moved and restored through its snapshot. An item's own shader
// travels with the item; config.shader is only a person's override.
describe('the shader a session reports', () => {
  beforeEach(() => { __resetPlayerQueueOpRegistryForTests(); resetActionBus?.(); });
  afterEach(() => cleanup());

  it('a focused load is captured without a default override, and its adopt stays focused', async () => {
    const sourceRef = createRef();
    const destinationRef = createRef();
    render(<>
      <div data-testid="destination"><Player ref={destinationRef} play={[]} /></div>
      <Player ref={sourceRef} queue={darkQueue()} />
    </>);
    await waitFor(() => expect(sourceRef.current?.getQueueSnapshot().items).toHaveLength(1));
    await dispatch({ op: 'play-now', contentId: 'plex:slideshow' });
    await waitFor(() => expect(sourceRef.current.getQueueSnapshot().items[0]?.contentId).toBe('plex:ep3'));
    const registry = createPlayerSessionRegistry();
    const bridge = createPlayerSessionBridge({ getPlayerHandle: () => sourceRef.current, registry, setIntervalFn: () => 1, clearIntervalFn: () => {} });
    bridge.start();
    const snapshot = createRegistrySessionSource({ registry, ownerId: 'screen', sessionId: 'focused' }).capture().snapshot;
    bridge.stop();
    expect(snapshot.config.shader ?? null).not.toBe('default');
    expect(snapshot.config.shader ?? null).not.toBe('blackout');
    act(() => { expect(destinationRef.current.adoptSessionSnapshot(snapshot, { autoplay: false })).toEqual({ ok: true }); });
    const destination = () => screen.getByTestId('destination').querySelector('[data-testid="single-player"]');
    await waitFor(() => expect(destination()?.dataset.contentId).toBe('plex:ep3'));
    expect(destination().dataset.shader).toBe('focused');
  });

  it('a person\'s shader is reported as the override', async () => {
    const ref = await launchedDark();
    expect(ref.current.getShader()).toBe(null);
    await dispatch({ op: 'set-config', setting: 'shader', value: 'night', commandId: 'n1' });
    expect(ref.current.getShader()).toBe('night');
  });
});

describe('a remote config shader', () => {
  beforeEach(() => { __resetPlayerQueueOpRegistryForTests(); resetActionBus?.(); });
  afterEach(() => cleanup());

  function outcomes() {
    const applied = [];
    const errors = [];
    getActionBus().subscribe('media:session-control-applied', (e) => applied.push(e.commandId));
    getActionBus().subscribe('command-handler-error', (e) => errors.push([e.commandId, e.code]));
    return { applied, errors };
  }

  it('sets the Player shader as an override and acks it; null means default', async () => {
    const ref = await launchedDark();
    const { applied, errors } = outcomes();
    await dispatch({ op: 'set-config', setting: 'shader', value: 'default', commandId: 's1' });
    await waitFor(() => expect(shown().dataset.shader).toBe('default'));
    await dispatch({ op: 'set-config', setting: 'shader', value: 'dark', commandId: 's2' });
    await waitFor(() => expect(shown().dataset.shader).toBe('blackout'));
    await dispatch({ op: 'set-config', setting: 'shader', value: null, commandId: 's3' });
    await waitFor(() => expect(shown().dataset.shader).toBe('default'));
    expect(ref.current.getShader()).toBe('default');
    expect(applied).toEqual(['s1', 's2', 's3']);
    expect(errors).toEqual([]);
  });

  it('refuses a shader it does not have, leaving the picture alone', async () => {
    await launchedDark();
    const { applied, errors } = outcomes();
    await dispatch({ op: 'set-config', setting: 'shader', value: 'sparkles', commandId: 'bad' });
    expect(errors).toEqual([['bad', 'INVALID_VALUE']]);
    expect(applied).toEqual([]);
    expect(shown().dataset.shader).toBe('blackout');
  });
});
