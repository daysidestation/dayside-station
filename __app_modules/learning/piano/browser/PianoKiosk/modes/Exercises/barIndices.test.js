import { describe, expect, it } from 'vitest';
import { barIndicesOf, fileBar, layoutInPlanBars, planBar } from './barIndices.js';
import { passageRange } from './passageRange.js';

// Bars 3 and 4 of the file are rests, so the engraver lists bars 1, 2, 5, 6.
const measures = [{ index: 0 }, { index: 1 }, { index: 4 }, { index: 5 }];

describe('plan bars and file bars', () => {
  it('counts alike, and says so with null, when every bar has a note', () => {
    expect(barIndicesOf([{ index: 0 }, { index: 1 }])).toBeNull();
    expect(barIndicesOf([])).toBeNull();
    expect([fileBar(null, 3), planBar(null, 3)]).toEqual([3, 3]);
    const layout = { measures: [{ index: 0 }], steps: [{ measure: 0 }] };
    expect(layoutInPlanBars(layout)).toBe(layout);
  });

  it('reads one count from the other past bars of rest', () => {
    const bars = barIndicesOf(measures);
    expect(bars).toEqual([0, 1, 4, 5]);
    expect(fileBar(bars, 2)).toBe(4);
    expect(planBar(bars, 4)).toBe(2);
    expect(passageRange({ rangeIndices: { start: 2, end: 3 }, barIndices: bars })).toEqual({ start: 4, end: 5 });
    expect(passageRange({ measures: [5, 6], barIndices: bars })).toEqual({ start: 4, end: 5 });
    expect(layoutInPlanBars({ measures, steps: [{ measure: 1 }, { measure: 4 }], ties: [{ measure: 5 }] }))
      .toMatchObject({ steps: [{ measure: 1 }, { measure: 2 }], ties: [{ measure: 3 }] });
  });
});
