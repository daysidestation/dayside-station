import { describe, it, expect } from 'vitest';
import { proposeScreenMix } from './screens.mjs';

const screen = (volume, device = 'screen-a') => ({
  websocket: { guardrails: { device } },
  ...(volume === undefined ? {} : { volume }),
});

const rest = { video: 100, music: 100, background: 100, effects: 100, games: 100, instrument: 100, voice: 100 };

describe('proposeScreenMix', () => {
  it('a 40 dB dial at 0.5 proposes master 50 (−20 dB)', () => {
    const p = proposeScreenMix(screen({ defaultMaster: 0.5, rangeDb: 40 }));
    expect(p.deviceId).toBe('screen-a');
    expect(p.mix).toEqual({ defaults: { master: 50, ...rest }, locks: [] });
  });

  it('a squared curve at 0.5 is gain 0.25, master 70', () => {
    expect(proposeScreenMix(screen({ defaultMaster: 0.5, curveExponent: 2 })).mix.defaults.master).toBe(70);
  });

  it('a knee curve uses its own shape', () => {
    const p = proposeScreenMix(screen({ defaultMaster: 0.5, curve: [{ in: 0, out: 0 }, { in: 0.5, out: 0.1 }, { in: 1, out: 1 }] }));
    expect(p.mix.defaults.master).toBe(50);
  });

  it('fixed locks master at 100', () => {
    const p = proposeScreenMix(screen({ fixed: true, defaultMaster: 1 }));
    expect(p.mix).toEqual({ defaults: { master: 100, ...rest }, locks: ['master'] });
  });

  it('no volume block is today\'s default (0.5, linear)', () => {
    const p = proposeScreenMix(screen(undefined));
    expect(p.mix.defaults.master).toBe(85);
    expect(p.notes.join(' ')).toMatch(/no `volume:`/);
  });

  it('retired settings are named in the notes', () => {
    const p = proposeScreenMix(screen({ defaultMaster: 0.5, stepSize: 0.1, rangeDb: 40 }));
    expect(p.notes.join(' ')).toMatch(/stepSize/);
    expect(p.notes.join(' ')).toMatch(/rangeDb/);
  });

  it('a screen with no device id proposes nothing to apply', () => {
    const p = proposeScreenMix({ volume: { defaultMaster: 0.5 } });
    expect(p.deviceId).toBe(null);
    expect(p.notes.join(' ')).toMatch(/no device id/);
  });
});
