import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDuckManager } from './ducks.js';

describe('createDuckManager', () => {
  let ducks;
  beforeEach(() => {
    vi.useFakeTimers();
    ducks = createDuckManager({ now: () => Date.now() });
  });
  afterEach(() => vi.useRealTimers());

  it('deepest active factor wins and a channel restores when its last duck ends', () => {
    const a = ducks.start({ factor: 0.3, channels: ['video'], durationMs: 10000 });
    const b = ducks.start({ factor: 0.2, channels: ['video'], durationMs: 10000 });
    expect(ducks.factorFor('video')).toBe(0.2);
    ducks.end(b);
    expect(ducks.factorFor('video')).toBe(0.3);
    ducks.end(a);
    expect(ducks.factorFor('video')).toBe(1);
  });

  it('defaults to every duckable channel and never ducks effects or master', () => {
    ducks.start({ factor: 0.3, durationMs: 1000 });
    for (const c of ['video', 'music', 'background', 'games', 'instrument', 'voice']) expect(ducks.factorFor(c)).toBe(0.3);
    expect(ducks.factorFor('effects')).toBe(1);
    expect(ducks.factorFor('master')).toBe(1);
    ducks.start({ factor: 0.1, channels: ['effects', 'master'], durationMs: 1000 });
    expect(ducks.factorFor('effects')).toBe(1);
    expect(ducks.factorFor('master')).toBe(1);
  });

  it('a lost end lifts at duration + 2 s (Review Focus 2)', () => {
    ducks.start({ factor: 0.3, channels: ['video'], durationMs: 3000 });
    vi.advanceTimersByTime(4999);
    expect(ducks.factorFor('video')).toBe(0.3);
    vi.advanceTimersByTime(1);
    expect(ducks.factorFor('video')).toBe(1);
  });

  it('a duck with no duration lifts at 60 s, not before', () => {
    ducks.start({ factor: 0.3, channels: ['video'] });
    vi.advanceTimersByTime(59999);
    expect(ducks.factorFor('video')).toBe(0.3);
    vi.advanceTimersByTime(1);
    expect(ducks.factorFor('video')).toBe(1);
  });

  it('a long duration is capped at 60 s', () => {
    ducks.start({ factor: 0.3, channels: ['video'], durationMs: 600000 });
    vi.advanceTimersByTime(60000);
    expect(ducks.factorFor('video')).toBe(1);
  });

  it('retime re-arms the TTL from now', () => {
    const id = ducks.start({ factor: 0.3, channels: ['video'] });
    vi.advanceTimersByTime(1000);
    ducks.retime(id, 3000);
    vi.advanceTimersByTime(4999);
    expect(ducks.factorFor('video')).toBe(0.3);
    vi.advanceTimersByTime(1);
    expect(ducks.factorFor('video')).toBe(1);
  });

  it('notifies subscribers on start and end, and end is idempotent', () => {
    const fn = vi.fn();
    ducks.subscribe(fn);
    const id = ducks.start({ factor: 0.5, channels: ['music'], durationMs: 100 });
    ducks.end(id);
    ducks.end(id);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('an invalid factor does not duck', () => {
    ducks.start({ factor: Number.NaN, channels: ['video'], durationMs: 100 });
    ducks.start({ factor: 0, channels: ['video'], durationMs: 100 });
    expect(ducks.factorFor('video')).toBe(1);
  });
});
