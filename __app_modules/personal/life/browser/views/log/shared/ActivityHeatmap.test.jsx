import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ActivityHeatmap } from "./ActivityHeatmap.jsx";
import { getHeatColor, getHeatOpacity } from './heatColor.js';

describe('ActivityHeatmap', () => {
  it('separates empty days from four levels of activity with theme colors', () => {
    expect(getHeatColor(0)).toBe('var(--ds-border)');
    expect(getHeatOpacity(0, 0)).toBe(1);
    expect(getHeatColor(10)).toBe('var(--ds-chart-success)');
    expect([1, 2, 3, 4].map(count => getHeatOpacity(count, 4))).toEqual([0.25, 0.5, 0.75, 1]);
  });
  it('renders a native <title> per in-range cell (no Tooltip portal storm)', () => {
    const days = { '2026-07-13': { sources: { a: 1 } }, '2026-07-14': { sources: {} } };
    const { container } = render(
      <MantineProvider><ActivityHeatmap days={days} /></MantineProvider>
    );
    expect(container.querySelectorAll('svg title').length).toBeGreaterThan(0);
  });
});
