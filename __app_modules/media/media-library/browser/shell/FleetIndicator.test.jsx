import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const push = vi.fn();
let summary = { playing: 0, paused: 0 };
const long = () => screen.getByTestId('house-indicator').querySelector('.media-house-long');
const short = (button = screen.getByTestId('house-indicator')) => button.querySelector('.media-house-short');
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ view: 'home', push }) }));
vi.mock("../fleet/useFleetSummary.js", () => ({ useFleetSummary: () => summary }));

import { FleetIndicator } from "./FleetIndicator.jsx";
import { houseMark } from "./PrimaryNav.jsx";

beforeEach(() => {
  push.mockReset();
  summary = { playing: 0, paused: 0 };
});

describe('FleetIndicator', () => {
  it('names playing screens rather than a generic active total', () => {
    summary = { playing: 1, paused: 0, onNow: 1 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.getByTestId('house-indicator')).toHaveAccessibleName('1 playing');
  });

  it('separates playing and paused screens in its copy', () => {
    summary = { playing: 0, paused: 1, onNow: 1 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    expect(screen.getByTestId('house-indicator')).toHaveAccessibleName('1 paused');
    summary = { playing: 2, paused: 1, onNow: 3 };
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
    const button = show({ live: [aged, aged], old: 2, onBefore: 2 });
    expect(button).toHaveAccessibleName('Out of date: 2 active devices');
    expect(button.querySelector('.media-sr-only')).toHaveTextContent('Out of date:');
    expect(muted(button)).toEqual([true, 'Out of date: 2 active devices']);
  });

  it('says how many of a mixed count are out of date, and mutes none of it', () => {
    const button = show({ live: [fresh, aged], old: 1, onNow: 1, onBefore: 1 });
    expect(button).toHaveAccessibleName('2 active devices (1 out of date)');
    expect(button.querySelector('.media-sr-only')).toHaveTextContent('(1 out of date)');
    expect(muted(button)).toEqual([false, null]);
  });

  it('mutes only the old part beside something that plays', () => {
    const button = show({ playing: 1, live: [aged, aged], old: 2, onNow: 1, onBefore: 2 });
    expect(button).toHaveAccessibleName('Out of date: 2 active devices · 1 playing');
    expect(muted(button)).toEqual([false, 'Out of date: 2 active devices']);
    expect(button.querySelector('.media-house-dot--playing')).not.toBeNull();
  });

  it('shows the words on a single old activity, without a running age', () => {
    const button = show({ live: [aged], old: 1, onBefore: 1 });
    expect(button).toHaveAccessibleName('Out of date · Fractions');
    expect(button.querySelector('.media-sr-only')).toBeNull();
    expect(muted(button)[0]).toBe(true);
  });

  it.each([
    ['one old activity and a device buffering now', { live: [aged], old: 1, onNow: 1, onBefore: 1 }, '2 active devices (1 out of date)'],
    ['a fresh activity and old playback elsewhere', { live: [fresh], onNow: 1, onBefore: 1 }, '2 active devices (1 out of date)'],
    ['a device buffering now, with nothing else', { onNow: 1 }, '1 active device'],
  ])('is old only when all that is on is old, as the phone\'s mark is: %s', (_, state, name) => {
    const button = show(state);
    expect(button).toHaveAccessibleName(name);
    expect(muted(button)).toEqual([false, null]);
    expect(houseMark(summary).state).toBe('on');
  });

  it('marks nothing while every activity is fresh', () => {
    const button = show({ live: [fresh, fresh], onNow: 2 });
    expect(button).toHaveAccessibleName('2 active devices');
    expect(muted(button)).toEqual([false, null]);
  });

  it('without the activity reads, playback that is old still counts, as old', () => {
    const button = show({ onBefore: 1 });
    expect(button).toHaveAccessibleName('Out of date: 1 active device');
    expect(muted(button)).toEqual([true, 'Out of date: 1 active device']);
    expect(button.querySelector('.media-house-dot--playing')).toBeNull();
  });

  it('has a short form for a narrow header, outside the button\'s name', () => {
    const button = show({ playing: 1, live: [fresh], onNow: 1, onBefore: 1 });
    expect(short()).toHaveTextContent('1 on');
    expect(button).toHaveAccessibleName('Fractions · 1 playing');
    expect(long()).toHaveTextContent('Fractions · 1 playing');
  });

  it('the short form counts what is old when nothing fresh is on', () => {
    expect(short(show({ live: [aged, aged], old: 2, onBefore: 2 }))).toHaveTextContent('2 on');
  });

  it('keeps one width only while something plays or is paused', () => {
    expect(show({ playing: 1, onNow: 1 })).toHaveClass('media-house-indicator--playback');
  });

  it('leaves the width to the words when nothing plays', () => {
    expect(show({ live: [fresh, fresh], onNow: 2 })).not.toHaveClass('media-house-indicator--playback');
  });

  it('opens the canonical Fleet view in one activation', () => {
    summary = { playing: 1, paused: 0, onNow: 1 };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    fireEvent.click(screen.getByTestId('house-indicator'));
    expect(push).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith('fleet', {});
  });
});
