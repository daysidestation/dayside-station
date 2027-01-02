import React from 'react';
import { fromUrl } from '../lib/routes.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { SearchLauncherContext } from './SearchLauncherContext.js';
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { documentOf } from "../fleet/openDocument.js";
import { readingActivity } from "../fleet/openDocument.testkit.js";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";

const transport = {
  play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seekAbs: vi.fn(), seekRel: vi.fn(), skipNext: vi.fn(), skipPrev: vi.fn(),
};
const config = { setShuffle: vi.fn(), setRepeat: vi.fn(), setVolume: vi.fn() };
const queue = { jump: vi.fn(), reorder: vi.fn(), remove: vi.fn(), clear: vi.fn() };
const reading = { turn: vi.fn(async () => ({ ok: true })) };
const controller = { position: { get: () => state.position, subscribe: () => () => {} }, reading };
const state = {
  entry: {},
  position: { seconds: 60, ts: 0 },
  snapshot: {
    state: 'playing',
    currentItem: { contentId: 'plex:arrival', title: 'Arrival', duration: 7200 },
    queue: { items: [{ queueItemId: 'q1', contentId: 'plex:arrival', title: 'Arrival' }], currentIndex: 0, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', volume: 70 },
  },
};
const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: (...args) => api(...args) }));
const enterPeek = vi.fn();
const exitPeek = vi.fn();

vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({
    controller,
    snapshot: state.snapshot,
    // RemoteSessionController retains these methods even while fleet marks a
    // device stale/offline. The consumer must gate them from fleet state.
    transport,
    queue,
    config,
    capabilities: { seekable: true, acked: true },
  }),
}));
vi.mock("./PageRemote.jsx", () => ({ default: ({ title, stale, otherwise, children }) => (state.pages
  ? <div data-testid="page-remote" data-stale={stale}>{title}{children}</div> : otherwise) }));
vi.mock("../household/PlayedEarlier.jsx", () => ({ PlayedEarlier: () => <div data-testid="mock-played-earlier" /> }));
vi.mock("../peek/usePeek.js", () => ({ usePeek: () => ({ enterPeek, exitPeek }) }));
vi.mock("../fleet/useDevice.js", () => ({ useDevice: () => ({ device: { id: 'tv-1', name: 'Living Room TV' }, entry: state.entry }) }));
vi.mock("../fleet/deviceDisplay.js", async (original) => ({
  ...(await original()), deviceName: () => 'Living Room TV', deviceIcon: () => 'TV', deviceLocation: () => 'Living room',
}));
const startedBy = { info: { startedBy: { kind: 'routine', name: 'Kitchen button' }, at: null } };
vi.mock("../house/useHouseSignals.js", () => ({ useStartedBy: () => startedBy.info }));
const peekPop = vi.fn();
const peekPush = vi.fn();
let backDestination = 'Devices';
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ pop: peekPop, push: peekPush, backDestination }) }));
import { PeekPanel } from "./PeekPanel.jsx";

const emptyFleetEntries = new Map();
const peekFleetStore = { subscribeAll: () => () => {}, getAll: () => emptyFleetEntries, getEntry: () => null,
  getDocument: () => state.document, subscribeDocument: () => () => {}, watch: () => () => {} };
const retryList = vi.fn();
function PeekTestProviders({ deviceId = 'tv-1', extraDevices = [] }) {
  return (
    <FleetContext.Provider value={{ devices: [{ id: 'tv-1', name: 'Office TV', location: 'Office' }, ...extraDevices], store: peekFleetStore, activities: state.activities, statesSettled: state.settled, activityAccess: state.access, retryList }}>
      <CastTargetProvider><MantineProvider><PeekPanel deviceId={deviceId} /></MantineProvider></CastTargetProvider>
    </FleetContext.Provider>
  );
}
function renderPeekPanel() {
  return render(<PeekTestProviders />);
}

function measureSeekTrack(track, { left = 0, width = 200 } = {}) {
  track.getBoundingClientRect = () => ({
    left, width, right: left + width, top: 0, bottom: 8, height: 8, x: left, y: 0,
  });
}

function fireSeekPointer(track, type, clientX) {
  fireEvent(track, new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  transport.pause.mockResolvedValue({ ok: true });
  transport.stop.mockResolvedValue({ ok: true });
  transport.seekAbs.mockResolvedValue({ ok: true });
  state.entry = {};
  state.activities = undefined;
  state.snapshot = {
    state: 'playing',
    currentItem: { contentId: 'plex:arrival', title: 'Arrival', duration: 7200 },
    queue: { items: [{ queueItemId: 'q1', contentId: 'plex:arrival', title: 'Arrival' }], currentIndex: 0, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', volume: 70 },
  };
});

describe('PeekPanel with nothing lined up', () => {
  const openAddToQueue = vi.fn();
  const show = () => render(<SearchLauncherContext.Provider value={{ openAddToQueue }}><PeekTestProviders /></SearchLauncherContext.Provider>);

  it('a headset that dropped out says it is not connected and what to do', () => {
    state.snapshot = { ...state.snapshot, state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1, upNextCount: 0 },
      link: { code: 'absent', detail: 'reconnecting — 1 try failed, next in 5 s', willReconnect: true } };
    renderPeekPanel();
    expect(screen.getByTestId('peek-status')).toHaveTextContent('Not connected');
    expect(screen.getByTestId('peek-away')).toHaveTextContent('Its music then plays by itself.');
    expect(screen.queryByText('Nothing is lined up here')).toBeNull();
    cleanup();
    state.entry = { offline: true }; // the hub went dark: its last word says nothing of now
    renderPeekPanel();
    expect(screen.queryByTestId('peek-away')).toBeNull();
  });

  it('says so in the bar, with the one way to add to the queue beside it', () => {
    state.snapshot = { ...state.snapshot, state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1, upNextCount: 0 } };
    show();
    expect(screen.getByText('Nothing is lined up here')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add to Living Room TV’s queue' });
    expect(add.closest('.np-bar-centre')).not.toBeNull();
    expect(screen.queryByText('The queue is empty.')).toBeNull();
    fireEvent.click(add);
    expect(openAddToQueue).toHaveBeenCalledWith({ deviceId: 'tv-1', name: 'Living Room TV' });
  });

  it('with something on, the way to add stands with the queue', () => {
    show();
    expect(screen.getByRole('button', { name: 'Add to Living Room TV’s queue' }).closest('.peek-queue')).not.toBeNull();
    expect(screen.queryByText('Nothing is lined up here')).toBeNull();
  });
});

describe('PeekPanel before the screens have answered', () => {
  afterEach(() => { state.settled = undefined; });

  it('holds the space of the player and the queue, and claims nothing about either', () => {
    state.snapshot = null;
    state.settled = false;
    const view = renderPeekPanel();
    expect(screen.getByRole('heading', { name: /Living Room TV/ })).toBeInTheDocument();
    const shape = screen.getByTestId('peek-loading');
    expect(shape.querySelectorAll('.np-art, .np-seekbar, .np-transport')).toHaveLength(3);
    expect(shape.querySelectorAll('button, a, input')).toHaveLength(0);
    expect(screen.queryByText(/has not said|queue is empty|not known/)).toBeNull();
    expect(screen.queryByTestId('peek-add-to-queue')).toBeNull();

    state.settled = true;
    view.rerender(<PeekTestProviders />);
    expect(screen.queryByTestId('peek-loading')).toBeNull();
    expect(screen.getByText('Living Room TV has not said what it is playing')).toBeInTheDocument();
    expect(screen.getByTestId('queue-unknown')).toBeInTheDocument();
  });

  it('says so when no answer comes, holds the space, and Retry asks again', () => {
    vi.useFakeTimers();
    try {
      state.snapshot = null;
      state.settled = false;
      renderPeekPanel();
      act(() => { vi.advanceTimersByTime(5_100); });
      const failed = screen.getByRole('alert');
      expect(failed).toHaveTextContent('Couldn’t load what is on Living Room TV');
      expect(document.querySelectorAll('.np-art, .np-seekbar, .np-transport')).toHaveLength(3);
      expect(document.querySelector('.peek-queue').children).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(retryList).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).toBeNull();
      act(() => { vi.advanceTimersByTime(5_100); });
      expect(screen.getByRole('alert')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('draws what played earlier once its place is known: beside a queue to come it would be moved by the answer', () => {
    state.snapshot = null;
    state.settled = false;
    const view = renderPeekPanel();
    const queue = document.querySelector('.peek-queue');
    expect(screen.queryByTestId('mock-played-earlier')).toBeNull();
    state.settled = true;
    view.rerender(<PeekTestProviders />);
    expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
    // The shape of a queue is replaced where it was; it does not travel to where the words go.
    expect(document.querySelector('.peek-queue')).not.toBe(queue);
  });

  it('draws what played earlier when the screens never answer, and keeps it through a Retry', () => {
    vi.useFakeTimers();
    try {
      state.snapshot = null;
      state.settled = false;
      renderPeekPanel();
      act(() => { vi.advanceTimersByTime(5_100); });
      expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('waits in the layout a screen with nothing on had last time: no queue, what played earlier beside it', () => {
    state.snapshot = { ...state.snapshot, currentItem: null, state: 'idle', queue: { items: [], currentIndex: 0, upNextCount: 0 } };
    const seen = renderPeekPanel();
    expect(screen.getByTestId('peek-panel')).toHaveClass('peek-panel--noqueue');
    seen.unmount();
    state.snapshot = null;
    state.settled = false;
    renderPeekPanel();
    expect(screen.getByTestId('peek-panel')).toHaveClass('peek-panel--noqueue');
    expect(screen.getByTestId('peek-loading').querySelector('.np-seekbar')).toBeNull();
    expect(screen.queryByText(/queue is empty/i)).toBeNull();
    localStorage.removeItem('media.device.idle');
  });

  it('shows what the screen said as soon as it said it, without waiting for the others', () => {
    state.settled = false;
    renderPeekPanel();
    expect(screen.queryByTestId('peek-loading')).toBeNull();
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
  });
});

describe('PeekPanel with a document open on the screen', () => {
  const open = documentOf({ activities: [readingActivity({ pages: [126, 126] })] });
  const document = () => ({ ...state.snapshot, state: 'paused', currentItem: { contentId: 'komga:1', title: 'Magazine' } });
  beforeEach(() => { state.document = open; });
  afterEach(() => { state.document = null; });

  it('shows the reading controls in place of the transport row, and the transport row again once it closes', () => {
    const playing = state.snapshot;
    state.snapshot = document();
    const view = renderPeekPanel();
    expect(screen.getByTestId('reading-controls')).toBeInTheDocument();
    expect(screen.queryByTestId('np-transport')).toBeNull();
    expect(screen.queryByTestId('np-seek')).toBeNull();
    expect(screen.getByTestId('peek-status')).toHaveTextContent(/^Reading$/);
    state.snapshot = playing;
    state.document = null;
    view.rerender(<PeekTestProviders />);
    expect(screen.queryByTestId('reading-controls')).toBeNull();
    expect(screen.getByTestId('np-transport')).toBeInTheDocument();
  });

  it('a refused read keeps the seek bar and play button away from a document', () => {
    state.snapshot = { ...document(), currentItem: { contentId: 'komga:1', title: 'Magazine', format: 'readable_paged' } };
    state.document = undefined;
    renderPeekPanel();
    expect(screen.getByTestId('reading-unknown')).toBeInTheDocument();
    expect(screen.queryByTestId('np-transport')).toBeNull();
    expect(screen.queryByTestId('np-seek')).toBeNull();
    expect(screen.getByTestId('peek-status')).toHaveTextContent(/^Reading$/);
  });

  it.each([['readable_paged', false], ['image', true]])('something with pages (%s) has the page remote and no player', (format, moves) => {
    state.pages = true;
    state.snapshot = { ...document(), currentItem: { contentId: 'x:1', title: 'Lake', format } };
    if (format === 'image') state.document = null;
    renderPeekPanel();
    expect(screen.getByTestId('page-remote')).toHaveTextContent('Lake');
    expect(screen.queryByTestId('np-transport')).toBeNull();
    expect(screen.queryByTestId('np-seek')).toBeNull();
    expect(screen.getAllByText('Lake', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('peek-item-title')).toBeNull();
    expect(Boolean(screen.queryByTestId('peek-move-to') ?? screen.queryByRole('button', { name: /move/i }))).toBe(moves);
    state.pages = false;
  });

  it('turns pages with the arrow keys', () => {
    state.snapshot = document();
    renderPeekPanel();
    fireEvent.keyDown(window.document.body, { key: 'ArrowRight' });
    expect(reading.turn).toHaveBeenCalledExactlyOnceWith('next');
  });
});

describe('PeekPanel shared target controls', () => {
  it.each([['this browser', []], ['the device itself', ['tv-1']], ['another device', ['den-tv']]])('names only its own device: nothing of where the next play goes, with %s chosen, and that stays as it was', (_, targetIds) => {
    localStorage.setItem('media-app.cast-target', JSON.stringify({
      mode: 'transfer', targetIds, activityAt: Date.now(), exemptionStartedAt: null,
    }));
    render(<PeekTestProviders extraDevices={[{ id: 'den-tv', name: 'Den TV' }]} />);
    const page = screen.getByTestId('peek-panel');
    expect(page).not.toHaveTextContent(/next play|Playing on/i);
    expect(page.querySelector('.peek-status')).toHaveTextContent(/^Playing$/);
    expect(JSON.parse(localStorage.getItem('media-app.cast-target')).targetIds).toEqual(targetIds);
  });

  it('the add button names the device it adds to', () => {
    const openAddToQueue = vi.fn();
    render(<SearchLauncherContext.Provider value={{ openAddToQueue }}><PeekTestProviders /></SearchLauncherContext.Provider>);
    fireEvent.click(screen.getByRole('button', { name: /^Add to .+’s queue$/ }));
    expect(openAddToQueue).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'tv-1' }));
  });

  it('HOUSE.5a/AC2: shows who started what plays in the controls header, and nothing when nothing plays', () => {
    const view = renderPeekPanel();
    expect(screen.getByTestId('house-started-by-tv-1')).toHaveTextContent('Started by Kitchen button');
    view.unmount();
    state.snapshot = { ...state.snapshot, state: 'ready', currentItem: null };
    renderPeekPanel();
    expect(screen.queryByTestId('house-started-by-tv-1')).toBeNull();
  });

  it('names the actual prior area on its visible Back control', () => {
    backDestination = 'Catalog';
    renderPeekPanel();
    expect(screen.getByTestId('peek-back')).toHaveTextContent('Catalog');
    fireEvent.click(screen.getByTestId('peek-back'));
    expect(peekPop).toHaveBeenCalledTimes(1);
  });
  it('shows the kept queue only after Stop is acknowledged and the receiver reports ready with no item', async () => {
    const view = renderPeekPanel();
    fireEvent.click(screen.getByTestId('np-more'));
    fireEvent.click(screen.getByTestId('np-stop'));
    expect(screen.queryByTestId('peek-queue-kept')).toBeNull();

    state.snapshot = {
      ...state.snapshot,
      state: 'ready',
      currentItem: null,
      queue: { ...state.snapshot.queue, currentIndex: 0 },
    };
    view.rerender(<PeekTestProviders />);

    expect(await screen.findByTestId('peek-queue-kept')).toHaveTextContent('Queue kept: 1 item');
    expect(screen.getByTestId('peek-open-queue')).toBeVisible();
  });

  it('does not show a kept-queue receipt after Stop is rejected', async () => {
    transport.stop.mockRejectedValueOnce(new Error('ack timeout'));
    const view = renderPeekPanel();
    fireEvent.click(screen.getByTestId('np-more'));
    fireEvent.click(screen.getByTestId('np-stop'));
    await screen.findByTestId('np-command-feedback');

    state.snapshot = { ...state.snapshot, state: 'ready', currentItem: null };
    view.rerender(<PeekTestProviders />);
    await waitFor(() => expect(screen.queryByTestId('peek-queue-kept')).toBeNull());
  });

  it('does not retain a Stop receipt when its receiver becomes stale or the target switches', async () => {
    const view = renderPeekPanel();
    fireEvent.click(screen.getByTestId('np-more'));
    fireEvent.click(screen.getByTestId('np-stop'));
    state.snapshot = { ...state.snapshot, state: 'ready', currentItem: null };
    await act(async () => { await Promise.resolve(); });
    view.rerender(<PeekTestProviders />);
    await screen.findByTestId('peek-queue-kept');

    state.entry = { isStale: true };
    view.rerender(<PeekTestProviders />);
    await waitFor(() => expect(screen.queryByTestId('peek-queue-kept')).toBeNull());

    view.rerender(<PeekTestProviders deviceId="tv-2" />);
    expect(screen.queryByTestId('peek-queue-kept')).toBeNull();
  });

  it('uses the shared target-bound transport instead of duplicate remote controls', () => {
    renderPeekPanel();

    expect(screen.getByTestId('np-transport')).toBeInTheDocument();
    expect(screen.getByTestId('np-target-label')).toHaveTextContent('Living Room TV');
    expect(screen.queryByTestId('peek-play')).toBeNull();
    expect(screen.queryByTestId('peek-pause')).toBeNull();
    expect(screen.queryByTestId('peek-stop')).toBeNull();
    expect(screen.queryByTestId('peek-volume')).toBeNull();
  });

  // Play/pause is the controller's intent (peek/intent.js, the
  // remotePlayState.intent spec): the panel no longer predicts it through
  // the status overlay, and the button is never disabled while it is open.
  it('sends play/pause to the controller (no overlay prediction) and reports an ambiguous rejection without false success', async () => {
    transport.pause.mockRejectedValueOnce(new Error('ack timeout'));
    renderPeekPanel();

    fireEvent.click(screen.getByTestId('np-toggle'));

    expect(transport.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('np-toggle')).toBeEnabled();
    expect(await screen.findByTestId('np-command-feedback')).toHaveTextContent('Could not confirm change');
    expect(screen.queryByText('Not sent')).toBeNull();
  });

  // The held target is the controller's seek intent (RemoteSessionController
  // tests); the panel no longer routes a seek through the status overlay, and
  // a seek in flight does not disable the bar (a newer drag replaces it).
  it('sends a remote seek as a controller intent and shows a rejected seek', async () => {
    transport.seekAbs.mockRejectedValueOnce(new Error('ack timeout'));
    renderPeekPanel();
    const seek = screen.getByTestId('np-seek');
    measureSeekTrack(seek);

    fireSeekPointer(seek, 'pointerdown', 150);
    fireSeekPointer(seek, 'pointerup', 150);

    expect(transport.seekAbs).toHaveBeenCalledWith(5400);
    expect(seek).not.toHaveAttribute('aria-disabled');
    expect(await screen.findByTestId('np-seek-command-feedback')).toHaveTextContent('Could not confirm change');
  });

  it('keeps target identity and ready-queue controls when the remote has no current item', () => {
    state.snapshot = {
      ...state.snapshot,
      state: 'ready',
      currentItem: null,
      queue: { items: [{ queueItemId: 'q1', contentId: 'plex:arrival', title: 'Arrival' }], currentIndex: -1, upNextCount: 0 },
    };
    renderPeekPanel();

    expect(screen.getByRole('heading', { name: /Living Room TV/ })).toBeInTheDocument();
    expect(screen.getByTestId('np-toggle')).toBeEnabled();
    expect(screen.getByTestId('np-volume')).toBeEnabled();
  });

  it.each([
    ['offline retained playback', { offline: true }, 'Living Room TV is off'],
    ['stale retained playback', { isStale: true }, 'Waiting to hear from Living Room TV'],
    ['missing playback state', {}, 'Living Room TV has not said what it is playing'],
  ])('disables actual remote methods for %s', (_case, entry, reason) => {
    state.entry = entry;
    state.snapshot = _case === 'missing playback state' ? null : {
      state: 'playing',
      currentItem: { contentId: 'plex:arrival', title: 'Arrival', duration: 7200 },
      queue: {
        items: [
          { queueItemId: 'q1', contentId: 'plex:arrival', title: 'Arrival' },
          { queueItemId: 'q2', contentId: 'plex:blade-runner', title: 'Blade Runner' },
        ],
        currentIndex: 0,
        upNextCount: 0,
      },
      config: { shuffle: false, repeat: 'off', volume: 70 },
    };
    renderPeekPanel();

    expect(screen.getByRole('heading', { name: /Living Room TV/ })).toBeInTheDocument();
    expect(screen.getByTestId('np-target-label')).toHaveTextContent('Living Room TV');
    expect(screen.getByTestId('np-toggle')).toBeDisabled();
    fireEvent.click(screen.getByTestId('np-more'));
    expect(screen.getByTestId('np-stop')).toBeDisabled();
    expect(screen.getByTestId('np-volume')).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('np-toggle'));
    fireEvent.click(screen.getByTestId('np-stop'));
    fireEvent.change(screen.getByTestId('np-volume'), { target: { value: '55' } });
    expect(transport.pause).not.toHaveBeenCalled();
    expect(transport.stop).not.toHaveBeenCalled();
    expect(config.setVolume).not.toHaveBeenCalled();
    if (_case !== 'missing playback state') {
      expect(screen.getByTestId('np-seek')).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByTestId('queue-shuffle')).toBeDisabled();
      expect(screen.getByTestId('queue-repeat')).toBeDisabled();
      expect(screen.getByTestId('queue-clear')).toBeDisabled();
      // A row's edits are in its ⋯; unavailable there too.
      fireEvent.click(screen.getByTestId('queue-menu-q2'));
      expect(screen.getByTestId('queue-jump-q2')).toBeDisabled();
      expect(screen.getByTestId('queue-moveup-q2')).toBeDisabled();
      fireEvent.click(screen.getByTestId('queue-jump-q2'));
      fireEvent.click(screen.getByTestId('queue-moveup-q2'));
      fireEvent.click(screen.getByTestId('queue-menu-q1'));
      expect(screen.getByTestId('queue-movedown-q1')).toBeDisabled();
      expect(screen.getByTestId('queue-remove-q1')).toBeDisabled();
      fireEvent.click(screen.getByTestId('queue-movedown-q1'));
      fireEvent.click(screen.getByTestId('queue-remove-q1'));
      fireEvent.keyDown(screen.getByTestId('np-seek'), { key: 'ArrowRight' });
      fireEvent.click(screen.getByTestId('queue-shuffle'));
      fireEvent.click(screen.getByTestId('queue-repeat'));
      fireEvent.click(screen.getByTestId('queue-clear'));
      expect(transport.seekAbs).not.toHaveBeenCalled();
      expect(config.setShuffle).not.toHaveBeenCalled();
      expect(config.setRepeat).not.toHaveBeenCalled();
      expect(queue.clear).not.toHaveBeenCalled();
      expect(queue.jump).not.toHaveBeenCalled();
      expect(queue.reorder).not.toHaveBeenCalled();
      expect(queue.remove).not.toHaveBeenCalled();
    }
  });
});

describe('PeekPanel screen switcher (STEER.1b/AC3)', () => {
  it('lists the other screens and switches the Remote to one in a single tap', async () => {
    render(<PeekTestProviders extraDevices={[{ id: 'kitchen', name: 'Kitchen' }]} />);
    fireEvent.click(screen.getByTestId('peek-switch'));
    expect(screen.queryByTestId('peek-switch-tv-1')).toBeNull();
    fireEvent.click(await screen.findByTestId('peek-switch-kitchen'));
    expect(peekPush).toHaveBeenCalledWith('device', { deviceId: 'kitchen' });
  });

  it('lists every screen with something on plus three more; the rest under More', async () => {
    const extra = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((x) => ({ id: `idle-${x}`, name: x, displayState: 'idle' })),
      { id: 'on-1', name: 'p', displayState: 'playing' },
      { id: 'on-2', name: 'q', displayState: 'paused' },
    ];
    render(<PeekTestProviders extraDevices={extra} />);
    fireEvent.click(screen.getByTestId('peek-switch'));
    await screen.findByTestId('peek-switch-on-1');
    const shown = screen.getAllByTestId(/^peek-switch-(on|idle)-/).map((el) => el.dataset.testid.replace('peek-switch-', ''));
    expect(shown).toEqual(['on-1', 'on-2', 'idle-a', 'idle-b', 'idle-c']);
    expect(screen.getByTestId('peek-switch-more')).toHaveTextContent('More (3)');
  });

  it('offers no switcher when this is the only screen', () => {
    render(<PeekTestProviders />);
    expect(screen.queryByTestId('peek-switch')).toBeNull();
  });
});

describe('PeekPanel Stop feedback (STEER.3a/AC3)', () => {
  // "Stopping <screen>…" is the controller's stop intent now
  // (remotePlayState.intent spec); the overlay's state lock is retired.
  it('sends Stop at once through the controller, without the overlay state lock', () => {
    render(<PeekTestProviders />);
    fireEvent.click(screen.getByTestId('np-more'));
    fireEvent.click(screen.getByTestId('np-stop'));
    expect(transport.stop).toHaveBeenCalled();
  });
});

describe('PeekPanel item intent (M10)', () => {
  it('a Next whose item cannot be known keeps the current hero and says it is starting the next item', async () => {
    const { createIntentStore } = await import('../peek/intent.js');
    const { CONTROL_SPECS } = await import('../peek/intentControls.js');
    const { PeekContext } = await import('../peek/PeekContext.js');
    const fleet = { getEntry: () => ({ snapshot: state.snapshot }), subscribeDevice: () => () => {} };
    let now = 1_000_000;
    const intents = createIntentStore({ fleetStore: fleet, nameOf: () => 'Office TV', nowFn: () => now, setIntervalFn: () => 1, clearIntervalFn: () => {} });
    render(<PeekContext.Provider value={{ intents }}><PeekTestProviders /></PeekContext.Provider>);
    act(() => {
      intents.open('tv-1', 'item', {
        ...CONTROL_SPECS.item,
        value: { queueItemId: null, contentId: null, title: null, fromQueueItemId: 'q1', fromContentId: 'plex:arrival' },
        send: () => new Promise(() => {}),
      });
    });
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
    act(() => { now += 400; intents.refresh('tv-1'); });
    expect(screen.getByTestId('peek-status')).toHaveTextContent('Starting the next item on Office TV…');
    intents.destroy();
  });

  it('the hero shows the item asked for at once, and the words when the screen stayed', async () => {
    const { createIntentStore } = await import('../peek/intent.js');
    const { CONTROL_SPECS } = await import('../peek/intentControls.js');
    const { PeekContext } = await import('../peek/PeekContext.js');
    const fleet = { getEntry: () => ({ snapshot: state.snapshot }), subscribeDevice: () => () => {} };
    const intents = createIntentStore({ fleetStore: fleet, nameOf: () => 'Office TV', setIntervalFn: () => 1, clearIntervalFn: () => {} });
    let refuse;
    render(
      <PeekContext.Provider value={{ intents }}><PeekTestProviders /></PeekContext.Provider>,
    );
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
    act(() => {
      intents.open('tv-1', 'item', {
        ...CONTROL_SPECS.item,
        value: { queueItemId: 'q9', contentId: 'plex:sicario', title: 'Sicario', fromQueueItemId: 'q1', fromContentId: 'plex:arrival' },
        send: () => new Promise((_, reject) => { refuse = reject; }),
      }).catch(() => {});
    });
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Sicario');
    expect(screen.getByTestId('peek-item-title')).toHaveAttribute('data-intent', 'sent');
    await act(async () => { refuse(new Error('DENIED')); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
    // Shown in the status line and announced once (the line's own live region).
    expect(screen.getByTestId('peek-status')).toHaveTextContent('Office TV stayed on Arrival');
    expect(screen.getAllByRole('status').filter((el) => /stayed on Arrival/.test(el.textContent))).toHaveLength(1);
    intents.destroy();
  });
});

describe('PeekPanel filter rehearsal', () => {
  it('shows the rehearsal while the screen filters the film it plays, and not otherwise', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
      rows: [{ id: 'r1', in: 10, out: 12, effect: 'mute', label: 'Word' }], audit: { fresh: true }, job: null, copyPart: null,
    }) }));
    const savedFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      const view = renderPeekPanel();
      expect(screen.queryByTestId('cf-rehearsal')).toBeNull();
      view.unmount();
      state.snapshot = { ...state.snapshot, filter: { contentId: 'plex:arrival', on: true, profile: 'Family', level: 'machine', part: null } };
      renderPeekPanel();
      expect(await screen.findByTestId('cf-rehearsal-row-r1')).toBeInTheDocument();
      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/v1/content-filter/arrival/review'))).toBe(true);
    } finally {
      globalThis.fetch = savedFetch;
    }
  });
});

vi.mock('../meetings/zoomApi.js', () => ({
  zoomAvailability: vi.fn(async () => ({ available: false })),
  joinZoom: vi.fn(async () => ({ status: 'launched', observedInFront: null })),
}));
import { zoomAvailability, joinZoom } from '../meetings/zoomApi.js';

describe('Peek Zoom destination', () => {
  it.each([['signed-out', /Sign in to join Zoom/], ['not-permitted', /You can’t join Zoom/]])('says why there is no Zoom button: %s', async (reason, words) => {
    zoomAvailability.mockResolvedValueOnce({ available: false, reason });
    render(<PeekTestProviders deviceId="livingroom-tv" />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Zoom/ })).toBeNull();
  });

  it('offers a lost answer again', async () => {
    zoomAvailability.mockResolvedValueOnce({ available: false, reason: 'failed' }).mockResolvedValueOnce({ available: true, wakeable: false });
    render(<PeekTestProviders deviceId="livingroom-tv" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check Zoom again' }));
    expect(await screen.findByRole('button', { name: 'Join Zoom' })).toBeInTheDocument();
  });

  const link = 'https://zoom.us/j/123456789?pwd=synthetic';
  async function openInvite() {
    localStorage.setItem('media-app.cast-target', JSON.stringify({
      mode: 'transfer', targetIds: ['office'], activityAt: Date.now(), exemptionStartedAt: null,
    }));
    state.snapshot = null;
    state.entry = { offline: true, power: 'off' };
    zoomAvailability.mockResolvedValueOnce({ available: true, wakeable: true });
    const { view: page, params } = fromUrl(new URL('/library/devices/livingroom-tv', window.location.origin)).entry;
    expect(page).toBe('device');
    const view = render(<PeekTestProviders deviceId={params.deviceId} extraDevices={[{ id: 'office', name: 'Office' }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join Zoom' }));
    fireEvent.change(screen.getByLabelText('Zoom link or invitation'), { target: { value: 'Invite\n' + link + '\nMeeting' } });
    expect(joinZoom).not.toHaveBeenCalled();
    return view;
  }

  it('targets the sleeping visible room without a playback snapshot or a matching aim', async () => {
    await openInvite();
    expect(zoomAvailability).toHaveBeenCalledWith('livingroom-tv', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Join on Living Room TV' }));
    expect(joinZoom).toHaveBeenCalledWith('livingroom-tv', expect.objectContaining({ url: link }));
    expect(joinZoom).toHaveBeenCalledTimes(1);
    await screen.findByText('Launch sent to Living Room TV');
  });

  it('ignores a late capability lookup for the previous screen', async () => {
    let resolve;
    zoomAvailability.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const view = render(<PeekTestProviders deviceId="livingroom-tv" />);
    const { signal } = zoomAvailability.mock.calls[0][1];
    view.rerender(<PeekTestProviders deviceId="office" />);
    expect(signal.aborted).toBe(true);
    await act(async () => resolve({ available: true }));
    expect(screen.queryByRole('button', { name: 'Join Zoom' })).toBeNull();
  });

  it('discards an unsubmitted invitation on switching rooms', async () => {
    const view = await openInvite();
    view.rerender(<PeekTestProviders deviceId="office" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join Zoom' })).toBeNull();
    expect(joinZoom).not.toHaveBeenCalled();
  });
});

describe('PeekPanel: Played earlier on a phone', () => {
  function windowIs(phone) {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: phone, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }));
  }
  afterEach(() => vi.restoreAllMocks());

  it('waits under one line while there is a queue to steer, and opens from it', () => {
    windowIs(true);
    renderPeekPanel();
    const toggle = screen.getByTestId('peek-history-toggle');
    expect(toggle).toHaveTextContent('Played earlier');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('mock-played-earlier')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
  });

  it('stays open with nothing queued: it is the page\'s list', () => {
    windowIs(true);
    state.snapshot = { state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', volume: 70 } };
    renderPeekPanel();
    expect(screen.queryByTestId('peek-history-toggle')).toBeNull();
    expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
  });

  it('is always open on a wide window, in its own column', () => {
    windowIs(false);
    renderPeekPanel();
    expect(screen.queryByTestId('peek-history-toggle')).toBeNull();
    expect(screen.getByTestId('mock-played-earlier')).toBeInTheDocument();
  });
});

describe('PeekPanel with an app on that says itself how it is ended', () => {
  const says = (controls, actions = []) => new Map([['tv-1', { version: 1, deviceId: 'tv-1', revision: 2, status: { reachable: true }, activities: [{
    id: 'g', schema: 'game.session', version: 1, label: 'Sample Game', primary: true, payload: { gameId: 'sample-game', title: 'Sample Game', phase: 'playing' },
    contexts: [...(actions ? [{ schema: 'controlTarget', version: 1, payload: { activityId: 'g', actions } }] : []),
      { schema: 'controls', version: 1, payload: { activityId: 'g', items: controls } }] }] }]]);
  const SAVE = { id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true };
  beforeEach(() => {
    api.mockReset();
    state.snapshot = { sessionId: 'ps_1', state: 'playing', currentItem: { contentId: 'arcade:sample-game', format: 'game', title: 'Sample Game' },
      queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', volume: 50 } };
  });

  it('offers what the app offers, asks first, and has no button of a player that is not there', async () => {
    state.activities = says([SAVE]);
    api.mockResolvedValue({ ok: true, note: 'Saved on the TV' });
    renderPeekPanel();
    for (const id of ['np-toggle', 'np-more', 'np-stop', 'np-rate', 'np-seekbar', 'peek-move-to']) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.queryByText('Playback duration is unavailable')).toBeNull();
    expect(screen.getByTestId('np-volume')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save and stop' }));
    expect(api.mock.calls.filter(([path]) => path.includes('activity-control'))).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, save and stop' }));
    expect(await screen.findByText('Saved on the TV')).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith('api/v1/device/tv-1/activity-control',
      expect.objectContaining({ activityId: 'g', action: 'save-and-stop', confirmed: true }), 'POST');
    expect(transport.stop).not.toHaveBeenCalled();
  });

  it('has only the volume for a game while its controls are not read', () => {
    state.activities = new Map();
    renderPeekPanel();
    for (const id of ['np-toggle', 'np-stop', 'np-seekbar']) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.getByTestId('np-volume')).toBeInTheDocument();
  });

  it('keeps the player\'s buttons beside the app\'s own when the app takes both', () => {
    state.activities = says([{ id: 'end', label: 'End workout', confirm: true }], ['pause']);
    state.snapshot.currentItem = { contentId: 'plex:1', format: 'video', title: 'A film' };
    renderPeekPanel();
    expect(screen.getByRole('button', { name: 'End workout' })).toBeInTheDocument();
    expect(screen.getByTestId('np-toggle')).toBeInTheDocument();
  });

  it('keeps the player\'s buttons where the app says nothing about its end', () => {
    state.snapshot.currentItem = { contentId: 'plex:1', format: 'video', title: 'A film' };
    state.activities = says([]);
    renderPeekPanel();
    expect(screen.getByTestId('np-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('np-more')).toBeInTheDocument();
  });
});

describe('PeekPanel with something on that is no media', () => {
  const LESSON = { id: 'p', schema: 'piano.practice', version: 1, label: 'Piano practice', primary: true,
    payload: { instrument: 'Piano', performing: false, exercise: 'Sample Waltz', cover: '/art/waltz.svg' },
    progress: [{ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', current: 3, total: 12, rate: 0, advancing: false, label: 'Left hand' }] };
  const told = (activities, more = {}) => new Map([['tv-1', { version: 1, deviceId: 'tv-1', revision: 2, status: { reachable: true }, activities, ...more }]]);
  beforeEach(() => {
    state.snapshot = { ...state.snapshot, state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1, upNextCount: 0 } };
  });
  afterEach(() => { delete state.settled; delete state.access; });
  const lesson = () => screen.queryByText(/Sample Waltz/);

  it('says what it is, with its picture and how far it is, and never that nothing is playing', () => {
    state.activities = told([LESSON]);
    const view = renderPeekPanel();
    expect(screen.getByTestId('peek-status')).toHaveTextContent(/^In use$/);
    expect(screen.getByText('Piano · Sample Waltz · Measure 3 of 12 · Left hand')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Progress of Piano · Sample Waltz' })).toHaveAttribute('aria-valuenow', '3');
    expect(screen.getByTestId('peek-art')).toBeInTheDocument();
    expect(screen.queryByText(/nothing playing/i)).toBeNull();

    state.activities = told([]);
    view.rerender(<PeekTestProviders />);
    expect(screen.getByTestId('peek-status')).toHaveTextContent('Nothing playing right now');
    expect(lesson()).toBeNull();
  });

  it('says it of a screen whose player has not reported', () => {
    state.snapshot = null;
    state.activities = told([LESSON]);
    renderPeekPanel();
    expect(screen.getByTestId('peek-status')).toHaveTextContent(/^In use$/);
    expect(lesson()).toBeInTheDocument();
    expect(screen.queryByText(/has not said what it is playing/)).toBeNull();
  });

  it('names an open app as Devices does', () => {
    state.activities = told([{ id: 'a', schema: 'app.running', version: 1, label: 'Sample App', primary: true, payload: { appId: 'sample' } }]);
    renderPeekPanel();
    expect(screen.getByTestId('peek-status')).toHaveTextContent(/^In use: Sample App$/);
  });

  it('draws the buttons of the app once', () => {
    state.activities = told([{ ...LESSON, contexts: [{ schema: 'controls', version: 1, payload: { activityId: 'p', items: [{ id: 'end', label: 'End lesson' }] } }] }]);
    renderPeekPanel();
    expect(screen.getAllByRole('button', { name: 'End lesson' })).toHaveLength(1);
  });

  it.each([
    ['a screen that is off', () => { state.entry = { offline: true }; state.activities = told([LESSON], { stale: true }); }],
    ['a refused viewer', () => { state.snapshot = null; state.activities = told([LESSON]); state.access = { state: 'signed-out', denied: new Set() }; }],
    ['a page that still waits', () => { state.snapshot = null; state.settled = false; state.activities = told([LESSON]); }],
  ])('tells nothing as sure of %s', (_what, set) => {
    set();
    renderPeekPanel();
    expect(lesson()).toBeNull();
    expect(screen.queryByText(/^In use/)).toBeNull();
  });

  it.each([
    ['is old', { stale: true }],
    ['comes from a screen that cannot be reached', { status: { reachable: false } }],
  ])('keeps the last one, marked as not sure, when its report %s', (_what, more) => {
    state.activities = told([LESSON]);
    const view = renderPeekPanel();
    state.activities = told([LESSON], more);
    view.rerender(<PeekTestProviders />);
    expect(lesson()).toBeInTheDocument();
    expect(screen.getByTestId('peek-state')).toHaveTextContent(/^Not sure/);
    expect(screen.getByTestId('peek-status')).toBeEmptyDOMElement();
    expect(screen.queryByText(/^In use|nothing playing/i)).toBeNull();
  });

  describe('when it ends', () => {
    const LAST = { contentId: 'plex:kite', title: 'The Paper Kite', thumbnail: '/art/kite.svg', startedAt: '2026-01-02T10:00:00Z' };
    beforeEach(() => { api.mockImplementation(async (path) => (String(path).includes('played-earlier') ? { items: [LAST] } : {})); });
    afterEach(() => { api.mockReset(); });
    const gone = () => {
      expect(lesson()).toBeNull();
      expect(screen.queryByRole('progressbar', { name: /Sample Waltz/ })).toBeNull();
      expect(document.querySelector('img[src*="waltz"]')).toBeNull();
    };

    it('goes back to the idle page at once: what played last and the usual controls', async () => {
      state.activities = told([LESSON]);
      const view = renderPeekPanel();
      await act(async () => {});
      expect(screen.queryByTestId('peek-last-on')).toBeNull();
      state.activities = told([]);
      view.rerender(<PeekTestProviders />);
      gone();
      expect(screen.getByTestId('peek-status')).toHaveTextContent('Nothing playing right now');
      expect(screen.queryByTestId('peek-in-use')).toBeNull();
      expect(screen.getByTestId('peek-last-on')).toHaveTextContent('The Paper Kite');
      expect(screen.getByTestId('peek-last-art')).toBeInTheDocument();
      expect(screen.getByText('Nothing is lined up here')).toBeInTheDocument();
      expect(screen.getByTestId('np-volume')).toBeInTheDocument();
    });

    it('gives way to an item that plays, also while its own last report still stands', () => {
      state.activities = told([LESSON]);
      const view = renderPeekPanel();
      state.snapshot = { ...state.snapshot, state: 'playing', currentItem: { contentId: 'plex:arrival', title: 'Arrival', duration: 7200 } };
      view.rerender(<PeekTestProviders />);
      gone();
      expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
      state.activities = told([]);
      view.rerender(<PeekTestProviders />);
      gone();
      expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
    });

    it('gives way to another activity, with nothing of the first left', () => {
      state.activities = told([LESSON]);
      const view = renderPeekPanel();
      state.activities = told([{ id: 's', schema: 'learning.session', version: 1, label: 'Fractions', primary: true, payload: { courseId: 'fractions', phase: 'lesson' } }]);
      view.rerender(<PeekTestProviders />);
      gone();
      expect(screen.getByTestId('peek-in-use')).toHaveTextContent('Fractions');
      expect(screen.queryByTestId('peek-art')).toBeNull();
      expect(screen.getByTestId('peek-status')).toHaveTextContent(/^In use$/);
    });
  });

  it('changes nothing while a media item is shown', () => {
    state.snapshot = { ...state.snapshot, state: 'playing', currentItem: { contentId: 'plex:arrival', title: 'Arrival', duration: 7200 } };
    state.activities = told([LESSON]);
    renderPeekPanel();
    expect(screen.getByTestId('peek-item-title')).toHaveTextContent('Arrival');
    expect(screen.getByTestId('peek-status')).toHaveTextContent('Playing');
    expect(lesson()).toBeNull();
  });
});

describe('a device whose reads are refused', () => {
  afterEach(() => { delete state.access; delete state.settled; });
  it.each([
    [{ state: 'signed-out', denied: new Set() }, 'Sign in to see what is on Living Room TV', true],
    [{ state: 'signed-in', denied: new Set(['tv-1']) }, 'This browser can’t see what is on Living Room TV', false],
  ])('says so in place of "has not said", and stops nobody from using it', (access, words, signIn) => {
    Object.assign(state, { snapshot: null, entry: {}, access });
    renderPeekPanel();
    expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    expect(screen.queryByText(/has not said/)).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'Sign in' })).toHaveLength(signIn ? 1 : 0);
    expect(screen.getByTestId('peek-panel')).toBeInTheDocument();
  });

  it('a wait that ends in a refusal has no Retry', async () => {
    vi.useFakeTimers();
    try {
      Object.assign(state, { snapshot: null, entry: {}, settled: false, access: { state: 'signed-in', denied: new Set(['tv-1']) } });
      renderPeekPanel();
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(screen.getByRole('alert')).toHaveTextContent(/^This browser can’t see what is on Living Room TV$/);
    } finally { vi.useRealTimers(); }
  });
});
