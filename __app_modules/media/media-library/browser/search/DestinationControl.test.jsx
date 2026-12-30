// The header's destination control (owner ruling 2026-12-01): "Plays on
// <screen>" beside the search box. A press always opens the destination list
// and never changes where things play by itself; a choice is a pick from the
// list. A screen that leaves the fleet never shows as a raw id.
import React, { useRef } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { CastTargetProvider, CastTargetContext, CAST_TARGET_KEY } from "../cast/CastTargetProvider.jsx";
import { useCastTarget } from "../cast/useCastTarget.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { habitsStore, resetHabitsStoreForTests } from "../habits/mediaHabits.js";
import mediaLog from "../logging/mediaLog.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { PickForContext, makePick } from "./pickFor.js";
import { AimNotice } from "../cast/AimNotice.jsx";
import { DestinationControl, describeDestination } from "./DestinationControl.jsx";

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (target, key) => (target[key] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

const office = { id: 'office-tv', type: 'linux-pc', name: 'Office Screen', content_control: { provider: 'ws' } };
const livingRoom = { id: 'livingroom-tv', type: 'shield-tv', name: 'Living Room TV', content_control: { provider: 'dayside-android' } };
const DEVICES = [livingRoom, office];

function fleetValue({ devices = DEVICES, loading = false, error = null, registry } = {}) {
  return { registry, devices, loading, error, refresh: vi.fn(), identity: { clientId: 'me', deviceId: 'browser:me' } };
}

function AimProbe() {
  const { targetIds, here } = useCastTarget();
  return <span data-testid="aim-probe">{here ? 'here' : targetIds.join(',')}</span>;
}

// What a film row's ▶ would do and say — the control must name the same place.
const FILM = { id: 'plex:1', type: 'movie' };
function FilmPlayProbe() {
  const { destinationFor, labelsFor } = usePlayDestination();
  const d = destinationFor(FILM);
  return (
    <>
      <span data-testid="film-source">{d.source}</span>
      <span data-testid="film-label">{labelsFor(FILM).short}</span>
    </>
  );
}

function SearchBox({ stacked = false }) {
  const inputRef = useRef(null);
  return (
    <>
      <input ref={inputRef} data-testid="search-input" />
      <DestinationControl stacked={stacked} />
    </>
  );
}

function tree(fleet = fleetValue(), { stacked = false } = {}) {
  return (
    <MantineProvider>
      <FleetContext.Provider value={fleet}>
        <CastTargetProvider>
          <SearchBox stacked={stacked} />
          <AimProbe />
          <FilmPlayProbe />
          <AimNotice />
        </CastTargetProvider>
      </FleetContext.Provider>
    </MantineProvider>
  );
}

const control = () => screen.getByTestId('search-destination-chip');
const list = () => screen.queryByTestId('dest-list');
const aimAt = (ids, extra = {}) => localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({ mode: 'transfer', targetIds: ids, ...extra }));

beforeEach(() => {
  localStorage.clear();
  resetHabitsStoreForTests();
  vi.clearAllMocks();
});

describe('DestinationControl', () => {
  it('while searching for one device: says it is just this once, and is no button', () => {
    aimAt(['office-tv']);
    const pick = makePick({ deviceId: 'livingroom-tv' }, { devices: DEVICES });
    render(<PickForContext.Provider value={pick}>{tree()}</PickForContext.Provider>);
    expect(screen.getByTestId('search-destination-once')).toHaveTextContent('Just this onceLiving Room TV');
    expect(screen.queryByTestId('search-destination-chip')).toBeNull();
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office-tv');
  });

  it('a browser with nothing stored starts on This browser', () => {
    render(tree());
    expect(control()).toHaveTextContent('Plays on This browser');
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('here');
    expect(screen.getByTestId('film-source')).toHaveTextContent('here');
  });

  it('names an aimed screen as a statement, with its accessible name whole', () => {
    aimAt(['office-tv']);
    render(tree());
    expect(control()).toHaveTextContent('Plays on Office Screen');
    expect(control()).toHaveAccessibleName('Plays on Office Screen. Change where things play');
    expect(screen.getByTestId('search-destination-announcement')).toHaveTextContent('Plays on Office Screen');
  });

  it('a press opens the list and does not change where things play', () => {
    aimAt(['office-tv']);
    render(tree());
    expect(list()).toBeNull();
    act(() => { fireEvent.click(control()); });
    expect(list()).not.toBeNull();
    expect(control()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office-tv');
    expect(control()).toHaveTextContent('Plays on Office Screen');
    expect(mediaLog.destListOpened).toHaveBeenCalledWith(expect.objectContaining({ current: 'office-tv', via: 'header', oneOff: false }));
    expect(mediaLog.destListPicked).not.toHaveBeenCalled();
    // A second press closes it, still without a change.
    act(() => { fireEvent.click(control()); });
    expect(list()).toBeNull();
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office-tv');
  });

  it('ArrowDown on the control opens the list', () => {
    render(tree());
    act(() => { fireEvent.keyDown(control(), { key: 'ArrowDown' }); });
    expect(list()).not.toBeNull();
  });

  it('a pick from the list changes the destination once and logs {from, to, via}', () => {
    render(tree());
    act(() => { fireEvent.click(control()); });
    act(() => { fireEvent.click(screen.getByTestId('dest-list-row-office-tv')); });
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office-tv');
    expect(control()).toHaveTextContent('Plays on Office Screen');
    expect(mediaLog.destListPicked).toHaveBeenCalledTimes(1);
    expect(mediaLog.destListPicked).toHaveBeenCalledWith(expect.objectContaining({ from: 'local', to: 'office-tv', via: 'header', oneOff: false }));
    expect(list()).toBeNull();
    expect(JSON.parse(localStorage.getItem(CAST_TARGET_KEY))).toEqual({ mode: 'transfer', targetIds: ['office-tv'], here: false });
  });

  it('Tab on the control is not captured', () => {
    render(tree());
    const tab = fireEvent.keyDown(control(), { key: 'Tab' });
    expect(tab).toBe(true); // not default-prevented: focus moves on
    expect(list()).toBeNull();
  });

  // Nothing chosen is no longer stored (an old record reads as this browser),
  // but the state still exists in memory: it reads as what ▶ would do.
  const unaimedTree = (props = {}, fleet = fleetValue()) => (
    <MantineProvider>
      <FleetContext.Provider value={fleet}>
        <CastTargetContext.Provider value={{ targetIds: [], here: false, mode: 'transfer', setTargets: vi.fn() }}>
          <DestinationControl {...props} />
          <FilmPlayProbe />
        </CastTargetContext.Provider>
      </FleetContext.Provider>
    </MantineProvider>
  );

  it('nothing chosen, nothing learned: it asks, and a film ▶ asks too', () => {
    render(unaimedTree());
    expect(control()).toHaveTextContent('Choose where to play');
    expect(screen.getByTestId('film-source')).toHaveTextContent('ask');
  });

  it('nothing chosen, a learned film screen: it names it, and that is where a film ▶ goes', () => {
    habitsStore().recordScreen('video', ['office-tv']);
    render(unaimedTree());
    expect(control()).toHaveTextContent('Plays on Office Screen');
    expect(screen.getByTestId('film-source')).toHaveTextContent('learned');
    expect(screen.getByTestId('film-label')).toHaveTextContent('Office Screen');
  });

  it('a press does not take focus from the search field', () => {
    render(tree());
    const down = fireEvent.mouseDown(control());
    expect(down).toBe(false);
  });

  it('a screen that leaves the fleet falls back, never its id, and the aim is let go', () => {
    aimAt(['livingroom-tv']);
    const { rerender } = render(tree());
    expect(control()).toHaveTextContent('Plays on Living Room TV');
    rerender(tree(fleetValue({ devices: [office] })));
    expect(control().textContent).not.toMatch(/livingroom/);
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('here');
    expect(control()).toHaveTextContent('Plays on This browser');
    expect(mediaLog.searchDestinationStale).toHaveBeenCalledWith({ targetIds: ['livingroom-tv'] });
  });

  it('says once that the chosen device is gone and where things play now', () => {
    aimAt(['den-tv']);
    const registry = { byId: new Map([['fleet:den-tv', { id: 'fleet:den-tv', name: 'Den TV', retiredAt: '2030-01-01T00:00:00Z' }]]) };
    render(tree(fleetValue({ registry })));
    expect(screen.getByText('Den TV is no longer among the devices. Things play on This browser now.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close this notice' }));
    expect(screen.queryByText(/no longer among/)).toBeNull();
  });

  it('a film with a speaker chosen asks, and the list says why', () => {
    aimAt(['speaker-red']);
    const speaker = { id: 'speaker-red', type: 'speaker', name: 'Kitchen Speaker', content_control: { provider: 'hub' } };
    render(tree(fleetValue({ devices: [...DEVICES, speaker] })));
    expect(screen.getByTestId('film-source')).toHaveTextContent('ask');
    expect(control()).toHaveTextContent('Plays on Kitchen Speaker');
  });

  it('keeps a remembered aim while the fleet is still loading, its name held by a shape', () => {
    aimAt(['office-tv']);
    const { rerender } = render(tree(fleetValue({ devices: [], loading: true })));
    expect(control()).toHaveAccessibleName('Reading which device this plays on. Change where things play');
    expect(screen.getByTestId('search-destination-announcement')).toHaveTextContent('Reading which device this plays on');
    expect(control().querySelector('.media-destination-control-name .ds-skeleton-line')).not.toBeNull();
    expect(control().textContent).not.toMatch(/office-tv/);
    act(() => { rerender(tree(fleetValue())); });
    expect(control()).toHaveTextContent('Plays on Office Screen');
  });

  it('says the device is not known when the devices could not be read, or take too long, and names it once they come', () => {
    aimAt(['office-tv']);
    const failed = fleetValue({ devices: [], error: new Error('no') });
    const late = { ...fleetValue({ devices: [], loading: true }), unread: { list: true, names: false } };
    const { rerender } = render(tree(failed));
    for (const fleet of [failed, late]) {
      rerender(tree(fleet));
      expect(control()).toHaveTextContent('Plays on Unknown device');
      expect(control().querySelector('.ds-skeleton-line')).toBeNull();
      expect(control()).toHaveAccessibleName('Plays on Unknown device. Change where things play');
      expect(control().textContent).not.toMatch(/office-tv/);
    }
    act(() => { rerender(tree(fleetValue())); });
    expect(control()).toHaveTextContent('Plays on Office Screen');
  });

  it('nothing chosen, a learned film device still being read: it waits for the name and does not ask', () => {
    habitsStore().recordScreen('video', ['office-tv']);
    const { rerender } = render(unaimedTree({}, fleetValue({ devices: [], loading: true })));
    expect(control()).toHaveAccessibleName(/^Reading which device/);
    expect(control()).not.toHaveTextContent('Choose where to play');
    rerender(unaimedTree({}, { ...fleetValue({ devices: [], loading: true }), unread: { list: true, names: false } }));
    expect(control()).toHaveTextContent('Choose where to play');
    rerender(unaimedTree());
    expect(control()).toHaveTextContent('Plays on Office Screen');
  });

  it('stacked (the phone header): the small words over the name; a long name stays whole for a screen reader', () => {
    const name = 'Upstairs hall tablet by the linen cupboard';
    aimAt(['hall']);
    render(tree(fleetValue({ devices: [{ ...office, id: 'hall', name }] }), { stacked: true }));
    expect(control()).toHaveAttribute('data-stacked');
    expect(control()).toHaveTextContent(`Plays on ${name}`);
    expect(control()).toHaveAccessibleName(`Plays on ${name}. Change where things play`);
  });

  it('stacked: the ask keeps the small words, so the row reads the same', () => {
    render(unaimedTree({ stacked: true }));
    expect(control()).toHaveTextContent('Plays on Choose');
    expect(control()).toHaveAccessibleName('Choose where to play. Choose where things play');
  });

  it('names the phone app "This phone", in the control and in the list', () => {
    window.dayside = { deviceId: 'phone' };
    try {
      render(tree(fleetValue(), { stacked: true }));
      expect(control()).toHaveTextContent('Plays on This phone');
      act(() => { fireEvent.click(control()); });
      expect(screen.getByTestId('dest-list-row-local')).toHaveTextContent('This phonePlays here');
    } finally { delete window.dayside; }
  });

  it('names a several-screen aim by its screens', () => {
    aimAt(['office-tv', 'livingroom-tv']);
    render(tree());
    expect(control()).toHaveTextContent('Plays on Office Screen + Living Room TV');
  });

  it('hands its button to the shell control ref', () => {
    const controlRef = React.createRef();
    render(
      <MantineProvider>
        <FleetContext.Provider value={fleetValue()}>
          <CastTargetProvider><DestinationControl controlRef={controlRef} /></CastTargetProvider>
        </FleetContext.Provider>
      </MantineProvider>,
    );
    expect(controlRef.current).toBe(control());
  });

  it('renders nothing outside an aim provider', () => {
    render(<MantineProvider><DestinationControl /></MantineProvider>);
    expect(screen.queryByTestId('search-destination-chip')).toBeNull();
  });
});

describe('describeDestination (pure)', () => {
  it('an errored or loading fleet is not an answer: the aim is named, not stale', () => {
    const d = describeDestination({ targetIds: ['gone'], devices: [office], settled: false });
    expect(d).toMatchObject({ source: 'aim', label: 'Unknown device', stale: false });
    expect(describeDestination({ targetIds: ['a', 'b'], devices: [], settled: false }).label).toBe('2 devices');
  });

  it('a settled fleet without the aimed screen reads as stale', () => {
    expect(describeDestination({ targetIds: ['gone'], devices: [office], settled: true, usual: { source: 'here' } }))
      .toMatchObject({ source: 'here', stale: true });
  });
});
