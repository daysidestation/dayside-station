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

  const show = (next) => {
    summary = { playing: 0, paused: 0, ...next };
    const view = render(<MantineProvider><FleetIndicator /></MantineProvider>);
    const button = screen.getByTestId('house-indicator');
    const seen = { words: button.textContent, old: button.classList.contains('media-house-indicator--old'), title: button.getAttribute('title') };
    view.unmount();
    return seen;
  };
  const frame = (contact, stale) => ({
    status: { reachable: true }, lastContactAt: Date.now() - contact, stale,
    activities: [{ id: 'l', primary: true, schema: 'school.lesson', version: 1, payload: {} }],
  });

  it('marks a count that includes old activity, in the same words', () => {
    expect(show({ live: [frame(0), frame(0)], old: false })).toEqual({ words: '2 active devices', old: false, title: null });
    expect(show({ live: [frame(0), frame(60_000, true)], old: true })).toEqual({ words: '2 active devices', old: true, title: 'Out of date' });
  });

  it('keeps the words of a single activity when it is old', () => {
    const fresh = show({ live: [frame(0)], old: false });
    expect(show({ live: [frame(60_000, true)], old: true })).toEqual({ words: fresh.words, old: true, title: 'Out of date' });
  });

  it('opens the canonical Fleet view in one activation', () => {
    summary = { playing: 1, paused: 0 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    fireEvent.click(screen.getByTestId('house-indicator'));
    expect(push).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith('fleet', {});
  });
});
