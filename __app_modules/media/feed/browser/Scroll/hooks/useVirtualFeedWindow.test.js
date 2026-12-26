import { describe, expect, test } from 'vitest';
import { calculateVirtualRange, selectMasonryWindow } from "./useVirtualFeedWindow.js";

const items = Array.from({ length: 500 }, (_, index) => ({ id: `item-${index}` }));

describe('calculateVirtualRange', () => {
  test('bounds mounted rows at the start of a long feed', () => {
    const range = calculateVirtualRange(items, () => 72, { viewportHeight: 900, maxMounted: 60, gap: 0 });
    expect(range.end - range.start).toBeLessThanOrEqual(60);
    expect(range.start).toBe(0);
    expect(range.paddingBottom).toBeGreaterThan(0);
  });

  test('preserves spacer height while windowing the middle of a long feed', () => {
    const range = calculateVirtualRange(items, () => 72, { viewportTop: 18_000, viewportHeight: 900, maxMounted: 60, gap: 0 });
    expect(range.end - range.start).toBeLessThanOrEqual(60);
    expect(range.start).toBeGreaterThan(0);
    expect(range.paddingTop).toBeGreaterThan(0);
    expect(range.paddingBottom).toBeGreaterThan(0);
  });
});

describe('selectMasonryWindow', () => {
  // Four columns of short cards, 107px apart: the window holds more than 60.
  const metricsFor = measured => id => {
    const index = Number(id.split('-')[1]);
    return index < measured ? { top: Math.floor(index / 4) * 107, height: 91 } : undefined;
  };

  test('keeps measuring when measured cards alone would fill the window', () => {
    const mounted = selectMasonryWindow(items.slice(0, 180), metricsFor(80), { viewportTop: 0, viewportHeight: 850 });
    expect(mounted).toHaveLength(60);
    expect(mounted.filter(item => Number(item.id.split('-')[1]) >= 80)).toHaveLength(12);
  });

  test('mounts the whole viewport before the overscan above it', () => {
    const mounted = selectMasonryWindow(items.slice(0, 180), metricsFor(180), { viewportTop: 2000, viewportHeight: 850 });
    const ids = new Set(mounted.map(item => item.id));
    expect(mounted.length).toBeLessThanOrEqual(60);
    for (let index = 0; index < 180; index += 1) {
      const top = Math.floor(index / 4) * 107;
      if (top + 91 >= 2000 && top <= 2850) expect(ids.has(`item-${index}`)).toBe(true);
    }
    expect(mounted.map(item => item.id)).toEqual([...mounted].sort((a, b) => a.id.split('-')[1] - b.id.split('-')[1]).map(item => item.id));
  });
});
