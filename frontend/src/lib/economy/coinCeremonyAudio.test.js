import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ master: 0.5, logs: [] }));
vi.mock("../volume/ScreenVolumeContext.js", () => ({ getEffectiveMaster: () => h.master }));
vi.mock("../logging/Logger.js", () => {
  const log = (level) => (event, data) => h.logs.push({ level, event, data });
  const child = () => ({ debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') });
  return { default: () => ({ child }) };
});
import { DaysideMediaPath } from "../api.mjs";
import { playCoinCue, installCoinCueUnlock, __resetCoinCueForTest } from './coinCeremonyAudio.js';

class FakeAudio extends EventTarget {
  constructor() { super(); FakeAudio.last = this; this.src = ''; this.volume = 1; this.muted = false; this.currentTime = 0; this.plays = 0; this.pauses = 0; }
  play() { this.plays += 1; return Promise.resolve(); }
  pause() { this.pauses += 1; }
}

beforeEach(() => { __resetCoinCueForTest(); FakeAudio.last = null; h.logs.length = 0; vi.stubGlobal('Audio', FakeAudio); h.master = 0.5; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('playCoinCue', () => {
  it('plays the configured file from the media mount, scaled by the screen master', () => {
    expect(playCoinCue({ sound: 'school/_ux/coin.mp3', volume: 0.8 })).toBe(true);
    expect(FakeAudio.last.src).toBe(DaysideMediaPath('/media/school/_ux/coin.mp3'));
    expect(FakeAudio.last.src).toContain('/api/v1/proxy/media/school/_ux/coin.mp3');
    expect(FakeAudio.last.volume).toBeCloseTo(0.4);
    expect(FakeAudio.last.plays).toBe(1);
  });
  it('under a mounted audio mix that declares `coin`, it plays through the mix (no master multiply here)', async () => {
    const { getMixStore, __resetMixStoreForTests } = await import('../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
    const { normalizeMixDeclaration } = await import('../../../../shared/contracts/audio-mix/assetMap.mjs');
    __resetMixStoreForTests();
    const store = getMixStore();
    store.setDeclaration(normalizeMixDeclaration({ channels: ['effects'], assets: { coin: { channel: 'effects', trim: -1.9 } } }));
    store.setView({ deviceId: 'screen-a', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
      channels: { master: { level: 100, muted: false }, effects: { level: 100, muted: false } } }, { authoritative: true });
    h.master = 0; // the legacy screen master no longer gates it
    expect(playCoinCue({ sound: 'school/_ux/coin.mp3', volume: 0.8 })).toBe(true);
    expect(FakeAudio.last.volume).toBeCloseTo(0.8035, 3); // −1.9 dB
    expect(FakeAudio.last.plays).toBe(1);
    playCoinCue({ sound: 'school/_ux/coin.mp3', volume: 0.4 }); // half the usual volume
    expect(FakeAudio.last.volume).toBeCloseTo(0.4018, 3);
    __resetMixStoreForTests();
  });
  it('under a mix that does not declare `coin`, today\'s path stands', async () => {
    const { getMixStore, __resetMixStoreForTests } = await import('../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
    __resetMixStoreForTests();
    getMixStore().setDeclaration({ channels: [], defaultChannel: 'master', assets: {}, safety: {} });
    expect(playCoinCue({ sound: 'school/_ux/coin.mp3', volume: 0.8 })).toBe(true);
    expect(FakeAudio.last.volume).toBeCloseTo(0.4);
    __resetMixStoreForTests();
  });
  it('a muted master, or no sound, plays nothing', () => {
    expect(playCoinCue({ sound: null })).toBe(false);
    h.master = 0;
    expect(playCoinCue({ sound: 'school/_ux/coin.mp3' })).toBe(false);
    expect(FakeAudio.last).toBeNull();
  });
});

describe('installCoinCueUnlock', () => {
  it('primes the element on the first gesture, then stops listening', () => {
    const target = new EventTarget();
    const off = installCoinCueUnlock(target);
    target.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.last.plays).toBe(1);
    expect(FakeAudio.last.pauses).toBe(1);
    expect(FakeAudio.last.muted).toBe(false);
    target.dispatchEvent(new Event('keydown'));
    expect(FakeAudio.last.plays).toBe(1);
    off();
  });
  it('sets the cue source before the muted prime play()', () => {
    const order = [];
    class OrderAudio extends FakeAudio {
      set src(v) { order.push('src'); this._src = v; }
      get src() { return this._src; }
      play() { order.push('play'); return super.play(); }
    }
    vi.stubGlobal('Audio', OrderAudio);
    const target = new EventTarget();
    installCoinCueUnlock(target, { sound: 'school/_ux/coin.mp3' });
    target.dispatchEvent(new Event('click'));
    expect(order.slice(-2)).toEqual(['src', 'play']);
    expect(FakeAudio.last.src).toBe(DaysideMediaPath('/media/school/_ux/coin.mp3'));
  });
  it('repeated installs share one listener set', () => {
    const target = new EventTarget();
    const add = vi.spyOn(target, 'addEventListener');
    const off1 = installCoinCueUnlock(target);
    const off2 = installCoinCueUnlock(target);
    expect(off2).toBe(off1);
    expect(add).toHaveBeenCalledTimes(4);
    off1();
  });
  const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };
  const rejecting = (name) => class extends FakeAudio {
    play() { this.plays += 1; return Promise.reject(Object.assign(new Error(name), { name })); }
  };
  const warns = (event) => h.logs.filter((l) => l.level === 'warn' && l.event === event);

  it('an AbortError (from the prime\'s own pause) counts as unlocked: no re-arm, no warn', async () => {
    vi.stubGlobal('Audio', rejecting('AbortError'));
    const target = new EventTarget();
    installCoinCueUnlock(target);
    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    target.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.last.plays).toBe(1);
    expect(h.logs.filter((l) => l.level === 'warn')).toEqual([]);
    // Unlocked: a later install is a no-op.
    const add = vi.spyOn(target, 'addEventListener');
    installCoinCueUnlock(target);
    expect(add).not.toHaveBeenCalled();
  });
  it('a NotAllowedError re-arms the listeners and logs the rejection', async () => {
    vi.stubGlobal('Audio', rejecting('NotAllowedError'));
    const target = new EventTarget();
    installCoinCueUnlock(target);
    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(warns('school.coin_cue.unlock_rejected')).toHaveLength(1);
    expect(warns('school.coin_cue.unlock_rejected')[0].data).toMatchObject({ name: 'NotAllowedError' });
    target.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.last.plays).toBe(2);
  });
  it('any other rejected prime (e.g. a missing file) is logged but does not re-arm', async () => {
    vi.stubGlobal('Audio', rejecting('NotSupportedError'));
    const target = new EventTarget();
    installCoinCueUnlock(target);
    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    target.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.last.plays).toBe(1);
    expect(warns('school.coin_cue.unlock_rejected')).toHaveLength(1);
  });
  it('a rejection that lands after off() never re-arms', async () => {
    vi.stubGlobal('Audio', rejecting('NotAllowedError'));
    const target = new EventTarget();
    const off = installCoinCueUnlock(target);
    target.dispatchEvent(new Event('pointerdown'));
    off();
    await flush();
    target.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.last.plays).toBe(1);
  });
  it('a gesture while the cue is playing leaves the element alone', () => {
    const target = new EventTarget();
    installCoinCueUnlock(target);
    expect(playCoinCue({ sound: 'school/_ux/coin.mp3' })).toBe(true);
    const playing = FakeAudio.last;
    playing.paused = false;
    const src = playing.src;
    target.dispatchEvent(new Event('pointerdown'));
    expect(playing.pauses).toBe(0);
    expect(playing.src).toBe(src);
    expect(playing.plays).toBe(1);
  });
});
