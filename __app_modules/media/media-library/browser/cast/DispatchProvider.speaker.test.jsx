// A play sent to a playback-hub speaker (`speaker-<colour>`): the backend
// answers once the hub takes it; the handle then reads "Starting on <name>…"
// until the speaker's fleet snapshot reads playing, or "Didn't connect" after
// 120 s. Never retried on its own. See speakerStart.js.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const DaysideAPI = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => DaysideAPI(...a) }));
vi.mock("../net/ws.js", () => ({ subscribeTopic: () => () => {} }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn(), view: 'search', params: {} }) }));
vi.mock("./useCastTarget.js", () => ({ useCastTarget: () => ({ targetIds: [] }) }));

import mediaLog from "../logging/mediaLog.js";
import { DispatchProvider, DispatchContext } from "./DispatchProvider.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { createFleetStore } from "../fleet/fleetStore.js";
import { PeekContext } from "../peek/PeekContext.js";
import { ScreenHandle } from "../shell/ScreenHandle.jsx";
import { DispatchProgressTray } from "./DispatchProgressTray.jsx";

const playlist = { contentId: 'plex:100001', title: 'Test playlist' };
const devices = [{ id: 'speaker-grey', name: 'Test bulb', type: 'speaker' }, { id: 'test-screen', name: 'Test Screen', type: 'linux-pc' }];
const peek = { getController: () => ({ transport: {} }), lastSteeredId: null };

let ctx;
function Capture() { ctx = React.useContext(DispatchContext); return null; }

function mount() {
  const store = createFleetStore();
  render(
    <FleetContext.Provider value={{ store, devices }}>
      <PeekContext.Provider value={peek}>
        <DispatchProvider>
          <Capture />
          <ScreenHandle />
        </DispatchProvider>
      </PeekContext.Provider>
    </FleetContext.Provider>,
    { wrapper: MantineProvider },
  );
  return store;
}

async function send(targetId = 'speaker-grey') {
  await act(async () => {
    await ctx.dispatchToTarget({ targetIds: [targetId], play: playlist.contentId, mode: 'fork', title: playlist.title });
  });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

const stateLine = () => screen.getByTestId('screen-handle-state').textContent;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('a play sent to a hub speaker', () => {
  it('reads "Starting on <name>…" once the hub took it, then "Didn\'t connect" at 120 s, and is not retried', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    mount();
    await send();
    expect(stateLine()).toBe('Starting on Test bulb…');
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'starting');

    await act(async () => { vi.advanceTimersByTime(119_000); });
    expect(stateLine()).toBe('Starting on Test bulb…');

    await act(async () => { vi.advanceTimersByTime(1_500); });
    expect(stateLine()).toBe("Didn't connect");
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'failed');
    expect(screen.getByTestId('screen-handle-retry')).toBeInTheDocument();
    expect(mediaLog.speakerStartResolved).toHaveBeenCalledWith(expect.objectContaining({ targetId: 'speaker-grey', outcome: 'timeout' }));

    await act(async () => { vi.advanceTimersByTime(300_000); });
    expect(DaysideAPI.mock.calls.filter(([path]) => /\/load/.test(path))).toHaveLength(1);
  });

  it('shows the hub\'s connection progress on the Starting line, and drops it when the speaker plays', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    const store = mount();
    await send();
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'idle', link: { code: 'absent', detail: 'reconnecting — 1 try failed, next in 12 s' } } }));
    expect(stateLine()).toBe('Starting on Test bulb… connecting, try 2 (next in 12 s)');
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'idle', link: { code: 'idle', detail: '' } } }));
    expect(stateLine()).toBe('Starting on Test bulb… connected, starting the music');
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'playing', currentItem: { contentId: 'plex:200002', title: 'A track' } } }));
    expect(stateLine()).not.toMatch(/Starting|connect/);
  });

  it('a playing snapshot clears "Starting on…": the handle shows the speaker playing', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    const store = mount();
    await send();
    await act(async () => { vi.advanceTimersByTime(20_000); });
    // The hub reports the track it plays, not the playlist that was sent.
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'playing', currentItem: { contentId: 'plex:200002', title: 'A track' } } }));
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'playing');
    expect(stateLine()).not.toMatch(/Starting|connect/);
    expect(mediaLog.speakerStartResolved).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'confirmed' }));

    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(stateLine()).not.toBe("Didn't connect");
  });

  it('keeps the title that was tapped until its own music plays, though a song played before', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    const store = mount();
    const plays = (id, title, position) => act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'playing', position, currentItem: { contentId: id, title, queueItemId: `hub:1:${id}` }, queue: { items: [{ contentId: id }] } } }));
    plays('plex:300003', 'The old song', 60);
    await send();
    const title = () => screen.getByTestId('screen-handle-title').textContent;
    plays('plex:300003', 'The old song', 63);
    expect(title()).toContain('Test playlist');
    expect(stateLine()).toMatch(/^Starting/);
    plays('plex:200002', 'A track', 0);
    expect(title()).toContain('A track');
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'playing');
  });

  it('a speaker that connects after "Didn\'t connect" clears it', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    const store = mount();
    await send();
    await act(async () => { vi.advanceTimersByTime(121_000); });
    expect(stateLine()).toBe("Didn't connect");
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'playing', currentItem: { contentId: 'plex:200002' } } }));
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'playing');
  });

  it('a refusal shows the hub\'s own words', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, failedStep: 'load', error: 'grey is in use by a schedule' });
    mount();
    await send();
    expect(stateLine()).toBe("Test bulb didn't start · grey is in use by a schedule");
  });

  it('a refusal carrying only a code reads plain words, in the handle and the tray', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, failedStep: 'load', refusal: 'contention', error: 'contention' });
    mount();
    await send();
    expect(stateLine()).toBe("Test bulb didn't start · The speaker is busy with another request");
  });

  it('a hub that did not answer in time is a send: Starting on…, then the speaker decides', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub', hubAck: 'timeout' });
    const store = mount();
    await send();
    expect(stateLine()).toBe('Starting on Test bulb…');
    act(() => store.receive({ deviceId: 'speaker-grey', snapshot: { state: 'playing', currentItem: { contentId: 'plex:200002' } } }));
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'playing');
  });

  it('the tray row says the same when the handle is not there', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' });
    const store = createFleetStore();
    render(
      <FleetContext.Provider value={{ store, devices }}>
        <PeekContext.Provider value={peek}>
          <DispatchProvider><Capture /><DispatchProgressTray /></DispatchProvider>
        </PeekContext.Provider>
      </FleetContext.Provider>,
      { wrapper: MantineProvider },
    );
    await send();
    expect(screen.getByText('Starting on Test bulb…')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(121_000); });
    expect(screen.getByText("Didn't connect")).toBeInTheDocument();
  });

  it('the tray shows a refusal in plain words, never the code', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, failedStep: 'load', refusal: 'unknown_target', error: 'unknown_target' });
    const store = createFleetStore();
    render(
      <FleetContext.Provider value={{ store, devices }}>
        <PeekContext.Provider value={peek}>
          <DispatchProvider><Capture /><DispatchProgressTray /></DispatchProvider>
        </PeekContext.Provider>
      </FleetContext.Provider>,
      { wrapper: MantineProvider },
    );
    await send();
    expect(screen.getAllByText("The playback hub doesn't know this speaker", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/unknown_target/)).toBeNull();
  });

  it('a screen start is unchanged: "Sent" waits for its watchdog, with no 60 s speaker timeout', async () => {
    DaysideAPI.mockResolvedValue({ ok: true, deviceId: 'test-screen' });
    mount();
    await send('test-screen');
    await act(async () => { vi.advanceTimersByTime(61_000); });
    expect(screen.getByTestId('screen-handle')).toHaveAttribute('data-status', 'starting');
    expect(mediaLog.speakerStartResolved).not.toHaveBeenCalled();
  });

  it.each([
    ['none of it can be played', [{ contentId: 'plex:1' }], 'Nothing in Test playlist could be played on Test bulb'],
    ['some of it can be', [{ contentId: 'plex:1' }, { contentId: 'plex:2', mediaUrl: '/x' }], "Didn't connect"],
  ])('a start that comes to nothing, when %s', async (_, items, words) => {
    DaysideAPI.mockImplementation(async (path) => (String(path).startsWith('api/v1/queue/plex/100001') ? { items } : { ok: true, deviceId: 'speaker-grey', delivery: 'playback-hub' }));
    mount();
    await send();
    await act(async () => { vi.advanceTimersByTime(121_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stateLine()).toBe(words);
  });
});
