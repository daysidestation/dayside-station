// House view rows (P1/P2): start status for everyone (RQ-HOUSE-04), Started
// by (RQ-HOUSE-07), Add only label + switch off (RQ-PLAY-10), notes with Put
// it back on screens that can't show them (RQ-STEER-21), "(was …)"
// (RQ-HOUSE-06), Stop "and turn the screen off" only where supported
// (RQ-STEER-11), and the house-wide bar (RQ-STEER-13).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PeekContext } from "../peek/PeekContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";

const fleet = vi.hoisted(() => ({ devices: [], entries: {}, statuses: new Map(), startedBy: new Map(), none: new Map() }));
const push = vi.fn();
const houseApi = vi.hoisted(() => ({ screenOff: vi.fn(async () => ({ ok: true })) }));

vi.mock("../fleet/useFleetContext.js", () => ({
  useFleetContext: () => ({ devices: fleet.devices, loading: false, error: null, connection: 'connected', registry: { loaded: true }, statesSettled: true,
    store: { subscribeAll: () => () => {}, getAll: () => fleet.none }, entries: new Map(Object.entries(fleet.entries)) }),
}));
vi.mock("../fleet/useDevice.js", () => ({
  useDevice: (deviceId) => ({ device: fleet.devices.find((d) => d.id === deviceId) ?? null, entry: fleet.entries[deviceId] ?? null }),
}));
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ push }) }));
vi.mock("../house/useHouseSignals.js", () => ({
  useStartStatuses: () => fleet.statuses,
  useStartedByAll: () => fleet.startedBy,
  useStartedBy: () => null,
}));
vi.mock("../house/HouseQuietControls.jsx", () => ({ HouseQuietBar: () => <div data-testid="house-quiet-bar" /> }));
vi.mock("../house/houseLog.js", () => { const log = { startFailureShown: vi.fn() }; const stub = new Proxy(log, { get: (t, k) => (t[k] ??= vi.fn()) }); return { default: stub, houseLog: stub }; });
vi.mock("../house/houseApi.js", async (orig) => ({ ...(await orig()), houseApi: houseApi }));

import { FleetView } from "./FleetView.jsx";
import { houseLog } from "../house/houseLog.js";
import { ADD_ONLY_COPY } from "../controller/addOnlyCopy.js";

const controllers = {};
const recordLocal = vi.fn();
const dispatchToTarget = vi.fn();
function renderFleet() {
  return render(
    <MantineProvider>
      <PeekContext.Provider value={{ getController: (id) => (controllers[id] ? { subscribe: () => () => {}, getSnapshot: () => null, ...controllers[id] } : controllers[id]) }}>
        <DispatchContext.Provider value={{ recordLocal, dispatchToTarget }}>
          <FleetView />
        </DispatchContext.Provider>
      </PeekContext.Provider>
    </MantineProvider>,
  );
}

const soon = () => new Date(Date.now() + 8_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  fleet.devices = [
    { id: 'livingroom-tv', name: 'Den TV', type: 'shield-tv', device_control: {}, content_control: {}, wasName: 'Living Room TV', state: 'playing' },
    { id: 'speaker-white', name: 'Bedroom speaker', type: 'speaker', state: 'playing' },
  ];
  fleet.entries = {
    'livingroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:1' }, controls: { addOnly: true, notes: [] } } },
    'speaker-white': { snapshot: { state: 'playing', currentItem: { title: 'Rain', contentId: 'plex:2' }, controls: {
      addOnly: false,
      notes: [{ id: 'n1', kind: 'paused', label: "Paused by Dad's phone", count: 2, at: new Date().toISOString(), putBack: { availableUntil: soon() } }],
    } } },
  };
  fleet.statuses = new Map([['livingroom-tv', { phase: 'failed', step: 'power', error: 'timeout', updatedAt: new Date().toISOString() }]]);
  fleet.startedBy = new Map([['livingroom-tv', { startedBy: { kind: 'routine', name: 'Kitchen Button 1' }, at: new Date().toISOString() }]]);
  for (const k of Object.keys(controllers)) delete controllers[k];
});

describe('FleetView house rows', () => {
  it('shows the last failed start, the starter and the old name on the row', () => {
    renderFleet();
    expect(screen.getByTestId('house-start-status-livingroom-tv')).toHaveTextContent(/^Den TV didn't turn on, \d/);
    expect(screen.queryByText(/timeout/)).toBeNull();
    expect(houseLog.startFailureShown).toHaveBeenCalledExactlyOnceWith({ deviceId: 'livingroom-tv', step: 'power', error: 'timeout', at: fleet.statuses.get('livingroom-tv').updatedAt });
    expect(screen.getByTestId('house-started-by-livingroom-tv')).toHaveTextContent('Started by Kitchen Button 1,');
    expect(screen.getByTestId('fleet-was-name-livingroom-tv')).toHaveTextContent('(was Living Room TV)');
    expect(screen.getByTestId('house-quiet-bar')).toBeInTheDocument();
  });

  it('offers a start that failed again, where the server says what it was', () => {
    renderFleet();
    expect(screen.queryByTestId('fleet-again-livingroom-tv')).toBeNull();
    cleanup();
    fleet.devices[0].state = 'off';
    fleet.entries = {};
    fleet.statuses.set('livingroom-tv', { ...fleet.statuses.get('livingroom-tv'), contentId: 'plex:9' });
    renderFleet();
    const again = screen.getByRole('button', { name: 'Try again on Den TV' });
    expect(again).toHaveTextContent(/^Try again$/);
    fireEvent.click(again);
    expect(dispatchToTarget).toHaveBeenCalledWith({ targetIds: ['livingroom-tv'], play: 'plex:9', mode: 'fork' });
  });

  it('labels Add only in Now Playing\'s words and lets anyone switch it off from the row', async () => {
    controllers['livingroom-tv'] = { sessionControls: { setAddOnly: vi.fn(async () => ({ ok: true })) }, transport: {} };
    renderFleet();
    const notice = screen.getByTestId('house-add-only-livingroom-tv');
    expect(notice).toHaveTextContent(`${ADD_ONLY_COPY.label} is on`);
    expect(notice.textContent).not.toMatch(/Add only/);
    expect(screen.queryByTestId('house-add-only-speaker-white')).toBeNull();
    fireEvent.click(screen.getByTestId('house-add-only-off-livingroom-tv'));
    await waitFor(() => expect(controllers['livingroom-tv'].sessionControls.setAddOnly).toHaveBeenCalledWith(false));
    await waitFor(() => expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'addOnly', phase: 'confirmed', targetId: 'livingroom-tv',
    })));
  });

  it('records a speaker\'s grouped notes on its row with Put it back; a TV shows its own', async () => {
    controllers['speaker-white'] = { sessionControls: { putBack: vi.fn(async () => ({ ok: true })) }, transport: {} };
    renderFleet();
    expect(screen.queryByTestId('house-notes-livingroom-tv')).toBeNull();
    const note = screen.getByTestId('house-note-speaker-white-n1');
    expect(note).toHaveTextContent("Paused by Dad's phone ×2");
    fireEvent.click(within(note).getByTestId('house-put-back-speaker-white-n1'));
    await waitFor(() => expect(controllers['speaker-white'].sessionControls.putBack).toHaveBeenCalledWith('n1'));
  });

  it('admits one pending Put it back per note, then allows retry after refusal', async () => {
    const held = Promise.withResolvers();
    controllers['speaker-white'] = { sessionControls: { putBack: vi.fn()
      .mockImplementationOnce(() => held.promise)
      .mockResolvedValueOnce({ ok: false, error: 'refused' })
      .mockResolvedValueOnce({ ok: true }) }, transport: {} };
    renderFleet();
    const putBack = screen.getByTestId('house-put-back-speaker-white-n1');
    fireEvent.click(putBack);
    fireEvent.click(putBack);
    expect(controllers['speaker-white'].sessionControls.putBack).toHaveBeenCalledTimes(1);
    expect(putBack).toBeDisabled();

    held.resolve({ ok: true });
    await waitFor(() => expect(recordLocal).toHaveBeenCalledTimes(1));
    expect(recordLocal).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'putBack', phase: 'confirmed' }));
    await waitFor(() => expect(putBack).toBeEnabled());

    fireEvent.click(putBack);
    await waitFor(() => expect(recordLocal).toHaveBeenCalledTimes(2));
    expect(recordLocal).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'putBack', phase: 'failed' }));
    fireEvent.click(putBack);
    await waitFor(() => expect(recordLocal).toHaveBeenCalledTimes(3));
    expect(controllers['speaker-white'].sessionControls.putBack).toHaveBeenCalledTimes(3);
    expect(recordLocal).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'putBack', phase: 'confirmed' }));
  });

  it('offers "and turn the screen off" on a screen with device control, never on a speaker', async () => {
    controllers['livingroom-tv'] = { transport: { stop: vi.fn(async () => ({ ok: true })) } };
    renderFleet();
    expect(screen.queryByTestId('fleet-stop-more-speaker-white')).toBeNull();
    expect(screen.getByTestId('fleet-stop-speaker-white')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('fleet-stop-more-livingroom-tv'));
    fireEvent.click(await screen.findByTestId('fleet-stop-off-livingroom-tv'));
    await waitFor(() => expect(houseApi.screenOff).toHaveBeenCalledWith('livingroom-tv'));
    expect(controllers['livingroom-tv'].transport.stop).toHaveBeenCalled();
    await waitFor(() => expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'screenOff', phase: 'confirmed',
      command: { copy: { primary: 'Stopped Den TV and turned the screen off', secondary: 'Queue kept' } },
    })));
  });

  it('a row Stop sends an explicit keepMusic:false when nothing needs asking', async () => {
    controllers['livingroom-tv'] = { transport: { stop: vi.fn(async () => ({ ok: true })) } };
    renderFleet();
    fireEvent.click(screen.getByTestId('fleet-stop-livingroom-tv'));
    await waitFor(() => expect(controllers['livingroom-tv'].transport.stop).toHaveBeenCalledWith({ keepMusic: false }));
  });

  it('a row Stop on a slideshow with music asks, and the answer rides the stop command', async () => {
    fleet.entries['livingroom-tv'].snapshot = { state: 'playing', currentItem: { title: 'Photos', contentId: 'plex:9', format: 'image' },
      controls: { musicBehind: { contentId: 'plex:5', title: 'Faith', state: 'playing' } } };
    controllers['livingroom-tv'] = { transport: { stop: vi.fn(async () => ({ ok: true })) }, sessionControls: { musicBehind: vi.fn(async () => ({ ok: true })) } };
    renderFleet();
    fireEvent.click(screen.getByTestId('fleet-stop-livingroom-tv'));
    expect(controllers['livingroom-tv'].transport.stop).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('pf-stop-keep-music'));
    await waitFor(() => expect(controllers['livingroom-tv'].transport.stop).toHaveBeenCalledWith({ keepMusic: true }));
    fireEvent.click(screen.getByTestId('fleet-stop-livingroom-tv'));
    fireEvent.click(await screen.findByTestId('pf-stop-both'));
    await waitFor(() => expect(controllers['livingroom-tv'].transport.stop).toHaveBeenLastCalledWith({ keepMusic: false }));
  });

  it('Stop and turn the screen off sends keepMusic:false', async () => {
    controllers['livingroom-tv'] = { transport: { stop: vi.fn(async () => ({ ok: true })) } };
    renderFleet();
    fireEvent.click(screen.getByTestId('fleet-stop-more-livingroom-tv'));
    fireEvent.click(await screen.findByTestId('fleet-stop-off-livingroom-tv'));
    await waitFor(() => expect(controllers['livingroom-tv'].transport.stop).toHaveBeenCalledWith({ keepMusic: false }));
  });

  it('leaves the house pages to the gear', () => {
    renderFleet();
    expect(screen.queryByTestId('fleet-open-screens')).toBeNull();
    expect(screen.queryByTestId('fleet-open-routines')).toBeNull();
  });
});
