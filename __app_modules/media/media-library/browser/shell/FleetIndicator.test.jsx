import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const push = vi.fn();
const nothingOn = { playing: 0, paused: 0, inUse: 0, total: 0, title: null };
let summary = nothingOn;
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ view: 'today', push }) }));
vi.mock("../fleet/useFleetSummary.js", () => ({ useFleetSummary: () => summary }));

import { FleetIndicator } from "./FleetIndicator.jsx";

beforeEach(() => {
  push.mockReset();
  summary = nothingOn;
});

describe('FleetIndicator', () => {
  const show = (next) => {
    summary = { ...nothingOn, ...next };
    render(<MantineProvider><FleetIndicator /></MantineProvider>);
    return screen.queryByTestId('house-indicator');
  };

  it('is not there while nothing is on', () => expect(show({})).toBeNull());

  it.each([
    ['one playing, by its title', { playing: 1, total: 1, title: 'Arrival' }, /^Arrival ?, playing$/, true],
    ['one paused', { paused: 1, total: 1, title: 'Arrival' }, 'Arrival · Paused', false],
    ['one in use', { inUse: 1, total: 1, title: 'Fractions' }, 'Fractions', false],
    ['one that says no title', { playing: 1, total: 1 }, '1 playing', true],
    ['several, counted', { playing: 2, paused: 1, inUse: 1, total: 4 }, '2 playing, 1 paused, 1 in use', true],
  ])('%s', (_case, state, name, green) => {
    const button = show(state);
    expect(button).toHaveAccessibleName(name);
    expect(button.querySelector('.media-house-dot--playing') !== null).toBe(green);
    // A narrow header has room for the number only, under the same name.
    expect(button.querySelector('.media-house-short')).toHaveTextContent(`${state.total} on`);
  });

  it('says so when what is on is not known, and is marked neither as playing nor as resting', () => {
    const button = show({ unknown: 'lost' });
    expect(button).toHaveAccessibleName('What is on is not known');
    expect(button.querySelector('.media-house-short')).toHaveTextContent('Not known');
    expect(button.querySelector('.media-house-dot--unknown')).not.toBeNull();
  });
  it.each(['some', 'all'])('with a link, devices not heard of (%s) are the page\'s to tell: the header does not move for them', (unknown) => expect(show({ unknown })).toBeNull());

  it('keeps one width only while something plays or is paused', () => {
    expect(show({ paused: 1, total: 1 })).toHaveClass('media-house-indicator--playback');
  });

  it('opens Devices in one press', () => {
    fireEvent.click(show({ playing: 1, total: 1 }));
    expect(push).toHaveBeenCalledExactlyOnceWith('devices', {});
  });
});
