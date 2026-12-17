import { describe, it, expect } from 'vitest';
import { MIX_REFUSAL_CODES, MIX_REFUSAL_HTTP_STATUS, pickMixValue, validateMixValue, applyMixValue, legacyVolumeToMix } from './mixCommand.mjs';

describe('MIX_REFUSAL_CODES', () => {
  it('names the five refusals', () => {
    expect(Object.values(MIX_REFUSAL_CODES)).toEqual(['UNSUPPORTED', 'UNKNOWN_CHANNEL', 'CHANNEL_NOT_DECLARED', 'MIX_LOCKED', 'INVALID_VALUE']);
  });
});

describe('validateMixValue', () => {
  it('accepts level, step, mute-only and toggle', () => {
    expect(validateMixValue({ channel: 'music', level: 60 })).toEqual([]);
    expect(validateMixValue({ channel: 'music', step: -1 })).toEqual([]);
    expect(validateMixValue({ channel: 'music', muted: true })).toEqual([]);          // mute-only is valid
    expect(validateMixValue({ channel: 'music', toggleMute: true })).toEqual([]);
    expect(validateMixValue({ channel: 'music', level: 0, muted: false })).toEqual([]);
  });

  it('refuses shapes that say too much or nothing', () => {
    expect(validateMixValue({ channel: 'music', level: 60, step: 1 })).not.toEqual([]);
    expect(validateMixValue({ channel: 'music', muted: true, toggleMute: true })).not.toEqual([]);
    expect(validateMixValue({ channel: 'music' })).not.toEqual([]);                   // nothing to do
    expect(validateMixValue({ channel: 'music', level: 61.5 })).not.toEqual([]);      // integer 0..100
    expect(validateMixValue({ channel: 'music', level: 101 })).not.toEqual([]);
    expect(validateMixValue({ channel: 'music', step: 2 })).not.toEqual([]);          // +1|-1 only
    expect(validateMixValue({ channel: 'music', toggleMute: false })).not.toEqual([]);
    expect(validateMixValue({ channel: 'music', muted: 'yes' })).not.toEqual([]);
    expect(validateMixValue({ level: 10 })).not.toEqual([]);
    expect(validateMixValue(null)).not.toEqual([]);
    expect(validateMixValue(42)).not.toEqual([]);
  });

  it('an unknown channel is a refusal, not a shape error', () => {
    expect(validateMixValue({ channel: 'speaker', level: 10 })).toEqual([]);
  });
});

describe('applyMixValue', () => {
  const ch = { master: { level: 80, muted: false }, music: { level: 50, muted: true } };

  it('refuses by name', () => {
    expect(applyMixValue(ch, { channel: 'speaker', level: 1 }, {})).toEqual({ ok: false, code: 'UNKNOWN_CHANNEL' });
    expect(applyMixValue(ch, { channel: 'music', level: 60 }, { declared: [] })).toEqual({ ok: false, code: 'CHANNEL_NOT_DECLARED' });
    expect(applyMixValue(ch, { channel: 'master', step: 1 }, { locks: ['master'] })).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(applyMixValue(ch, { channel: 'master', muted: true }, { locks: ['master'] }).code).toBe('MIX_LOCKED'); // locks refuse mute too
    expect(applyMixValue(ch, { channel: 'music' }, { declared: ['music'] })).toEqual({ ok: false, code: 'INVALID_VALUE' });
  });

  it('master is always declared', () => {
    expect(applyMixValue(ch, { channel: 'master', step: -1 }, { declared: [] })).toMatchObject({ ok: true, channel: 'master', next: { level: 75, muted: false } });
  });

  it('a step on a muted channel unmutes and moves', () => {
    expect(applyMixValue(ch, { channel: 'music', step: 1 }, { declared: ['music'] }))
      .toEqual({ ok: true, channel: 'music', next: { level: 55, muted: false }, previous: { level: 50, muted: true } });
  });

  it('toggleMute flips mute and keeps the level', () => {
    expect(applyMixValue(ch, { channel: 'music', toggleMute: true }, { declared: ['music'] }).next).toEqual({ level: 50, muted: false });
    expect(applyMixValue(ch, { channel: 'master', toggleMute: true }, {}).next).toEqual({ level: 80, muted: true });
  });

  it('mute-only keeps the level', () => {
    expect(applyMixValue(ch, { channel: 'master', muted: true }, {}).next).toEqual({ level: 80, muted: true });
  });

  it('absolute sets snap to the grid', () => {
    expect(applyMixValue(ch, { channel: 'master', level: 63 }, {}).next.level).toBe(65);
    expect(applyMixValue(ch, { channel: 'master', level: 63 }, { step: 10 }).next.level).toBe(60);
  });

  it('an explicit mute beside a level wins', () => {
    expect(applyMixValue(ch, { channel: 'music', level: 30, muted: true }, { declared: ['music'] }).next).toEqual({ level: 30, muted: true });
  });

  it('does not mutate its input', () => {
    const before = JSON.stringify(ch);
    applyMixValue(ch, { channel: 'master', level: 10 }, {});
    expect(JSON.stringify(ch)).toBe(before);
  });
});

describe('legacyVolumeToMix', () => {
  it('maps legacy volume to master, snapped', () => {
    expect(legacyVolumeToMix(42)).toEqual({ channel: 'master', level: 40 });
    expect(legacyVolumeToMix(100)).toEqual({ channel: 'master', level: 100 });
    expect(legacyVolumeToMix(0)).toEqual({ channel: 'master', level: 0 });
  });

  it('a legacy volume that is not a number is the master default, never silence', () => {
    for (const v of [NaN, undefined, null, 'loud', Infinity]) {
      expect(legacyVolumeToMix(v)).toEqual({ channel: 'master', level: 70 });
    }
  });
});

describe('pickMixValue', () => {
  it('keeps only the mix fields that are present', () => {
    expect(pickMixValue({ channel: 'music', step: 1, origin: 'remote', commandId: 'c1', revision: 3 })).toEqual({ channel: 'music', step: 1 });
    expect(pickMixValue({ channel: 'master', level: 0, muted: false })).toEqual({ channel: 'master', level: 0, muted: false });
  });
});

describe('MIX_REFUSAL_HTTP_STATUS', () => {
  it('maps each refusal to a status', () => {
    expect(MIX_REFUSAL_HTTP_STATUS).toMatchObject({ INVALID_VALUE: 400, DEVICE_NOT_FOUND: 404, MIX_LOCKED: 409, UNKNOWN_CHANNEL: 422, CHANNEL_NOT_DECLARED: 422 });
  });
});
