// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { playCue, __resetCueOwnersForTests } from './playCue.js';
import { __resetBindingsForTests } from './bindSource.js';
import { getMixStore, __resetMixStoreForTests } from './mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from './ducks.js';
import { __setMixLoggerForTests } from './mixLog.js';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';

class FakeAudio extends EventTarget {
  static last = null;
  static playImpl = () => Promise.resolve();
  constructor(src) {
    super();
    this.src = src;
    this.volume = 1;
    this.muted = false;
    this.duration = Number.NaN;
    this.paused = true;
    FakeAudio.last = this;
  }
  play() { this.paused = false; return FakeAudio.playImpl(); }
  pause() { this.paused = true; }
  fire(type) { this.dispatchEvent(new Event(type)); }
}

const decl = normalizeMixDeclaration({
  channels: ['video', 'music', 'effects'],
  assets: {
    'cue.duck': { channel: 'effects', duck: 0.3 },
    'cue.plain': { channel: 'effects' },
  },
  safety: { 'alarm': { level: 90 } },
});

const flush = () => Promise.resolve().then(() => Promise.resolve());

describe('playCue', () => {
  let logger;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Audio', FakeAudio);
    FakeAudio.playImpl = () => Promise.resolve();
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    __resetCueOwnersForTests();
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
    getMixStore().setDeclaration(decl);
    getMixStore().setView({
      deviceId: 'screen-a', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
      channels: { master: { level: 100, muted: false }, video: { level: 100, muted: false }, music: { level: 100, muted: false }, effects: { level: 100, muted: false } },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a cue with a duck dips video while it plays and lifts on ended', async () => {
    const done = playCue('cue.duck', { src: '/a.mp3' });
    expect(getDuckManager().factorFor('video')).toBe(0.3);
    expect(getDuckManager().factorFor('music')).toBe(0.3);
    expect(getDuckManager().factorFor('effects')).toBe(1);
    FakeAudio.last.fire('ended');
    await expect(done).resolves.toEqual({ ended: true });
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  it('an error lifts the duck at once (Review Focus 2)', async () => {
    const done = playCue('cue.duck', { src: '/a.mp3' });
    FakeAudio.last.fire('error');
    await expect(done).resolves.toEqual({ ended: false });
    expect(getDuckManager().factorFor('video')).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.cue-failed', expect.objectContaining({ assetId: 'cue.duck', reason: 'error' }));
  });

  it('a rejected play() lifts the duck', async () => {
    FakeAudio.playImpl = () => Promise.reject(new Error('NotAllowedError'));
    const done = playCue('cue.duck', { src: '/a.mp3' });
    await flush();
    await expect(done).resolves.toEqual({ ended: false });
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  it('a lost ended lifts the duck at duration + 2 s', async () => {
    const done = playCue('cue.duck', { src: '/a.mp3', durationMs: 1000 });
    vi.advanceTimersByTime(2999);
    expect(getDuckManager().factorFor('video')).toBe(0.3);
    vi.advanceTimersByTime(1);
    expect(getDuckManager().factorFor('video')).toBe(1);
    await expect(done).resolves.toEqual({ ended: false });
  });

  it('at the time limit the duck lifts but the still-playing element keeps following the mix until it ends', async () => {
    const done = playCue('cue.duck', { src: '/a.mp3', durationMs: 1000 });
    const el = FakeAudio.last;
    vi.advanceTimersByTime(3000);
    await expect(done).resolves.toEqual({ ended: false });
    expect(getDuckManager().factorFor('video')).toBe(1);
    getMixStore().applyLocal({ channel: 'master', level: 0 }, 'local-touch');
    expect(el.volume).toBe(0); // still bound: never playing unbound
    getMixStore().applyLocal({ channel: 'master', level: 100 }, 'local-touch');
    el.fire('ended');
    const before = el.volume;
    getMixStore().applyLocal({ channel: 'master', level: 0 }, 'local-touch');
    expect(el.volume).toBe(before); // released once it actually ended
  });

  it('at the time limit an element that is not playing is released at once', async () => {
    const done = playCue('cue.plain', { src: '/a.mp3', durationMs: 1000 });
    const el = FakeAudio.last;
    el.paused = true;
    vi.advanceTimersByTime(3000);
    await done;
    getMixStore().applyLocal({ channel: 'master', level: 0 }, 'local-touch');
    expect(el.volume).toBe(1);
  });

  it('metadata duration re-arms the TTL when none was given', () => {
    playCue('cue.duck', { src: '/a.mp3' });
    FakeAudio.last.duration = 1.5;
    FakeAudio.last.fire('loadedmetadata');
    vi.advanceTimersByTime(3500);
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  it('a cue without a duck never ducks', () => {
    playCue('cue.plain', { src: '/b.mp3' });
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  it('a safety cue at level 90 plays at 0.631 with master muted', () => {
    getMixStore().applyLocal({ channel: 'master', muted: true }, 'local-touch');
    playCue('alarm', { src: '/c.mp3' });
    expect(FakeAudio.last.volume).toBeCloseTo(0.630957, 5);
    expect(FakeAudio.last.muted).toBe(false);
  });

  it('content selectors carry a content trim onto the cue', () => {
    getMixStore().setView({ ...getMixStore().getView(), revision: 2, contentTrims: { 'show:1': -6 } });
    playCue('cue.plain', { src: '/d.mp3', contentSelectors: ['show:1'] });
    expect(FakeAudio.last.volume).toBeCloseTo(10 ** (-6 / 20), 4);
  });

  it('an abort signal stops the cue and lifts its duck', async () => {
    const ctrl = new AbortController();
    const done = playCue('cue.duck', { src: '/a.mp3', signal: ctrl.signal });
    ctrl.abort();
    await expect(done).resolves.toEqual({ ended: false });
    expect(FakeAudio.last.paused).toBe(true);
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  describe('on a supplied (gesture-primed) element', () => {
    const shared = () => {
      const el = new FakeAudio('');
      el.currentTime = 5;
      return el;
    };

    it('plays the cue on that element, from the start, bound to the mix', async () => {
      const el = shared();
      const before = FakeAudio.last;
      const done = playCue('cue.duck', { src: '/a.mp3', element: el });
      expect(FakeAudio.last).toBe(before); // no new element
      expect(el.src).toBe('/a.mp3');
      expect(el.currentTime).toBe(0);
      expect(el.paused).toBe(false);
      expect(getDuckManager().factorFor('video')).toBe(0.3);
      el.fire('ended');
      await expect(done).resolves.toEqual({ ended: true });
      expect(getDuckManager().factorFor('video')).toBe(1);
    });

    it('a second cue on the same element supersedes the first: its duck lifts, nothing is paused', async () => {
      const el = shared();
      const first = playCue('cue.duck', { src: '/a.mp3', element: el });
      const second = playCue('cue.plain', { src: '/b.mp3', element: el });
      await expect(first).resolves.toEqual({ ended: false });
      expect(getDuckManager().factorFor('video')).toBe(1);
      expect(el.paused).toBe(false);
      expect(el.src).toBe('/b.mp3');
      expect(logger.warn).not.toHaveBeenCalledWith('audio-mix.cue-failed', expect.anything());
      el.fire('ended');
      await expect(second).resolves.toEqual({ ended: true });
    });

    it('aborting a superseded cue does not pause the cue that replaced it', async () => {
      const el = shared();
      const ctrl = new AbortController();
      playCue('cue.duck', { src: '/a.mp3', element: el, signal: ctrl.signal });
      playCue('cue.plain', { src: '/b.mp3', element: el });
      ctrl.abort();
      expect(el.paused).toBe(false);
    });

    it('an aborted load (MEDIA_ERR_ABORTED) is not a failure; a real error is', async () => {
      const el = shared();
      const done = playCue('cue.duck', { src: '/a.mp3', element: el });
      el.error = { code: 1 };
      el.fire('error');
      expect(getDuckManager().factorFor('video')).toBe(0.3);
      el.error = { code: 4 };
      el.fire('error');
      await expect(done).resolves.toEqual({ ended: false });
      expect(getDuckManager().factorFor('video')).toBe(1);
    });
  });

  it('after the cue the element is no longer written', async () => {
    const done = playCue('cue.plain', { src: '/b.mp3' });
    FakeAudio.last.fire('ended');
    await done;
    const el = FakeAudio.last;
    getMixStore().applyLocal({ channel: 'master', level: 50 }, 'local-touch');
    expect(el.volume).toBe(1);
  });
});
