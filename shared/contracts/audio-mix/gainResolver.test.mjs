import { describe, it, expect } from 'vitest';
import { channelGain, resolveGain } from './gainResolver.mjs';

const mix = {
  curve: { rangeDb: 40 },
  channels: {
    master: { level: 80, muted: false },
    video: { level: 50, muted: false },
    music: { level: 60, muted: true },
  },
};
const video = { kind: 'channel', channel: 'video', trimDb: 0, duck: null };

describe('channelGain', () => {
  it('is the curve gain of the channel, 0 when muted or at level 0', () => {
    expect(channelGain(mix, 'master')).toBeCloseTo(0.398107, 6);
    expect(channelGain(mix, 'video')).toBeCloseTo(0.1, 6);
    expect(channelGain(mix, 'music')).toBe(0);
    expect(channelGain({ ...mix, channels: { video: { level: 0, muted: false } } }, 'video')).toBe(0);
  });
});

describe('resolveGain', () => {
  it('on-channel: master × channel × trim × duck × fade', () => {
    expect(resolveGain({ mix, asset: { kind: 'channel', channel: 'video', trimDb: -6, duck: null }, duck: 0.3 })).toBeCloseTo(0.0059858, 6);
    expect(resolveGain({ mix, asset: video, fade: 0.5 })).toBeCloseTo(0.398107 * 0.1 * 0.5, 6);
  });

  it('muted channel is 0; muted master is 0 for every on-channel source', () => {
    expect(resolveGain({ mix, asset: { ...video, channel: 'music' } })).toBe(0);
    const mutedMaster = { ...mix, channels: { ...mix.channels, master: { level: 80, muted: true } } };
    expect(resolveGain({ mix: mutedMaster, asset: video })).toBe(0);
    expect(resolveGain({ mix: mutedMaster, asset: { ...video, channel: 'master' } })).toBe(0);
  });

  it('safety ignores master, channel, mute, duck and fade', () => {
    const muted = { ...mix, channels: { ...mix.channels, master: { level: 0, muted: true } } };
    expect(resolveGain({ mix: muted, asset: { kind: 'safety', level: 90, duck: 0.15 }, duck: 0.1, fade: 0 })).toBeCloseTo(0.630957, 6);
  });

  it('positive trim may exceed 1 (caller clamps per sink)', () => {
    const loud = { curve: { rangeDb: 40 }, channels: { master: { level: 100, muted: false }, video: { level: 100, muted: false } } };
    expect(resolveGain({ mix: loud, asset: { ...video, trimDb: 6 } })).toBeCloseTo(1.995262, 5);
  });

  it('uses the mix range', () => {
    const wide = { curve: { rangeDb: 60 }, channels: { master: { level: 50, muted: false }, video: { level: 100, muted: false } } };
    expect(resolveGain({ mix: wide, asset: video })).toBeCloseTo(10 ** (-30 / 20), 6);
  });

  it('a linear screen plays a dial at level/100', () => {
    const linear = { curve: { kind: 'linear', rangeDb: 40 }, channels: { master: { level: 100, muted: false }, video: { level: 50, muted: false } } };
    expect(resolveGain({ mix: linear, asset: { kind: 'channel', channel: 'video', trimDb: 0 } })).toBeCloseTo(0.5, 9);
    expect(resolveGain({ mix: linear, asset: { kind: 'safety', level: 80 } })).toBeCloseTo(0.8, 9);
  });
});
