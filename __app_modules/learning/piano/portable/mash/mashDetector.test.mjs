import { describe, expect, it } from 'vitest';
import { createMashDetector } from './mashDetector.mjs';

const feed = (d, notes) => notes.map(([midi, at]) => d.noteOn({ midi, velocity: 80, at })).filter(Boolean);

describe('mashDetector', () => {
  it('fires a cluster when enough distinct keys land inside the window', () => {
    const d = createMashDetector();
    const out = feed(d, [[36, 0], [37, 20], [38, 40], [39, 60], [40, 80], [41, 100], [42, 110], [43, 120]]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'cluster', keys: 8, burst: 1, at: 120 });
  });

  it('stays quiet for a 4-key chord and for a slow run', () => {
    const d = createMashDetector();
    expect(feed(d, [[60, 0], [64, 5], [67, 10], [72, 15], [76, 20], [79, 25], [83, 30]])).toEqual([]);
    const slow = [];
    for (let i = 0; i < 12; i++) slow.push([40 + i, 1000 + i * 400]);
    expect(feed(d, slow)).toEqual([]);
  });

  it('does not count the same key repeated as a cluster', () => {
    const d = createMashDetector();
    expect(feed(d, [[60, 0], [60, 20], [60, 40], [60, 60], [60, 80], [60, 100], [60, 120]])).toEqual([]);
  });

  it('fires the rate rule on sustained fast presses with few distinct keys', () => {
    const d = createMashDetector();
    const notes = [];
    for (let i = 0; i < 80; i++) notes.push([60 + (i % 3), i * 50]); // 20/s, 3 keys
    const out = feed(d, notes);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('rate');
    expect(out[0].rate).toBeGreaterThanOrEqual(20);
  });

  it('does not fire the rate rule on brisk but normal playing', () => {
    const d = createMashDetector();
    const notes = [];
    for (let i = 0; i < 120; i++) notes.push([50 + (i % 12), i * 70]); // 14/s, brisk
    notes.push(...[60, 64, 67, 71, 74, 76, 79].map((n, i) => [n, 9000 + i * 20])); // a 7-key sweep
    expect(feed(d, notes)).toEqual([]);
  });

  it('fires once per episode, then re-arms after rearmMs', () => {
    const d = createMashDetector({ rearmMs: 5000 });
    const burst = (t) => [36, 37, 38, 39, 40, 41, 42, 43].map((n, i) => [n, t + i * 10]);
    expect(feed(d, burst(0))).toHaveLength(1);
    expect(feed(d, burst(2000))).toHaveLength(0);
    const again = feed(d, burst(6000));
    expect(again).toHaveLength(1);
    expect(again[0].burst).toBe(2);
  });

  it('counts bursts only inside the escalation window', () => {
    const d = createMashDetector({ rearmMs: 1000, escalation: { windowMinutes: 1 } });
    const burst = (t) => [36, 37, 38, 39, 40, 41, 42, 43].map((n, i) => [n, t + i * 10]);
    expect(feed(d, burst(0))[0].burst).toBe(1);
    expect(feed(d, burst(30000))[0].burst).toBe(2);
    expect(feed(d, burst(200000))[0].burst).toBe(1);
  });

  it('honours custom thresholds and treats velocity 0 as a release', () => {
    const d = createMashDetector({ cluster: { keys: 3, withinMs: 100 } });
    expect(d.noteOn({ midi: 60, velocity: 0, at: 0 })).toBeNull();
    expect(feed(d, [[60, 10], [61, 20], [62, 30]])).toHaveLength(1);
  });
});
