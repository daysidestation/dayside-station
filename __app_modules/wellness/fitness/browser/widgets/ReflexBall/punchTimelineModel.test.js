import { describe, expect, it } from 'vitest';
import { dotSize, liveSpan, timelineView } from './punchTimelineModel.js';

const mark = (at, streak, force = 500, unseen = 0) => ({ at: 1_000_000 + at, streak, force, unseen });

describe('punch timeline', () => {
  it('the live line holds its length, then steps up', () => {
    expect([0, 30_000, 30_001, 111_000, 600_000, 600_001].map(liveSpan)).toEqual([30_000, 30_000, 60_000, 120_000, 600_000, 900_000]);
  });

  it('a harder punch is a bigger dot, within bounds; dots shrink on a long line', () => {
    expect(dotSize(700, 30_000)).toBeGreaterThan(dotSize(300, 30_000));
    expect(dotSize(5000, 30_000)).toBe(dotSize(1000, 30_000));
    expect(dotSize(0, 30_000)).toBe(dotSize(200, 30_000));
    expect(dotSize(700, 120_000)).toBeCloseTo(dotSize(700, 30_000) / 2, 1);
  });

  it('dots sit at their time, neighboring streaks differ in color, and a miss sits inside its gap', () => {
    const view = timelineView([mark(0, 1), mark(1000, 1), mark(5000, 2), mark(6000, 2), mark(7000, 2)], 10_000);
    expect(view.dots.map((d) => [d.left, d.tone])).toEqual([[0, 0], [10, 0], [50, 1], [60, 1], [70, 1]]);
    expect(view.misses.map((m) => m.left)).toEqual([30]);
    expect(view.best).toEqual({ left: 50, right: 70, count: 3, tone: 1 });
  });

  it('hits the radio lost are outlined dots spread over the gap: in the streak, or in neither across a break', () => {
    const inside = timelineView([mark(0, 1), mark(3000, 1, 500, 2)], 10_000);
    expect(inside.dots.map((d) => [d.left, d.tone, d.lost])).toEqual([[0, 0, false], [10, 0, true], [20, 0, true], [30, 0, false]]);
    expect(inside.best.count).toBe(4);
    const across = timelineView([mark(0, 1), mark(4000, 2, 500, 1)], 10_000);
    expect(across.dots.map((d) => [d.left, d.tone])).toEqual([[0, 0], [20, null], [40, 1]]);
    expect(across.misses.map((m) => m.left)).toEqual([10]);
    expect(across.best).toBeNull(); // no streak of two yet
  });

  it('nothing yet draws nothing', () => {
    expect(timelineView([], 30_000)).toEqual({ dots: [], misses: [], best: null });
    expect(timelineView(undefined, 30_000).dots).toEqual([]);
  });
});
