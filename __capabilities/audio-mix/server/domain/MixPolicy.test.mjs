import { describe, it, expect } from 'vitest';
import { CODE_DEFAULTS, effectiveMixSettings } from './MixPolicy.mjs';
import { DEFAULT_CHANNEL_LEVELS } from '#shared/contracts/audio-mix/channels.mjs';

const levels = (defaults) => Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, v.level]));

describe('MixPolicy', () => {
  it('pins the household code defaults', () => {
    expect(CODE_DEFAULTS).toEqual({ master: 70, video: 80, music: 60, background: 30, effects: 70, games: 70, instrument: 80, voice: 80 });
    expect(CODE_DEFAULTS).toBe(DEFAULT_CHANNEL_LEVELS); // one source, shared with the browser
  });

  it('no config → code defaults, 40 dB, step 5, master on the phone', () => {
    const s = effectiveMixSettings({ household: null, device: null });
    expect(levels(s.defaults)).toEqual(CODE_DEFAULTS);
    expect(s.defaults.music).toEqual({ level: 60, muted: false });
    expect(s).toMatchObject({ locks: [], curveKind: 'db', rangeDb: 40, step: 5, phoneVolume: 'master' });
  });

  it('the curve is logarithmic unless the household asks for linear', () => {
    const kindOf = (kind) => effectiveMixSettings({ household: { curve: { kind } }, device: null }).curveKind;
    expect([undefined, 'db', 'log', 'logarithmic', 'linear', 'Linear', 'nonsense'].map(kindOf))
      .toEqual(['db', 'db', 'db', 'db', 'linear', 'linear', 'db']);
  });

  it('household defaults, then device defaults', () => {
    const s = effectiveMixSettings({
      household: { defaults: { music: 50, video: 75 }, curve: { kind: 'db', rangeDb: 50 }, step: 10 },
      device: { mix: { defaults: { music: 40 } } },
    });
    expect(s.defaults.music.level).toBe(40);
    expect(s.defaults.video.level).toBe(80);   // 75 snaps to the 10 grid
    expect(s.defaults.master.level).toBe(70);
    expect(s.rangeDb).toBe(50);
    expect(s.step).toBe(10);
  });

  it('device locks', () => {
    expect(effectiveMixSettings({ household: null, device: { mix: { locks: ['master', 'speaker'] } } }).locks).toEqual(['master']);
  });

  it('an Output volume provider means the phone stays on hardware volume', () => {
    expect(effectiveMixSettings({ household: null, device: { volume: { provider: 'x' } } }).phoneVolume).toBe('output');
    expect(effectiveMixSettings({ household: null, device: { volume: 40 } }).phoneVolume).toBe('master');
    expect(effectiveMixSettings({ household: null, device: {} }).phoneVolume).toBe('master');
  });

  it('unknown channel keys and bad levels in config are ignored', () => {
    const s = effectiveMixSettings({
      household: { defaults: { speaker: 10, music: 'loud', video: 140 } },
      device: { mix: { defaults: { effects: { level: 20, muted: true } } } },
    });
    expect(s.defaults.speaker).toBeUndefined();
    expect(s.defaults.music.level).toBe(60);
    expect(s.defaults.video.level).toBe(80);
    expect(s.defaults.effects).toEqual({ level: 20, muted: true });
  });

  it('a bad range or step falls back', () => {
    const s = effectiveMixSettings({ household: { curve: { rangeDb: -3 }, step: 7 }, device: null });
    expect(s.rangeDb).toBe(40);
    expect(s.step).toBe(5);
  });
});
