// frontend/src/modules/Media/shell/PrimaryNav.test.jsx
// The house is summed up once at each width: by the header's indicator on a
// tablet and up, and by a mark on the bottom bar's Devices on a phone.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const goToAreaMock = vi.fn();
let navState = { view: 'home', area: 'today' };
vi.mock("./NavProvider.jsx", () => ({
  useNav: () => ({ ...navState, goToArea: goToAreaMock }),
}));

const nothingOn = { playing: 0, paused: 0, onNow: 0, onBefore: 0 };
let fleetSummary = nothingOn;
vi.mock("../fleet/useFleetSummary.js", () => ({
  useFleetSummary: () => fleetSummary,
}));

import { NavRail, TabBar } from "./PrimaryNav.jsx";
import { DisplaysContext } from "../browse/DisplaysProvider.jsx";
import { SearchLauncherContext } from "./SearchLauncherContext.js";

function renderWithMantine(ui) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  navState = { view: 'home', area: 'today' };
  fleetSummary = nothingOn;
});

describe('PrimaryNav', () => {
  const tabBar = (launcher) => renderWithMantine(<SearchLauncherContext.Provider value={launcher}><TabBar /></SearchLauncherContext.Provider>);
  const names = (testId) => within(screen.getByTestId(testId)).getAllByRole('button').map((button) => button.textContent);

  it('offers four pages, then Search', () => {
    const openSearch = vi.fn();
    tabBar({ openSearch, searchOpen: false });
    expect(names('app-tabbar')).toEqual(['Today', 'Catalog', 'Devices', 'History', 'Search']);
    const search = screen.getByTestId('app-tab-search');
    expect(search).not.toHaveAttribute('aria-current');
    expect(search).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(search);
    expect(openSearch).toHaveBeenCalledTimes(1);
  });

  it('offers On display after Today, only while something is on display', () => {
    const { rerender } = render(<MantineProvider><DisplaysContext.Provider value={{ shown: true }}><NavRail /></DisplaysContext.Provider></MantineProvider>);
    expect(names('app-nav')).toEqual(['Today', 'On display', 'Catalog', 'Devices', 'History']);
    fireEvent.click(screen.getByTestId('app-nav-display'));
    expect(goToAreaMock).toHaveBeenCalledWith('display');
    rerender(<MantineProvider><DisplaysContext.Provider value={{ shown: false }}><NavRail /></DisplaysContext.Provider></MantineProvider>);
    expect(names('app-nav')).toEqual(['Today', 'Catalog', 'Devices', 'History']);
  });

  it('says that Search is open while it is', () => {
    tabBar({ openSearch: vi.fn(), searchOpen: true });
    expect(screen.getByTestId('app-tab-search')).toHaveAttribute('aria-expanded', 'true');
  });

  it('the rail has the four pages and no Search: the header has the box', () => {
    renderWithMantine(<SearchLauncherContext.Provider value={{ openSearch: vi.fn(), searchOpen: false }}><NavRail /></SearchLauncherContext.Provider>);
    expect(names('app-nav')).toEqual(['Today', 'Catalog', 'Devices', 'History']);
  });

  it.each(['today', 'catalog', 'devices', 'history'])('lights %s alone', (area) => {
    navState = { view: area, area };
    renderWithMantine(<NavRail />);
    expect(screen.getAllByRole('button').filter((button) => button.hasAttribute('aria-current')).map((button) => button.dataset.testid)).toEqual([`app-nav-${area}`]);
  });

  const devicesTab = (summary) => {
    fleetSummary = { ...nothingOn, ...summary };
    renderWithMantine(<TabBar />);
    return screen.getByTestId('app-tab-devices');
  };
  const mark = () => screen.queryByTestId('app-tab-devices-mark');

  it('the phone bar marks nothing on Devices while nothing is on', () => {
    expect(devicesTab({})).toHaveAccessibleName('Devices');
    expect(mark()).toBeNull();
  });

  it.each([
    ['playing', { playing: 1, onNow: 1 }, 'Devices (1 playing)', 'playing'],
    ['playing and paused', { playing: 2, paused: 1, onNow: 3 }, 'Devices (2 playing, 1 paused)', 'playing'],
    ['paused', { paused: 1, onNow: 1 }, 'Devices (1 paused)', 'on'],
    ['in use', { onNow: 2 }, 'Devices (2 in use)', 'on'],
    ['in use, one of them old', { onNow: 1, onBefore: 1 }, 'Devices (1 in use)', 'on'],
    ['only old activity', { onBefore: 2 }, 'Devices (2 in use, out of date)', 'old'],
    ['paused beside old activity', { paused: 1, onNow: 1, onBefore: 1 }, 'Devices (1 paused)', 'on'],
  ])('the phone bar marks Devices: %s', (_case, summary, name, state) => {
    expect(devicesTab(summary)).toHaveAccessibleName(name);
    expect(mark()).toHaveAttribute('data-state', state);
    // Drawn on the icon, out of the flow, so the bar keeps its size.
    expect(mark().parentElement).toHaveClass('media-nav-icon-wrap');
  });

  it('the rail has no mark: the header beside it says what is on', () => {
    fleetSummary = { ...nothingOn, playing: 3, onNow: 3 };
    renderWithMantine(<NavRail />);
    expect(screen.getByTestId('app-nav-devices')).toHaveAccessibleName('Devices');
  });

  it.each([
    ['nowPlaying', 'today', 'app-tab-today', 'app-nav-today'],
    ['detail', 'catalog', 'app-tab-catalog', 'app-nav-catalog'],
    ['peek', 'devices', 'app-tab-devices', 'app-nav-devices'],
  ])('keeps %s owned by %s on both primary controls', (view, area, tabSelector, railSelector) => {
    navState = { view, area };
    renderWithMantine(<TabBar />);
    expect(screen.getByTestId(tabSelector)).toHaveAttribute('aria-current', 'page');
    renderWithMantine(<NavRail />);
    expect(screen.getByTestId(railSelector)).toHaveAttribute('aria-current', 'page');
  });

  it('uses goToArea for primary selection on the tablet rail', () => {
    renderWithMantine(<NavRail />);
    fireEvent.click(screen.getByTestId('app-nav-catalog'));
    expect(goToAreaMock).toHaveBeenCalledWith('catalog');
  });
});
