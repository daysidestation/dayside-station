// frontend/src/modules/Media/shell/PrimaryNav.test.jsx
// The house is summed up once at each width: by the header's indicator on a
// tablet and up, and by a mark on the bottom bar's Devices on a phone.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const goToAreaMock = vi.fn();
let navState = { view: 'home', area: 'home' };
vi.mock("./NavProvider.jsx", () => ({
  useNav: () => ({ ...navState, goToArea: goToAreaMock }),
}));

const nothingOn = { playing: 0, paused: 0, live: [], old: 0 };
let fleetSummary = nothingOn;
vi.mock("../fleet/useFleetSummary.js", () => ({
  useFleetSummary: () => fleetSummary,
}));

import { NavRail, TabBar } from "./PrimaryNav.jsx";

function renderWithMantine(ui) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  navState = { view: 'home', area: 'home' };
  fleetSummary = nothingOn;
});

describe('PrimaryNav', () => {
  const lesson = { status: { reachable: true } };
  const devicesTab = (summary) => {
    fleetSummary = { ...nothingOn, ...summary };
    renderWithMantine(<TabBar />);
    return screen.getByTestId('app-tab-fleet');
  };
  const mark = () => screen.queryByTestId('app-tab-fleet-mark');

  it('the phone bar marks nothing on Devices while nothing is on', () => {
    expect(devicesTab({})).toHaveAccessibleName('Devices');
    expect(mark()).toBeNull();
  });

  it.each([
    ['playing', { playing: 1, live: [lesson] }, 'Devices (1 playing)', 'playing'],
    ['playing and paused', { playing: 2, paused: 1 }, 'Devices (2 playing, 1 paused)', 'playing'],
    ['paused', { paused: 1 }, 'Devices (1 paused)', 'on'],
    ['in use', { live: [lesson, lesson] }, 'Devices (2 in use)', 'on'],
    ['in use, one of them old', { live: [lesson, lesson], old: 1 }, 'Devices (1 in use)', 'on'],
    ['only old activity', { live: [lesson, lesson], old: 2 }, 'Devices (2 in use, out of date)', 'old'],
    ['paused beside old activity', { paused: 1, live: [lesson], old: 1 }, 'Devices (1 paused)', 'on'],
  ])('the phone bar marks Devices: %s', (_case, summary, name, state) => {
    expect(devicesTab(summary)).toHaveAccessibleName(name);
    expect(mark()).toHaveAttribute('data-state', state);
    // Drawn on the icon, out of the flow, so the bar keeps its size.
    expect(mark().parentElement).toHaveClass('media-nav-icon-wrap');
  });

  it('the rail has no mark: the header beside it says what is on', () => {
    fleetSummary = { ...nothingOn, playing: 3 };
    renderWithMantine(<NavRail />);
    expect(screen.getByTestId('app-nav-fleet')).toHaveAccessibleName('Devices');
  });

  it.each([
    ['nowPlaying', 'home', 'app-tab-home', 'app-nav-home'],
    ['detail', 'browse', 'app-tab-browse', 'app-nav-browse'],
    ['peek', 'fleet', 'app-tab-fleet', 'app-nav-fleet'],
  ])('keeps %s owned by %s on both primary controls', (view, area, tabSelector, railSelector) => {
    navState = { view, area };
    renderWithMantine(<TabBar />);
    expect(screen.getByTestId(tabSelector)).toHaveAttribute('aria-current', 'page');
    renderWithMantine(<NavRail />);
    expect(screen.getByTestId(railSelector)).toHaveAttribute('aria-current', 'page');
  });

  it('uses goToArea for primary selection on the tablet rail', () => {
    renderWithMantine(<NavRail />);
    fireEvent.click(screen.getByTestId('app-nav-browse'));
    expect(goToAreaMock).toHaveBeenCalledWith('browse');
  });
});
