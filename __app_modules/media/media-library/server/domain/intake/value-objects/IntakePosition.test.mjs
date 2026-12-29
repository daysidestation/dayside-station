import { describe, it, expect } from 'vitest';
import { IntakePosition } from './IntakePosition.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

describe('IntakePosition', () => {
  it('exposes ms and sampledAt', () => {
    const p = new IntakePosition({ ms: 1500, sampledAt: 1000 });
    expect(p.ms).toBe(1500);
    expect(p.sampledAt).toBe(1000);
  });

  it.each([
    [{ ms: -1, sampledAt: 0 }, 'ms'],
    [{ ms: NaN, sampledAt: 0 }, 'ms'],
    [{ ms: '1', sampledAt: 0 }, 'ms'],
    [{ ms: 0, sampledAt: -5 }, 'sampledAt'],
    [{ ms: 0, sampledAt: Infinity }, 'sampledAt'],
    [{ ms: 0 }, 'sampledAt'],
  ])('rejects %p', (args, field) => {
    try {
      new IntakePosition(args);
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect(e.code).toBe('INVALID_INTAKE_POSITION');
      expect(e.field).toBe(field);
    }
  });

  const p = new IntakePosition({ ms: 5000, sampledAt: 100000 });

  it('adds elapsed time while playing', () => {
    expect(p.projectedMs({ now: 110000, playing: true })).toBe(15000);
  });

  it('adds nothing while paused', () => {
    expect(p.projectedMs({ now: 110000, playing: false })).toBe(5000);
  });

  it('clamps at the duration', () => {
    expect(p.projectedMs({ now: 110000, playing: true, durationMs: 12000 })).toBe(12000);
  });

  it('adds nothing when now is before sampledAt', () => {
    expect(p.projectedMs({ now: 90000, playing: true })).toBe(5000);
  });

  it('compares by value', () => {
    expect(p.equals(new IntakePosition({ ms: 5000, sampledAt: 100000 }))).toBe(true);
    expect(p.equals(new IntakePosition({ ms: 5001, sampledAt: 100000 }))).toBe(false);
    expect(p.equals(new IntakePosition({ ms: 5000, sampledAt: 100001 }))).toBe(false);
    expect(p.equals(null)).toBe(false);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(p)).toBe(true);
  });
});
