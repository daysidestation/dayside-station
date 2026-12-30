// A row's ▶ plays where the header says; a right-click or a long press on it
// opens the destination list for that one play, and the header's choice stays.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MantineProvider, ActionIcon } from '@mantine/core';
import { CastTargetProvider, CAST_TARGET_KEY } from "../cast/CastTargetProvider.jsx";
import { useCastTarget } from "../cast/useCastTarget.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { resetHabitsStoreForTests } from "../habits/mediaHabits.js";
import mediaLog from "../logging/mediaLog.js";
import { PlayChoice, DISC_HOLD_MS } from "./PlayChoice.jsx";

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (target, key) => (target[key] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

const office = { id: 'office-tv', type: 'linux-pc', name: 'Office Screen', content_control: { provider: 'ws' } };
const living = { id: 'livingroom-tv', type: 'shield-tv', name: 'Living Room TV', content_control: { provider: 'dayside-android' } };
const speaker = { id: 'kitchen-speaker', type: 'speaker', name: 'Kitchen Speaker', content_control: { provider: 'hub' } };
const fleet = {
  devices: [office, living, speaker], loading: false, error: null, identity: { clientId: 'me', deviceId: 'browser:me' },
  store: { getEntry: () => null, subscribeDevice: () => () => {} },
};
const ITEM = { id: 'plex:7', type: 'movie', title: 'Up' };

function AimProbe() {
  const { targetIds } = useCastTarget();
  return <span data-testid="aim-probe">{targetIds.join(',')}</span>;
}

function tree({ onPlay, onPlayOn, onChooseSeveral = null, asks = false }) {
  return (
    <MantineProvider>
      <FleetContext.Provider value={fleet}>
        <CastTargetProvider>
          <PlayChoice item={ITEM} onPlayOn={onPlayOn} onChooseSeveral={onChooseSeveral} asks={asks} via="row">
            <ActionIcon data-testid="row-play" aria-label="Play Up on Office Screen" onClick={onPlay}>▶</ActionIcon>
          </PlayChoice>
          <AimProbe />
        </CastTargetProvider>
      </FleetContext.Provider>
    </MantineProvider>
  );
}

const play = () => screen.getByTestId('row-play');
const list = () => screen.queryByTestId('row-dest-list');

beforeEach(() => {
  localStorage.clear();
  resetHabitsStoreForTests();
  vi.clearAllMocks();
  localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({ mode: 'transfer', targetIds: ['office-tv'] }));
});

describe('PlayChoice (a row ▶)', () => {
  it('a click plays where the ▶ says (the header destination) and opens nothing', () => {
    const onPlay = vi.fn();
    const onPlayOn = vi.fn();
    render(tree({ onPlay, onPlayOn }));
    expect(play()).toHaveAccessibleName('Play Up on Office Screen');
    act(() => { fireEvent.click(play()); });
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlayOn).not.toHaveBeenCalled();
    expect(list()).toBeNull();
  });

  it('a right-click opens the list for this play, ticked on the header destination, without playing', () => {
    const onPlay = vi.fn();
    render(tree({ onPlay, onPlayOn: vi.fn() }));
    act(() => { fireEvent.contextMenu(play()); });
    expect(list()).not.toBeNull();
    expect(screen.getByTestId('row-dest-list-row-office-tv')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Play Up on')).toBeInTheDocument();
    expect(onPlay).not.toHaveBeenCalled();
    expect(mediaLog.destListOpened).toHaveBeenCalledWith(expect.objectContaining({ via: 'row', oneOff: true }));
  });

  it('a right-click cancelled with Escape does not eat the next press: Enter on the ▶ plays', () => {
    const onPlay = vi.fn();
    render(tree({ onPlay, onPlayOn: vi.fn() }));
    act(() => { fireEvent.contextMenu(play()); });
    expect(list()).not.toBeNull();
    act(() => { fireEvent.keyDown(document.activeElement, { key: 'Escape' }); });
    expect(list()).toBeNull();
    // Enter on a button arrives as its click.
    act(() => { play().focus(); fireEvent.click(play()); });
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('a long press opens the list; the release is not a play', () => {
    vi.useFakeTimers();
    try {
      const onPlay = vi.fn();
      render(tree({ onPlay, onPlayOn: vi.fn() }));
      fireEvent.pointerDown(play(), { pointerType: 'touch', button: 0 });
      act(() => { vi.advanceTimersByTime(DISC_HOLD_MS); });
      fireEvent.pointerUp(play());
      fireEvent.click(play());
      expect(list()).not.toBeNull();
      expect(onPlay).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('a pick plays this one item there and leaves the header destination alone', () => {
    const onPlayOn = vi.fn();
    render(tree({ onPlay: vi.fn(), onPlayOn }));
    act(() => { fireEvent.contextMenu(play()); });
    act(() => { fireEvent.click(screen.getByTestId('row-dest-list-row-livingroom-tv')); });
    expect(onPlayOn).toHaveBeenCalledWith(['livingroom-tv']);
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office-tv');
    expect(mediaLog.destListPicked).toHaveBeenCalledWith(expect.objectContaining({ from: 'office-tv', to: 'livingroom-tv', via: 'row', oneOff: true, contentId: 'plex:7' }));
  });

  it('Always play here, ticked first, makes the pick lasting; the next list starts unticked', () => {
    const onPlayOn = vi.fn();
    render(tree({ onPlay: vi.fn(), onPlayOn }));
    act(() => { fireEvent.contextMenu(play()); });
    const always = screen.getByRole('menuitemcheckbox', { name: 'Always play here' });
    expect(always).toHaveAttribute('aria-checked', 'false');
    act(() => { fireEvent.click(always); });
    expect(always).toHaveAttribute('aria-checked', 'true');
    expect(onPlayOn).not.toHaveBeenCalled();
    act(() => { fireEvent.click(screen.getByTestId('row-dest-list-row-livingroom-tv')); });
    expect(onPlayOn).toHaveBeenCalledWith(['livingroom-tv']);
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('livingroom-tv');
    expect(mediaLog.destListPicked).toHaveBeenCalledWith(expect.objectContaining({ to: 'livingroom-tv', oneOff: false }));
    act(() => { fireEvent.contextMenu(play()); });
    expect(screen.getByRole('menuitemcheckbox')).toHaveAttribute('aria-checked', 'false');
  });

  it('a lasting choice can be ended from the list it was made in, without playing', () => {
    const onPlayOn = vi.fn();
    render(tree({ onPlay: vi.fn(), onPlayOn }));
    act(() => { fireEvent.contextMenu(play()); });
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'Don’t always play on Office Screen' })); });
    expect(list()).toBeNull();
    expect(onPlayOn).not.toHaveBeenCalled();
    expect(screen.getByTestId('aim-probe')).toBeEmptyDOMElement();
    act(() => { fireEvent.contextMenu(play()); });
    expect(screen.queryByTestId('row-dest-list-stop-always')).toBeNull();
  });

  it('opened because the lasting device cannot take the item, a second Enter picks a device and never drops the choice', () => {
    localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({ mode: 'transfer', targetIds: ['kitchen-speaker'] }));
    render(tree({ onPlay: vi.fn(), onPlayOn: vi.fn(), onChooseSeveral: vi.fn(), asks: true }));
    act(() => { fireEvent.click(play()); });
    expect(document.activeElement.dataset.testid).toMatch(/^row-dest-list-row-(office|livingroom)-tv$/);
    const lines = [...list().querySelectorAll('[role^="menuitem"]')];
    expect(lines.at(-1)).toBe(screen.getByRole('menuitem', { name: 'Don’t always play on Kitchen Speaker' }));
  });

  it('with Always ticked, several devices are said to be for this once', () => {
    render(tree({ onPlay: vi.fn(), onPlayOn: vi.fn(), onChooseSeveral: vi.fn() }));
    act(() => { fireEvent.contextMenu(play()); });
    expect(screen.getByTestId('row-dest-list-several')).toHaveTextContent('Choose several screens…');
    act(() => { fireEvent.click(screen.getByRole('menuitemcheckbox')); });
    expect(screen.getByTestId('row-dest-list-several')).toHaveTextContent('Choose several screens, just this once…');
  });

  it('when ▶ would ask, a click opens the list instead of playing', () => {
    const onPlay = vi.fn();
    render(tree({ onPlay, onPlayOn: vi.fn(), asks: true }));
    act(() => { fireEvent.click(play()); });
    expect(list()).not.toBeNull();
    expect(onPlay).not.toHaveBeenCalled();
  });
});
