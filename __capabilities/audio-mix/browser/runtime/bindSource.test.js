// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { bindSource, duckSource, duckChannel, isAssetDeclared, __resetBindingsForTests } from './bindSource.js';
import { getMixStore, __resetMixStoreForTests } from './mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from './ducks.js';
import { __setMixLoggerForTests } from './mixLog.js';
import { __resetSinkLogsForTests } from './sinks.js';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { gainFromLevel } from '../../../../shared/contracts/audio-mix/levels.mjs';

const decl = normalizeMixDeclaration({
  channels: ['video', 'music', 'effects'],
  assets: {
    'governance.challenge_hurry': { channel: 'effects', trim: -8, duck: 0.3 },
    'plex:*': { channel: 'video' },
    'loud.thing': { channel: 'effects', trim: 6 },
  },
  safety: { 'emergency.powerdown': { level: 90 } },
});

const setMix = (levels, extra = {}) => {
  const store = getMixStore();
  const prev = store.getView();
  store.setView({
    deviceId: 'screen-a',
    revision: (prev?.revision ?? 0) + 1,
    curve: { kind: 'db', rangeDb: 40 },
    step: 5,
    locks: [],
    contentTrims: {},
    channels: Object.fromEntries(Object.entries(levels).map(([c, l]) => [c, { level: l, muted: false }])),
    ...extra,
  });
};

describe('bindSource', () => {
  let logger;
  beforeEach(() => {
    vi.useFakeTimers();
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    __resetSinkLogsForTests();
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
    getMixStore().setDeclaration(decl);
  });
  afterEach(() => vi.useRealTimers());

  it('applies master × channel × trim to an element and follows master', () => {
    setMix({ master: 100, video: 100, effects: 100 });
    const el = document.createElement('audio');
    bindSource(el, 'governance.challenge_hurry');
    expect(el.volume).toBeCloseTo(0.398107, 5);
    getMixStore().applyLocal({ channel: 'master', step: -1 }, 'local-key');
    expect(el.volume).toBeCloseTo(0.398107 * gainFromLevel(95), 5);
  });

  it('places a sound the screen does not declare on the channel it names, where it dips with that channel', () => {
    setMix({ master: 100, video: 50, effects: 100 });
    const el = document.createElement('video');
    bindSource(el, 'call.shared-screen', { channel: 'video' });
    expect(el.volume).toBeCloseTo(gainFromLevel(50), 5);
    duckChannel('video', 0.5, { durationMs: 1000 });
    expect(el.volume).toBeCloseTo(gainFromLevel(50) * 0.5, 5);
    expect(logger.info).not.toHaveBeenCalledWith('audio-mix.unknown-asset', expect.anything());
    // The screen's own word for the asset wins.
    const known = document.createElement('video');
    bindSource(known, 'loud.thing', { channel: 'video' });
    expect(known.volume).toBe(1);
  });

  it('a source started during a duck starts ducked (spec §5d rule 3)', () => {
    setMix({ master: 100, video: 100 });
    duckChannel('video', 0.2, { durationMs: 5000 });
    const el = document.createElement('video');
    bindSource(el, 'plex:42');
    expect(el.volume).toBeCloseTo(0.2, 6);
  });

  it('a dial change does not lift a duck', () => {
    setMix({ master: 100, video: 100 });
    const el = document.createElement('video');
    bindSource(el, 'plex:42');
    const end = duckChannel('video', 0.3, { durationMs: 5000 });
    getMixStore().applyLocal({ channel: 'video', step: -1 }, 'local-touch');
    expect(el.volume).toBeCloseTo(0.3 * gainFromLevel(95), 6);
    end();
    expect(el.volume).toBeCloseTo(gainFromLevel(95), 6);
  });

  it('duckSource is relative to the bound gain, never an absolute 0.3', () => {
    setMix({ master: 50, video: 100 });
    const el = document.createElement('video');
    bindSource(el, 'plex:42');
    const bound = el.volume;
    expect(bound).toBeCloseTo(0.1, 6);
    const end = duckSource(el, 0.3, { durationMs: 2000 });
    expect(el.volume).toBeCloseTo(0.03, 6);
    end();
    expect(el.volume).toBeCloseTo(bound, 6);
  });

  it('duckSource accepts the unbind handle and lifts at its TTL', () => {
    setMix({ master: 100, video: 100 });
    const el = document.createElement('video');
    const unbind = bindSource(el, 'plex:42');
    duckSource(unbind, 0.5, { durationMs: 1000 });
    expect(el.volume).toBeCloseTo(0.5, 6);
    vi.advanceTimersByTime(3000);
    expect(el.volume).toBe(1);
  });

  it('content trims from the view add to the asset trim', () => {
    setMix({ master: 100, video: 100 }, { contentTrims: { 'plex:show:9': -6 } });
    const el = document.createElement('video');
    bindSource(el, 'plex:42', { contentSelectors: ['plex:42', 'plex:show:9'] });
    expect(el.volume).toBeCloseTo(10 ** (-6 / 20), 6);
  });

  it('a per-source trim moves that one binding only, on top of content trims, and follows the dial', () => {
    setMix({ master: 100, video: 100 }, { contentTrims: { 'plex:42': -6 } });
    const handed = document.createElement('video');
    const other = document.createElement('video');
    bindSource(handed, 'plex:42', { contentSelectors: ['plex:42'], sourceTrimDb: -8 });
    bindSource(other, 'plex:42', { contentSelectors: ['plex:42'] });
    expect(handed.volume).toBeCloseTo(10 ** (-14 / 20), 6);
    expect(other.volume).toBeCloseTo(10 ** (-6 / 20), 6);
  });

  it('fade scales on-channel sources but not safety sounds', () => {
    setMix({ master: 100, effects: 100 });
    const a = document.createElement('audio');
    const s = document.createElement('audio');
    bindSource(a, 'governance.challenge_hurry');
    bindSource(s, 'emergency.powerdown');
    getMixStore().setFade(0.5);
    expect(a.volume).toBeCloseTo(0.398107 * 0.5, 5);
    expect(s.volume).toBeCloseTo(gainFromLevel(90), 6);
  });

  it('unbind stops further writes', () => {
    setMix({ master: 100, video: 100 });
    const el = document.createElement('video');
    const unbind = bindSource(el, 'plex:42');
    unbind();
    getMixStore().applyLocal({ channel: 'master', level: 50 }, 'local-touch');
    expect(el.volume).toBe(1);
  });

  it('rebinding a target replaces its previous binding', () => {
    setMix({ master: 100, video: 50, effects: 100 });
    const el = document.createElement('audio');
    bindSource(el, 'plex:1');
    bindSource(el, 'governance.challenge_hurry');
    getMixStore().applyLocal({ channel: 'video', level: 100 }, 'local-touch');
    expect(el.volume).toBeCloseTo(0.398107, 5);
  });

  it('an unknown asset logs once per asset id across binds', () => {
    setMix({ master: 100, effects: 100 });
    bindSource(document.createElement('audio'), 'mystery');
    bindSource(document.createElement('audio'), 'mystery');
    const unknown = logger.info.mock.calls.filter(([e]) => e === 'audio-mix.unknown-asset');
    expect(unknown).toHaveLength(1);
    expect(unknown[0][1]).toMatchObject({ assetId: 'mystery', channel: 'effects' });
  });

  it('a channel the mix does not report plays at unity for that dial and is logged once', () => {
    getMixStore().setDeclaration(normalizeMixDeclaration({ channels: ['music', 'effects'], assets: { tune: { channel: 'music' } } }));
    setMix({ master: 50, effects: 100 }); // the screen's view has no music dial
    const a = document.createElement('audio');
    bindSource(a, 'tune');
    bindSource(document.createElement('audio'), 'tune');
    expect(a.volume).toBeCloseTo(gainFromLevel(50), 5);
    const undeclared = logger.info.mock.calls.filter(([e]) => e === 'audio-mix.undeclared-channel');
    expect(undeclared).toHaveLength(1);
    expect(undeclared[0][1]).toMatchObject({ assetId: 'tune', channel: 'music' });
  });

  it('no undeclared-channel log before the mix has a view', () => {
    bindSource(document.createElement('audio'), 'plex:1');
    expect(logger.info.mock.calls.filter(([e]) => e === 'audio-mix.undeclared-channel')).toHaveLength(0);
  });

  it('a GainNode target gets the unclamped gain through a ramp', () => {
    setMix({ master: 100, effects: 100 });
    const setTargetAtTime = vi.fn();
    const node = { gain: { setTargetAtTime }, context: { currentTime: 1 } };
    bindSource(node, 'loud.thing');
    expect(setTargetAtTime.mock.calls.at(-1)[0]).toBeCloseTo(1.995262, 5);
  });

  it('a supplied sink receives the gain', () => {
    setMix({ master: 50, effects: 100 });
    const sink = { kind: 'test', apply: vi.fn() };
    bindSource(undefined, 'mystery', { sink });
    expect(sink.apply.mock.calls.at(-1)[0]).toBeCloseTo(0.1, 6);
  });

  it('duckSource on an unbound target warns and does nothing', () => {
    const end = duckSource(document.createElement('video'), 0.3, {});
    expect(typeof end).toBe('function');
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.duck-unbound', expect.any(Object));
  });

  it('channel ducks reach bindings through the shared manager', () => {
    setMix({ master: 100, music: 100 });
    const el = document.createElement('audio');
    bindSource(el, 'music.x', {});
    getMixStore().setDeclaration(normalizeMixDeclaration({ channels: ['music'], defaultChannel: 'music' }));
    const id = getDuckManager().start({ factor: 0.25, durationMs: 1000 });
    expect(el.volume).toBeCloseTo(0.25, 6);
    getDuckManager().end(id);
    expect(el.volume).toBe(1);
  });
});

describe('isAssetDeclared', () => {
  beforeEach(() => __resetMixStoreForTests());
  it('is false with no declaration, true for an exact or prefix key, false for the default-channel fallback', () => {
    expect(isAssetDeclared('governance.challenge_hurry')).toBe(false);
    getMixStore().setDeclaration(decl);
    expect(isAssetDeclared('governance.challenge_hurry')).toBe(true);
    expect(isAssetDeclared('plex:42')).toBe(true);
    expect(isAssetDeclared('emergency.powerdown')).toBe(true);
    expect(isAssetDeclared('coin')).toBe(false);
  });
});

describe('bindSource sink lifecycle', () => {
  beforeEach(() => { __resetMixStoreForTests(); __resetBindingsForTests(); });
  it('unbind disposes the sink', () => {
    const dispose = vi.fn();
    const unbind = bindSource(undefined, 'governance.challenge_hurry', { sink: { kind: 'x', apply() {}, dispose } });
    unbind();
    expect(dispose).toHaveBeenCalledTimes(1);
    unbind();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
