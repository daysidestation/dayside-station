import { describe, expect, it } from 'vitest';
import { sameRecord } from './sameRecord.mjs';

describe('sameRecord (pure deep equality for stored word records)', () => {
  it('matches equal primitives and treats NaN as itself', () => {
    expect(sameRecord(1, 1)).toBe(true);
    expect(sameRecord('a', 'a')).toBe(true);
    expect(sameRecord(null, null)).toBe(true);
    expect(sameRecord(NaN, NaN)).toBe(true);
    expect(sameRecord(1, '1')).toBe(false);
    expect(sameRecord(null, undefined)).toBe(false);
    expect(sameRecord(0, -0)).toBe(false);
  });

  it('compares nested objects and arrays by value, key order ignored', () => {
    const before = { pile: 'learning', history: [{ at: 1, ok: true }], tasks: { type: 2, say: 0 } };
    expect(sameRecord(before, { tasks: { say: 0, type: 2 }, history: [{ ok: true, at: 1 }], pile: 'learning' })).toBe(true);
    expect(sameRecord(before, { ...before, history: [{ at: 1, ok: false }] })).toBe(false);
    expect(sameRecord(before, { ...before, extra: undefined })).toBe(false);
    expect(sameRecord([1, 2], [1, 2, 3])).toBe(false);
    expect(sameRecord([1], { 0: 1, length: 1 })).toBe(false);
  });

  it('a new word (no record before) differs from its first record', () => {
    expect(sameRecord(null, { pile: 'new' })).toBe(false);
    expect(sameRecord({ pile: 'new' }, null)).toBe(false);
  });

  it('compares dates by time', () => {
    expect(sameRecord(new Date(5), new Date(5))).toBe(true);
    expect(sameRecord(new Date(5), new Date(6))).toBe(false);
    expect(sameRecord(new Date(5), { })).toBe(false);
  });
});
