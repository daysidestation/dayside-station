import { describe, it, expect } from 'vitest';
import {
  DEFAULT_RANGE_DB, DEFAULT_STEP, TRIM_MIN_DB, TRIM_MAX_DB,
  gainFromLevel, dbFromGain, snapLevel, stepLevel, levelFromDb, levelFromGain, clampTrimDb, gainFromTrimDb,
} from './levels.mjs';

describe('level curve', () => {
  it('pins the constants', () => {
    expect([DEFAULT_RANGE_DB, DEFAULT_STEP, TRIM_MIN_DB, TRIM_MAX_DB]).toEqual([40, 5, -60, 20]);
  });

  it('maps level to gain on the 40 dB curve', () => {
    expect(gainFromLevel(100)).toBe(1);
    expect(gainFromLevel(0)).toBe(0);
    expect(gainFromLevel(80)).toBeCloseTo(0.398107, 6);
    expect(gainFromLevel(50)).toBeCloseTo(0.1, 6);
    expect(dbFromGain(gainFromLevel(5))).toBeCloseTo(-38, 6); // quietest step
    expect(gainFromLevel(50, 60)).toBeCloseTo(10 ** (-30 / 20), 6);
  });

  it('dbFromGain of silence is -Infinity', () => {
    expect(dbFromGain(0)).toBe(-Infinity);
  });

  it('converts dB and gain back to snapped levels', () => {
    expect(levelFromDb(-30)).toBe(25);                              // menu music
    expect(levelFromDb(20 * Math.log10(0.03))).toBe(25);            // -30.46 dB snaps to 25
    expect(levelFromDb(20 * Math.log10(0.6))).toBe(90);             // video default
    expect(levelFromDb(0)).toBe(100);
    expect(levelFromDb(6)).toBe(100);
    expect(levelFromDb(-Infinity)).toBe(0);
    expect(levelFromGain(0)).toBe(0);
    expect(levelFromGain(1)).toBe(100);
  });

  it('never imports an audible gain as silence (floors at one step)', () => {
    expect(levelFromGain(0.004)).toBe(5);
    expect(levelFromGain(0.01)).toBe(5);
    expect(levelFromDb(-200)).toBe(5);
    expect(levelFromGain(0.004, { step: 10 })).toBe(10);
  });

  it('snaps and steps on the grid', () => {
    expect(snapLevel(62)).toBe(60); expect(snapLevel(63)).toBe(65); expect(snapLevel(140)).toBe(100);
    expect(snapLevel(-3)).toBe(0);
    expect(stepLevel(95, 1)).toBe(100); expect(stepLevel(100, 1)).toBe(100);
    expect(stepLevel(0, -1)).toBe(0);   expect(stepLevel(62, 1)).toBe(65);
    expect(stepLevel(50, -1)).toBe(45);
  });

  it('clamps trims to [-60, +20] (+20 dB = 10x, the old largest Boost) and converts them to gain', () => {
    expect(clampTrimDb(-80)).toBe(-60); expect(clampTrimDb(20)).toBe(20); expect(clampTrimDb(26)).toBe(20);
    expect(clampTrimDb(-4.4)).toBe(-4.4);
    expect(gainFromTrimDb(0)).toBe(1);
    expect(gainFromTrimDb(-6)).toBeCloseTo(0.501187, 6);
    expect(gainFromTrimDb(-80)).toBeCloseTo(0.001, 6);
  });

  it('reproduces the migration table dB values', () => {
    for (const [g, db] of [[0.8, -1.9], [0.4, -8.0], [0.6, -4.4], [0.7, -3.1], [0.075, -22.5], [0.15, -16.5], [0.55, -5.2], [0.5, -6.0], [0.25, -12.0], [0.1, -20.0]]) {
      expect(Math.round(dbFromGain(g) * 10) / 10).toBe(db);
    }
  });
});

describe('curve kinds: logarithmic (db, the default) and linear', async () => {
  const { CURVE_KINDS, DEFAULT_CURVE_KIND, curveKindOf, curveOf, dbFromLevel, levelAtDb } = await import('./levels.mjs');

  it('db is the default; log and logarithmic name it; anything unknown falls back to it', () => {
    expect(CURVE_KINDS).toEqual(['db', 'linear']);
    expect(DEFAULT_CURVE_KIND).toBe('db');
    expect(['db', 'log', 'Logarithmic', 'linear', ' LINEAR ', 'cubic', undefined, 3].map(curveKindOf))
      .toEqual(['db', 'db', 'db', 'linear', 'linear', 'db', 'db', 'db']);
    expect(curveOf(60)).toEqual({ kind: 'db', rangeDb: 60 });
    expect(curveOf({ kind: 'linear' })).toEqual({ kind: 'linear', rangeDb: 40 });
    expect(curveOf(null)).toEqual({ kind: 'db', rangeDb: 40 });
  });

  it('a bare range and a db curve give the same gain as before', () => {
    expect(gainFromLevel(50)).toBeCloseTo(0.1, 9);
    expect(gainFromLevel(50, 40)).toBe(gainFromLevel(50, { kind: 'db', rangeDb: 40 }));
    expect(gainFromLevel(75, { kind: 'db', rangeDb: 60 })).toBeCloseTo(10 ** (-15 / 20), 9);
  });

  it('linear: gain is level/100, silent at 0 and full at 100', () => {
    const linear = { kind: 'linear', rangeDb: 40 };
    expect([0, 5, 50, 100].map((l) => gainFromLevel(l, linear))).toEqual([0, 0.05, 0.5, 1]);
    expect(dbFromLevel(50, linear)).toBeCloseTo(-6.02, 2);
    expect(dbFromLevel(0, linear)).toBe(-Infinity);
    expect(levelAtDb(-6.0206, linear)).toBeCloseTo(50, 2);
  });

  it('dbFromLevel and levelAtDb are inverses on both curves', () => {
    for (const curve of [{ kind: 'db', rangeDb: 40 }, { kind: 'linear', rangeDb: 40 }]) {
      for (const level of [5, 35, 70, 100]) expect(levelAtDb(dbFromLevel(level, curve), curve)).toBeCloseTo(level, 6);
    }
  });
});
