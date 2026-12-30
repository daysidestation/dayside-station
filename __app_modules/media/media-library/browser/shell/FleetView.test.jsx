// frontend/src/modules/Media/shell/FleetView.test.jsx
// Fleet card "Play…" affordance: the button ends a device's line, toggles the
// inline FleetPlayPicker open/closed, and the picker's onClose collapses it.
// Existing card testids (fleet-card-*, fleet-peek-*, fleet-state-*) stay put.
import React from 'react';
import readerCases from '../../../../../shared/contracts/device-activity/reader-cases.json';
import { readSnapshot } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const fleet = { devices: [], entries: {} };
const refresh = vi.fn();
const retryList = vi.fn();
const refreshNames = vi.fn();
const getController = vi.fn();
const moveHere = vi.fn(async () => ({ ok: true }));
vi.mock("../household/useMoveHere.js", () => ({ useMoveHere: () => moveHere }));

vi.mock("../fleet/useFleetContext.js", () => ({
  useFleetContext: () => ({ devices: fleet.devices, activities: fleet.activities, activityAccess: fleet.activityAccess, loading: fleet.loading, error: fleet.error, store: {}, connection: fleet.connection, registry: { loaded: fleet.registryLoaded, refresh: refreshNames }, statesSettled: fleet.statesSettled, statesKnown: fleet.statesKnown, unread: fleet.unread, retryList, refresh }),
}));
vi.mock("../fleet/useDevice.js", () => ({
  useDevice: (deviceId) => ({
    device: fleet.devices.find((d) => d.id === deviceId) ?? null,
    entry: fleet.entries[deviceId] ?? null,
  }),
}));
vi.mock("./NavProvider.jsx", () => ({
  useNav: () => ({ push: vi.fn() }),
}));
vi.mock("../peek/useTakeOver.js", () => ({
  useTakeOver: () => vi.fn(),
}));
vi.mock("../peek/usePeek.js", () => ({ usePeek: () => ({ getController }) }));
// House-wide signals and actions have their own tests (FleetView.house.test.jsx).
vi.mock("../house/useHouseSignals.js", () => ({
  useStartStatuses: () => new Map(), useStartedByAll: () => new Map(), useStartedBy: () => null,
}));
vi.mock("../house/HouseQuietControls.jsx", () => ({ HouseQuietBar: () => null }));
// The picker's own behavior is covered in fleet/FleetPlayPicker.test.jsx —
// here it's a marker with a close hook.
vi.mock("../fleet/FleetPlayPicker.jsx", () => ({
  FleetPlayPicker: ({ deviceId, onClose }) => (
    <div data-testid={`mock-play-picker-${deviceId}`}>
      <button data-testid={`mock-play-picker-close-${deviceId}`} onClick={onClose}>close</button>
    </div>
  ),
}));

// What a screen last played is the Remote's read (shell/PeekLastOn.jsx); here it is a value.
const lastPlayed = { byId: {} };
vi.mock("./PeekLastOn.jsx", () => ({ useLastPlayed: (deviceId) => (deviceId ? lastPlayed.byId[deviceId] ?? null : null) }));

import { FleetView } from "./FleetView.jsx";

function renderFleet() {
  return render(
    <MantineProvider>
      <FleetView />
    </MantineProvider>,
  );
}

beforeEach(() => {
  fleet.devices = [
    { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv' },
    { id: 'office-tv', name: 'Office TV', type: 'linux-pc' },
  ];
  fleet.entries = {};
  fleet.activityAccess = null;
  fleet.activities = undefined;
  lastPlayed.byId = {};
  fleet.error = null;
  fleet.connection = 'connected';
  fleet.registryLoaded = true;
  fleet.statesSettled = true;
  fleet.statesKnown = true;
  fleet.loading = false;
  fleet.unread = { list: false, names: false };
  refresh.mockClear();
  retryList.mockClear();
  refreshNames.mockClear();
  getController.mockReset();
  moveHere.mockClear();
});

describe('FleetView Play… affordance', () => {
  it('offers what the thing that is on says may be done to it, and no other', () => {
    const turn = vi.fn();
    getController.mockReturnValue({ reading: { turn }, transport: {} });
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'paused' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'paused', currentItem: { contentId: 'k:1', title: 'A magazine' } } } };
    const says = actions => new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now(), activities: [{
      id: 'r', schema: 'reading.session', version: 1, label: 'A magazine', primary: true, payload: { workId: 'k:1' },
      progress: [{ key: 'pages', kind: 'pages', unit: 'pages', direction: 'up', current: 4, to: 5, total: 52, rate: 0, advancing: false }],
      contexts: [{ schema: 'controlTarget', version: 1, payload: { activityId: 'r', actions } }] }] }]]);
    fleet.activities = says(['turn', 'move']);
    const view = renderFleet();
    const card = within(screen.getByTestId('fleet-card-office-tv'));
    expect(card.getByText(/Pages 4–5 of 52/)).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Next page' }));
    expect(turn).toHaveBeenCalledWith('next');
    expect(card.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(card.getByTestId('fleet-takeover-office-tv')).toBeTruthy();
    view.unmount();
    fleet.activities = says([]);
    renderFleet();
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
    expect(screen.queryByTestId('fleet-takeover-office-tv')).toBeNull();
  });

  it('calls a screen with a book open On, and one whose read-along is paused Paused', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'paused' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'paused' } } };
    const open = duration => new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now(), activities: [
      { id: 'r', schema: 'reading.session', version: 1, label: 'Reading', primary: true, payload: { workId: 'k:1', title: 'A book' } },
      { id: 'p', schema: 'media.playback', version: 1, label: 'Playback', payload: { state: 'paused', currentItem: { contentId: 'k:1', title: 'A book', duration } } },
    ] }]]);
    fleet.activities = open(undefined);
    const view = renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('On');
    view.unmount();
    fleet.activities = open(600);
    renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('Paused');
  });

  it('calls a screen with a picture on it On, and one that only has an app open Idle', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'idle' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'idle' } } };
    const shows = (schema, payload) => new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now(),
      activities: [{ id: 'a', schema, version: 1, label: 'Something', primary: true, payload }] }]]);
    fleet.activities = shows('art.display', { title: 'A field' });
    const view = renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('On');
    view.unmount();
    // Also when the screen has said nothing else about itself: it is in use, so it is not "Not reporting".
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'unknown' }];
    fleet.entries = {};
    const unheard = renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('On');
    unheard.unmount();
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'idle' }];
    fleet.activities = shows('app.running', { appId: 'kite' });
    renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('Idle');
  });

  it.each(readerCases.filter(c => c.actions))('offers the buttons the shared case names: $name', ({ snapshot, actions }) => {
    getController.mockReturnValue({ reading: { turn: vi.fn() }, transport: {} });
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'playing' }];
    fleet.entries = { 'office-tv': { snapshot: { sessionId: 'session', state: 'playing', currentItem: { contentId: 'x', title: 'X' } } } };
    fleet.activities = new Map([['office-tv', { ...readSnapshot(snapshot), status: {}, lastContactAt: Date.now() }]]);
    renderFleet();
    const card = within(screen.getByTestId('fleet-card-office-tv'));
    const { player, document } = actions;
    const has = name => card.queryByRole('button', { name }) !== null;
    expect({ pause: has('Pause'), next: has('Next'), previous: has('Previous'), page: has('Next page'), move: card.queryByTestId('fleet-takeover-office-tv') !== null })
      .toEqual({ pause: !player || player.includes('pause') || player.includes('play'), next: player?.includes('skipNext') ?? false,
        previous: player?.includes('skipPrev') ?? false, page: document?.includes('turn') ?? false,
        move: (document ?? player)?.includes('move') ?? true });
  });

  it('says nothing about a screen whose activities it may not read, and shows what its session has', () => {
    fleet.activityAccess = { denied: new Set(['office-tv']), retry: vi.fn() };
    renderFleet();
    const office = within(screen.getByTestId('fleet-card-office-tv'));
    expect(office.queryByText(/access|unavailable/i)).toBeNull();
    expect(office.queryByRole('button', { name: /Retry/ })).toBeNull();
  });

  it('does not name the page a screen rests on', () => {
    fleet.activities = new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 1, observedAt: Date.now(), lastContactAt: Date.now(),
      status: {}, activities: [{ id: 'a', schema: 'app.running', version: 1, label: 'office-page', primary: true, foreground: true, payload: { appId: 'screen' } }] }]]);
    renderFleet();
    expect(within(screen.getByTestId('fleet-card-office-tv')).queryByText(/office-page/)).toBeNull();
  });

  it('offers a roster retry and preserves the technical details after a read failure', () => {
    fleet.error = new Error('Device service unavailable');
    renderFleet();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Device service unavailable')).toBeInTheDocument();
  });

  it('identifies the browser session that owns this Fleet view as This device', () => {
    fleet.devices = [{ id: 'browser:browser-a', name: 'Browser A', type: 'browser', isLocal: true }];
    fleet.entries = {
      'browser:browser-a': {
        snapshot: { state: 'playing', currentItem: { title: 'Arrival', contentId: 'plex:55854' } },
      },
    };

    renderFleet();

    expect(screen.getByTestId('fleet-card-browser:browser-a')).toHaveTextContent('Browser A');
    expect(screen.getByTestId('fleet-this-device-browser:browser-a')).toHaveTextContent('This device');
  });

  it('HOUSE.2a/AC4: Move here on an active row hands that screen\'s playback to this device', () => {
    fleet.entries = { 'livingroom-tv': { snapshot: {
      state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:9' },
      meta: { playbackOwner: { ownerInstanceId: 'o1', playbackRevision: 2 } },
    } } };
    renderFleet();
    const button = screen.getByTestId('fleet-takeover-livingroom-tv');
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent('Move here');
    expect(screen.queryByTestId('fleet-takeover-unavailable-livingroom-tv')).toBeNull();
    fireEvent.click(button);
    expect(moveHere).toHaveBeenCalledWith('livingroom-tv', { contentId: 'plex:9', title: 'Bluey' });
  });

  it('says why Move here is unavailable when the screen carries no playback-owner identity', () => {
    fleet.entries = { 'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Bluey' } } } };
    renderFleet();
    expect(screen.getByTestId('fleet-takeover-livingroom-tv')).toBeDisabled();
    expect(screen.getByTestId('fleet-takeover-unavailable-livingroom-tv')).toHaveTextContent(/can't be moved here/i);
  });

  it('does not offer Move here on this device\'s own row', () => {
    fleet.devices = [{ id: 'browser:browser-a', name: 'Browser A', type: 'browser', isLocal: true }];
    fleet.entries = { 'browser:browser-a': { snapshot: { state: 'playing', currentItem: { title: 'Arrival' }, meta: { playbackOwner: { ownerInstanceId: 'o', playbackRevision: 1 } } } } };
    renderFleet();
    expect(screen.queryByTestId('fleet-takeover-browser:browser-a')).toBeNull();
  });

  it('renders a Play… button on every card alongside the existing actions', () => {
    renderFleet();
    for (const id of ['livingroom-tv', 'office-tv']) {
      expect(screen.getByTestId(`fleet-card-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`fleet-peek-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`fleet-state-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`fleet-play-${id}`)).toHaveTextContent('Play…');
    }
  });

  it('opens the inline picker for THAT card on tap, and toggles it closed on a second tap', () => {
    renderFleet();
    expect(screen.queryByTestId('mock-play-picker-livingroom-tv')).toBeNull();

    const opener = screen.getByTestId('fleet-play-livingroom-tv');
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('mock-play-picker-livingroom-tv')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-play-picker-office-tv')).toBeNull();

    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('mock-play-picker-livingroom-tv')).toBeNull();
  });

  it('collapses the panel when the picker asks to close', () => {
    renderFleet();
    fireEvent.click(screen.getByTestId('fleet-play-office-tv'));
    expect(screen.getByTestId('mock-play-picker-office-tv')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mock-play-picker-close-office-tv'));
    expect(screen.queryByTestId('mock-play-picker-office-tv')).toBeNull();
  });

  it('offers inline Pause and Stop which route to that browser controller', () => {
    const pause = vi.fn();
    const stop = vi.fn();
    getController.mockReturnValue({ transport: { pause, stop } });
    fleet.devices = [{ id: 'browser:wall', name: 'Kitchen tablet', type: 'browser' }];
    fleet.entries = { 'browser:wall': { snapshot: { state: 'playing', currentItem: { title: 'Arrival' } } } };
    renderFleet();

    fireEvent.click(screen.getByTestId('fleet-pause-browser:wall'));
    fireEvent.click(screen.getByTestId('fleet-stop-browser:wall'));
    expect(pause).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('shows house-disconnected and per-screen uncertainty copy', () => {
    fleet.connection = 'lost';
    fleet.devices = [{ id: 'browser:wall', name: 'Kitchen tablet', type: 'browser', state: 'uncertain' }];
    fleet.entries = {
      'browser:wall': { isStale: true, lastSeenAt: '2026-09-22T12:00:00.000Z', snapshot: { state: 'paused' } },
    };
    renderFleet();
    expect(screen.getByTestId('fleet-connection-warning')).toHaveTextContent('lost touch');
    expect(screen.getByTestId('fleet-state-browser:wall')).toHaveTextContent('Uncertain');
    expect(screen.getByTestId('fleet-uncertain-browser:wall')).toHaveTextContent('may not be confirmed');
    expect(screen.getByTestId('fleet-card-browser:wall')).toHaveTextContent('Last heard');
  });

  it('labels a physical screen by its merged fleet state, so a silent TV reads Uncertain, not Playing', () => {
    // mergeCanonicalFleetState turns two minutes of silence into
    // `device.state: 'uncertain'` (and sorts it there); the card must read
    // the same merged state rather than re-deriving it from the raw snapshot.
    fleet.devices = [{ id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', state: 'uncertain' }];
    fleet.entries = { 'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Bluey' } } } };
    renderFleet();
    expect(screen.getByTestId('fleet-state-livingroom-tv')).toHaveTextContent('Uncertain');
  });

  it('still labels an offline physical screen Offline over its merged state', () => {
    fleet.devices = [{ id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', state: 'off' }];
    fleet.entries = { 'livingroom-tv': { offline: true, snapshot: { state: 'playing' } } };
    renderFleet();
    expect(screen.getByTestId('fleet-state-livingroom-tv')).toHaveTextContent('Off — last seen playing');
  });
});

describe('FleetView before the house has answered', () => {
  const nothingClaimed = () => {
    expect(screen.getByTestId('fleet-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-connection-warning')).toBeNull();
    expect(screen.queryByText(/Every screen is off/)).toBeNull();
    expect(screen.queryByTestId('fleet-card-office-tv')).toBeNull();
  };

  it('shows the skeleton, no banner and no "every screen is off" while connecting', () => {
    fleet.connection = 'connecting';
    fleet.statesSettled = false;
    renderFleet();
    nothingClaimed();
  });

  it('keeps the skeleton while connected screens have still to answer, and while the named screens are read', () => {
    fleet.statesSettled = false;
    const view = renderFleet();
    nothingClaimed();
    view.unmount();
    fleet.statesSettled = true;
    fleet.registryLoaded = false;
    renderFleet();
    nothingClaimed();
  });

  it('says the house is out of touch above the skeleton, before the list is in', () => {
    fleet.connection = 'lost';
    fleet.loading = true;
    fleet.statesSettled = false;
    renderFleet();
    const banner = screen.getByTestId('fleet-connection-warning');
    expect(banner.compareDocumentPosition(screen.getByTestId('fleet-loading')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves the skeleton when the list of screens never arrives, says which read it was and offers it again', () => {
    fleet.connection = 'lost';
    fleet.loading = true;
    fleet.statesSettled = false;
    fleet.unread = { list: true, names: false };
    renderFleet();
    expect(screen.queryByTestId('fleet-loading')).toBeNull();
    expect(screen.getByTestId('fleet-error')).toHaveTextContent('Couldn’t read the list of screens');
    expect(screen.getByTestId('fleet-connection-warning')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retryList).toHaveBeenCalledTimes(1);
  });

  it('shows the screens without their household names when those never arrive, says so and offers them again', () => {
    fleet.registryLoaded = false;
    fleet.unread = { list: false, names: true };
    renderFleet();
    expect(screen.getByTestId('fleet-card-office-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-names-unread')).toHaveTextContent('Couldn’t read the names and rooms');
    fireEvent.click(within(screen.getByTestId('fleet-names-unread')).getByRole('button', { name: 'Try again' }));
    expect(refreshNames).toHaveBeenCalledTimes(1);
  });

  it('claims nothing of screens it has never had an answer about', () => {
    fleet.connection = 'lost';
    fleet.statesKnown = false;
    renderFleet();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Not known yet what is on');
    expect(screen.queryByText(/off or not heard from|Nothing is playing|Not reporting/i)).toBeNull();
    for (const id of ['livingroom-tv', 'office-tv']) expect(screen.getByTestId(`fleet-state-${id}`)).toHaveTextContent('Not known');
  });

  it('says at once that the list could not be read, without waiting for any screen', () => {
    fleet.statesSettled = false;
    fleet.registryLoaded = false;
    fleet.error = new Error('Device service unavailable');
    renderFleet();
    expect(screen.getByTestId('fleet-error')).toBeInTheDocument();
  });

  it('gives no warning on a connection that is still being made, even over a settled list', () => {
    fleet.connection = 'connecting';
    renderFleet();
    expect(screen.getByTestId('fleet-view')).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-connection-warning')).toBeNull();
  });
});

// The fold is for a phone: a wide window has room for every screen.
function windowIs(wide) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: wide, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
}

describe('FleetView: smart long list', () => {
  const house = () => [
    { id: 'kitchen', name: 'Kitchen', state: 'playing', displayState: 'playing' },
    { id: 'office-tv', name: 'Office TV', state: 'idle', displayState: 'idle' },
    { id: 'den-tv', name: 'Den TV', state: 'off', displayState: 'off' },
    { id: 'garage-tv', name: 'Garage TV', state: 'unknown', displayState: 'unknown' },
  ];
  afterEach(() => vi.restoreAllMocks());

  it('on a phone leads with screens that are on; off and never-heard screens wait under one control that names them', () => {
    windowIs(false);
    fleet.devices = house();
    renderFleet();
    expect(screen.getByTestId('fleet-card-kitchen')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-office-tv')).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-card-den-tv')).toBeNull();
    expect(screen.getByTestId('fleet-more')).toHaveTextContent('Off or not heard from (2)');
    expect(screen.getByTestId('fleet-off-names')).toHaveTextContent('Den TV, Garage TV');
    fireEvent.click(screen.getByTestId('fleet-more'));
    expect(screen.getByTestId('fleet-card-den-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-garage-tv')).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-off-names')).toBeNull();
  });

  it('on a wide window lists the off screens too, under their own heading, with no control to open', () => {
    windowIs(true);
    fleet.devices = house();
    renderFleet();
    expect(screen.queryByTestId('fleet-more')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Off or not heard from' })).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-den-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-garage-tv')).toBeInTheDocument();
  });

  it('shows every screen when none is on, and says so once beside the title', () => {
    windowIs(false);
    fleet.devices = house().slice(2);
    renderFleet();
    expect(screen.queryByTestId('fleet-more')).toBeNull();
    expect(screen.getByTestId('fleet-card-den-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-garage-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Every screen is off or not heard from');
  });
});

describe('FleetView: what is on leads, the rest are lines by room', () => {
  it('shows a playing screen large with one main action, and drops the idle summary', () => {
    fleet.devices = [
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room', state: 'playing', displayState: 'playing' },
      { id: 'office-tv', name: 'Office TV', type: 'linux-pc', location: 'Office', state: 'idle', displayState: 'idle' },
    ];
    fleet.entries = { 'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Arrival', contentId: 'plex:55854' } } } };
    renderFleet();
    const now = screen.getByRole('list', { name: 'On now' });
    expect(within(now).getByTestId('fleet-card-livingroom-tv')).toHaveClass('fleet-card--now');
    expect(within(now).getByTestId('fleet-pause-livingroom-tv')).toHaveClass('fleet-act--main');
    expect(within(now).queryByTestId('fleet-card-office-tv')).toBeNull();
    expect(screen.getByTestId('fleet-card-office-tv')).toHaveClass('fleet-card--row');
    expect(screen.queryByTestId('fleet-summary')).toBeNull();
  });

  it('says Nothing is playing when screens are on but idle, and groups them by room with the screens people watch first', () => {
    fleet.devices = [
      { id: 'speaker-a', name: 'Bedroom Speaker', type: 'speaker', location: 'Bedroom', state: 'idle', displayState: 'idle' },
      { id: 'phone', name: 'Phone', type: 'phone', state: 'idle', displayState: 'idle' },
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room', state: 'idle', displayState: 'idle' },
    ];
    renderFleet();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Nothing is playing');
    // The first screen people watch leads, large; the rest are lines by room.
    expect(within(screen.getByTestId('fleet-first')).getByTestId('fleet-card-livingroom-tv')).toHaveClass('fleet-card--now');
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Bedroom', 'Not in a room']);
  });

  it.each([['phone', false], ['wide window', true]])('keeps every screen in its place on a %s as one after another reports, while nothing plays', (_, wide) => {
    windowIs(wide);
    const rooms = [['den-tv', 'Den', 'shield-tv'], ['hall-tablet', 'Hall', 'android-tablet'], ['office-screen', 'Office', 'linux-pc'], ['porch-speaker', 'Porch', 'speaker']];
    const withStates = (states) => rooms.map(([id, location, type]) => ({ id, name: id, location, type, state: states[id] ?? 'unknown', displayState: states[id] ?? 'unknown' }));
    const order = () => screen.getAllByTestId(/^fleet-card-/).map((card) => card.dataset.testid);
    const seen = [{}, { 'porch-speaker': 'idle' }, { 'porch-speaker': 'idle', 'hall-tablet': 'off' }, { 'porch-speaker': 'uncertain', 'den-tv': 'idle' }].map((states) => {
      // The provider hands the list over most alive first; the page has its own order.
      fleet.devices = withStates(states).sort((a, b) => (a.state === 'unknown') - (b.state === 'unknown'));
      const view = renderFleet();
      const cards = order();
      expect(screen.queryByTestId('fleet-more')).toBeNull();
      view.unmount();
      return cards;
    });
    expect(seen[0]).toHaveLength(4);
    for (const cards of seen) expect(cards).toEqual(seen[0]);
    vi.restoreAllMocks();
  });

  it('tells off from not reporting on sight with nothing on, and one screen changing changes only its own line', () => {
    const house = (porch) => [['den-tv', 'Den', 'shield-tv', 'unknown'], ['hall-tablet', 'Hall', 'android-tablet', 'off'], ['office-screen', 'Office', 'linux-pc', 'unknown'], ['porch-speaker', 'Porch', 'speaker', porch]]
      .map(([id, location, type, state]) => ({ id, name: id, location, type, state, displayState: state }));
    const lines = (porch) => {
      fleet.devices = house(porch);
      const view = renderFleet();
      for (const [id, label] of [['hall-tablet', 'Off'], ['office-screen', 'Not reporting']]) {
        expect(screen.getByTestId(`fleet-state-${id}`).textContent).toBe(label);
        expect(screen.getByTestId(`fleet-state-${id}`)).not.toHaveClass('fleet-sr');
      }
      const drawn = Object.fromEntries(screen.getAllByTestId(/^fleet-card-/).map((card) => [card.dataset.testid, card.outerHTML.replace(/mantine-[a-z0-9]+/g, '')]));
      view.unmount();
      return drawn;
    };
    const { 'fleet-card-porch-speaker': before, ...others } = lines('unknown');
    const { 'fleet-card-porch-speaker': after, ...othersAfter } = lines('idle');
    expect(after).not.toBe(before);
    expect(othersAfter).toEqual(others);
  });

  it('marks what was last known of a screen in use as out of date', () => {
    fleet.activities = new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now(), stale: true,
      activities: [{ id: 'l', schema: 'learning.session', version: 1, label: 'Learning', primary: true, payload: { courseId: 'math', phase: 'quiz' } }] }]]);
    renderFleet();
    expect(within(screen.getByRole('list', { name: 'On now' })).getByTestId('fleet-card-office-tv')).toHaveTextContent('Out of date');
  });

  it('says of a screen nobody has heard from that it is not reporting, beside others that are on', () => {
    fleet.devices = [
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', state: 'idle', displayState: 'idle' },
      { id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'unknown', displayState: 'unknown' },
    ];
    renderFleet();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Nothing is playing');
    expect(screen.getByTestId('fleet-state-office-tv')).toHaveTextContent('Not reporting');
    expect(screen.getByTestId('fleet-state-office-tv')).not.toHaveClass('fleet-sr');
  });

  it('the screen that leads a house with nothing on says what it last played; a line does not', () => {
    fleet.devices = [
      { id: 'speaker-a', name: 'Bedroom Speaker', type: 'speaker', location: 'Bedroom', state: 'idle', displayState: 'idle' },
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room', state: 'idle', displayState: 'idle' },
    ];
    lastPlayed.byId = {
      'livingroom-tv': { contentId: 'plex:1', title: 'Arrival', startedAt: new Date().toISOString() },
      'speaker-a': { contentId: 'plex:2', title: 'Lullabies', startedAt: new Date().toISOString() },
    };
    renderFleet();
    expect(screen.getByTestId('fleet-last-on-livingroom-tv')).toHaveTextContent(/Last on\s*Arrival\s*Today/);
    expect(screen.queryByTestId('fleet-last-on-speaker-a')).toBeNull();
  });

  it('keeps one filled button: Play something… while nothing plays, then the first playing screen\'s Pause', () => {
    fleet.devices = [
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room', state: 'idle', displayState: 'idle' },
      { id: 'office-tv', name: 'Office TV', type: 'linux-pc', location: 'Office', state: 'idle', displayState: 'idle' },
    ];
    const view = renderFleet();
    expect(screen.getByTestId('fleet-play-something')).toHaveClass('fleet-act--main');
    view.unmount();

    fleet.devices = fleet.devices.map(d => ({ ...d, state: 'playing', displayState: 'playing' }));
    fleet.entries = {
      'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Arrival', contentId: 'plex:1' } } },
      'office-tv': { snapshot: { state: 'playing', currentItem: { title: 'Dune', contentId: 'plex:2' } } },
    };
    renderFleet();
    expect(screen.getByTestId('fleet-play-something')).not.toHaveClass('fleet-act--main');
    expect(screen.getByTestId('fleet-pause-livingroom-tv')).toHaveClass('fleet-act--main');
    expect(screen.getByTestId('fleet-pause-office-tv')).toHaveClass('fleet-act--second');
    expect(screen.getByTestId('fleet-pause-office-tv')).not.toHaveClass('fleet-act--main');
  });

  it('Play something… asks which screen, the ones that are on first, and opens the picker for the one chosen', async () => {
    fleet.devices = [
      { id: 'den-tv', name: 'Den TV', type: 'shield-tv', location: 'Den', state: 'off', displayState: 'off' },
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room', state: 'idle', displayState: 'idle' },
      { id: 'office-tv', name: 'Office TV', type: 'linux-pc', location: 'Office', state: 'idle', displayState: 'idle' },
    ];
    renderFleet();
    fireEvent.click(screen.getByTestId('fleet-play-something'));
    const menu = await screen.findByTestId('fleet-play-menu');
    expect(within(menu).getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Living Room TV · Living Room', 'Office TV · Office', 'Den TV · Den']);
    fireEvent.click(within(menu).getByTestId('fleet-play-on-office-tv'));
    expect(within(screen.getByTestId('fleet-top-picker')).getByTestId('mock-play-picker-office-tv')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mock-play-picker-close-office-tv'));
    expect(screen.queryByTestId('fleet-top-picker')).toBeNull();
  });

  it('the name of a device opens its Remote', () => {
    renderFleet();
    expect(screen.getByRole('button', { name: /Remote: Living Room TV/ })).toBe(screen.getByTestId('fleet-peek-livingroom-tv'));
  });
});
