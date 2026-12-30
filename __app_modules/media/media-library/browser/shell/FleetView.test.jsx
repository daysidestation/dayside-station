// frontend/src/modules/Media/shell/FleetView.test.jsx
// The Devices page: what is on and its controls, and a way to find something for each device.
import React from 'react';
import readerCases from '../../../../../shared/contracts/device-activity/reader-cases.json';
import { readSnapshot } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const fleet = { devices: [], entries: {}, reads: {} };
const nothing = new Map();
const store = { subscribeAll: () => () => {}, getAll: () => nothing };
const push = vi.fn();
const run = vi.fn();
const readPaths = [];
const openSearchFor = vi.fn();
const refresh = vi.fn();
const retryList = vi.fn();
const refreshNames = vi.fn();
const getController = vi.fn();
const moveHere = vi.fn(async () => ({ ok: true }));
vi.mock("../household/useMoveHere.js", () => ({ useMoveHere: () => moveHere }));

vi.mock("../fleet/useFleetContext.js", () => ({
  useFleetContext: () => ({ devices: fleet.devices, activities: fleet.activities, activityAccess: fleet.activityAccess, loading: fleet.loading, error: fleet.error, refreshFailed: fleet.refreshFailed, store, entries: new Map(Object.entries(fleet.entries)), connection: fleet.connection, registry: { loaded: fleet.registryLoaded, refresh: refreshNames }, statesSettled: fleet.statesSettled, statesKnown: fleet.statesKnown, unread: fleet.unread, retryList, refresh }),
}));
vi.mock("../fleet/useDevice.js", () => ({
  useDevice: (deviceId) => ({
    device: fleet.devices.find((d) => d.id === deviceId) ?? null,
    entry: fleet.entries[deviceId] ?? null,
  }),
}));
vi.mock("./NavProvider.jsx", () => ({
  useNav: () => ({ push, view: 'devices', area: 'devices', goToArea: () => {} }),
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
vi.mock("../household/useItemVerbs.jsx", () => ({ useItemVerbs: () => ({ run, overlays: null }) }));
vi.mock("../../../../../frontend/src/lib/hooks/useApiResource.js", async (original) => ({ ...(await original()), useApiResource: (path) => {
  readPaths.push(path);
  return { data: null, loading: false, error: null, reload: () => {}, ...fleet.reads[/carry-on|recent/.exec(path)?.[0]] };
} }));

import { FleetView } from "./FleetView.jsx";
import { FleetIndicator } from "./FleetIndicator.jsx";
import { TabBar } from "./PrimaryNav.jsx";
import { PhoneKeepsContext } from "../cast/usePhoneKeeps.jsx";
import { SearchLauncherContext } from "./SearchLauncherContext.js";

function renderFleet(beside = null) {
  return render(
    <MantineProvider>
      <SearchLauncherContext.Provider value={{ openSearchFor }}>{beside}<FleetView /></SearchLauncherContext.Provider>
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
  fleet.reads = {};
  fleet.refreshFailed = false;
  readPaths.length = 0;
  push.mockClear();
  run.mockClear();
  fleet.error = null;
  fleet.connection = 'connected';
  fleet.registryLoaded = true;
  fleet.statesSettled = true;
  fleet.statesKnown = true;
  fleet.loading = false;
  fleet.unread = { list: false, names: false };
  openSearchFor.mockClear();
  refresh.mockClear();
  retryList.mockClear();
  refreshNames.mockClear();
  getController.mockReset();
  moveHere.mockClear();
});

describe('FleetView: what a device offers', () => {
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

  const on = (activities, over = {}) => new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now(), activities, ...over }]]);

  it('an app that says itself how it is ended takes the place of Stop, and of "Stop and turn the screen off"', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'playing', device_control: true }];
    fleet.entries = { 'office-tv': { snapshot: { sessionId: 'ps_1', state: 'playing', currentItem: { contentId: 'arcade:sample-game', format: 'game', title: 'Sample Game' } } } };
    const game = controls => on([{ id: 'g', schema: 'game.session', version: 1, label: 'Sample Game', primary: true, payload: { gameId: 'sample-game', title: 'Sample Game', phase: 'playing' },
      contexts: [{ schema: 'controlTarget', version: 1, payload: { activityId: 'g', actions: [] } }, { schema: 'controls', version: 1, payload: { activityId: 'g', items: controls } }] }]);
    fleet.activities = game([{ id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true }]);
    const view = renderFleet();
    expect(screen.getByRole('button', { name: 'Save and stop' })).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-stop-office-tv')).toBeNull();
    expect(screen.queryByTestId('fleet-stop-more-office-tv')).toBeNull();
    view.unmount();
    fleet.activities = new Map();
    const unread = renderFleet();
    expect(screen.queryByTestId('fleet-pause-office-tv')).toBeNull();
    unread.unmount();
    fleet.activities = game([]);
    renderFleet();
    expect(screen.getByTestId('fleet-stop-office-tv')).toBeInTheDocument();
  });

  it('a device with a book open is in use, and one whose read-along is paused is paused', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'paused' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'paused' } } };
    const open = duration => on([
      { id: 'r', schema: 'reading.session', version: 1, label: 'Reading', primary: true, payload: { workId: 'k:1', title: 'A book' } },
      { id: 'p', schema: 'media.playback', version: 1, label: 'Playback', payload: { state: 'paused', currentItem: { contentId: 'k:1', title: 'A book', duration } } },
    ]);
    fleet.activities = open(undefined);
    const view = renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('In use');
    expect(screen.getByRole('heading', { name: 'In use now' })).toBeInTheDocument();
    view.unmount();
    fleet.activities = open(600);
    renderFleet();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('Paused');
    expect(screen.getByRole('heading', { name: 'Paused' })).toBeInTheDocument();
  });

  it('a picture on a device puts it above; an app left open is said on its line', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'idle' }];
    const row = (schema, payload, label = 'Something') => [{ id: 'a', schema, version: 1, label, primary: true, payload }];
    fleet.activities = on(row('art.display', { title: 'A field' }));
    const view = renderFleet();
    expect(within(screen.getByRole('list', { name: 'On now' })).getByTestId('fleet-state-office-tv').textContent).toBe('In use');
    view.unmount();
    fleet.activities = on(row('app.running', { appId: 'recipes' }, 'Recipes'));
    renderFleet();
    expect(screen.queryByRole('list', { name: 'On now' })).toBeNull();
    expect(screen.getByTestId('fleet-state-office-tv').textContent).toBe('In use: Recipes');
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

  it('says "Sign in" together with the devices, never above the shape they load in', () => {
    fleet.activityAccess = { state: 'signed-out', denied: new Set(), retry: vi.fn() };
    fleet.statesSettled = false;
    const { unmount } = renderFleet();
    expect(screen.queryByTestId('fleet-signed-out')).toBeNull();
    unmount();
    fleet.statesSettled = true;
    renderFleet();
    expect(screen.getByTestId('fleet-slot')).toContainElement(screen.getByTestId('fleet-signed-out'));
  });

  it('says to sign in when signed out, and keeps every device with what it last said', async () => {
    fleet.activityAccess = { state: 'signed-out', denied: new Set(), retry: vi.fn() };
    const view = renderFleet();
    expect(screen.getByTestId('fleet-signed-out')).toHaveTextContent('Sign in to see everything your devices are doing.');
    expect(within(screen.getByTestId('fleet-signed-out')).getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.getByTestId('fleet-card-office-tv')).toBeInTheDocument();
    view.unmount();
    fleet.activityAccess = { state: 'unknown', denied: new Set(), retry: vi.fn() };
    renderFleet();
    expect(screen.queryByTestId('fleet-signed-out')).toBeNull();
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

  it('offers the list again after a failed read, and a refresh that fails keeps the list', () => {
    fleet.error = new Error('Device service unavailable');
    fleet.devices = [];
    const view = renderFleet();
    expect(screen.getByRole('heading', { name: 'Devices' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('fleet-view')).getByRole('button', { name: /retry|try again/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
    view.unmount();
    fleet.error = null;
    fleet.refreshFailed = true;
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc' }];
    renderFleet();
    expect(screen.getByTestId('fleet-card-office-tv')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeInTheDocument();
  });

  it('says there are no devices only when the list is in and empty', () => {
    fleet.devices = [];
    renderFleet();
    expect(screen.getByTestId('fleet-empty')).toHaveTextContent('No devices set up yet');
  });

  it('this browser is named, and what plays in it opens Now Playing', () => {
    fleet.devices = [{ id: 'browser:a', name: 'Study laptop', type: 'browser', isLocal: true }];
    const idle = renderFleet();
    expect(screen.getByTestId('fleet-state-browser:a')).toHaveTextContent('You are using it now');
    fireEvent.click(screen.getByTestId('fleet-peek-browser:a'));
    expect(push).toHaveBeenLastCalledWith('device', { deviceId: 'browser:a' });
    idle.unmount();
    fleet.entries = { 'browser:a': { snapshot: { state: 'playing', currentItem: { title: 'Arrival', contentId: 'plex:55854' } } } };
    renderFleet();
    expect(screen.getByTestId('fleet-card-browser:a')).toHaveTextContent('Study laptop');
    expect(screen.getByTestId('fleet-state-browser:a')).toHaveTextContent(/This (browser|phone)/);
    fireEvent.click(screen.getByTestId('fleet-peek-browser:a'));
    expect(push).toHaveBeenLastCalledWith('now-playing', {});
  });

  it('HOUSE.2a/AC4: Move here on an active row hands that screen\'s playback to this device', () => {
    fleet.entries = { 'livingroom-tv': { snapshot: {
      state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:9' },
      meta: { playbackOwner: { ownerInstanceId: 'o1', playbackRevision: 2 } },
    } } };
    renderFleet();
    const button = screen.getByTestId('fleet-takeover-livingroom-tv');
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent(/^Move to this (browser|phone)$/);
    expect(screen.queryByTestId('fleet-takeover-unavailable-livingroom-tv')).toBeNull();
    fireEvent.click(button);
    expect(moveHere).toHaveBeenCalledWith('livingroom-tv', { contentId: 'plex:9', title: 'Bluey' });
  });

  it('says why Move here is unavailable when the screen carries no playback-owner identity', () => {
    fleet.entries = { 'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Bluey' } } } };
    renderFleet();
    expect(screen.getByTestId('fleet-takeover-livingroom-tv')).toBeDisabled();
    expect(screen.getByTestId('fleet-takeover-unavailable-livingroom-tv')).toHaveTextContent(/can’t be moved/);
  });

  it('does not offer Move here on this device\'s own row', () => {
    fleet.devices = [{ id: 'browser:browser-a', name: 'Browser A', type: 'browser', isLocal: true }];
    fleet.entries = { 'browser:browser-a': { snapshot: { state: 'playing', currentItem: { title: 'Arrival' }, meta: { playbackOwner: { ownerInstanceId: 'o', playbackRevision: 1 } } } } };
    renderFleet();
    expect(screen.queryByTestId('fleet-takeover-browser:browser-a')).toBeNull();
  });

  it('gives every device that can take something its own way to find it, by the id that is playing there', () => {
    fleet.devices = [
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv' },
      { id: 'speaker-a', name: 'Hall panel', type: 'linux-pc', fleet: true },
      { id: 'browser:old1', sourceId: 'browser:new1', name: 'Kitchen tablet', type: 'browser' },
    ];
    renderFleet();
    expect(screen.queryByTestId('fleet-play-something')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Find something to play on Hall panel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Find something to play on Living Room TV' })).toBeInTheDocument();
    const magnifier = screen.getByRole('button', { name: 'Find something to play on Kitchen tablet' });
    fireEvent.click(magnifier);
    expect(openSearchFor).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'browser:new1', name: 'Kitchen tablet' }));
    expect(openSearchFor.mock.calls[0][0].returnFocusRef.current).toBe(magnifier);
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

  it('out of touch, nothing is claimed to play: a device says when it was last heard', () => {
    fleet.connection = 'lost';
    fleet.devices = [{ id: 'browser:wall', name: 'Kitchen tablet', type: 'browser', state: 'uncertain' }];
    fleet.entries = { 'browser:wall': { isStale: true, receivedAt: Date.now() - 6 * 60_000, snapshot: { state: 'paused' } } };
    renderFleet();
    expect(screen.getByTestId('fleet-connection-warning')).toHaveTextContent('lost touch');
    expect(screen.getByTestId('fleet-state-browser:wall')).toHaveTextContent('Not sure, last heard 6 min ago');
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('What is on is not known.');
  });

  it('says that nothing is playing only when every device has said so', () => {
    const summary = (states, connection = 'connected') => {
      fleet.connection = connection;
      fleet.devices = states.map((state, i) => ({ id: `d${i}`, name: `D ${i}`, type: 'shield-tv', state }));
      const view = renderFleet();
      const words = screen.getByTestId('fleet-summary').textContent;
      view.unmount();
      return words;
    };
    expect(summary(['idle', 'off'])).toBe('Nothing is playing.');
    expect(summary(['idle', 'off'], 'lost')).toBe('What is on is not known.');
    expect(summary(['unknown', 'unknown'])).toBe('What is on is not known.');
    expect(summary(['idle', 'unknown'])).toBe('Nothing is known to be playing.');
  });

  it('keeps the keyboard on a device whose card becomes a line, and back', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'playing' }, { id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'idle' }];
    fleet.entries = { 'office-tv': playing('Dune', 'plex:2') };
    const page = () => <MantineProvider><SearchLauncherContext.Provider value={{ openSearchFor }}><FleetView /></SearchLauncherContext.Provider></MantineProvider>;
    const view = render(page());
    screen.getByTestId('fleet-pause-office-tv').focus();
    fleet.devices = fleet.devices.map((device) => ({ ...device, state: 'idle' }));
    fleet.entries = {};
    view.rerender(page());
    expect(screen.getByTestId('fleet-peek-office-tv')).toHaveFocus();
    fleet.devices = fleet.devices.map((device) => (device.id === 'office-tv' ? { ...device, state: 'playing' } : device));
    fleet.entries = { 'office-tv': playing('Dune', 'plex:2') };
    view.rerender(page());
    expect(screen.getByTestId('fleet-pause-office-tv')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-peek-office-tv')).toHaveFocus();
  });

  it('a device not heard from differs from one that is on and one that is off, in words and in mark', () => {
    const DAY = 86_400_000;
    const day = new Date(Date.now() - 3 * DAY).toLocaleDateString([], { weekday: 'long' });
    fleet.devices = [['on', 'idle'], ['off', 'off'], ['gone', 'unknown'], ['never', 'unknown']].map(([id, state]) => ({ id, name: id, type: 'speaker', state }));
    fleet.entries = { gone: { receivedAt: Date.now() - 3 * DAY, isStale: true, snapshot: { state: 'idle' } } };
    renderFleet();
    const line = (id) => [screen.getByTestId(`fleet-state-${id}`).textContent, screen.getByTestId(`fleet-card-${id}`).dataset.is, !!screen.queryByTestId(`fleet-unsure-${id}`)];
    expect(line('on')).toEqual(['On', 'on', false]);
    expect(line('off')).toEqual(['Off', 'off', false]);
    expect(line('gone')).toEqual([`Not heard from since ${day}`, 'unsure', true]);
    expect(line('never')).toEqual(['Not reporting', 'unsure', true]);
  });

  it('an offline device is Off, whatever it last said', () => {
    fleet.devices = [{ id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', state: 'off' }];
    fleet.entries = { 'livingroom-tv': { offline: true, snapshot: { state: 'playing' } } };
    renderFleet();
    expect(screen.getByTestId('fleet-state-livingroom-tv')).toHaveTextContent(/^Off$/);
  });

  it('a removed device that still plays can be stopped, says that it was removed, and is offered nothing new', () => {
    fleet.devices = [{ id: 'old-tv', name: 'Old TV', type: 'shield-tv', state: 'playing', removed: true }];
    fleet.entries = { 'old-tv': { receivedAt: Date.now(), snapshot: { sessionId: 's', state: 'playing', currentItem: { contentId: 'plex:1', title: 'Up' } } } };
    renderFleet();
    expect(screen.getByTestId('fleet-state-old-tv')).toHaveTextContent(/removed from your devices$/);
    expect(screen.getByRole('button', { name: /^Stop/ })).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-find-old-tv')).toBeNull();
  });

  it('what a phone keeps is a link in those words, with the count once it is known', () => {
    fleet.devices = [{ id: 'browser:p', name: 'Phone', type: 'phone', kind: 'phone', state: 'idle' }];
    const { unmount } = renderFleet();
    expect(screen.getByRole('button', { name: 'Kept on this phone: Phone' })).toHaveTextContent(/^Kept on this phone$/);
    unmount();
    const watch = vi.fn(() => () => {});
    const views = { 'browser:p': { installs: [{ installId: 'a', current: true }], kept: { a: { items: [{ contentId: 'x', state: 'ready' }, { contentId: 'y', state: 'ready' }, { contentId: 'z', state: 'removed' }] } } } };
    render(<PhoneKeepsContext.Provider value={{ views, watch }}><MantineProvider><FleetView /></MantineProvider></PhoneKeepsContext.Provider>);
    expect(watch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Kept on this phone (2): Phone' }));
    expect(push).toHaveBeenLastCalledWith('kept', { deviceId: 'browser:p' });
  });

  it('two devices of one name are told apart by when each was last heard', () => {
    fleet.devices = ['a', 'b'].map((id) => ({ id: `browser:${id}`, name: null, type: 'browser', state: 'idle' }));
    fleet.entries = { 'browser:a': { receivedAt: Date.now() - 2 * 60_000, snapshot: { state: 'idle' } }, 'browser:b': { receivedAt: Date.now() - 40 * 60_000, snapshot: { state: 'idle' } } };
    renderFleet();
    expect(screen.getByTestId('fleet-state-browser:a')).toHaveTextContent('last heard 2 min ago');
    expect(screen.getByTestId('fleet-state-browser:b')).toHaveTextContent('last heard 40 min ago');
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
    fleet.devices = [];
    fleet.statesSettled = false;
    renderFleet();
    const banner = screen.getByTestId('fleet-connection-warning');
    expect(banner.compareDocumentPosition(screen.getByTestId('fleet-loading')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves the skeleton when the list of screens never arrives, says which read it was and offers it again', () => {
    fleet.connection = 'lost';
    fleet.loading = true;
    fleet.devices = [];
    fleet.statesSettled = false;
    fleet.unread = { list: true, names: false };
    renderFleet();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load your devices');
    expect(screen.getByTestId('fleet-connection-warning')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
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
    fleet.devices = [];
    renderFleet();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load your devices');
  });

  it('gives no warning on a connection that is still being made, even over a settled list', () => {
    fleet.connection = 'connecting';
    renderFleet();
    expect(screen.getByTestId('fleet-view')).toBeInTheDocument();
    expect(screen.queryByTestId('fleet-connection-warning')).toBeNull();
  });
});

function windowIs(wide) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: wide, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
}
const playing = (title, contentId) => ({ snapshot: { state: 'playing', currentItem: { title, contentId, duration: 3600 }, position: 600 } });

describe('FleetView: what is on leads, then every device', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says of the item it names how far it is, not of the next one', () => {
    fleet.devices = [{ id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'playing' }];
    fleet.entries = { 'den-tv': playing('Dune', 'plex:2') };
    const payload = { state: 'playing', position: 1800, currentItem: { contentId: 'plex:1', title: 'Arrival', duration: 3600 } };
    fleet.activities = new Map([['den-tv', { version: 1, revision: 2, status: { reachable: true }, lastContactAt: Date.now(), activities: [{ id: 'p', schema: 'media.playback', version: 1, label: 'Arrival', primary: true, payload }] }]]);
    renderFleet();
    const card = within(screen.getByTestId('fleet-card-den-tv'));
    expect(card.getByText('Arrival')).toBeInTheDocument();
    expect(card.getByText('30 min left')).toBeInTheDocument();
  });

  it('does not call it at its beginning once the device has stopped', () => {
    fleet.devices = [{ id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'idle' }];
    fleet.entries = { 'den-tv': { snapshot: { state: 'idle', currentItem: null, position: 0 } } };
    const payload = { state: 'playing', position: 1800, currentItem: { contentId: 'plex:1', title: 'Arrival', duration: 3600 } };
    fleet.activities = new Map([['den-tv', { version: 1, revision: 2, status: { reachable: true }, lastContactAt: Date.now(), activities: [{ id: 'p', schema: 'media.playback', version: 1, label: 'Arrival', primary: true, payload }] }]]);
    renderFleet();
    expect(within(screen.getByTestId('fleet-card-den-tv')).getByText('30 min left')).toBeInTheDocument();
  });

  it('shows a playing device large with one main action, and the others in their groups', () => {
    fleet.devices = [
      { id: 'speaker-a', name: 'Bedroom Speaker', type: 'speaker', state: 'idle' },
      { id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'playing' },
      { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', state: 'playing' },
      { id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'off' },
    ];
    fleet.entries = { 'livingroom-tv': playing('Arrival', 'plex:1'), 'office-tv': playing('Dune', 'plex:2') };
    renderFleet();
    const now = within(screen.getByRole('list', { name: 'On now' }));
    const cards = now.getAllByTestId(/^fleet-card-/);
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => within(card).getByTestId(/^fleet-pause-/).classList.contains('fleet-act--main'))).toEqual([true, false]);
    expect(now.getAllByText('50 min left')).toHaveLength(2);
    expect(screen.queryByTestId('fleet-summary')).toBeNull();
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Devices', 'Playing now', 'Play something on', 'TVs, tablets and computers', 'Speakers and headphones']);
    expect(within(screen.getByTestId('fleet-group-screens')).getByTestId('fleet-card-den-tv')).toBeInTheDocument();
  });

  it('says Nothing is playing, and lists devices that are off with the rest', () => {
    fleet.devices = [{ id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'off' }, { id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'idle' }];
    renderFleet();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Nothing is playing.');
    expect(screen.getByTestId('fleet-card-den-tv')).toBeInTheDocument();
    expect(document.querySelectorAll('.fleet-act--main')).toHaveLength(0);
  });

  it('keeps every device in its place as one after another reports', () => {
    const rooms = [['den-tv', 'shield-tv'], ['hall-tablet', 'android-tablet'], ['office-screen', 'linux-pc'], ['porch-speaker', 'speaker']];
    const seen = [{}, { 'porch-speaker': 'idle' }, { 'hall-tablet': 'off' }, { 'porch-speaker': 'uncertain', 'den-tv': 'idle' }].map((states) => {
      // The provider hands the list over most alive first; the page has its own order.
      fleet.devices = rooms.map(([id, type]) => ({ id, name: id, type, state: states[id] ?? 'unknown' })).sort((a, b) => (a.state === 'unknown') - (b.state === 'unknown'));
      const view = renderFleet();
      const cards = screen.getAllByTestId(/^fleet-card-/).map((card) => card.dataset.testid);
      view.unmount();
      return cards;
    });
    expect(seen[0]).toHaveLength(4);
    for (const cards of seen) expect(cards).toEqual(seen[0]);
  });

  it('what was in use when last heard is on its line, not above', () => {
    fleet.activities = new Map([['office-tv', { version: 1, deviceId: 'office-tv', revision: 2, status: {}, lastContactAt: Date.now() - 20 * 60_000, stale: true,
      activities: [{ id: 'l', schema: 'learning.session', version: 1, label: 'Learning', primary: true, payload: { courseId: 'math', phase: 'quiz' } }] }]]);
    renderFleet();
    expect(screen.queryByRole('list', { name: 'On now' })).toBeNull();
    expect(screen.getByTestId('fleet-state-office-tv')).toHaveTextContent('Not sure, last heard 20 min ago');
  });

  it('a place nobody has told is not drawn as the beginning', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'playing' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'playing', currentItem: { title: 'Dune', contentId: 'plex:2', duration: 3600 } } } };
    renderFleet();
    expect(screen.getByRole('list', { name: 'On now' })).toHaveTextContent('Dune');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText('0:00')).toBeNull();
  });

  it('a device whose Stop was asked has nothing left to pause, seek or turn up', () => {
    fleet.devices = [{ id: 'office-tv', name: 'Office TV', type: 'linux-pc', state: 'idle' }];
    fleet.entries = { 'office-tv': { snapshot: { state: 'idle', currentItem: { title: 'Dune', contentId: 'plex:2', duration: 3600 }, config: { volume: 40 } } } };
    renderFleet();
    expect(screen.queryByRole('list', { name: 'On now' })).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('fleet-volume-office-tv')).toBeNull();
  });
});

describe('FleetView from 900 px: stopped partway, and what each device last played', () => {
  const yesterday = () => { const d = new Date(Date.now() - 86_400_000); d.setHours(21, 0, 0, 0); return d.toISOString(); };
  const partway = (n) => ({ contentId: `plex:${n}`, title: `Film ${n}`, type: 'movie', reason: 'unfinished', lastPlayed: yesterday(),
    spots: [{ deviceId: 'fleet:livingroom-tv', playhead: 3000, duration: 3600, open: true, lastPlayed: yesterday() }] });
  beforeEach(() => {
    localStorage.clear();
    windowIs(true);
    fleet.reads = { 'carry-on': { data: { items: [partway(1), partway(2), partway(3)] } }, recent: { data: { items: [{ contentId: 'files:news/20261222.mp4', title: '20261222', parentTitle: 'Morning News', playedOn: { deviceId: 'fleet:livingroom-tv' }, lastPlayed: yesterday() }] } } };
  });
  afterEach(() => vi.restoreAllMocks());

  it('goes on with it on the device it stopped on; the first is the page\'s one filled button', () => {
    renderFleet();
    const first = within(screen.getByTestId('fleet-partway-plex:1'));
    expect(first.getByText('10 min left · Stopped last night')).toBeInTheDocument();
    fireEvent.click(first.getByRole('button', { name: 'Resume on Living Room TV' }));
    expect(run).toHaveBeenCalledWith('playNow', expect.objectContaining({ id: 'plex:1' }), expect.objectContaining({ targetIds: ['livingroom-tv'], entryPoint: { point: 'devices', section: 'stopped-partway', position: 0 } }));
    expect(document.querySelectorAll('.fleet-act--main')).toHaveLength(1);
    expect(screen.getByTestId('fleet-last-livingroom-tv')).toHaveTextContent('Last: Morning News, Dec 22, 2026 · last night');
  });

  it('three cards at most beside what plays, and none of them filled', () => {
    fleet.devices.push({ id: 'den-tv', name: 'Den TV', type: 'shield-tv', state: 'playing' });
    fleet.entries = { 'den-tv': playing('Arrival', 'plex:9') };
    renderFleet();
    expect(screen.getAllByTestId(/^fleet-partway-/)).toHaveLength(2);
    expect(document.querySelectorAll('.fleet-act--main')).toHaveLength(1);
    expect(screen.getByTestId('fleet-pause-den-tv')).toHaveClass('fleet-act--main');
  });

  it('waits and fails by itself, and says nothing when there is nothing', () => {
    fleet.reads['carry-on'] = { data: null, loading: true };
    const waiting = renderFleet();
    expect(screen.getByTestId('fleet-card-office-tv')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Stopped partway', hidden: true })).toBeInTheDocument();
    waiting.unmount();
    const reload = vi.fn();
    fleet.reads['carry-on'] = { data: null, error: new Error('no'), reload };
    const failed = renderFleet();
    fireEvent.click(within(screen.getByTestId('fleet-partway')).getByRole('button', { name: /retry|try again/i }));
    expect(reload).toHaveBeenCalled();
    failed.unmount();
    fleet.reads['carry-on'] = { data: { items: [] } };
    renderFleet();
    expect(screen.queryByText('Stopped partway')).toBeNull();
  });

  it('a read that never answers fails in its own room, and Retry asks again', () => {
    vi.useFakeTimers();
    try {
      const reload = vi.fn();
      fleet.reads['carry-on'] = { data: null, loading: true, reload };
      renderFleet();
      act(() => { vi.advanceTimersByTime(15_100); });
      const region = within(screen.getByTestId('fleet-partway'));
      expect(region.getByRole('alert')).toHaveTextContent('Couldn’t load what was stopped partway');
      expect(region.getByRole('heading', { name: 'Stopped partway', hidden: true })).toBeInTheDocument();
      fireEvent.click(region.getByRole('button', { name: 'Retry' }));
      expect(reload).toHaveBeenCalled();
      expect(region.queryByRole('alert')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('a phone reads neither: Today has them', () => {
    windowIs(false);
    renderFleet();
    expect(screen.queryByTestId('fleet-partway')).toBeNull();
    expect(readPaths.filter(Boolean)).toEqual([]);
  });
});

// The header, the phone's Devices button and the page read one summary, so they never disagree.
describe('header, phone mark and page tell one story', () => {
  const told = () => {
    const view = renderFleet(<><FleetIndicator /><TabBar /></>);
    const story = [screen.queryByTestId('house-indicator')?.querySelector('.media-house-long').textContent ?? null, screen.getByTestId('app-tab-devices').getAttribute('aria-label') ?? screen.getByTestId('app-tab-devices').textContent,
      screen.queryByTestId('fleet-summary')?.textContent ?? screen.getAllByRole('heading', { level: 2 })[0].textContent, screen.queryByRole('list', { name: 'On now' })?.querySelectorAll(':scope > li').length ?? 0];
    view.unmount();
    return story;
  };
  const lesson = (over) => ({ version: 1, revision: 2, status: { reachable: true }, lastContactAt: Date.now(), activities: [{ id: 'l', schema: 'sample.lesson', version: 1, label: 'Fractions', primary: true, payload: {} }], ...over });
  beforeEach(() => {
    fleet.devices = ['a', 'b', 'c'].map((id) => ({ id, name: `TV ${id}`, type: 'shield-tv', state: 'idle' }));
  });

  it('nothing on', () => expect(told()).toEqual([null, 'Devices', 'Nothing is playing.', 0]));

  it('only old reports', () => {
    fleet.devices[0].state = 'uncertain';
    fleet.entries = { a: { ...playing('Arrival', 'plex:1'), isStale: true } };
    fleet.activities = new Map([['b', lesson({ stale: true })]]);
    expect(told()).toEqual([null, 'Devices', 'Nothing is known to be playing.', 0]);
  });

  it('one in use without media', () => {
    fleet.activities = new Map([['b', lesson()]]);
    expect(told()).toEqual(['Fractions', 'Devices (1 in use)', 'In use now', 1]);
  });

  it('one paused, then one playing beside it, and an old one that is not counted', () => {
    fleet.devices[0].state = 'paused';
    fleet.entries = { a: { snapshot: { state: 'paused', currentItem: { title: 'Arrival', contentId: 'plex:1' } } } };
    expect(told()).toEqual(['Arrival · Paused', 'Devices (1 paused)', 'Paused', 1]);
    fleet.devices[1].state = 'playing';
    fleet.entries.b = playing('Dune', 'plex:2');
    fleet.activities = new Map([['c', lesson({ stale: true })]]);
    expect(told()).toEqual(['1 playing, 1 paused', 'Devices (1 playing, 1 paused)', 'Playing now', 2]);
  });
});

describe('FleetView: the way in', () => {
  it('the name of a device opens its page', () => {
    renderFleet();
    expect(screen.getByRole('button', { name: /^Living Room TV/ })).toBe(screen.getByTestId('fleet-peek-livingroom-tv'));
  });
});
