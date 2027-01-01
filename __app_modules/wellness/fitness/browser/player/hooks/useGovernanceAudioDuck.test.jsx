import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: (p) => p }));
const warn = vi.fn();
const info = vi.fn();
vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: (...a) => info(...a), warn: (...a) => warn(...a), error: noop, sampled: noop };
  return { default: () => logger };
});

import { useGovernanceAudioDuck, playCueOnce } from "./useGovernanceAudioDuck.js";
import { createCycleAudioEngine } from "../../../../../../tests/_fixtures/fitness/cycleAudioEngine.mjs";
import { __resetCueAudioForTest } from "./audioCuePlayer.js";
import { getMixStore, __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __resetBindingsForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { __resetCueOwnersForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/playCue.js';
import { __setMixLoggerForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js';
import { normalizeMixDeclaration } from '../../../../../../shared/contracts/audio-mix/assetMap.mjs';
import { fitnessMixDeclaration } from '../../audio/fitnessMixDeclaration.js';
import { playFitnessCue } from '../../audio/fitnessCues.js';
import { gainFromLevel } from '../../../../../../shared/contracts/audio-mix/levels.mjs';

class FakeAudio {
  static instances = [];
  constructor(src) {
    this.src = src; this.paused = true; this.playCalls = 0; this.pauseCalls = 0; this._l = {};
    this.volume = 1; this.muted = false; this.currentTime = 0; this.duration = Number.NaN;
    FakeAudio.instances.push(this);
  }
  addEventListener(e, cb) { (this._l[e] ||= []).push(cb); }
  removeEventListener(e, cb) { this._l[e] = (this._l[e] || []).filter((f) => f !== cb); }
  play() { this.playCalls += 1; this.paused = false; return Promise.resolve(); }
  pause() { this.pauseCalls += 1; this.paused = true; }
  fire(e) { (this._l[e] || []).forEach((cb) => cb()); }
}

// The cue ducks live in the declaration (the mix), keyed `governance.<cueId>`;
// these mirror the descriptors' duck_to values in this spec and its fixture.
const DECLARATION = normalizeMixDeclaration({
  channels: ['video', 'music', 'background', 'effects', 'games'],
  defaultChannel: 'effects',
  assets: {
    'plex:*': { channel: 'video' },
    'governance.challenge_hurry': { channel: 'effects', trim: -8, duck: 0.1 },
    'governance.challenge_start': { channel: 'effects', duck: 0.2 },
    'governance.c_start': { channel: 'effects', duck: 0.2 },
    'governance.c_hurry': { channel: 'effects', duck: 0.1 },
    'governance.cycle_start': { channel: 'effects', duck: 0.2 },
    'governance.cycle_end': { channel: 'effects', duck: 0.2 },
    'governance.cycle_fail': { channel: 'effects', duck: 0.2 },
    'governance.cycle_hurry': { channel: 'effects', duck: 0.1 },
    'governance.governance_warning': { channel: 'effects', duck: 0.15 },
  },
  safety: { 'governance.hr_warning': { level: 80, duck: 0.15 } },
});

const descriptor = (o = {}) => ({
  cueId: 'challenge_hurry', sound: 'apps/fitness/ux/challenge-hurry.mp3',
  duckTo: 0.1, token: 'ch1:challenge_hurry', trigger: 'challenge_remaining', ...o,
});

/** The video channel's current duck factor (1 = not ducked). */
const duck = () => getDuckManager().factorFor('video');
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('useGovernanceAudioDuck', () => {
  beforeEach(() => {
    FakeAudio.instances = [];
    global.Audio = FakeAudio;
    __resetCueAudioForTest();
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    __resetCueOwnersForTests();
    __setMixLoggerForTests({ debug() {}, info() {}, warn: (...a) => warn(...a), error() {} });
    getMixStore().setDeclaration(DECLARATION);
    getMixStore().setView({
      deviceId: 'screen-a', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
      channels: Object.fromEntries(['master', 'video', 'music', 'background', 'effects', 'games'].map((c) => [c, { level: 100, muted: false }])),
    }, { authoritative: true });
  });
  afterEach(() => vi.restoreAllMocks());

  const render = (audioDuck, lifecycle = {}) =>
    renderHook((props) => useGovernanceAudioDuck(props), {
      initialProps: { audioDuck, ...lifecycle },
    });

  it('ducks every playing channel by the asset\'s declared duck and plays the SFX on a new token', () => {
    render(descriptor());
    expect(duck()).toBe(0.1);
    expect(getDuckManager().factorFor('music')).toBe(0.1);
    expect(getDuckManager().factorFor('games')).toBe(0.1);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0].playCalls).toBe(1);
  });

  it('does NOT re-duck or cut the SFX when the descriptor object changes but the token is unchanged', () => {
    const { rerender } = render(descriptor());
    const sfx = FakeAudio.instances[0];
    for (let i = 0; i < 3; i++) rerender({ audioDuck: descriptor() });
    expect(duck()).toBe(0.1);
    expect(sfx.playCalls).toBe(1);
    expect(sfx.pauseCalls).toBe(0);
    expect(FakeAudio.instances).toHaveLength(1);
  });

  it('lifts the duck when the SFX ends', () => {
    render(descriptor());
    act(() => FakeAudio.instances[0].fire('ended'));
    expect(duck()).toBe(1);
  });

  it('lifts the duck if autoplay rejects', async () => {
    global.Audio = class extends FakeAudio { play() { this.playCalls += 1; return Promise.reject(new Error('blocked')); } };
    render(descriptor());
    await flush();
    expect(duck()).toBe(1);
  });

  it('reuses one shared element and re-ducks on a new token', () => {
    const { rerender } = render(descriptor({ token: 'ch1:challenge_start', cueId: 'challenge_start', duckTo: 0.2 }));
    rerender({ audioDuck: descriptor({ token: 'ch1:challenge_hurry', duckTo: 0.1 }) });
    expect(FakeAudio.instances).toHaveLength(1);        // shared element, not recreated
    expect(FakeAudio.instances[0].playCalls).toBe(2);   // played again for the new cue
    expect(duck()).toBe(0.1);
  });

  it('explicit suppression mid-cue stops its SFX and lifts the active governance duck once', () => {
    const { rerender, unmount } = render(descriptor());
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null, suppress: true });
    expect(duck()).toBe(1);
    expect(sfx.pauseCalls).toBe(1);
    expect(sfx.paused).toBe(true);
    expect(sfx._l.ended).toEqual([]);
    expect(sfx._l.error).toEqual([]);
    rerender({ audioDuck: null, suppress: true });
    unmount();
    expect(sfx.pauseCalls).toBe(1);
  });

  it('suppressing an active governance duck does not pause a superseding powerdown sound on the shared element', async () => {
    const { rerender } = render(descriptor());
    const sfx = FakeAudio.instances[0];
    const onDone = vi.fn();
    act(() => { playFitnessCue('emergency.powerdown', { sound: 'powerdown.mp3', element: sfx, onDone }); });
    expect(duck()).toBe(1); // the superseded governance cue's duck lifted with it
    rerender({ audioDuck: null, suppress: true });
    expect(duck()).toBe(1);
    expect(sfx.src).toBe('/media/powerdown.mp3');
    expect(sfx.paused).toBe(false);
    expect(sfx.pauseCalls).toBe(0);
    act(() => sfx.fire('ended'));
    await flush();
    expect(onDone).toHaveBeenCalledExactlyOnceWith('ended');
  });

  it('suppressing a completed governance cue leaves later playback on the shared element alone', () => {
    const { rerender } = render(descriptor());
    const sfx = FakeAudio.instances[0];
    act(() => sfx.fire('ended'));
    sfx.play(); // a later shared-element owner, after governance has lifted its duck
    rerender({ audioDuck: null, suppress: true });
    expect(sfx.paused).toBe(false);
    expect(sfx.pauseCalls).toBe(0);
    expect(sfx._l.ended).toEqual([]);
    expect(sfx._l.error).toEqual([]);
    expect(duck()).toBe(1);
  });

  it('suppression with no governance session does not pause audio owned elsewhere', () => {
    const { rerender } = render(null);
    const independentAudio = new FakeAudio('independent-voice-memo.mp3');
    independentAudio.play();
    rerender({ audioDuck: null, suppress: true });
    expect(independentAudio.paused).toBe(false);
    expect(independentAudio.pauseCalls).toBe(0);
    expect(duck()).toBe(1);
  });

  it.each([
    ['cycle_start', 'cycle_challenge_init'], ['cycle_fail', 'cycle_locked'],
    ['cycle_end', 'cycle_success'], ['cycle_hurry', null],
  ])('real-engine %s event keeps playing through later null ticks until ended', (cueId, cycleAudioCue) => {
    const { engine } = createCycleAudioEngine();
    const snapshot = { type: 'cycle', id: 'ordinary-cycle', status: 'pending', cycleState: 'maintain',
      cycleAudioCue, currentRpm: cycleAudioCue ? 80 : 40, currentPhase: { loRpm: 60 }, cycleHealthPct: 0.5 };
    const first = engine._computeAudioDuck(snapshot);
    expect(first.cueId).toBe(cueId);
    const { rerender } = render(first);
    const sfx = FakeAudio.instances[0];
    const next = engine._computeAudioDuck({ ...snapshot, cycleAudioCue: null, currentRpm: cycleAudioCue ? 80 : 40 });
    expect(next).toBeNull();
    rerender({ audioDuck: next });
    rerender({ audioDuck: next });
    expect(sfx.paused).toBe(false);
    expect(sfx.pauseCalls).toBe(0);
    expect(duck()).toBe(first.duckTo);
    act(() => sfx.fire('ended'));
    expect(duck()).toBe(1);
  });

  it('item identity changes cancel the old active cue once without replaying its token', () => {
    const { rerender } = render(descriptor(), { itemKey: 'video-1' });
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null, itemKey: 'video-2' });
    expect(sfx.paused).toBe(true);
    expect(sfx.pauseCalls).toBe(1);
    expect(duck()).toBe(1);
    rerender({ audioDuck: descriptor(), itemKey: 'video-2' });
    expect(sfx.playCalls).toBe(1);
  });

  it('real-engine recovery cancels the ongoing cycle cue once and emits no effort warning', () => {
    const f = createCycleAudioEngine();
    const first = f.start();
    expect(first.audioDuck.cueId).toBe('cycle_start');
    const { rerender } = render(first.audioDuck);
    const sfx = FakeAudio.instances[0];
    const active = f.engine.challengeState.activeChallenge;
    active.cycleState = 'maintain'; active._publishedCycleState = 'maintain'; active.cycleHealthMs = 1500;
    const recovery = f.tick(2700, null);
    expect(recovery.challenge.sensorUnavailable).toBe(true);
    expect(recovery.audioDuck).toBeNull();
    rerender({ audioDuck: recovery.audioDuck, suppressCycle: recovery.challenge.sensorUnavailable });
    expect(sfx.paused).toBe(true);
    expect(sfx.pauseCalls).toBe(1);
    expect(duck()).toBe(1);
    const next = f.tick(200, null);
    rerender({ audioDuck: next.audioDuck, suppressCycle: next.challenge.sensorUnavailable });
    expect(sfx.pauseCalls).toBe(1);
    expect(sfx.playCalls).toBe(1);
  });

  it('real-engine HR warning plays and remains active during the same cycle recovery', () => {
    const f = createCycleAudioEngine();
    const first = f.start();
    const { rerender } = render(first.audioDuck);
    const sfx = FakeAudio.instances[0];
    const active = f.engine.challengeState.activeChallenge;
    active.cycleState = 'maintain'; active._publishedCycleState = 'maintain'; active.cycleHealthMs = 1500;
    const warning = f.tick(2700, null, 'cool');
    expect(warning.status).toBe('warning');
    expect(warning.challenge.sensorUnavailable).toBe(true);
    expect(warning.audioDuck.cueId).toBe('hr_warning');
    rerender({ audioDuck: warning.audioDuck, suppressCycle: true });
    expect(sfx.src).toBe('/media/warning.mp3');
    expect(sfx.paused).toBe(false);
    expect(duck()).toBe(0.15);
    const next = f.tick(200, null, 'cool');
    rerender({ audioDuck: next.audioDuck, suppressCycle: true });
    expect(sfx.pauseCalls).toBe(1); // previous cycle session only
    expect(sfx.playCalls).toBe(2);
    expect(duck()).toBe(0.15);
    act(() => sfx.fire('ended'));
    expect(duck()).toBe(1);
  });

  it.each(['sensor recovery', 'item change'])('%s cancels its cycle duck while leaving a superseding powerdown sound playing', async (cause) => {
    const first = createCycleAudioEngine().start();
    const { rerender } = render(first.audioDuck, { itemKey: 'video-1' });
    const sfx = FakeAudio.instances[0];
    const onDone = vi.fn();
    act(() => { playFitnessCue('emergency.powerdown', { sound: 'powerdown.mp3', element: sfx, onDone }); });
    rerender({ audioDuck: null, itemKey: cause === 'item change' ? 'video-2' : 'video-1',
      suppressCycle: cause === 'sensor recovery' });
    expect(duck()).toBe(1);
    expect(sfx.paused).toBe(false);
    expect(sfx.pauseCalls).toBe(0);
    act(() => sfx.fire('ended'));
    await flush();
    expect(onDone).toHaveBeenCalledExactlyOnceWith('ended');
  });

  it('cycle-only suppression does not interrupt an already-playing base HR cue', () => {
    const warning = descriptor({ trigger: 'governance_warning' });
    const { rerender } = render(warning);
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null, suppressCycle: true });
    expect(sfx.paused).toBe(false);
    expect(sfx.pauseCalls).toBe(0);
    expect(duck()).toBe(0.1);
  });

  it('lifts the duck on unmount mid-cue', () => {
    const { unmount } = render(descriptor());
    unmount();
    expect(duck()).toBe(1);
  });

  it('logs the rejection reason when play() is rejected', async () => {
    warn.mockClear();
    global.Audio = class extends FakeAudio {
      play() { this.playCalls += 1; return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' })); }
    };
    render(descriptor());
    await flush();
    expect(warn).toHaveBeenCalledWith('audio-mix.cue-failed',
      expect.objectContaining({ assetId: 'governance.challenge_hurry', reason: 'play-rejected' }));
    expect(duck()).toBe(1);
  });

  it('logs + lifts the duck when the audio element fires error', () => {
    warn.mockClear();
    render(descriptor());
    act(() => FakeAudio.instances[0].fire('error'));
    expect(warn).toHaveBeenCalledWith('audio-mix.cue-failed', expect.objectContaining({ assetId: 'governance.challenge_hurry', reason: 'error' }));
    expect(duck()).toBe(1);
  });

  it('does NOT lift the duck on an aborted media error (superseded load)', () => {
    render(descriptor());
    const el = FakeAudio.instances[0];
    el.error = { code: 1, message: 'aborted' };
    act(() => el.fire('error'));
    // the duck must NOT be lifted for an aborted load (the TTL still guards it)
    expect(duck()).toBe(0.1);
  });

  it('lifts the duck on a real media error (code 4)', () => {
    render(descriptor());
    const el = FakeAudio.instances[0];
    el.error = { code: 4, message: 'src not supported' };
    act(() => el.fire('error'));
    expect(duck()).toBe(1);
  });

  it('end reason is "ended" on natural completion', async () => {
    info.mockClear();
    render(descriptor());
    act(() => FakeAudio.instances[0].fire('ended'));
    await flush();
    expect(info).toHaveBeenCalledWith('fitness.audio_duck.end', expect.objectContaining({ reason: 'ended' }));
  });

  it('end reason is "stopped" when play() is rejected or the element errors (the mix logs why)', async () => {
    info.mockClear();
    render(descriptor());
    const el = FakeAudio.instances[0];
    el.error = { code: 4, message: 'unsupported' };
    act(() => el.fire('error'));
    await flush();
    expect(info).toHaveBeenCalledWith('fitness.audio_duck.end', expect.objectContaining({ reason: 'stopped' }));
  });

  it('end reason is "superseded" when a new token replaces the current cue', async () => {
    const { rerender } = render(descriptor({ token: 'ch1:challenge_start', cueId: 'challenge_start', duckTo: 0.2 }));
    info.mockClear();
    rerender({ audioDuck: descriptor({ token: 'ch1:challenge_hurry', duckTo: 0.1 }) });
    await flush();
    expect(info).toHaveBeenCalledWith('fitness.audio_duck.end', expect.objectContaining({ reason: 'superseded' }));
  });

  it('end reason is "unmount" when unmounted mid-cue', async () => {
    const { unmount } = render(descriptor());
    info.mockClear();
    unmount();
    await flush();
    expect(info).toHaveBeenCalledWith('fitness.audio_duck.end', expect.objectContaining({ reason: 'unmount' }));
  });

  it('the SFX loudness is the mix\'s (asset trim), not the descriptor volume', () => {
    render(descriptor({ volume: 0.6 })); // challenge_hurry: trim −8 dB at effects 100
    expect(FakeAudio.instances[0].volume).toBeCloseTo(0.398, 3);
  });

  it('a safety cue (hr_warning here) plays at its fixed level even with master muted', () => {
    getMixStore().applyLocal({ channel: 'master', muted: true }, 'local-touch');
    render(descriptor({ cueId: 'hr_warning', token: 'w:1' }));
    expect(FakeAudio.instances[0].volume).toBeCloseTo(gainFromLevel(80), 5);
    expect(FakeAudio.instances[0].muted).toBe(false);
    expect(duck()).toBe(0.15);
  });

  it('does not replay a stage token after an interposed warning token (A → B → A)', () => {
    const start = descriptor({ token: 'ch1:c_start', cueId: 'challenge_start', duckTo: 0.2 });
    const { rerender } = render(start);
    const sfx = FakeAudio.instances[0];
    expect(sfx.playCalls).toBe(1);
    rerender({ audioDuck: descriptor({ token: 'c_warn:5000', cueId: 'governance_warning', duckTo: 0.15 }) });
    expect(sfx.playCalls).toBe(2);          // warning episode plays
    rerender({ audioDuck: start });         // back to green: same stage token returns
    expect(sfx.playCalls).toBe(2);          // no start-sound replay
  });

  it('does not replay after a token → null → same-token round trip (lock gap)', () => {
    const start = descriptor({ token: 'ch1:c_start', cueId: 'challenge_start' });
    const { rerender } = render(start);
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null });          // engine emits nothing while locked
    rerender({ audioDuck: start });         // unlock: stage token returns
    expect(sfx.playCalls).toBe(1);
  });

  it('still plays a genuinely new token after suppressed replays', () => {
    const { rerender } = render(descriptor({ token: 'ch1:c_start', cueId: 'challenge_start' }));
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null });
    rerender({ audioDuck: descriptor({ token: 'ch1:c_start', cueId: 'challenge_start' }) }); // suppressed
    rerender({ audioDuck: descriptor({ token: 'ch1:c_hurry', cueId: 'challenge_hurry' }) }); // new stage
    expect(sfx.playCalls).toBe(2);
  });

  it('warning episodes with distinct timestamps still replay (episode tokens stay unique)', () => {
    const { rerender } = render(descriptor({ token: 'c_warn:5000', cueId: 'governance_warning' }));
    const sfx = FakeAudio.instances[0];
    rerender({ audioDuck: null });
    rerender({ audioDuck: descriptor({ token: 'c_warn:9000', cueId: 'governance_warning' }) });
    expect(sfx.playCalls).toBe(2);
  });
});

// Governance cues, the powerdown sound and the one-shots share one element.
describe('a one-shot yields to a cue that matters more', () => {
  const warning = { cueId: 'challenge_warning', sound: 'demo/warning.mp3', token: 'w1', trigger: 'governance_warning' };
  const start = (audioDuck = warning) => renderHook((props) => useGovernanceAudioDuck(props), { initialProps: { audioDuck } });
  const element = () => FakeAudio.instances[0];
  const ended = () => act(async () => { element().fire('ended'); await Promise.resolve(); await Promise.resolve(); });

  beforeEach(() => {
    FakeAudio.instances = [];
    global.Audio = FakeAudio;
    [__resetCueAudioForTest, __resetMixStoreForTests, __resetDuckManagerForTests, __resetBindingsForTests, __resetCueOwnersForTests].forEach((reset) => reset());
    __setMixLoggerForTests({ debug() {}, info() {}, warn() {}, error() {} });
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    info.mockClear();
  });

  it.each([
    ['rest tick', 'rest_timer', 'demo/tick.wav'], ['rest go', 'rest_timer', 'demo/go.wav'], ['unlock chime', 'unlock', 'demo/chime.mp3'],
  ])('%s: the warning runs to its end and its duck lifts', async (_name, asset, sound) => {
    start();
    const onDone = vi.fn();
    expect(playCueOnce({ asset, sound, onDone })).toBe(false);
    expect(onDone.mock.calls).toEqual([['yielded']]); // at once, so nothing waits on it
    expect(info).toHaveBeenCalledWith('fitness.cue.yielded', { asset, sound, to: 'governance.challenge_warning' });
    await flush();
    expect(element()).toMatchObject({ src: '/media/demo/warning.mp3', playCalls: 1, pauseCalls: 0, paused: false });
    expect(duck()).toBe(0.15);
    await ended();
    expect(duck()).toBe(1);
    expect(info).toHaveBeenCalledWith('fitness.audio_duck.end', { cueId: 'challenge_warning', token: 'w1', reason: 'ended' });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(playCueOnce({ asset, sound })).toBe(true); // free again
    expect(element().src).toBe(`/media/${sound}`);
  });

  it('a governance cue still takes the element from a one-shot, and then keeps it', async () => {
    const onDone = vi.fn();
    expect(playCueOnce({ asset: 'unlock', sound: 'demo/chime.mp3', onDone })).toBe(true);
    start();
    await flush();
    expect(onDone.mock.calls).toEqual([['stopped']]);
    expect(element().src).toBe('/media/demo/warning.mp3');
    expect(duck()).toBe(0.15);
    expect(playCueOnce({ asset: 'rest_timer', sound: 'demo/tick.wav' })).toBe(false);
    expect(element().src).toBe('/media/demo/warning.mp3');
  });

  it('a one-shot replaces another one-shot', async () => {
    const onDone = vi.fn();
    playCueOnce({ asset: 'rest_timer', sound: 'demo/tick.wav', onDone });
    expect(playCueOnce({ asset: 'rest_timer', sound: 'demo/go.wav' })).toBe(true);
    await flush();
    expect(onDone.mock.calls).toEqual([['stopped']]);
    expect(element().src).toBe('/media/demo/go.wav');
  });

  it('a cancelled governance cue frees the element', async () => {
    const view = start();
    view.rerender({ audioDuck: null, suppress: true });
    await flush();
    expect(playCueOnce({ asset: 'unlock', sound: 'demo/chime.mp3' })).toBe(true);
  });

  it('the emergency powerdown sound is not cut off either', async () => {
    playCueOnce({ asset: 'unlock', sound: 'demo/chime.mp3' });
    playFitnessCue('emergency.powerdown', { sound: 'demo/down.mp3', element: element() });
    expect(playCueOnce({ asset: 'unlock', sound: 'demo/chime.mp3' })).toBe(false);
    expect(element().src).toBe('/media/demo/down.mp3');
  });
});
