// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { render, act, cleanup, fireEvent } from '@testing-library/react';
import { EmulatorConsole } from './EmulatorConsole.jsx';
import { getMixStore, __resetMixStoreForTests } from '../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { __resetDuckManagerForTests } from '../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { gainFromLevel, gainFromTrimDb } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { MixProvider } from '../../../../__capabilities/audio-mix/browser/public.js';

// The bezel hotspot controller the console builds, captured to press its verbs.
const hotspot = vi.hoisted(() => ({ current: null }));
vi.mock('./core/hotspotController.js', async (orig) => {
  const real = await orig();
  return { ...real, createHotspotController: (deps) => (hotspot.current = real.createHotspotController(deps)) };
});

// Under a host that hands it a sound asset (the fitness app: game:<id>), the
// console's game volume is the audio mix's gain for that asset: no stored
// level; its Sound row moves the mix's Games channel.
let rev = 0;
const setGames = (level) => act(() => getMixStore().setView({
  deviceId: 's', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: { 'game:example-quest': -2 },
  channels: { master: { level: 100, muted: false }, games: { level, muted: false } },
}));

function mount(props = {}) {
  const engine = { setVolume: vi.fn(), pause: vi.fn(), resume: vi.fn(), destroy: vi.fn(), isReady: vi.fn(() => true), isStarted: () => true, getEjsVolume: () => null };
  const mixer = { playMusic: vi.fn(), stopMusic: vi.fn(), playCue: vi.fn(), setBusVolume: vi.fn(), muteBus: vi.fn() };
  const session = { start: vi.fn(() => Promise.resolve({})), stop: vi.fn(), destroy: vi.fn(), runActions: vi.fn(), getGameState: vi.fn(() => ({})) };
  const factories = {
    createEngine: vi.fn(() => engine), createMixer: vi.fn(() => mixer),
    createSession: vi.fn((opts) => { factories.sessionOpts = opts; return session; }),
    createClip: vi.fn(() => ({ play() {}, stop() {}, setVolume() {}, onEnded() {} })),
  };
  const game = { id: 'example-quest', system: 'gb', romUrl: '/rom.gb', states: {}, bindings: [], chrome: 'gameboy', presentation: {} };
  const r = render(<EmulatorConsole game={game} engineConfig={{ core: 'gb' }} governanceGate={{ mode: 'free', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} }}
    factories={factories} menuInitiallyOpen {...props} />);
  return { ...r, mixer, factories };
}

describe('EmulatorConsole under the audio mix', () => {
  beforeEach(() => {
    cleanup(); rev = 0; localStorage.clear();
    __resetMixStoreForTests(); __resetDuckManagerForTests();
    getMixStore().setDeclaration(normalizeMixDeclaration({ channels: ['games'], assets: { 'game:*': { channel: 'games' } } }));
    setGames(60);
  });

  it('boots at the mix gain, follows a Games change, stores nothing', async () => {
    const { mixer, factories } = mount({ soundAsset: 'game:example-quest' });
    await act(async () => {});
    const want = gainFromLevel(60) * gainFromTrimDb(-2);
    expect(factories.sessionOpts.engineConfig.volume).toBeCloseTo(want, 6);
    expect(mixer.setBusVolume).toHaveBeenLastCalledWith('game', expect.closeTo(want, 6));
    setGames(80);
    expect(mixer.setBusVolume).toHaveBeenLastCalledWith('game', expect.closeTo(gainFromLevel(80) * gainFromTrimDb(-2), 6));
    expect(localStorage.getItem('emulator:volume-level')).toBeNull();
  });

  it('the bezel volume and mute hotspots step and mute the Games channel through the mix, never the game bus', async () => {
    const decl = normalizeMixDeclaration({ channels: ['games'], assets: { 'game:*': { channel: 'games' } } });
    const engine = { setVolume: vi.fn(), pause: vi.fn(), resume: vi.fn(), destroy: vi.fn(), isReady: vi.fn(() => true), isStarted: () => true, getEjsVolume: () => null };
    const mixer2 = { playMusic: vi.fn(), stopMusic: vi.fn(), playCue: vi.fn(), setBusVolume: vi.fn(), muteBus: vi.fn() };
    const session = { start: vi.fn(() => Promise.resolve({})), stop: vi.fn(), destroy: vi.fn(), runActions: vi.fn(), getGameState: vi.fn(() => ({})) };
    const factories = {
      createEngine: vi.fn(() => engine), createMixer: vi.fn(() => mixer2), createSession: vi.fn(() => session),
      createClip: vi.fn(() => ({ play() {}, stop() {}, setVolume() {}, onEnded() {} })),
    };
    const game = { id: 'example-quest', system: 'gb', romUrl: '/rom.gb', states: {}, bindings: [], chrome: 'gameboy', presentation: {} };
    render(
      <MixProvider app="emulator-test" declaration={decl} defaults={{ master: 100, games: 60 }} toast={false}>
        <EmulatorConsole game={game} engineConfig={{ core: 'gb' }} soundAsset="game:example-quest"
          governanceGate={{ mode: 'free', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} }}
          factories={factories} menuInitiallyOpen />
      </MixProvider>,
    );
    await act(async () => {});
    const games = () => getMixStore().getView().channels.games;
    expect(games().level).toBe(60);
    const busWrites = mixer2.setBusVolume.mock.calls.length;

    await act(async () => { hotspot.current.activate({ action: 'volume' }); });
    expect(games().level).toBe(40);
    // The bus only ever follows the mix's gain.
    for (const [, v] of mixer2.setBusVolume.mock.calls.slice(busWrites)) expect(v).toBeCloseTo(gainFromLevel(40) * gainFromTrimDb(getMixStore().getView().contentTrims?.['game:example-quest'] ?? 0), 6);
    await act(async () => { hotspot.current.activate({ action: 'volume' }); });
    expect(games().level).toBe(20);
    await act(async () => { hotspot.current.activate({ action: 'volume' }); });
    expect(games().level).toBe(0);
    // From silence it wraps back to the level it started at.
    await act(async () => { hotspot.current.activate({ action: 'volume' }); });
    expect(games().level).toBe(60);

    await act(async () => { hotspot.current.activate({ action: 'mute' }); });
    expect(games().muted).toBe(true);
    expect(mixer2.muteBus).not.toHaveBeenCalled();
    await act(async () => { hotspot.current.activate({ action: 'mute' }); });
    expect(games().muted).toBe(false);
  });

  it("the menu's Sound row is the house touch strip on the Games channel: a tap moves Games, nothing is stored", async () => {
    const decl = normalizeMixDeclaration({ channels: ['games'], assets: { 'game:*': { channel: 'games' } } });
    const { factories } = { factories: {
      createEngine: vi.fn(() => ({ setVolume: vi.fn(), pause: vi.fn(), resume: vi.fn(), destroy: vi.fn(), isReady: vi.fn(() => true), isStarted: () => true, getEjsVolume: () => null })),
      createMixer: vi.fn(() => ({ playMusic: vi.fn(), stopMusic: vi.fn(), playCue: vi.fn(), setBusVolume: vi.fn(), muteBus: vi.fn() })),
      createSession: vi.fn(() => ({ start: vi.fn(() => Promise.resolve({})), stop: vi.fn(), destroy: vi.fn(), runActions: vi.fn(), getGameState: vi.fn(() => ({})) })),
      createClip: vi.fn(() => ({ play() {}, stop() {}, setVolume() {}, onEnded() {} })),
    } };
    const game = { id: 'example-quest', system: 'gb', romUrl: '/rom.gb', states: {}, bindings: [], chrome: 'gameboy', presentation: {} };
    const { container } = render(
      <MixProvider app="emulator-test" declaration={decl} defaults={{ master: 100, games: 60 }} toast={false}>
        <EmulatorConsole game={game} engineConfig={{ core: 'gb' }} soundAsset="game:example-quest"
          governanceGate={{ mode: 'free', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} }}
          factories={factories} menuInitiallyOpen />
      </MixProvider>,
    );
    await act(async () => {});
    expect(container.querySelector('#emulator-volume-label').textContent).toBe('Sound · 60%');
    const keys = container.querySelectorAll('.touch-volume-button');
    expect(keys).toHaveLength(11);
    await act(async () => { fireEvent.click(keys[8], { detail: 0 }); });
    expect(getMixStore().getView().channels.games.level).toBe(80);
    expect(container.querySelector('#emulator-volume-label').textContent).toBe('Sound · 80%');
    expect(localStorage.getItem('emulator:volume-level')).toBeNull();
  });
});
