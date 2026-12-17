import { describe, it, expect } from 'vitest';
import { volumeCurve, decibelGain, legacyShapedGain, legacyMasterLevel } from './legacyCurves.mjs';

describe('legacy screen curves (copies kept for migration)', () => {
  it('decibelGain is the 40 dB dial', () => {
    expect(decibelGain(1, 40)).toBe(1);
    expect(decibelGain(0, 40)).toBe(0);
    expect(decibelGain(0.5, 40)).toBeCloseTo(0.1, 9);
    expect(decibelGain(0.5, null)).toBe(0.5);
  });

  it('volumeCurve interpolates control points and clamps the ends', () => {
    const knee = [{ in: 0, out: 0 }, { in: 0.5, out: 0.1 }, { in: 1, out: 1 }];
    expect(volumeCurve(0.5, knee)).toBeCloseTo(0.1, 9);
    expect(volumeCurve(0.75, knee)).toBeCloseTo(0.55, 9);
    expect(volumeCurve(0.3, null)).toBe(0.3);
  });

  it('legacyShapedGain: rangeDb wins, then curve, then the exponent', () => {
    expect(legacyShapedGain(0.5, { rangeDb: 40, curve: [{ in: 0, out: 1 }], curveExponent: 3 })).toBeCloseTo(0.1, 9);
    expect(legacyShapedGain(0.5, { curve: [{ in: 0, out: 0 }, { in: 0.5, out: 0.2 }, { in: 1, out: 1 }], curveExponent: 3 })).toBeCloseTo(0.2, 9);
    expect(legacyShapedGain(0.5, { curveExponent: 2 })).toBeCloseTo(0.25, 9);
    expect(legacyShapedGain(0.5, {})).toBeCloseTo(0.5, 9);
  });
});

describe('legacyMasterLevel', () => {
  it('a stored master on a 40 dB dial keeps its loudness', () => {
    expect(legacyMasterLevel({ master: 0.5, muted: false }, { rangeDb: 40 })).toEqual({ level: 50, muted: false });
  });

  it('a master quieter than the range imports as the quietest step, never silent (Review Focus 5)', () => {
    expect(legacyMasterLevel({ master: 0.01, muted: false }, { rangeDb: 40 })).toEqual({ level: 5, muted: false });
  });

  it('muted carries through', () => {
    expect(legacyMasterLevel({ master: 0.5, muted: true }, { rangeDb: 40 })).toEqual({ level: 50, muted: true });
  });

  it('the output ceiling scales the imported loudness', () => {
    expect(legacyMasterLevel({ master: 1, muted: false }, { outputCeiling: 0.1 })).toEqual({ level: 50, muted: false });
  });

  it('a stored 0 stays 0 (the person turned it off)', () => {
    expect(legacyMasterLevel({ master: 0 }, { rangeDb: 40 })).toEqual({ level: 0, muted: false });
  });

  it('a fixed screen is master 100', () => {
    expect(legacyMasterLevel({ master: 0.2 }, { fixed: true })).toEqual({ level: 100, muted: false });
  });

  it('garbage in is the legacy default 0.5', () => {
    expect(legacyMasterLevel(null, { rangeDb: 40 })).toEqual({ level: 50, muted: false });
  });
});
