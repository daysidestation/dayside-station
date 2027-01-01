import { describe, it, expect } from 'vitest';
import { epochToAxisMs, computeGapLabels, computeVideoMarkers, computeChallengeMarkers, snapChallengeEndsToZoneTicks, computeRaceBands } from './timelineOverlay.js';
import { wholeSentences } from './FittedDescription.jsx';

// Two recordings, 200 s and 800 s, with 400 s between them that nothing recorded.
const T0 = 1_700_000_000_000;
const segments = [
  { sourceStartMs: T0, offsetMs: 0, durationMs: 200_000 },
  { sourceStartMs: T0 + 600_000, offsetMs: 200_000, durationMs: 800_000 },
];
// 1 px per second
const opts = { intervalMs: 5000, effectiveTicks: 201, plotWidth: 1000, marginLeft: 0, sessionStartMs: T0, segments };

describe('marks in a joined workout', () => {
  it('leaves the gap out of a clock time', () => {
    expect(epochToAxisMs(T0 + 50_000, opts)).toBe(50_000);
    expect(epochToAxisMs(T0 + 700_000, opts)).toBe(300_000);
  });
  it('puts a time inside the gap on the join', () => {
    expect(epochToAxisMs(T0 + 400_000, opts)).toBe(200_000);
  });
  it('measures from the session start when there are no parts, or parts without a clock', () => {
    expect(epochToAxisMs(T0 + 700_000, { ...opts, segments: undefined })).toBe(700_000);
    expect(epochToAxisMs(T0 + 700_000, { ...opts, segments: [{ offsetMs: 0 }] })).toBe(700_000);
  });
  it('places videos, challenges and games after the gap where they happened', () => {
    const media = (contentId, start) => ({ type: 'media', data: { contentId, start } });
    expect(computeVideoMarkers([media('a', T0), media('b', T0 + 700_000)], opts)[0].x).toBeCloseTo(300);
    const [c] = computeChallengeMarkers([{ type: 'challenge', data: { start: T0 + 700_000, end: T0 + 760_000, result: 'success' } }], opts);
    expect([c.x, c.xEnd]).toEqual([300, 360]);
    const [b] = computeRaceBands([{ items: [{ startMs: T0 + 700_000, endMs: T0 + 760_000 }] }], opts);
    expect([b.x, b.width]).toEqual([300, 60]);
  });
  it('looks for the zone change at the joined tick', () => {
    const marker = { x: 300, xEnd: 360, width: 60, type: 'zone', zoneId: 'warm', endMs: T0 + 760_000, metUsers: ['rider_a'] };
    const zones = Array(201).fill('cool'); zones[73] = 'warm'; // 365 s on the joined axis
    expect(snapChallengeEndsToZoneTicks([marker], { rider_a: zones }, opts)[0].xEnd).toBeCloseTo(365);
  });
});

describe('computeGapLabels', () => {
  it('names a gap of a minute or more, and skips a quick restart', () => {
    expect(computeGapLabels([{ x: 200, gapMs: 424_000 }, { x: 500, gapMs: 20_000 }], { min: 30, max: 900 }))
      .toEqual([{ x: 200, label: '7m gap' }]);
  });
  it('keeps labels apart and inside the plot', () => {
    const xs = computeGapLabels([{ x: 5, gapMs: 60_000 }, { x: 20, gapMs: 60_000 }], { min: 30, max: 900 }).map((l) => l.x);
    expect(xs[0]).toBe(30);
    expect(xs[1] - xs[0]).toBeGreaterThanOrEqual(60);
  });
});

describe('wholeSentences', () => {
  it('lists the text cut after each sentence, longest first', () => {
    expect(wholeSentences('One here. Two there! Three?')).toEqual(['One here. Two there! Three?', 'One here. Two there!', 'One here.']);
  });
  it('does not split on a decimal or an initial, and keeps text with no ending', () => {
    expect(wholeSentences('Ride 3.5 miles with J. Doe')).toEqual(['Ride 3.5 miles with J. Doe']);
  });
});
