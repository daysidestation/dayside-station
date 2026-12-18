import { describe, expect, it } from 'vitest';
import { parseMashConfig } from './mashConfig.mjs';

const base = { enabled: true, on: [{ do: 'log' }, { do: 'mute', seconds: 15, after: 2 }, { do: 'friction', after: 3 }] };

describe('parseMashConfig', () => {
  it('is off when missing, malformed or not enabled', () => {
    expect(parseMashConfig(undefined)).toBeNull();
    expect(parseMashConfig('yes')).toBeNull();
    expect(parseMashConfig({ on: [] })).toBeNull();
    expect(parseMashConfig({ enabled: false })).toBeNull();
  });

  it('fills defaults and keeps the ordered actions', () => {
    const c = parseMashConfig(base);
    expect(c.detect.cluster).toEqual({ keys: 8, withinMs: 150 });
    expect(c.detect.rate).toEqual({ notesPerSecond: 20, windowMs: 3000 });
    expect(c.on.map((a) => [a.do, a.after])).toEqual([['log', 1], ['mute', 2], ['friction', 3]]);
  });

  it('raises numbers below the floors and reports them', () => {
    const c = parseMashConfig({ enabled: true, detect: { cluster: { keys: 2 }, rate: { notesPerSecond: 1 } } });
    expect(c.detect.cluster.keys).toBe(3);
    expect(c.detect.rate.notesPerSecond).toBe(5);
    expect(c.issues.length).toBe(2);
  });

  it('replaces non-numbers with defaults and caps mute length', () => {
    const c = parseMashConfig({ enabled: true, detect: { rearmMs: 'soon' }, on: [{ do: 'mute', seconds: 9999 }] });
    expect(c.detect.rearmMs).toBe(20000);
    expect(c.on[0].seconds).toBe(120);
  });

  it('keeps unknown actions (the runner skips them) but drops entries with no "do"', () => {
    const c = parseMashConfig({ enabled: true, on: [{ do: 'confetti' }, { message: 'x' }] });
    expect(c.on.map((a) => a.do)).toEqual(['confetti']);
  });

  it('defaults to log-only when on is absent', () => {
    expect(parseMashConfig({ enabled: true }).on).toEqual([{ do: 'log', after: 1 }]);
  });

  it('applies per-learner overrides and per-learner off', () => {
    const raw = { ...base, learners: { a: { enabled: false }, b: { detect: { cluster: { keys: 10 } }, on: [{ do: 'toast' }] } } };
    expect(parseMashConfig(raw, { learnerId: 'a' })).toBeNull();
    const b = parseMashConfig(raw, { learnerId: 'b' });
    expect(b.detect.cluster).toEqual({ keys: 10, withinMs: 150 });
    expect(b.on.map((x) => x.do)).toEqual(['toast']);
    expect(parseMashConfig(raw, { learnerId: 'c' }).on).toHaveLength(3);
  });
});
