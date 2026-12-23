// Repeat on a speaker that says it can repeat (its snapshot's `config.locked`
// no longer lists `repeat`): the tap is the speaker's own config command, sent
// through its remote controller, and the control shows what the speaker
// reports. The local session is never touched. A speaker that still locks
// repeat offers no control at all.
//
// Real fleet store, ack router, intent store and RemoteSessionController;
// only the HTTP is stubbed.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn(), view: 'home' }) }));
vi.mock("../household/PlayedEarlier.jsx", () => ({ PlayedEarlier: () => null }));
vi.mock("../net/ws.js", () => ({ subscribeTopicKind: () => () => {}, parseDeviceTopic: () => null }));

import { QueuePanel } from "./QueuePanel.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { createFleetStore } from "../fleet/fleetStore.js";
import { createAckRouter } from "../peek/ackRouter.js";
import { createIntentStore } from "../peek/intent.js";
import { createRemoteSessionController } from "../peek/RemoteSessionController.js";

const SPEAKER = 'speaker-test';
const T0 = Date.parse('2026-12-22T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
// What a speaker whose hub can repeat publishes: everything but repeat locked.
const UNLOCKED = ['shuffle', 'queueEdit', 'rate', 'subtitles', 'input'];
const LOCKED = ['shuffle', 'repeat', 'queueEdit', 'rate', 'subtitles', 'input'];

const snap = ({ repeat = 'all', locked = UNLOCKED } = {}) => ({
  sessionId: 's1', state: 'playing', position: 30,
  currentItem: { contentId: 'plex:2', queueItemId: 'hub:test:1', title: 'Song B', format: 'audio' },
  queue: {
    items: [
      { queueItemId: 'hub:test:0', contentId: 'plex:1', title: 'Song A' },
      { queueItemId: 'hub:test:1', contentId: 'plex:2', title: 'Song B' },
      { queueItemId: 'hub:test:2', contentId: 'plex:3', title: 'Song C' },
    ],
    currentIndex: 1, upNextCount: 0,
  },
  config: { shuffle: false, repeat, volume: 40, playbackRate: 1, locked },
});

let fleetStore; let ackRouter; let intents; let ctl; let http; let n; let local;

const repeatPuts = () => http.mock.calls.filter(([path]) => path.endsWith('/session/repeat'));
const report = (parts, at) => act(() => { fleetStore.receive({ deviceId: SPEAKER, snapshot: snap(parts), ts: iso(at) }); });
const ack = (id, at) => act(async () => { ackRouter.resolve({ commandId: id, ok: true, appliedAt: iso(at) }); });

function Providers({ children }) {
  const peek = { getController: (id) => (id === SPEAKER ? ctl : null), intents };
  return (
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller: local }}>
        <DispatchContext.Provider value={{ recordLocal: vi.fn(), resolveLocal: vi.fn() }}>
          <FleetContext.Provider value={{ store: fleetStore, devices: [{ id: SPEAKER, name: 'Test speaker' }] }}>
            <PeekContext.Provider value={peek}>{children}</PeekContext.Provider>
          </FleetContext.Provider>
        </DispatchContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fleetStore = createFleetStore();
  ackRouter = createAckRouter();
  http = vi.fn(async () => ({ ok: true }));
  n = 0;
  const localSnapshot = snap({ repeat: 'off', locked: [] });
  local = {
    getSnapshot: () => localSnapshot,
    subscribe: () => () => {},
    queue: {},
    config: { setRepeat: vi.fn(), setShuffle: vi.fn() },
  };
  intents = createIntentStore({ fleetStore, nameOf: (id) => (id === SPEAKER ? 'Test speaker' : id) });
  ctl = createRemoteSessionController({ deviceId: SPEAKER, fleetStore, ackRouter, http, randomUuid: () => `cmd-${++n}`, intentStore: intents });
  fleetStore.receive({ deviceId: SPEAKER, snapshot: snap(), ts: iso(T0 - 1000) });
});

afterEach(() => {
  ctl?.destroy();
  intents?.destroy();
  vi.useRealTimers();
});

describe('Repeat on a speaker that can repeat', () => {
  it('a tap sends the speaker repeat one, not the local session', () => {
    render(<Providers><QueuePanel target={{ deviceId: SPEAKER }} /></Providers>);
    const repeat = screen.getByTestId('queue-repeat');
    expect(repeat).toHaveTextContent('Repeat all');
    fireEvent.click(repeat);
    expect(repeatPuts()).toHaveLength(1);
    const [path, body, method] = repeatPuts()[0];
    expect(path).toBe(`api/v1/device/${SPEAKER}/session/repeat`);
    expect(method).toBe('PUT');
    expect(body).toMatchObject({ mode: 'one' });
    expect(local.config.setRepeat).not.toHaveBeenCalled();
  });

  it('shows what the speaker reports once it reports it', async () => {
    render(<Providers><QueuePanel target={{ deviceId: SPEAKER }} /></Providers>);
    fireEvent.click(screen.getByTestId('queue-repeat'));
    await ack('cmd-1', T0 + 5);
    report({ repeat: 'one' }, T0 + 600);
    const repeat = screen.getByTestId('queue-repeat');
    expect(repeat).toHaveTextContent('Repeat one');
    expect(repeat).not.toHaveAttribute('data-intent');
  });

  it('follows the speaker when it changes repeat itself', () => {
    render(<Providers><QueuePanel target={{ deviceId: SPEAKER }} /></Providers>);
    report({ repeat: 'off' }, T0 + 100);
    expect(screen.getByTestId('queue-repeat')).toHaveTextContent('Repeat off');
    report({ repeat: 'one' }, T0 + 200);
    expect(screen.getByTestId('queue-repeat')).toHaveTextContent('Repeat one');
    expect(repeatPuts()).toHaveLength(0);
  });

  it('a speaker that still locks repeat offers no control and sends nothing', () => {
    fleetStore.receive({ deviceId: SPEAKER, snapshot: snap({ locked: LOCKED }), ts: iso(T0) });
    render(<Providers><QueuePanel target={{ deviceId: SPEAKER }} /></Providers>);
    expect(screen.queryByTestId('queue-repeat')).toBeNull();
    expect(repeatPuts()).toHaveLength(0);
  });
});

describe('Repeat on this device', () => {
  it('is the local session\'s own setting, with nothing sent', () => {
    render(<Providers><QueuePanel target="local" /></Providers>);
    fireEvent.click(screen.getByTestId('queue-repeat'));
    expect(local.config.setRepeat).toHaveBeenCalledWith('all');
    expect(http).not.toHaveBeenCalled();
  });
});
