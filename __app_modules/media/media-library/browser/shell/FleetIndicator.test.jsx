import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const push = vi.fn();
let summary = { playing: 0, paused: 0 };
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ view: 'home', push }) }));
vi.mock("../fleet/useFleetSummary.js", () => ({ useFleetSummary: () => summary }));

import { FleetIndicator } from "./FleetIndicator.jsx";

beforeEach(() => {
  push.mockReset();
  summary = { playing: 0, paused: 0 };
});

describe('FleetIndicator', () => {
  it('names playing screens rather than a generic active total', () => {
    summary = { playing: 1, paused: 0 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.getByTestId('house-indicator')).toHaveAccessibleName('1 playing');
  });

  it('separates playing and paused screens in its copy', () => {
    summary = { playing: 0, paused: 1 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.getByTestId('house-indicator')).toHaveAccessibleName('1 paused');
    summary = { playing: 2, paused: 1 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.getAllByTestId('house-indicator')[1]).toHaveAccessibleName('2 playing, 1 paused');
  });

  it('is hidden when nothing is playing or paused', () => {
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.queryByTestId('house-indicator')).toBeNull();
  });

  const frame = (contact, stale) => ({
    status: { reachable: true }, lastContactAt: Date.now() - contact, stale,
    activities: [{ id: 'l', primary: true, schema: 'sample.lesson', version: 1, label: 'Fractions', payload: {} }],
  });
  const fresh = frame(0), aged = frame(60_000, true);
  const show = (next) => {
    summary = { playing: 0, paused: 0, old: 0, ...next };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    return screen.getByTestId('house-indicator');
  };
  const muted = button => [button.classList.contains('media-house-indicator--old'),
    button.querySelector('.media-house-old')?.textContent ?? null];

  it('says that a count is out of date, and mutes it', () => {
    const button = show({ live: [aged, aged], old: 2 });
    expect(button).toHaveAccessibleName('Out of date: 2 active devices');
    expect(button.querySelector('.media-sr-only')).toHaveTextContent('Out of date:');
    expect(muted(button)).toEqual([true, 'Out of date: 2 active devices']);
  });

  it('says how many of a mixed count are out of date, and mutes none of it', () => {
    const button = show({ live: [fresh, aged], old: 1 });
    expect(button).toHaveAccessibleName('2 active devices (1 out of date)');
    expect(button.querySelector('.media-sr-only')).toHaveTextContent('(1 out of date)');
    expect(muted(button)).toEqual([false, null]);
  });

  it('mutes only the old part beside something that plays', () => {
    const button = show({ playing: 1, live: [aged, aged], old: 2 });
    expect(button).toHaveAccessibleName('Out of date: 2 active devices · 1 playing');
    expect(muted(button)).toEqual([false, 'Out of date: 2 active devices']);
    expect(button.querySelector('.media-house-dot--playing')).not.toBeNull();
  });

  it('shows the words on a single old activity, without a running age', () => {
    const button = show({ live: [aged], old: 1 });
    expect(button).toHaveAccessibleName('Out of date · Fractions');
    expect(button.querySelector('.media-sr-only')).toBeNull();
    expect(muted(button)[0]).toBe(true);
  });

  it('marks nothing while every activity is fresh', () => {
    const button = show({ live: [fresh, fresh] });
    expect(button).toHaveAccessibleName('2 active devices');
    expect(muted(button)).toEqual([false, null]);
  });

  it('opens the canonical Fleet view in one activation', () => {
    summary = { playing: 1, paused: 0 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    fireEvent.click(screen.getByTestId('house-indicator'));
    expect(push).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith('fleet', {});
  });
});
