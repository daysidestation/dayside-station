// The game's own volume and the Sound sheet, through the real shell and the
// real audio mix (a local-only fitness mix: the Games channel). Only
// the edges are faked: audio, pose bridge, identity, the bike-button router's
// wire (the router itself is real).
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  ctx: null, bridge: null, lifecycle: null, audio: null,
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn() },
}));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => h.ctx }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('@/lib/kioskEnv.js', () => ({ isLocalDevHost: () => true, isKioskEnv: () => false }));
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({ items: [] })), DaysideMediaPath: (path) => path, DaysideImagePath: (path) => path }));
vi.mock('../../identity/useIdentity.js', () => ({
  useIdentity: () => ({ registerAdmin: vi.fn(async () => ({ matched: false })), clearUnlock: vi.fn(), unlockState: 'idle', unlockedUser: null }),
}));
vi.mock('../../player/useFitnessModule.js', () => {
  const useFitnessModule = () => ({ registerLifecycle: (callbacks) => { h.lifecycle = callbacks; } });
  return { default: useFitnessModule, useFitnessModule };
});
vi.mock('../../context/PoseContext.jsx', () => ({ PoseProvider: ({ children }) => children, default: {} }));
vi.mock('./InvadersPoseBridge.jsx', () => ({ default: (props) => { h.bridge = props; return null; } }));
vi.mock('../../lib/skylineGlider/skylineAudio.js', () => ({ createSkylineAudio: () => h.audio }));
vi.mock('../../lib/useGamepadKeys.js', () => ({ useGamepadKeys: () => {} }));

import SkylineInvaders from './SkylineInvaders.jsx';
import { createSelectorInputRouter } from '../../lib/selectorInputRouter.js';
import { flush, installFrames, makeCtx, routeFetch } from './invadersTestKit.js';
import { FitnessTestMix } from '../../audio/fitnessMixTestKit.jsx';
import { __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';

let f;
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
// The touch keys by position; on Who's defending? the people are tiles, in order.
const pad = (n) => act(async () => {
  const target = document.querySelector(`.skyline-invaders__key[data-position="${n}"]`) || document.querySelectorAll('.skyline-invaders__person')[n - 1];
  fireEvent.click(target);
});
const status = (state) => act(async () => { h.bridge.onStatus({ state, fps: 13, latency: 70, backend: 'wasm', modelType: 'full', error: null }); });
const menuScreen = () => document.querySelector('[data-screen]')?.getAttribute('data-screen') || null;
const keyDown = (key) => act(async () => { fireEvent.keyDown(window, { key }); });
const bike = (action) => {
  let consumed;
  act(() => { consumed = h.ctx.selectorInputRouter.route({ selectorId: 'pad', equipmentId: 'bike', action, userId: 'test-rider' }); });
  return consumed;
};
const phase = () => document.querySelector('[data-phase]').getAttribute('data-phase');
const sheet = () => screen.queryByTestId('skyline-invaders-sound');
const readout = () => screen.getByTestId('skyline-invaders-sound-readout').textContent;
const lastOutput = () => h.audio.setVolume.mock.calls.at(-1)[0];
const logged = (name) => h.log.info.mock.calls.filter(([event]) => event === name).map(([, data]) => data);

async function mount() {
  f = installFrames();
  routeFetch();
  render(<FitnessTestMix><SkylineInvaders /></FitnessTestMix>);
  await flush();
}
async function start() {
  await status('camera-denied');   // no Ready screen: straight to the countdown
  await pad(4);
  await f.seconds(3.1);
  expect(phase()).toBe('playing');
}

beforeEach(() => {
  localStorage.clear();
  __resetMixStoreForTests();
  Object.values(h.log).forEach((fn) => fn.mockClear());
  h.ctx = makeCtx();
  h.ctx.selectorInputRouter = createSelectorInputRouter();
  h.ctx.riderSelectors = [{ id: 'pad', equipment: 'bike', buttons: { '1_single': 'test-rider' } }];
  h.bridge = null;
  h.audio = {
    loadSounds: vi.fn(async () => ({ loaded: [], missing: [] })), prime: vi.fn(async () => true), playCue: vi.fn(() => true),
    setMuted: vi.fn(), setVolume: vi.fn(), getLevels: vi.fn(() => ({ output: h.audio.setVolume.mock.calls.at(-1)?.[0] ?? 1 })), stop: vi.fn(),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Skyline Invaders — game volume', () => {
  it('plays at the Games level (60), never at full gain and never at the video level', async () => {
    await mount();
    expect(h.audio.setVolume).toHaveBeenCalled();
    expect(lastOutput()).toBeCloseTo(0.158, 2);          // level 60 on the house curve
    expect(logged('skyline_invaders.audio.volume').at(-1)).toMatchObject({ level: 60, muted: false });
  });

  it('the level set in one visit is the level of the next: the screen mix outlives the game (2026-11-13 check)', async () => {
    await mount();
    await press('Sound and settings');
    const keys = sheet().querySelectorAll('.mix-row__level');
    await act(async () => { fireEvent.click(keys[3], { detail: 0 }); });
    expect(readout()).toBe('Volume 20');
    cleanup();
    // Leave the game and come back on the same screen (its cached mix).
    h.audio.setVolume.mockClear();
    render(<FitnessTestMix><SkylineInvaders /></FitnessTestMix>);
    await flush();
    expect(logged('skyline_invaders.audio.volume').at(-1)).toMatchObject({ level: 20 });
    expect(lastOutput()).toBeCloseTo(0.0251, 3);
  });
});

describe('Skyline Invaders — the Sound sheet by touch', () => {
  it('opens from the wave list "more" button, sets the level, mutes, and goes back', async () => {
    await mount();
    await press('Sound and settings');
    expect(sheet()).not.toBeNull();
    expect(phase()).toBe('lobby');
    expect(readout()).toBe('Volume 60');
    expect(sheet().querySelector('input[type="range"]')).toBeNull();
    const keys = sheet().querySelectorAll('.mix-row__level');
    expect(keys).toHaveLength(20);
    await act(async () => { fireEvent.click(keys[15], { detail: 0 }); });
    expect(readout()).toBe('Volume 80');
    expect(lastOutput()).toBeCloseTo(0.398, 2);
    await press('Mute Games');
    expect(readout()).toBe('Muted');
    expect(lastOutput()).toBe(0);
    await press('Unmute Games');   // the row's own key: the Sound screen's only touch key is Back
    expect(lastOutput()).toBeCloseTo(0.398, 2);
    await pad(3);
    expect(sheet()).toBeNull();
    expect(menuScreen()).toBe('waves');
  });

  it('a round has no "more" button; the pause screen has it and Sound, and Back lands on the pause screen', async () => {
    await mount();
    await start();
    expect(screen.queryByRole('button', { name: 'Sound and settings' })).toBeNull();
    await keyDown('Escape');
    expect(phase()).toBe('paused');
    await press('Sound and settings');
    expect(sheet()).not.toBeNull();
    await pad(3);
    expect(sheet()).toBeNull();
    expect(screen.getByTestId('skyline-invaders-paused')).toBeTruthy();
    await pad(2);
    expect(sheet()).not.toBeNull();
    expect(phase()).toBe('paused');
  });

  it('a workout resume does not restart the round under the open sheet', async () => {
    await mount();
    await start();
    act(() => h.lifecycle.onPause());
    expect(phase()).toBe('paused');
    await press('Sound and settings');
    act(() => h.lifecycle.onResume());
    expect(phase()).toBe('paused');
    expect(sheet()).not.toBeNull();
  });
});

describe('Skyline Invaders — touch and keys, never the bike buttons', () => {
  it('touch Pause, then Sound; arrows step the level, Enter goes back, then Resume', async () => {
    await mount();
    await start();
    await act(async () => { fireEvent.click(screen.getByTestId('skyline-invaders-pause')); });
    expect(phase()).toBe('paused');
    await pad(2);
    expect(sheet()).not.toBeNull();
    await keyDown('ArrowLeft');
    expect(readout()).toBe('Volume 50');
    await keyDown('ArrowRight'); await keyDown('ArrowRight');
    expect(readout()).toBe('Volume 70');
    await keyDown('Enter');
    expect(sheet()).toBeNull();
    expect(screen.getByTestId('skyline-invaders-paused')).toBeTruthy();
    await pad(1);
    expect(phase()).toBe('playing');
  });

  it('a bike button is not taken on a menu or in a round: the defender is on the mat', async () => {
    await mount();
    expect(menuScreen()).toBe('waves');
    expect(bike('4_single')).toBe(false);
    expect(menuScreen()).toBe('waves');
    await start();
    expect(bike('4_hold')).toBe(false);
    expect(phase()).toBe('playing');
  });
});


describe('Skyline Invaders — the Sound sheet by keys, foot pad and gamepad', () => {
  it('left is quieter, right louder; Escape closes', async () => {
    await mount();
    await press('Sound and settings');
    await keyDown('ArrowLeft');
    expect(readout()).toBe('Volume 50');
    await keyDown('ArrowRight'); await keyDown('ArrowRight');
    expect(readout()).toBe('Volume 70');
    await keyDown('Escape');
    expect(sheet()).toBeNull();
    expect(menuScreen()).toBe('waves');
  });

  it('the lobby does not act on keys while the sheet is open', async () => {
    await mount();
    await press('Sound and settings');
    await keyDown('Enter');      // a stray foot-pad press only closes the sheet: Back, not Start
    expect(phase()).toBe('lobby');
    expect(sheet()).toBeNull();
  });
});
