import { describe, it, expect } from 'vitest';
import { summarizeSignal } from './memoSignal.js';

describe('memo signal', () => {
  it('silence', () => expect(summarizeSignal(20, 0, 0, true)).toBe('quiet'));
  it('suspended or sparse', () => {
    expect(summarizeSignal(20, 0, 0, false)).toBe('unknown');
    expect(summarizeSignal(9, 0, 0, true)).toBe('unknown');
  });
  it('speech', () => expect(summarizeSignal(20, 0.05, 3, true)).toBe('present'));
});
