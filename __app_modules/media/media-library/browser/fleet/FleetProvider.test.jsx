import { createFleetStore } from './fleetStore.js';
import { readingActivity } from './openDocument.testkit.js';
import { useFleetSummary } from './useFleetSummary.js';
import React, { useContext } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const defaultRoster = [{ id: 'tv-1', name: 'Living Room TV' }];
let roster = defaultRoster;
let rosterLoading = false;
const identity = { clientId: 'observer-browser', displayName: 'Observer browser', registered: null };
const refreshDevices = vi.fn();
const playbackSubscribers = [];
const playbackUnsubscribes = [];
const deviceStateSubscribers = [];
const statusSubscribers = [];
const replaySubscribers = [];
const observerSnapshot = { sessionId: 'observer-session', state: 'idle', currentItem: null };

vi.mock("./useAppScreens.js", () => ({ useAppScreens: () => ({ appScreens: new Map(), status: 'loaded' }) }));
vi.mock("./useDevices.js", () => ({
  // A configured (physical) device row for the liveness/re-render tests
  // below — round-0's browser test only ever asserted absence/shape of
  // browser rows via `some`/`find`/`filter`, unaffected by this extra entry.
  useDevices: () => ({ devices: roster, loading: rosterLoading, error: null, refresh: refreshDevices }),
}));
vi.mock("../identity/useClientIdentity.js", () => ({
  useClientIdentity: () => identity,
}));
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({ controller: {}, snapshot: observerSnapshot }),
}));
vi.mock("../net/ws.js", () => ({
  topics: { playbackState: 'playback_state' },
  subscribeTopic: vi.fn((topic, callback) => {
    const unsubscribe = vi.fn();
    if (topic.startsWith('device-state:')) {
      deviceStateSubscribers.push({ topic, callback, unsubscribe });
      return unsubscribe;
    }
    playbackSubscribers.push({ topic, callback });
    playbackUnsubscribes.push(unsubscribe);
    return unsubscribe;
  }),
  onReplayComplete: vi.fn((callback) => {
    replaySubscribers.push(callback);
    return vi.fn();
  }),
  onStatus: vi.fn((callback) => {
    statusSubscribers.push(callback);
    return vi.fn();
  }),
}));
const stopped = vi.hoisted(() => vi.fn());
vi.mock("../logging/mediaLog.js", () => ({
  default: new Proxy({}, { get: (_, name) => name === 'fleetActivityStopped' ? stopped : vi.fn() }),
}));

import { FleetContext, FleetProvider, useFleetActivities } from "./FleetProvider.jsx";
import { notifySessionChange } from '../../../../../frontend/src/lib/auth.js';
import { adoptBrowserDeviceId, getDeviceId, _resetDeviceIdForTests } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { houseApi } from "../house/houseApi.js";
import { TIMING } from '../constants.js';
import { bareScreenId } from "../household/householdModel.js";

afterEach(() => {
  for (const list of [playbackSubscribers, playbackUnsubscribes, deviceStateSubscribers, statusSubscribers, replaySubscribers]) list.length = 0;
  // Always restore real timers, even if a test threw before reaching its
  // own `vi.useRealTimers()` — fake timers left active otherwise hang the
  // pool's teardown.
  vi.useRealTimers();
});

function Probe() {
  const { devices, store } = useContext(FleetContext);
  return <output>{JSON.stringify({ devices, entries: [...store.getAll().entries()] })}</output>;
}

describe('FleetProvider browser session feed', () => {
  it('subscribes to the roster and releases only the devices that leave it', () => {
    try {
      roster = [{ id: 'panel-a' }, { id: 'panel-b' }];
      const view = render(<FleetProvider><Probe /></FleetProvider>);
      const [a, b] = deviceStateSubscribers;
      expect(deviceStateSubscribers.map(row => row.topic)).toEqual(['device-state:panel-a', 'device-state:panel-b']);
      roster = [{ id: 'panel-b' }, { id: 'panel-c' }];
      view.rerender(<FleetProvider><Probe /></FleetProvider>);
      expect(a.unsubscribe).toHaveBeenCalledOnce();
      expect(b.unsubscribe).not.toHaveBeenCalled();
      expect(deviceStateSubscribers.slice(2).map(row => row.topic)).toEqual(['device-state:panel-c']);
      view.unmount();
      expect(b.unsubscribe).toHaveBeenCalledOnce();
      expect(deviceStateSubscribers.at(-1).unsubscribe).toHaveBeenCalledOnce();
    } finally {
      roster = defaultRoster;
    }
  });

  it('keeps one stable browser row for repeated sender state and removes its shared-topic subscription on unmount', () => {
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = playbackSubscribers.find(({ topic }) => topic === 'playback_state');
    expect(feed).toBeTruthy();

    act(() => {
      feed.callback({ topic: 'playback_state', clientId: 'sender-browser', displayName: 'Sender browser', identity: { clientId: 'sender-browser', deviceId: 'browser:sender-browser', name: 'Sender browser', room: 'Kitchen' }, deviceId: 'browser:sender-browser', ownerId: 'sender-browser', revision: 1, origin: { kind: 'routine', name: 'Breakfast' }, sessionId: 's1', state: 'playing', currentItem: { contentId: 'plex:55854', title: 'Arrival' }, queue: { items: [{ queueItemId: 'q1', contentId: 'plex:55854' }], currentIndex: 0 }, position: 12, config: {}, connected: true, lastHeardAt: '2026-09-22T12:00:00.000Z' });
      feed.callback({ topic: 'playback_state', clientId: 'sender-browser', displayName: 'Sender browser', identity: { clientId: 'sender-browser', deviceId: 'browser:sender-browser', name: 'Sender browser', room: 'Kitchen' }, deviceId: 'browser:sender-browser', ownerId: 'sender-browser', revision: 2, origin: { kind: 'device', id: 'browser:sender-browser' }, sessionId: 's1', state: 'paused', currentItem: { contentId: 'plex:55854', title: 'Arrival' }, queue: { items: [{ queueItemId: 'q1', contentId: 'plex:55854' }], currentIndex: 0 }, position: 14, config: {}, connected: true, lastHeardAt: '2026-09-22T12:00:01.000Z' });
    });

    const result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'browser:sender-browser', name: 'Sender browser', isLocal: false }),
    ]));
    expect(result.devices.filter(({ id }) => id === 'browser:sender-browser')).toHaveLength(1);
    expect(result.devices.find(({ id }) => id === 'browser:sender-browser')).toMatchObject({ room: 'Kitchen' });
    expect(result.entries).toContainEqual(['browser:sender-browser', expect.objectContaining({
      identity: expect.objectContaining({ deviceId: 'browser:sender-browser' }),
      connected: true,
      snapshot: expect.objectContaining({ queue: expect.objectContaining({ items: [expect.objectContaining({ queueItemId: 'q1' })] }), meta: expect.objectContaining({ revision: 2, origin: { kind: 'device', id: 'browser:sender-browser' } }) }),
    })]);

    // This provider consumes the one authoritative playback publication path;
    // it must not synthesize a second local browser row from controller state.
    expect(result.devices.some(({ id }) => id === 'browser:observer-browser')).toBe(false);

    unmount();
    expect(playbackUnsubscribes).toContainEqual(expect.any(Function));
    expect(playbackUnsubscribes.at(-1)).toHaveBeenCalledTimes(1);
  });
});

describe('browser identity matches the fleet store key', () => {
  it('the id a browser sends as X-Dayside-Device (so Now on lists it) is the key its snapshot is stored under', () => {
    localStorage.clear();
    delete window.__DAYSIDE_DEVICE_ID;
    _resetDeviceIdForTests();
    adoptBrowserDeviceId('sender-browser');
    const nowOnId = getDeviceId();
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = playbackSubscribers.at(-1);
    act(() => {
      feed.callback({ topic: 'playback_state', clientId: 'sender-browser', displayName: 'Sender browser', identity: { clientId: 'sender-browser', deviceId: nowOnId, name: 'Sender browser' }, deviceId: nowOnId, ownerId: 'sender-browser', revision: 1, sessionId: 's9', state: 'playing', currentItem: { contentId: 'plex:9' }, queue: [], position: 1, config: {}, connected: true, lastHeardAt: '2026-09-22T12:00:00.000Z' });
    });
    const keys = JSON.parse(screen.getByRole('status').textContent).entries.map(([key]) => key);
    expect(keys).toContain(bareScreenId(nowOnId));
    unmount();
    _resetDeviceIdForTests();
  });

  it('a place a browser did not say, or did not know, is not made the beginning', () => {
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const report = (id, place) => playbackSubscribers.at(-1).callback({ topic: 'playback_state', clientId: id, displayName: id, identity: { clientId: id, deviceId: `browser:${id}`, name: id }, deviceId: `browser:${id}`, ownerId: id, revision: 1, sessionId: id, state: 'playing', currentItem: { contentId: 'plex:9' }, queue: [], config: {}, connected: true, lastHeardAt: '2026-09-22T12:00:00.000Z', ...place });
    act(() => { report('says-none', {}); report('unread', { position: 0, positionKnown: false }); });
    const entries = new Map(JSON.parse(screen.getByRole('status').textContent).entries);
    expect(entries.get('browser:says-none').snapshot.position).toBeNull();
    expect(entries.get('browser:unread').snapshot).toMatchObject({ position: 0, positionKnown: false });
    unmount();
  });
});

describe('FleetProvider configured-device liveness re-render', () => {
  it('trusts a silent configured device for two minutes, then flips to uncertain and re-renders to show it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    expect(feed).toBeTruthy();

    act(() => {
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'change', ts: '2026-09-22T12:00:00.000Z' });
    });
    let result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });

    // No further broadcasts arrive — the device just went quiet. Nothing
    // else would re-render this provider without the boundary timer.
    act(() => { vi.advanceTimersByTime(119_999); });
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });

    act(() => { vi.advanceTimersByTime(2); }); // crosses the 120_000ms boundary
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'uncertain' });

    unmount();
    vi.useRealTimers();
  });

  it('still flips to uncertain at the two-minute boundary even while the WS itself is down', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    act(() => {
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'change', ts: '2026-09-22T12:00:00.000Z' });
    });

    // The WS drops shortly after — markAllStale marks every non-browser
    // entry stale immediately, but must not itself claim 'uncertain' this
    // early, and must not prevent the boundary re-render from happening.
    act(() => { vi.advanceTimersByTime(5_000); });
    act(() => { statusSubscribers.at(-1)({ connected: false }); });
    let result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });

    act(() => { vi.advanceTimersByTime(120_000 - 5_000 + 2); }); // total elapsed since last heard now past 2 minutes
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'uncertain' });

    unmount();
    vi.useRealTimers();
  });

  it('schedules the two-minute boundary from receipt time when the screen clock is behind', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    act(() => {
      // Sender clock three minutes behind the observer.
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'change', ts: '2026-09-22T11:57:00.000Z' });
    });
    let result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });

    act(() => { vi.advanceTimersByTime(119_999); });
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });

    act(() => { vi.advanceTimersByTime(2); });
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'uncertain' });
    unmount();
  });

  it('shows a ten-minute-old replayed snapshot as uncertain at once, and an offline replay as off', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-22T12:10:00.000Z'));
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    act(() => {
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'initial', ts: '2026-09-22T12:00:00.000Z', ageMs: 600_000, timestamp: '2026-09-22 05:10:00 am' });
    });
    let result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'uncertain' });
    expect(result.entries.find(([id]) => id === 'tv-1')[1].isStale).toBe(true);

    act(() => {
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'offline', ts: '2026-09-22T12:00:00.000Z', ageMs: 600_000 });
    });
    result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'off' });
    unmount();
  });

  it('keeps a live message from a device whose clock is 20s behind fresh and playing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
    const { unmount } = render(<FleetProvider><Probe /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    act(() => {
      feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing' }, reason: 'heartbeat', ts: '2026-09-22T11:59:40.000Z', timestamp: '2026-09-22 05:00:00 am' });
    });
    const result = JSON.parse(screen.getByRole('status').textContent);
    expect(result.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ state: 'playing' });
    expect(result.entries.find(([id]) => id === 'tv-1')[1].isStale).toBe(false);
    unmount();
  });
});

describe('the connection, and whether the screens have answered', () => {
  const CONNECTING = { connected: false, connecting: true };
  const OPEN = { connected: true, connecting: false };
  const DROPPED = { connected: false, connecting: false };
  let fleet;
  let finishRegistry;
  function Reader() { fleet = useContext(FleetContext); return null; }
  const emit = (status) => act(() => statusSubscribers.at(-1)(status));
  const answered = (...ids) => act(() => replaySubscribers.at(-1)({ topics: ids.map(id => `device-state:${id}`) }));
  const wait = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms));
  async function start({ registry = [], reads = async () => ({ ok: false, status: 403 }) } = {}) {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', reads);
    vi.spyOn(houseApi, 'listScreens').mockImplementation(() => new Promise((resolve) => { finishRegistry = resolve; }));
    render(<FleetProvider><Reader /></FleetProvider>);
    if (registry) await act(async () => finishRegistry({ screens: registry }));
  }
  afterEach(() => {
    roster = defaultRoster;
    rosterLoading = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('leaves out a device that was removed from the household', async () => {
    await start({ registry: null });
    expect(fleet.devices.map(({ id }) => id)).toContain('tv-1');
    await act(async () => finishRegistry({ screens: [], retired: [{ id: 'fleet:tv-1', name: 'Old TV', retiredAt: '2030-01-01T00:00:00Z' }] }));
    expect(fleet.devices.map(({ id }) => id)).not.toContain('tv-1');
  });

  it('dates what the house last heard on this page\'s own clock, whatever the house\'s clock says', async () => {
    const page = { version: 1, deviceId: 'tv-1', revision: 1, activities: [], status: { reachable: true } };
    const hours = 3_600_000;
    let said = { lastContactAt: Date.now() - 5 * hours, lastContactAgoMs: 4000 };
    await start({ reads: async () => ({ ok: true, status: 200, json: async () => ({ ...page, ...said }) }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    const frame = fleet.activities.get('tv-1');
    expect(frame.lastContactAt).toBe(said.lastContactAt);
    expect(Math.abs(Date.now() - 4000 - frame.heardAt)).toBeLessThan(3500);
  });

  it('keeps a removed device while something is on, marked, and drops it when that ends', async () => {
    await start({ registry: null });
    await act(async () => finishRegistry({ screens: [], retired: [{ id: 'fleet:tv-1', name: 'Old TV', retiredAt: '2030-01-01T00:00:00Z' }] }));
    const report = (state) => act(async () => fleet.store.receive({ deviceId: 'tv-1', reason: 'change', ts: new Date().toISOString(),
      snapshot: { sessionId: 's', state, currentItem: state === 'idle' ? null : { contentId: 'plex:1', title: 'Up' } } }));
    await report('playing');
    expect(fleet.devices.find(({ id }) => id === 'tv-1')).toMatchObject({ removed: true });
    await report('idle');
    expect(fleet.devices.map(({ id }) => id)).not.toContain('tv-1');
  });

  it('is connecting, not lost, before the socket has ever opened', async () => {
    await start();
    expect(fleet.connection).toBe('connecting');
    emit(DROPPED); // the socket service's own first word, before it has tried
    emit(CONNECTING);
    expect(fleet.connection).toBe('connecting');
    emit(OPEN);
    expect(fleet.connection).toBe('connected');
  });

  it('is lost once a connection that was open drops, and comes back', async () => {
    await start();
    emit(OPEN);
    emit(DROPPED);
    emit(CONNECTING); // trying again starts no new wait
    await wait(2999);
    expect(fleet.connection).toBe('connected');
    await wait(1);
    expect(fleet.connection).toBe('lost');
    emit(CONNECTING); // trying again is still lost
    expect(fleet.connection).toBe('lost');
    emit(OPEN);
    expect(fleet.connection).toBe('connected');
  });

  it('a drop that is over within the grace time changes nothing on the page', async () => {
    let house;
    function House() { house = useFleetSummary(); return null; }
    await start();
    render(<FleetProvider><House /></FleetProvider>);
    const feed = [...deviceStateSubscribers].reverse().find(({ topic }) => topic === 'device-state:tv-1');
    emit(OPEN);
    act(() => feed.callback({ deviceId: 'tv-1', snapshot: { state: 'playing', currentItem: { title: 'Arrival' } }, reason: 'change', ts: new Date().toISOString() }));
    expect(house).toMatchObject({ playing: 1, title: 'Arrival' });
    emit(DROPPED);
    await wait(2000);
    expect(house).toMatchObject({ playing: 1, title: 'Arrival' });
    emit(OPEN);
    await wait(5000);
    expect(house).toMatchObject({ playing: 1, title: 'Arrival', unknown: null });
    emit(DROPPED);
    await wait(3000);
    expect(house).toMatchObject({ playing: 0, total: 0, unknown: 'lost' });
  });

  it('is lost when no first connection arrives within the grace time, however often it tries', async () => {
    await start();
    emit(CONNECTING);
    await wait(2000);
    emit(DROPPED);
    emit(CONNECTING);
    await wait(999);
    expect(fleet.connection).toBe('connecting');
    await wait(1);
    expect(fleet.connection).toBe('lost');
    // With nothing to wait for, the page shows what it knows.
    expect(fleet.statesSettled).toBe(true);
  });

  it('does not call a connection that opened in time lost afterwards', async () => {
    await start();
    emit(CONNECTING);
    await wait(2900);
    emit(OPEN);
    await wait(5000);
    expect(fleet.connection).toBe('connected');
  });

  it('is settled once every screen it asked about has been answered for', async () => {
    roster = [{ id: 'panel-a' }, { id: 'panel-b' }];
    await start();
    emit(OPEN);
    expect(fleet.statesSettled).toBe(false);
    answered('panel-a');
    expect(fleet.statesSettled).toBe(false);
    answered('panel-b');
    expect(fleet.statesSettled).toBe(true);
  });

  it('waits for the named screens too: their list can arrive after the first answers', async () => {
    await start({ registry: null });
    emit(OPEN);
    answered('tv-1');
    await wait(1500);
    expect(fleet.statesSettled).toBe(false);
    await act(async () => finishRegistry({ screens: [{ id: 'browser:tablet', name: 'Tablet' }] }));
    expect(fleet.statesSettled).toBe(false);
    answered('browser:tablet');
    expect(fleet.statesSettled).toBe(true);
  });

  it('settles 1.5 s after opening when the server never says it has finished', async () => {
    await start();
    await wait(1000);
    emit(OPEN);
    await wait(1499);
    expect(fleet.statesSettled).toBe(false);
    await wait(1);
    expect(fleet.statesSettled).toBe(true);
  });

  it('stays settled through a drop, a reconnect and a new screen', async () => {
    await start();
    emit(OPEN);
    answered('tv-1');
    emit(DROPPED);
    expect(fleet.statesSettled).toBe(true);
    emit(OPEN);
    expect(fleet.statesSettled).toBe(true);
    await act(async () => { fleet.registry.refresh(); });
    await act(async () => finishRegistry({ screens: [{ id: 'browser:tablet', name: 'Tablet' }] }));
    expect(fleet.statesSettled).toBe(true);
  });

  const lesson = { id: 'l', schema: 'learning.session', version: 1, label: 'Learning', primary: true, payload: { courseId: 'math', phase: 'quiz' } };
  const page = (id, activities = []) => ({ ok: true, json: async () => ({ deviceId: id, version: 1, observedAt: 0, revision: 7, status: {}, activities }) });
  const deviceOf = (url) => decodeURIComponent(new URL(url).pathname.split('/').at(-2));

  it('waits for the first word on what each screen is in use for, so none moves after the page is drawn', async () => {
    roster = [{ id: 'panel-a' }, { id: 'panel-b' }];
    let answer;
    const late = new Promise((resolve) => { answer = resolve; });
    await start({ reads: async (url) => {
      if (new URL(url).searchParams.has('since')) return new Promise(() => {});
      if (deviceOf(url) === 'panel-a') return { ok: false, status: 500 };
      await late;
      return page('panel-b', [lesson]);
    } });
    emit(OPEN);
    answered('panel-a', 'panel-b');
    await wait(1000);
    expect(fleet.statesSettled).toBe(false);
    await act(async () => { answer(); await vi.advanceTimersByTimeAsync(0); });
    expect(fleet.statesSettled).toBe(true);
    expect(fleet.activities.get('panel-b')?.activities).toHaveLength(1);
  });

  it('waits for what the screens are in use for no longer than for the rest', async () => {
    await start({ reads: () => new Promise(() => {}) });
    emit(OPEN);
    answered('tv-1');
    await wait(1499);
    expect(fleet.statesSettled).toBe(false);
    await wait(1);
    expect(fleet.statesSettled).toBe(true);
  });

  it('knows nothing of the screens while no link has brought an answer, and does once one has', async () => {
    await start();
    await wait(3000);
    expect(fleet.connection).toBe('lost');
    expect(fleet.statesSettled).toBe(true);
    expect(fleet.statesKnown).toBe(false);
    await wait(10_000);
    expect(fleet.statesKnown).toBe(false);
    emit(OPEN);
    expect(fleet.statesKnown).toBe(false);
    answered('tv-1');
    expect(fleet.statesKnown).toBe(true);
    emit(DROPPED);
    expect(fleet.statesKnown).toBe(true);
  });

  it('stops waiting for the names and rooms after 5 s, says so, and takes them when they come', async () => {
    await start({ registry: null });
    emit(OPEN);
    answered('tv-1');
    await wait(4999);
    expect(fleet.unread).toEqual({ list: false, names: false });
    expect(fleet.statesSettled).toBe(false);
    await wait(1);
    expect(fleet.unread).toEqual({ list: false, names: true });
    await wait(1500);
    expect(fleet.statesSettled).toBe(true);
    await act(async () => finishRegistry({ screens: [{ id: 'fleet:tv-1', name: 'Den TV' }] }));
    expect(fleet.unread.names).toBe(false);
    expect(fleet.devices[0].name).toBe('Den TV');
  });

  it('stops waiting for the list of screens after 5 s, and waits again after a retry', async () => {
    rosterLoading = true;
    roster = [];
    refreshDevices.mockClear();
    await start();
    emit(OPEN);
    await wait(5000);
    expect(fleet.unread.list).toBe(true);
    await act(async () => fleet.retryList());
    expect(refreshDevices).toHaveBeenCalledTimes(1);
    expect(fleet.unread.list).toBe(false);
    await wait(5000);
    expect(fleet.unread.list).toBe(true);
  });

  it('says the names could not be read when that read fails, not only when it hangs', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 403 }));
    vi.spyOn(houseApi, 'listScreens').mockRejectedValue(Object.assign(new Error('Down'), { status: 500 }));
    render(<FleetProvider><Reader /></FleetProvider>);
    await wait(0);
    expect(fleet.unread.names).toBe(true);
  });

  it('keeps what a screen was in use for through a brief drop, marked as out of date, until it is read again', async () => {
    let down = false;
    let failRead;
    await start({ reads: async (url) => {
      if (down) throw new TypeError('Failed to fetch');
      return new URL(url).searchParams.has('since') ? new Promise((_, reject) => { failRead = () => reject(new TypeError('Failed to fetch')); }) : page('tv-1', [lesson]);
    } });
    emit(OPEN);
    await wait(100);
    expect(fleet.activities.get('tv-1')).toMatchObject({ revision: 7 });
    expect(fleet.activities.get('tv-1').stale).toBeUndefined();
    down = true;
    emit(DROPPED);
    failRead();
    await wait(2999);
    expect(fleet.activities.get('tv-1').stale).toBeUndefined();
    await wait(1);
    expect(fleet.activities.get('tv-1')).toMatchObject({ stale: true, activities: [{ id: 'l' }] });
    await wait(6000); // the read during the drop fails too
    expect(fleet.activities.get('tv-1')).toMatchObject({ stale: true });
    down = false;
    emit(OPEN);
    await wait(0);
    expect(fleet.activities.get('tv-1').stale).toBeUndefined();
    // A drop that lasts is not brief: after two minutes nobody can say it is still in use.
    down = true;
    emit(DROPPED);
    await wait(TIMING.BROWSER_UNCERTAIN_AFTER_MS - 1);
    expect(fleet.activities.has('tv-1')).toBe(true);
    await wait(1);
    expect(fleet.activities.has('tv-1')).toBe(false);
  });

  it('a read lost in a gap shorter than the grace time leaves the lesson on, and is made good at once', async () => {
    let down = false;
    let failRead;
    await start({ reads: async (url) => {
      if (down) throw new TypeError('Failed to fetch');
      return new URL(url).searchParams.has('since') ? new Promise((_, reject) => { failRead = () => reject(new TypeError('Failed to fetch')); }) : page('tv-1', [lesson]);
    } });
    emit(OPEN);
    await wait(100);
    down = true;
    emit(DROPPED);
    failRead();
    await wait(1500);
    down = false;
    emit(OPEN);
    for (let second = 0; second < 6; second += 1) {
      expect(fleet.activities.get('tv-1').stale).toBeUndefined();
      await wait(1000);
    }
  });

  it('reads each screen\'s activities once through the first connection, and again after a loss', async () => {
    // 500: read again after 5 s, so any read before that was started by the connection.
    const reads = vi.fn(async () => ({ ok: false, status: 500 }));
    await start({ reads });
    await wait(0);
    expect(reads).toHaveBeenCalledTimes(1);
    emit(CONNECTING);
    emit(OPEN);
    await wait(0);
    expect(reads).toHaveBeenCalledTimes(1);
    emit(DROPPED);
    await wait(3000);
    emit(OPEN);
    await wait(0);
    expect(reads.mock.calls.length).toBeGreaterThan(1);
  });
});

it('reloads the authoritative roster once after a connection is lost and recovered', () => {
  refreshDevices.mockClear();
  render(<FleetProvider><Probe /></FleetProvider>);
  const notify = statusSubscribers.at(-1);
  act(() => notify({ connected: true }));
  expect(refreshDevices).not.toHaveBeenCalled();
  act(() => { notify({ connected: false }); notify({ connected: false }); });
  act(() => { notify({ connected: true }); notify({ connected: true }); });
  expect(refreshDevices).toHaveBeenCalledTimes(1);
});

it('reconciles a newly registered screen and room changes once, skipping matching announcements', async () => {
  const self = { id: 'browser:observer-browser', name: identity.displayName, room: 'Den' };
  let screens = [];
  const list = vi.spyOn(houseApi, 'listScreens').mockImplementation(async () => ({ screens }));
  try {
    const tree = () => <FleetProvider><Probe /></FleetProvider>;
    const { rerender } = render(tree());
    await act(async () => {});
    expect(list).toHaveBeenCalledTimes(1);
    screens = [self];
    identity.registered = self;
    rerender(tree());
    await act(async () => {});
    expect(list).toHaveBeenCalledTimes(2);

    identity.registered = { ...self, lastSeen: new Date().toISOString() };
    rerender(tree());
    expect(list).toHaveBeenCalledTimes(2);

    screens = [{ ...self, room: 'Kitchen' }];
    identity.registered = screens[0];
    rerender(tree());
    await act(async () => {});
    expect(list).toHaveBeenCalledTimes(3);

    screens = [{ ...self, name: 'Renamed browser', room: 'Kitchen' }];
    identity.registered = screens[0];
    identity.displayName = screens[0].name;
    act(() => {
      playbackSubscribers.at(-1).callback({
        identity: { clientId: identity.clientId, name: identity.displayName },
        deviceId: self.id, state: 'idle', ts: new Date().toISOString(),
      });
      rerender(tree());
    });
    await act(async () => {});
    expect(list).toHaveBeenCalledTimes(4);
  } finally {
    identity.displayName = 'Observer browser';
    identity.registered = null;
    list.mockRestore();
  }
});

it('shares the first list read with an unchanged startup announcement', async () => {
  const self = { id: 'browser:observer-browser', name: identity.displayName };
  let finishList;
  const list = vi.spyOn(houseApi, 'listScreens').mockImplementation(() => new Promise(resolve => { finishList = resolve; }));
  try {
    const tree = () => <FleetProvider><Probe /></FleetProvider>;
    const { rerender } = render(tree());
    identity.registered = self;
    rerender(tree());
    await act(async () => finishList({ screens: [self] }));
    expect(list).toHaveBeenCalledTimes(1);
  } finally {
    identity.registered = null;
    list.mockRestore();
  }
});

it('reconciles a confirmed retirement of this browser', async () => {
  const self = { id: 'browser:observer-browser', name: identity.displayName };
  const retired = { ...self, retiredAt: '2026-11-19T10:00:00Z' };
  const list = vi.spyOn(houseApi, 'listScreens')
    .mockResolvedValueOnce({ screens: [self] })
    .mockResolvedValueOnce({ retired: [retired] });
  try {
    const tree = () => <FleetProvider><Probe /></FleetProvider>;
    const { rerender } = render(tree());
    await act(async () => {});
    identity.registered = retired;
    rerender(tree());
    await act(async () => {});
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    identity.registered = null;
    list.mockRestore();
  }
});

it('refreshes a confirmed self room change while the initial list is still pending', async () => {
  const list = vi.spyOn(houseApi, 'listScreens').mockImplementation(() => new Promise(() => {}));
  try {
    const tree = () => <FleetProvider><Probe /></FleetProvider>;
    const { rerender } = render(tree());
    identity.room = 'Pantry';
    identity.registered = { id: 'browser:observer-browser', name: identity.displayName, room: identity.room };
    rerender(tree());
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    delete identity.room;
    identity.registered = null;
    list.mockRestore();
  }
});

describe('trusted browser aliases', () => {
  afterEach(() => {
    roster = defaultRoster;
    rosterLoading = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['absent', 'idle', 'offline', 'configured', 'configured alias'].flatMap(target =>
    [true, false].map(first => [target, first])))('groups %s target, alias first %s', async (target, first) => {
    vi.useFakeTimers();
    roster = target === 'configured alias' ? [{ id: 'fleet:browser:new' }]
      : target === 'configured' ? [{ id: 'fleet:browser:old' }] : [];
    vi.spyOn(houseApi, 'listScreens').mockResolvedValue({
      screens: [{ id: 'browser:old', aliases: ['browser:new'], name: 'Screen' }],
    });
    const subscribedIds = [];
    vi.stubGlobal('fetch', async url => {
      const match = new URL(url).pathname.match(/device\/([^/]+)\/activities$/);
      if (match) subscribedIds.push(decodeURIComponent(match[1]));
      return { ok: false, status: 403 };
    });
    let devices, summary;
    function Reader() {
      devices = useContext(FleetContext).devices;
      summary = useFleetSummary();
      return null;
    }
    const view = render(<FleetProvider><Reader /></FleetProvider>);
    act(() => statusSubscribers.at(-1)({ connected: true }));
    const feed = playbackSubscribers.at(-1).callback;
    const play = (state = 'playing', connected = true) => feed({
      deviceId: 'browser:new', identity: { clientId: 'new' }, state, connected, sessionId: 'selected',
    });
    if (first) act(() => play());
    await act(async () => {}); // The registry identifies each browser's current and previous IDs.
    await act(async () => {
      if (target === 'idle') feed({ deviceId: 'browser:old', identity: { clientId: 'old' }, state: 'idle', connected: true });
      if (target === 'offline') deviceStateSubscribers.find(row => row.topic === 'device-state:browser:old')
        .callback({ deviceId: 'browser:old', reason: 'offline' });
      if (!first) play();
    });
    expect(devices.map(d=>d.id)).toEqual(['browser:old']);
    expect(devices[0]).toMatchObject({ state: 'playing', name: 'Screen' });
    expect(devices[0].sourceId).toBe('browser:new');
    expect(new Set(subscribedIds)).toEqual(new Set(['browser:old']));
    expect(subscribedIds).toHaveLength(1);
    expect(summary).toMatchObject({total:1,playing:1});
    await act(async () => vi.advanceTimersByTimeAsync(120000));
    expect(summary.playing).toBe(0);
    expect(subscribedIds).toEqual(['browser:old']);
    act(() => play());
    expect(summary.playing).toBe(1);
    act(() => play('playing', false));
    expect(summary.total).toBe(0);
    act(() => play());
    act(() => play('stopped'));
    expect(summary.total).toBe(0);
    view.unmount();
  });
});

describe('per-screen activity reads', () => {
  const tv = { id: 'screen-a' }, peer = { id: 'screen-b' };
  const snapshot = (id, revision = 7) => ({
    ok: true, json: async () => ({ deviceId: id, version: 1, revision, activities: [] }),
  });
  const refuse = { ok: false, status: 403 };
  const flush = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
  const ALL = '/api/v1/device/activities';
  function run(get, devices = [tv], all = null) {
    vi.useFakeTimers();
    const reads = [];
    vi.stubGlobal('fetch', url => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === ALL) { if (all) { reads.push(['all']); return all(); } return Promise.resolve({ ok: false, status: 404 }); }
      const id = decodeURIComponent(pathname.split('/').at(-2));
      const detail = searchParams.get('view') === 'detail';
      reads.push([id, detail, searchParams.get('since')]);
      return get(id, detail, searchParams);
    });
    const view = renderHook(({ devices, connected, clientId }) => {
      const [access, onAccess] = React.useState(null);
      const frames = useFleetActivities(devices, connected, { clientId, onAccess });
      return { frames, access };
    }, { initialProps: { devices, connected: true, clientId: 'viewer' } });
    return { ...view, reads };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    stopped.mockClear();
  });

  it('reports the stopped poll once without including a link or device identifier', async () => {
    const initial = window.location.href;
    window.history.replaceState(null, '', '/share/private-link');
    stopped.mockClear();
    const { unmount } = run(async () => refuse);
    try {
      await flush(125_000);
      expect(stopped.mock.calls).toEqual([[{ surface: 'share', status: 403, denied: 1 }]]);
    } finally {
      unmount();
      window.history.replaceState(null, '', initial);
    }
  });

  it.each([[500, true], [502, true], ['no network', true], [401, false], [403, false], [404, false]])(
    'after %s the open document stands: %s', async (failure, stands) => {
      vi.useFakeTimers();
      const store = createFleetStore();
      let failing = false;
      const answer = { ok: true, json: async () => ({ deviceId: tv.id, version: 1, observedAt: 0, revision: 7, activities: [readingActivity()] }) };
      vi.stubGlobal('fetch', async () => {
        if (!failing) return answer;
        if (failure === 'no network') throw new TypeError('Failed to fetch');
        return { ok: false, status: failure };
      });
      const { unmount } = renderHook(() => useFleetActivities([tv], true, { clientId: 'viewer', store }));
      await flush();
      expect(store.getDocument(tv.id)?.contentId).toBe('komga:1');
      failing = true;
      await flush(200);
      expect(store.getDocument(tv.id)?.contentId).toBe(stands ? 'komga:1' : undefined);
      await flush(15_000);
      expect(store.getDocument(tv.id)).toBeUndefined();
      unmount();
      store.reset();
    });

  it('a page that wakes gives a lost read the whole grace before the card is old', async () => {
    let failing = false;
    const { result, unmount } = run(async (id) => { if (failing) throw new TypeError('Failed to fetch'); return snapshot(id); });
    const see = (hidden) => act(async () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const old = () => result.current.frames.get(tv.id)?.stale === true;
    try {
      await flush();
      failing = true;
      await flush(200);
      await see(true);
      await flush(60_000);
      expect(old()).toBe(false);
      await see(false);
      await flush(2_900);
      expect(old()).toBe(false);
      await flush(200);
      expect(old()).toBe(true);
    } finally { unmount(); vi.restoreAllMocks(); }
  });

  const out = { ok: false, status: 401 };
  const summaries = (...ids) => ({ ok: true, json: async () => ({ withheld: 0, devices: ids.map((id) => ({ deviceId: id, version: 1, revision: 7, activities: [] })) }) });

  it('one 401 marks the page signed out and stops the other reads: nothing repeats on a timer', async () => {
    const { result, reads, unmount } = run(async () => out, [tv, peer, { id: 'screen-c' }], async () => out);
    await flush(30 * 60_000);
    expect(reads).toEqual([['all']]);
    expect(result.current.access.state).toBe('signed-out');
    expect(result.current.access.denied.size).toBe(0);
    unmount();
  });

  it('a 401 for one screen ends the reads of all', async () => {
    const { result, reads, unmount } = run(async () => out, [tv, peer, { id: 'screen-c' }, { id: 'screen-d' }]);
    await flush(30 * 60_000);
    expect(reads).toHaveLength(3);
    expect(result.current.access.state).toBe('signed-out');
    unmount();
  });

  it.each([
    ['a sign-in', async () => act(async () => notifySessionChange()), 0],
    ['a tap', async (access) => act(async () => access.retry()), 0],
    ['coming back after a minute', async () => act(async () => window.dispatchEvent(new Event('focus'))), 60_000],
  ])('signed out, it asks again after %s', async (_how, again, wait) => {
    let answer = out;
    const { result, reads, unmount } = run(async (id) => snapshot(id), [tv, peer], async () => answer);
    await flush();
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(reads).toHaveLength(1);
    answer = summaries(tv.id, peer.id);
    await flush(wait);
    await again(result.current.access);
    await flush();
    expect(result.current.access.state).toBe('signed-in');
    expect(result.current.frames.size).toBe(2);
    unmount();
  });

  it('signed out, rows that come and go ask nothing', async () => {
    const { reads, rerender, unmount } = run(async () => out, [tv, peer], async () => out);
    await flush();
    rerender({ devices: [tv, peer, { id: 'screen-c' }], connected: true, clientId: 'viewer' });
    await flush();
    expect(reads).toHaveLength(1);
    rerender({ devices: [tv, peer], connected: false, clientId: 'viewer' });
    rerender({ devices: [tv, peer], connected: true, clientId: 'viewer' });
    await flush();
    expect(reads).toHaveLength(2);
    unmount();
  });

  it('reads summaries in one request, then each screen\'s rows', async () => {
    const { result, reads, unmount } = run(async (id) => snapshot(id), [tv, peer], async () => summaries(tv.id, peer.id));
    await flush();
    expect(reads).toEqual([['all'], [tv.id, true, null], [peer.id, true, null]]);
    expect(result.current.access.state).toBe('signed-in');
    expect(result.current.frames.size).toBe(2);
    unmount();
  });

  it('a read of all that hangs holds the single ones back for two seconds at most', async () => {
    const { result, reads, unmount } = run(async (id) => snapshot(id), [tv, peer], () => new Promise(() => {}));
    await flush(1_999);
    expect(reads).toHaveLength(1);
    await flush(1);
    expect(result.current.frames.size).toBe(2);
    unmount();
  });

  it.each(['summary', 'detail'])('clears an old frame and stops on a forbidden %s until Retry', async stage => {
    let denied = false;
    const { result, reads, rerender, unmount } = run(async (id, detail) =>
      id === tv.id && denied && detail === (stage === 'detail') ? refuse : snapshot(id), [tv, peer]);
    await flush();
    expect(result.current.frames.get(tv.id)?.revision).toBe(7);
    denied = true;
    await flush(100);
    expect(result.current.frames.has(tv.id)).toBe(false);
    expect(result.current.frames.has(peer.id)).toBe(true);
    expect(result.current.access.denied.has(tv.id)).toBe(true);
    reads.length = 0;
    rerender({ devices: [tv], connected: false, clientId: 'viewer' });
    await flush(125_000);
    rerender({ devices: [], connected: true, clientId: 'viewer' });
    rerender({ devices: [tv, peer], connected: true, clientId: 'viewer' });
    await flush();
    expect(reads.map(([id]) => id)).toEqual([peer.id, peer.id]);
    expect(result.current.frames.has(peer.id)).toBe(true);
    denied = false;
    reads.length = 0;
    await act(async () => result.current.access.retry(tv.id));
    expect(reads).toEqual([[tv.id, false, null], [tv.id, true, null]]);
    expect(result.current.frames.has(tv.id)).toBe(true);
    expect(result.current.access.denied.has(tv.id)).toBe(false);
    unmount();
  });

  it('asks again for a refused screen when somebody comes back to the page after a minute, and not before', async () => {
    let answer = refuse;
    const { result, reads, unmount } = run(async () => answer);
    await flush(30_000);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(reads).toHaveLength(1);
    answer = snapshot(tv.id);
    await flush(30_000);
    await act(async () => window.dispatchEvent(new Event('focus')));
    await flush();
    expect(result.current.frames.has(tv.id)).toBe(true);
    expect(result.current.access.denied.size).toBe(0);
    unmount();
  });

  it('starts fresh after a session change or a different viewing screen', async () => {
    let response = refuse;
    const { result, rerender, reads, unmount } = run(async () => response);
    await flush();
    expect(result.current.access.denied.has(tv.id)).toBe(true);
    const previous = result.current.access;
    await flush(125_000);
    expect(reads).toHaveLength(1);
    await act(async () => notifySessionChange());
    await act(async () => previous.retry(tv.id));
    expect(reads).toHaveLength(2);
    response = snapshot(tv.id);
    rerender({ devices: [tv], connected: true, clientId: 'next-viewer' });
    await flush();
    expect(result.current.frames.has(tv.id)).toBe(true);
    expect(result.current.access.denied.size).toBe(0);
    response = new Promise(() => {});
    await act(async () => notifySessionChange());
    expect(result.current.frames.size).toBe(0);
    unmount();
  });

  it('keeps a pending read when the access listener changes', async () => {
    let finish;
    const get = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    vi.stubGlobal('fetch', get);
    const next = vi.fn();
    const view = renderHook(onAccess => useFleetActivities([tv], true, { onAccess }),
      { initialProps: vi.fn() });
    view.rerender(next);
    await act(async () => finish(refuse));
    expect(get).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0].denied.has(tv.id)).toBe(true);
    view.unmount();
  });

  it('starts at most three reads, and releases a slot when access is refused', async () => {
    const releases = [];
    const { reads, unmount } = run(() => new Promise(resolve => releases.push(resolve)),
      [tv, peer, { id: 'screen-c' }, { id: 'screen-d' }, { id: 'screen-e' }]);
    await flush();
    expect(reads).toHaveLength(3);
    await act(async () => releases[0](refuse));
    expect(reads).toHaveLength(4);
    unmount();
    await act(async () => releases.slice(1).forEach(resolve => resolve(refuse)));
    expect(reads).toHaveLength(4);
  });

  it('an open remote is read at once, past the limit, and every time after', async () => {
    vi.useFakeTimers();
    const store = createFleetStore();
    const ids = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id: `screen-${id}` }));
    const reads = [];
    vi.stubGlobal('fetch', url => {
      if (new URL(url).pathname === ALL) return Promise.resolve({ ok: false, status: 404 });
      const id = decodeURIComponent(new URL(url).pathname.split('/').at(-2));
      reads.push(id);
      return id === 'screen-e' ? Promise.resolve(snapshot(id)) : new Promise(() => {});
    });
    const view = renderHook(() => useFleetActivities(ids, true, { store }));
    await flush();
    expect(reads).toEqual(['screen-a', 'screen-b', 'screen-c']);
    let stopWatching;
    await act(async () => { stopWatching = store.watch('screen-e'); });
    await flush();
    expect(reads.slice(3)).toEqual(['screen-e', 'screen-e']);
    expect(store.getDocument('screen-e')).toBeNull();
    await flush(100);
    expect(reads.slice(5)).toEqual(['screen-e', 'screen-e']);
    stopWatching();
    await flush(500);
    expect(reads).toHaveLength(7);
    view.unmount();
    expect(store.getDocument('screen-e')).toBeUndefined();
  });

  it('a read that never answers is a failed one: the slot is free again and the read is ended', async () => {
    const signals = [];
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (url, options) => { if (new URL(url).pathname === ALL) return Promise.resolve({ ok: false, status: 404 }); signals.push(options.signal); return new Promise(() => {}); });
    const four = ['a', 'b', 'c', 'd'].map(id => ({ id: `screen-${id}` }));
    const view = renderHook(() => useFleetActivities(four, true, {}));
    await flush();
    await flush(TIMING.ACTIVITY_READ_TIMEOUT_MS - 1);
    expect(signals).toHaveLength(3);
    await flush(1);
    expect(signals).toHaveLength(4);
    expect(signals.map(signal => signal.aborted)).toEqual([true, true, true, false]);
    view.unmount();
    expect(signals[3].aborted).toBe(true);
  });

  it('activity read before a hang is marked as old, and goes after two minutes', async () => {
    let hung = false;
    const { result, unmount } = run(id => (hung ? new Promise(() => {}) : Promise.resolve(snapshot(id))));
    await flush();
    hung = true;
    await flush(100 + TIMING.ACTIVITY_READ_TIMEOUT_MS);
    expect(result.current.frames.get(tv.id)).toMatchObject({ revision: 7, stale: true });
    await flush(TIMING.BROWSER_UNCERTAIN_AFTER_MS - TIMING.ACTIVITY_READ_TIMEOUT_MS - 101);
    expect(result.current.frames.has(tv.id)).toBe(true);
    await flush(1);
    expect(result.current.frames.has(tv.id)).toBe(false);
    unmount();
  });

  it('keeps what was read when the screen moves on between two reads', async () => {
    const responses = [snapshot(tv.id), snapshot(tv.id), snapshot(tv.id, 8), { ok: false, status: 409 }];
    const { result, unmount } = run(async () => responses.shift() ?? new Promise(() => {}));
    await flush();
    await flush(100);
    expect(responses).toEqual([]);
    expect(result.current.frames.get(tv.id)?.revision).toBe(7);
    unmount();
  });

  it('retries revision conflicts from summary, and backs off after a temporary failure', async () => {
    const responses = [snapshot(tv.id), { ok: false, status: 409 }, { ok: false, status: 503 }];
    const { result, reads, unmount } = run(async () => responses.shift() ?? snapshot(tv.id));
    await flush(99);
    expect(reads).toHaveLength(2);
    await flush(1);
    expect(reads[2]).toEqual([tv.id, false, null]);
    await flush(4999);
    expect(reads).toHaveLength(3);
    await flush(1);
    expect(result.current.frames.has(tv.id)).toBe(true);
    expect(result.current.access.denied.size).toBe(0);
    unmount();
  });
});
