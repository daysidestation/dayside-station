import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render as rtlRender, screen, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const render = (ui) => rtlRender(ui, { wrapper: MantineProvider });

// A screen's sound mix (audio-mix capability): GET …/mix, PUT …/session/mix,
// and the hardware level route for a Speaker row. By default no screen has a
// mix (404), so every other test here keeps the volume path it always had.
const mixApi = vi.hoisted(() => ({ routes: {}, calls: [] }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  DaysideAPI: vi.fn((path, body, method = 'GET') => {
    mixApi.calls.push({ path, body, method });
    const handler = mixApi.routes[`${method} ${path}`];
    if (handler) return handler(body);
    return Promise.reject(Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'DEVICE_NOT_FOUND' } }));
  }),
}));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: () => () => {}, onStatusChange: (fn) => { fn({ connected: true }); return () => {}; } };
  return { wsService, default: wsService };
});
const openMore = (i = 0) => fireEvent.click(screen.getAllByTestId('np-more')[i]);
function withPointer(coarse, run) {
  const original = window.matchMedia;
  window.matchMedia = (query) => ({ matches: coarse && query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} });
  try { return run(); } finally { window.matchMedia = original; }
}

const transport = {
  play: vi.fn(),
  pause: vi.fn(),
  stop: vi.fn(),
  seekAbs: vi.fn(),
  seekRel: vi.fn(),
  skipNext: vi.fn(),
  skipPrev: vi.fn(),
};
const config = { setShuffle: vi.fn(), setRepeat: vi.fn(), setVolume: vi.fn(), setPlaybackRate: vi.fn() };
const state = {
  controller: null,
  snapshot: null,
  capabilities: { seekable: true, live: false, reason: null, acked: false },
};
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({
    snapshot: state.snapshot,
    transport,
    config: state.controller?.config ?? config,
    capabilities: state.capabilities,
  }),
}));

// The fling control itself is covered in FlingButton.test.jsx.
vi.mock("./FlingButton.jsx", () => ({ FlingButton: () => <span data-testid="fling-stub" /> }));

import { TransportBar } from "./TransportBar.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { createFleetStore } from "../fleet/fleetStore.js";
import { createAckRouter } from "../peek/ackRouter.js";
import { createRemoteSessionController } from "../peek/RemoteSessionController.js";
import { __resetRemoteMixForTests } from "../../../../../__capabilities/audio-mix/browser/remote/mixCommands.js";

function makeSnapshot({
  playerState = 'playing',
  index = 1,
  count = 3,
  repeat = 'off',
  shuffle = false,
  volume = 80,
  playbackRate = 1,
  item,
} = {}) {
  return {
    state: playerState,
    position: 0,
    currentItem: item ?? { contentId: 'plex:100', title: 'Track', duration: 240 },
    queue: {
      items: Array.from({ length: count }, (_, i) => ({
        queueItemId: `q${i}`, contentId: `plex:${i}`, title: `T${i}`, priority: 'queue',
      })),
      currentIndex: index,
      upNextCount: 0,
    },
    config: { shuffle, repeat, volume, playbackRate, shader: null },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  config.setPlaybackRate = vi.fn();
  state.snapshot = makeSnapshot();
  state.capabilities = { seekable: true, live: false, reason: null, acked: false };
});

describe('TransportBar', () => {
  it('has no device control of its own: Play on… / Move to… is the caller\'s slot, in the end group', () => {
    const { unmount } = render(<TransportBar target="local" playOn={<span data-testid="play-on-slot" />} />);
    expect(screen.getByTestId('play-on-slot').closest('.np-bar-end')).not.toBeNull();
    expect(screen.queryByTestId('fling-stub')).toBeNull();
    unmount();
    render(<TransportBar target={{ deviceId: 'den-tv' }} />);
    expect(screen.queryByTestId('play-on-slot')).toBeNull();
  });

  it('three zones: the title lead (when given), the transport centre, the settings end', () => {
    render(<TransportBar target="local" lead={<span data-testid="lead" />} />);
    expect(screen.getByTestId('lead').closest('.np-bar-lead')).not.toBeNull();
    expect(screen.getByTestId('np-toggle').closest('.np-bar-centre')).not.toBeNull();
    expect(screen.getByTestId('np-stop').closest('.np-bar-end')).not.toBeNull();
    expect(screen.getByTestId('np-rate').closest('.np-bar-end')).not.toBeNull();
  });

  it('pauses while playing and plays while paused', () => {
    render(<TransportBar target="local" />);
    fireEvent.click(screen.getByTestId('np-toggle'));
    expect(transport.pause).toHaveBeenCalledTimes(1);

    state.snapshot = makeSnapshot({ playerState: 'paused' });
    render(<TransportBar target="local" />);
    fireEvent.click(screen.getAllByTestId('np-toggle')[1]);
    expect(transport.play).toHaveBeenCalledTimes(1);
  });

  it('rewinds and fast-forwards 10 seconds via seekRel', () => {
    render(<TransportBar target="local" />);
    fireEvent.click(screen.getByTestId('np-rew'));
    expect(transport.seekRel).toHaveBeenCalledWith(-10);
    fireEvent.click(screen.getByTestId('np-ffw'));
    expect(transport.seekRel).toHaveBeenCalledWith(10);
  });

  it('skips with prev/next and stops with stop', () => {
    render(<TransportBar target="local" />);
    fireEvent.click(screen.getByTestId('np-prev'));
    expect(transport.skipPrev).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('np-next'));
    expect(transport.skipNext).toHaveBeenCalledTimes(1);
    // With nothing else for More ⋯ to hold, Stop is a button of its own.
    expect(screen.queryByTestId('np-more')).toBeNull();
    fireEvent.click(screen.getByTestId('np-stop'));
    expect(transport.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps Stop in More ⋯ when the caller has items for it', () => {
    render(<TransportBar target="local" moreItems={<span>Sleep timer</span>} />);
    expect(screen.queryByTestId('np-stop')).toBeNull();
    openMore();
    fireEvent.click(screen.getByTestId('np-stop'));
    expect(transport.stop).toHaveBeenCalledTimes(1);
  });

  it('compact: no Previous or Next with nowhere to go, and volume leads the row', () => {
    state.snapshot = makeSnapshot({ index: 0, count: 1 });
    const { unmount } = render(<TransportBar target="local" compact />);
    expect(screen.queryByTestId('np-prev')).toBeNull();
    expect(screen.queryByTestId('np-next')).toBeNull();
    expect(screen.getByTestId('np-volume').closest('.np-bar-start')).not.toBeNull();
    unmount();
    state.snapshot = makeSnapshot({ index: 0, count: 2 });
    render(<TransportBar target="local" compact />);
    expect(screen.queryByTestId('np-prev')).toBeNull();
    expect(screen.getByTestId('np-next')).toBeEnabled();
  });

  it('disables prev at the head of the queue', () => {
    state.snapshot = makeSnapshot({ index: 0 });
    render(<TransportBar target="local" />);
    expect(screen.getByTestId('np-prev')).toBeDisabled();
    expect(screen.getByTestId('np-next')).toBeEnabled();
  });

  it('disables next at the tail of the queue (repeat off)', () => {
    state.snapshot = makeSnapshot({ index: 2, count: 3 });
    render(<TransportBar target="local" />);
    expect(screen.getByTestId('np-next')).toBeDisabled();
    expect(screen.getByTestId('np-prev')).toBeEnabled();
    fireEvent.click(screen.getByTestId('np-next'));
    expect(transport.skipNext).not.toHaveBeenCalled();
  });

  it('keeps next enabled at the tail when repeat=all wraps the queue', () => {
    state.snapshot = makeSnapshot({ index: 2, count: 3, repeat: 'all' });
    render(<TransportBar target="local" />);
    expect(screen.getByTestId('np-next')).toBeEnabled();
  });

  it('steps through a scene\u2019s own music, which has songs but no queue', () => {
    const base = makeSnapshot({ index: 0, count: 1 });
    const scene = (songs) => ({ ...base, queue: { items: [], currentIndex: -1, upNextCount: 0 },
      meta: { ...base.meta, background: true, sound: { ownerInstanceId: 'music:1', playbackRevision: 1, upcoming: songs } } });
    state.snapshot = scene([{ queueItemId: 'a' }, { queueItemId: 'b' }]);
    const { unmount } = render(<TransportBar target="local" />);
    expect(screen.getByTestId('np-prev')).toBeEnabled();
    fireEvent.click(screen.getByTestId('np-next'));
    expect(transport.skipNext).toHaveBeenCalledTimes(1);
    unmount();
    state.snapshot = scene([{ queueItemId: 'a' }]);
    render(<TransportBar target="local" />);
    expect(screen.getByTestId('np-next')).toBeDisabled();
  });

  it('hides rew/ffw for live content (no seek contract)', () => {
    state.snapshot = makeSnapshot({
      item: { contentId: 'tv:5', title: 'Live Feed', isLive: true },
    });
    state.capabilities = {
      seekable: false, live: true, reason: 'Live playback has no seekable position', acked: false,
    };
    render(<TransportBar target="local" />);
    expect(screen.queryByTestId('np-rew')).toBeNull();
    expect(screen.queryByTestId('np-ffw')).toBeNull();
    expect(screen.getByTestId('np-toggle')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Live playback has no seekable position');
  });

  it('disables rew/ffw and suppresses commands when duration is not seekable', () => {
    state.snapshot = makeSnapshot({
      item: { contentId: 'plex:100', title: 'Unknown length', duration: null, isLive: false },
    });
    state.capabilities = { seekable: false, acked: false };
    render(<TransportBar target="local" />);

    expect(screen.getByTestId('np-rew')).toBeDisabled();
    expect(screen.getByTestId('np-ffw')).toBeDisabled();
    fireEvent.click(screen.getByTestId('np-rew'));
    fireEvent.click(screen.getByTestId('np-ffw'));
    expect(transport.seekRel).not.toHaveBeenCalled();
  });

  it('does not repeat Shuffle and Repeat: the queue header owns them', () => {
    render(<TransportBar target="local" />);
    expect(screen.queryByTestId('np-shuffle')).toBeNull();
    expect(screen.queryByTestId('np-repeat')).toBeNull();
  });

  it('sets volume through config.setVolume', () => {
    render(<TransportBar target="local" />);
    fireEvent.change(screen.getByTestId('np-volume'), { target: { value: '55' } });
    expect(config.setVolume).toHaveBeenCalledWith(55);
  });

  it('on touch: −/+ steps and no slider; the level is for assistive tech, not printed', () => {
    withPointer(true, () => {
      render(<TransportBar target="local" />);
      expect(screen.queryByRole('slider')).toBeNull();
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('80%');
      expect(screen.getByTestId('np-volume-level')).toHaveClass('media-sr-only');
      fireEvent.click(screen.getByRole('button', { name: 'Decrease volume' }));
      expect(config.setVolume).toHaveBeenCalledWith(70);
      fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
      expect(config.setVolume).toHaveBeenCalledWith(90);
    });
  });

  it('on a pointer device: a slider and no −/+ (never both)', () => {
    withPointer(false, () => {
      render(<TransportBar target="local" />);
      expect(screen.getByRole('slider', { name: 'Volume' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Decrease volume' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Increase volume' })).toBeNull();
    });
  });

  it('speed alone is a button that shows the rate; with other settings it moves into ⚙', () => {
    state.snapshot = makeSnapshot({ playbackRate: 1.5 });
    const { unmount } = render(<TransportBar target="local" />);
    expect(screen.queryByTestId('np-settings')).toBeNull();
    expect(screen.queryByTestId('np-rate-chip')).toBeNull();
    expect(screen.getByRole('button', { name: 'Playback speed: 1.5×' })).toHaveTextContent('1.5×');
    unmount();
  });

  it('changes rate through selected controller config, never a media element', () => {
    render(<TransportBar target="local" />);
    fireEvent.click(screen.getByTestId('np-rate'));
    expect(config.setPlaybackRate).toHaveBeenCalledWith(1.25);
  });

  // 2026-12-02: three Speed presses inside a second from the peek view all sent
  // 1.25, because the screen's published snapshot still said 1×. A screen's
  // speed is an intent (peek/intent.js) in the store PeekProvider owns: the
  // asked rate shows, and the next press steps from it, until the screen
  // reports it. These run on a real remote controller and store.
  describe('a screen (remote) Speed change', () => {
    const remote = { deviceId: 'tv-1' };
    const screenAt = (ms) => new Date(Date.now() + 3_600_000 + ms).toISOString();
    let rig;
    function makeRig() {
      const fleetStore = createFleetStore();
      const ackRouter = createAckRouter();
      let n = 0;
      const http = vi.fn(async () => ({ ok: true }));
      const ctl = createRemoteSessionController({ deviceId: 'tv-1', fleetStore, ackRouter, http, randomUuid: () => `cmd-${++n}` });
      fleetStore.receive({ deviceId: 'tv-1', ts: screenAt(-1000), snapshot: makeSnapshot({ playbackRate: 1 }) });
      const sent = () => http.mock.calls.filter(([, body]) => body.action === 'rate').map(([, body]) => body.value);
      return { fleetStore, ackRouter, ctl, sent };
    }
    const renderRemote = (snap = makeSnapshot({ playbackRate: 1 })) => render(
      <PeekContext.Provider value={{ intents: rig.ctl.intents }}>
        <TransportBar target={remote} snapshot={snap} />
      </PeekContext.Provider>,
    );
    const pressSpeed = async () => {
      fireEvent.click(screen.getByTestId('np-rate'));
      await act(async () => {});
    };
    const label = () => screen.getByTestId('np-rate').getAttribute('aria-label');

    beforeEach(() => {
      rig = makeRig();
      state.controller = rig.ctl;
    });
    afterEach(() => {
      state.controller = null;
      rig.ctl.destroy();
    });

    it('three fast presses send 1.25, 1.5, 2 and the label shows the asked rate', async () => {
      renderRemote();
      await pressSpeed();
      await pressSpeed();
      await pressSpeed();
      expect(rig.sent()).toEqual([1.25, 1.5, 2]);
      expect(label()).toBe('Playback speed: 2×');
    });

    it('a fresh report at the asked rate closes the intent; the snapshot rules again', async () => {
      const { rerender } = renderRemote();
      await pressSpeed();
      await pressSpeed();
      await act(async () => {
        rig.ackRouter.resolve({ commandId: 'cmd-1', ok: true, appliedAt: screenAt(0) });
        rig.ackRouter.resolve({ commandId: 'cmd-2', ok: true, appliedAt: screenAt(5) });
      });
      expect(label()).toBe('Playback speed: 1.5×');
      act(() => { rig.fleetStore.receive({ deviceId: 'tv-1', ts: screenAt(600), snapshot: makeSnapshot({ playbackRate: 1.5 }) }); });
      expect(rig.ctl.intents.view('tv-1', 'rate')).toMatchObject({ state: 'idle', showIntent: false });
      // Later the screen changes speed itself: the snapshot rules.
      rerender(
        <PeekContext.Provider value={{ intents: rig.ctl.intents }}>
          <TransportBar target={remote} snapshot={makeSnapshot({ playbackRate: 0.75 })} />
        </PeekContext.Provider>,
      );
      expect(label()).toBe('Playback speed: 0.75×');
    });

    it('with no confirmation it times out at 15 s and says so for 4 s', async () => {
      vi.useFakeTimers();
      try {
        rig.ctl.destroy();
        rig = makeRig();
        state.controller = rig.ctl;
        renderRemote();
        await pressSpeed();
        expect(label()).toBe('Playback speed: 1.25×');
        // The screen keeps heartbeating at 1× and never acks the change.
        const heartbeat = () => rig.fleetStore.receive({ deviceId: 'tv-1', ts: screenAt(0), snapshot: makeSnapshot({ playbackRate: 1 }) });
        for (let i = 0; i < 2; i += 1) act(() => { vi.advanceTimersByTime(5000); heartbeat(); });
        act(() => { vi.advanceTimersByTime(4_900); });
        expect(label()).toBe('Playback speed: 1.25×');
        act(() => { heartbeat(); vi.advanceTimersByTime(200); });
        expect(label()).toBe('Playback speed: 1×');
        expect(screen.getByTestId('np-rate-words')).toHaveTextContent("tv-1 didn't change speed");
        act(() => { vi.advanceTimersByTime(4000); });
        expect(screen.queryByTestId('np-rate-words')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('a refused rate shows the actual and the failure copy, not both messages', async () => {
      renderRemote();
      fireEvent.click(screen.getByTestId('np-rate'));
      await act(async () => { rig.ackRouter.resolve({ commandId: 'cmd-1', ok: false, error: 'RATE_UNSUPPORTED' }); });
      expect(label()).toBe('Playback speed: 1×');
      expect(screen.getByTestId('np-command-feedback')).toBeInTheDocument();
      expect(screen.queryByTestId('np-rate-words')).toBeNull();
    });

    it('Lost shows visibly: the asked rate greyed and "Can\'t reach … · trying"; Pending stays quiet', async () => {
      vi.useFakeTimers();
      try {
        rig.ctl.destroy();
        rig = makeRig();
        state.controller = rig.ctl;
        renderRemote();
        await pressSpeed();
        act(() => { vi.advanceTimersByTime(400); });
        expect(screen.getByTestId('np-rate-cue')).toHaveTextContent('Setting speed to 1.25×…');
        expect(screen.getByTestId('np-rate-cue')).toHaveClass('media-sr-only');
        expect(screen.queryByTestId('np-rate-words')).toBeNull();
        act(() => { rig.fleetStore.markAllStale(); vi.advanceTimersByTime(200); });
        expect(label()).toBe('Playback speed: 1.25×');
        expect(screen.getByTestId('np-rate-words')).toHaveTextContent("Can't reach tv-1 · trying");
        expect(screen.getByTestId('np-rate')).toHaveAttribute('data-intent', 'lost');
      } finally {
        vi.useRealTimers();
      }
    });

    it('this device keeps reading its own snapshot only', async () => {
      state.controller = null;
      config.setPlaybackRate = vi.fn(() => Promise.resolve({ ok: true }));
      render(<TransportBar target="local" />);
      await pressSpeed();
      await pressSpeed();
      expect(config.setPlaybackRate.mock.calls.map(([v]) => v)).toEqual([1.25, 1.25]);
      expect(label()).toBe('Playback speed: 1×');
    });
  });

  it('keeps speed visible but disabled with the controller-provided unsupported reason', () => {
    state.capabilities = {
      ...state.capabilities,
      speed: { available: false, reason: 'Playback speed is not supported by Office TV' },
    };
    render(<TransportBar target={{ deviceId: 'tv-1' }} />);

    expect(screen.getByTestId('np-rate')).toBeDisabled();
    expect(screen.getByTestId('np-rate')).toHaveAttribute('title', 'Playback speed is not supported by Office TV');
  });

  it('reports ambiguous remote command rejection without claiming it was not sent', async () => {
    const onCommand = vi.fn(() => Promise.reject(new Error('ack timeout')));
    render(<TransportBar target={{ deviceId: 'tv-1' }} onCommand={onCommand} />);

    fireEvent.click(screen.getByTestId('np-toggle'));
    expect(onCommand).toHaveBeenCalledWith('pause', expect.any(Function));
    expect(await screen.findByTestId('np-command-feedback')).toHaveTextContent('Could not confirm change');
    expect(screen.queryByText('Not sent')).toBeNull();
  });

  it('labels an explicit DEVICE_OFFLINE rejection as not sent, without treating an ack timeout as delivery failure', async () => {
    const onCommand = vi.fn(() => Promise.reject(new Error('HTTP 409: Conflict - {"code":"DEVICE_OFFLINE"}')));
    render(<TransportBar target={{ deviceId: 'tv-1' }} onCommand={onCommand} />);

    fireEvent.click(screen.getByTestId('np-toggle'));
    expect(await screen.findByTestId('np-command-feedback')).toHaveTextContent('Not sent');
  });

  it('keeps a target-labelled Play and volume surface for a ready retained queue', () => {
    state.snapshot = {
      ...makeSnapshot({ playerState: 'ready', index: -1, count: 1 }),
      currentItem: null,
    };
    render(<TransportBar target={{ deviceId: 'tv-1' }} targetLabel="Living Room TV" />);

    expect(screen.getByTestId('np-target-label')).toHaveTextContent('Living Room TV');
    expect(screen.getByTestId('np-toggle')).toBeEnabled();
    expect(screen.getByTestId('np-volume')).toBeEnabled();
  });

  describe('what the screen has not said', () => {
    const coarsely = (test) => {
      const original = window.matchMedia;
      window.matchMedia = (q) => ({ matches: q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} });
      try { test(); } finally { window.matchMedia = original; }
    };
    const unsaid = () => { const { volume: _volume, ...rest } = makeSnapshot().config; return { ...makeSnapshot(), config: rest }; };

    it('draws an empty track when the level is not known', () => {
      state.snapshot = unsaid();
      render(<TransportBar target={{ deviceId: 'tv-1' }} />);
      const slider = screen.getByRole('slider', { name: 'Volume not known yet' });
      expect(slider).toBeDisabled();
      expect(slider).toHaveAttribute('aria-valuetext', 'Not known yet');
      expect(slider).toHaveClass('np-volume--unknown');
      expect(screen.getByTestId('np-volume-level').textContent).not.toMatch(/\d/);
      fireEvent.change(slider, { target: { value: '30' } });
      expect(config.setVolume).not.toHaveBeenCalled();
    });

    it('has no steps from a level that is not known', () => coarsely(() => {
      state.snapshot = unsaid();
      render(<TransportBar target={{ deviceId: 'tv-1' }} />);
      expect(screen.getByRole('group', { name: 'Volume not known yet' })).toBeInTheDocument();
      for (const name of ['Decrease volume', 'Increase volume']) {
        expect(screen.getByRole('button', { name })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name }));
      }
      expect(config.setVolume).not.toHaveBeenCalled();
    }));

    it('says Muted at zero', () => {
      state.snapshot = makeSnapshot({ volume: 0 });
      const { unmount } = render(<TransportBar target="local" />);
      expect(screen.getByRole('slider', { name: 'Volume, Muted' })).toHaveAttribute('aria-valuetext', 'Muted');
      expect(document.querySelector('.np-volume-icon')).toHaveClass('tabler-icon-volume-off');
      unmount();
      coarsely(() => {
        render(<TransportBar target="local" />);
        expect(screen.getByRole('group', { name: 'Volume, Muted' })).toBeInTheDocument();
        expect(screen.getByTestId('np-volume-level')).toHaveTextContent('Muted');
        expect(screen.getByRole('button', { name: 'Increase volume' })).toBeEnabled();
      });
    });

    const empty = (more = {}) => ({ ...makeSnapshot({ playerState: 'idle', index: -1, count: 0 }), currentItem: null, ...more });

    it('says nothing is lined up when idle with an empty queue', () => {
      state.snapshot = empty();
      render(<TransportBar target={{ deviceId: 'tv-1' }} idleAction={<button type="button">Add to this queue</button>} />);
      expect(screen.getByText('Nothing is lined up here')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add to this queue' }).closest('.np-bar-centre')).not.toBeNull();
      for (const id of ['np-toggle', 'np-prev', 'np-next']) expect(screen.queryByTestId(id)).toBeNull();
      expect(screen.getByTestId('np-volume')).toBeEnabled();
    });

    it('does not say so of a screen that has not answered, cannot be reached, or plays what it does not name', () => {
      for (const [snapshot, props] of [[null, {}], [empty(), { availability: { available: false, reason: 'The TV is off' } }], [empty({ state: 'playing' }), {}]]) {
        state.snapshot = snapshot;
        const { unmount } = render(<TransportBar target={{ deviceId: 'tv-1' }} {...props} />);
        expect(screen.queryByText('Nothing is lined up here')).toBeNull();
        expect(screen.getByTestId('np-toggle')).toBeInTheDocument();
        unmount();
      }
    });

    it('labels the button Play the queue when one is waiting', () => {
      state.snapshot = empty({ state: 'ready', queue: makeSnapshot({ count: 2 }).queue });
      render(<TransportBar target={{ deviceId: 'tv-1' }} />);
      const button = screen.getByRole('button', { name: 'Play the queue' });
      expect(button).toHaveTextContent('Play the queue');
      fireEvent.click(button);
      expect(transport.play).toHaveBeenCalledTimes(1);
    });
  });

  it('does not show an old rejected target command after the target changes', async () => {
    let rejectOld;
    const onCommand = vi.fn(() => new Promise((_, reject) => { rejectOld = reject; }));
    const { rerender } = render(<TransportBar target={{ deviceId: 'tv-1' }} onCommand={onCommand} />);
    fireEvent.click(screen.getByTestId('np-toggle'));
    rerender(<TransportBar target={{ deviceId: 'tv-2' }} onCommand={onCommand} />);
    await act(async () => { rejectOld(new Error('late ack timeout')); });
    expect(screen.queryByTestId('np-command-feedback')).toBeNull();
  });

  it('does not let an older rejection overwrite a newer command result', async () => {
    let rejectOld;
    const onCommand = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce({ ok: true });
    render(<TransportBar target={{ deviceId: 'tv-1' }} onCommand={onCommand} />);
    fireEvent.click(screen.getByTestId('np-toggle'));
    fireEvent.click(screen.getByTestId('np-toggle'));
    await act(async () => { rejectOld(new Error('late ack timeout')); });
    expect(screen.queryByTestId('np-command-feedback')).toBeNull();
  });

  it('reports a synchronous current-target command failure', () => {
    render(<TransportBar target={{ deviceId: 'tv-1' }} onCommand={() => { throw new Error('offline'); }} />);
    fireEvent.click(screen.getByTestId('np-toggle'));
    expect(screen.getByTestId('np-command-feedback')).toHaveTextContent('Could not confirm change');
  });

  it('keeps identity but disables unsupported controls for an offline target', () => {
    state.snapshot = null;
    const original = { ...config };
    Object.keys(config).forEach((key) => { config[key] = undefined; });
    transport.play = undefined;
    try {
      render(<TransportBar target={{ deviceId: 'tv-1' }} targetLabel="Living Room TV" />);
      expect(screen.getByTestId('np-target-label')).toHaveTextContent('Living Room TV');
      expect(screen.getByTestId('np-toggle')).toBeDisabled();
      expect(screen.getByTestId('np-volume')).toBeDisabled();
      expect(screen.getByText('Playback controls are unavailable for this screen')).toBeInTheDocument();
    } finally {
      Object.assign(config, original);
      transport.play = vi.fn();
    }
  });

  it('labels every control for assistive tech', () => {
    render(<TransportBar target="local" moreItems={<span>Sleep timer</span>} />);
    openMore();
    for (const label of ['Previous', 'Next', 'Pause', 'Back 10 seconds', 'Forward 10 seconds', 'Stop', 'Volume', 'More', 'Playback speed: 1×']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('explains unavailable seek rather than issuing a command', () => {
    state.snapshot = makeSnapshot({
      item: { contentId: 'plex:100', title: 'Unknown length', duration: null, isLive: false },
    });
    state.capabilities = { seekable: false, acked: false };
    render(<TransportBar target="local" />);

    expect(screen.getByText('Seeking is not available for this playback')).toBeInTheDocument();
  });

  it('the greyed controls say why to a screen reader', () => {
    const reason = "Den TV isn't answering";
    const { rerender } = render(<TransportBar target={{ deviceId: 'den' }} availability={{ available: false, reason }} />);
    expect(screen.getByRole('group', { name: 'Playback' })).toHaveAccessibleDescription(reason);
    state.capabilities = { seekable: false, acked: false };
    rerender(<TransportBar target={{ deviceId: 'den' }} seekReason={false} />);
    expect(screen.getByRole('group', { name: 'Playback' })).not.toHaveAccessibleDescription();
    for (const name of ['Back 10 seconds', 'Forward 10 seconds']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription('Seeking is not available for this playback');
    }
  });

  // The phone's single volume control and the Sound sheet on a screen with a
  // sound mix (audio-mix §5h): Master where the screen says `phoneVolume:
  // master`, today's path where its real volume is hardware (`output`).
  describe('a screen with a sound mix', () => {
    const remote = { deviceId: 'screen-a' };
    const mixView = (phoneVolume = 'master', extra = {}) => ({
      deviceId: 'screen-a', revision: 3, step: 5, locks: [], curve: { kind: 'db', rangeDb: 40 },
      channels: { master: { level: 45, muted: false }, video: { level: 80, muted: false } },
      advertisement: { channels: ['master', 'video'], step: 5, locks: [], phoneVolume },
      ...extra,
    });
    const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
    const mixPuts = () => mixApi.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/session/mix')).map((c) => c.body);
    // The Sound sheet has no button: a long press on the volume control opens it.
    const longPress = async (el) => {
      fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10 });
      await act(async () => { await new Promise((res) => setTimeout(res, 650)); });
      fireEvent.pointerUp(el, { clientX: 10, clientY: 10 });
      fireEvent.click(el);
      await settle();
    };

    beforeEach(() => {
      mixApi.calls.length = 0;
      mixApi.routes = {};
    });
    afterEach(() => {
      mixApi.routes = {};
      __resetRemoteMixForTests();
    });

    it('a speaker (no mix: 404 NO_MIX) keeps the session volume path: no Sound button, no mix command', async () => {
      mixApi.routes['GET api/v1/device/speaker-a/mix'] = () => Promise.reject(
        Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'NO_MIX' } }));
      await withPointer(true, async () => {
        render(<TransportBar target={{ deviceId: 'speaker-a' }} />);
        await settle();
        expect(screen.getByTestId('np-volume-level')).toHaveTextContent('80%');
        fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
        await settle();
      });
      expect(mixApi.calls.some((c) => c.path.endsWith('/session/mix'))).toBe(false);
      expect(config.setVolume).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /sound/i })).toBeNull();
    });

    it('phoneVolume master: the single control shows Master and − / + step it by one grid step', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('master'));
      mixApi.routes['PUT api/v1/device/screen-a/session/mix'] = (b) => Promise.resolve({ ok: true, appliedAs: { channel: 'master', level: 50, muted: false, revision: 4 } });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        expect(screen.getByTestId('np-volume-level')).toHaveTextContent('45%');
        fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
        await settle();
      });
      expect(mixPuts()).toEqual([expect.objectContaining({ channel: 'master', step: 1 })]);
      expect(config.setVolume).not.toHaveBeenCalled();
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('50%');
    });

    it('phoneVolume master on a pointer device: the slider sends an absolute Master level on the grid of 5', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('master'));
      mixApi.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.resolve({ ok: true });
      await withPointer(false, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        const slider = screen.getByRole('slider', { name: 'Volume' });
        expect(slider).toHaveAttribute('step', '5');
        fireEvent.pointerDown(slider);
        fireEvent.change(slider, { target: { value: '60' } });
        fireEvent.pointerUp(window);
        await settle();
      });
      expect(mixPuts()).toEqual([expect.objectContaining({ channel: 'master', level: 60 })]);
      expect(config.setVolume).not.toHaveBeenCalled();
    });

    it('phoneVolume output: the single control steps the hardware volume (never Master, never session volume)', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('output'));
      mixApi.routes['GET api/v1/device/screen-a/volume'] = () => Promise.resolve({ ok: true, level: 30 });
      mixApi.routes['GET api/v1/device/screen-a/volume/+'] = () => Promise.resolve({ ok: true, level: 32 });
      mixApi.routes['GET api/v1/device/screen-a/volume/-'] = () => Promise.resolve({ ok: true, level: 28 });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        expect(screen.getByTestId('np-volume-level')).toHaveTextContent('30%');
        fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
        await settle();
      });
      expect(mixApi.calls.filter((c) => c.path.startsWith('api/v1/device/screen-a/volume/')).map((c) => c.path))
        .toEqual(['api/v1/device/screen-a/volume/+']);
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('32%');
      expect(config.setVolume).not.toHaveBeenCalled();
      expect(mixPuts()).toEqual([]);
    });

    it('phoneVolume output on a pointer device: hardware has only steps, so the bar shows − / +, not a slider', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('output'));
      mixApi.routes['GET api/v1/device/screen-a/volume'] = () => Promise.resolve({ ok: true, level: 30 });
      mixApi.routes['GET api/v1/device/screen-a/volume/-'] = () => Promise.resolve({ ok: true, level: 28 });
      await withPointer(false, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        expect(screen.queryByRole('slider', { name: 'Volume' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Decrease volume' }));
        await settle();
      });
      expect(mixApi.calls.some((c) => c.path === 'api/v1/device/screen-a/volume/-')).toBe(true);
      expect(config.setVolume).not.toHaveBeenCalled();
      expect(mixPuts()).toEqual([]);
    });

    it.each([
      ['a TV that steps by itself is stepped with its level not known', true],
      ['steps worked out from a level that is not known stay off', false],
    ])('phoneVolume output: %s', async (_name, relativeSteps) => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('output'));
      mixApi.routes['GET api/v1/device/screen-a/volume'] = () => Promise.resolve({ ok: false, error: 'off', relativeSteps });
      mixApi.routes['GET api/v1/device/screen-a/volume/-'] = () => Promise.resolve({ ok: true, stepped: -1 });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Decrease volume' }));
        await settle();
      });
      expect(mixApi.calls.some((c) => c.path === 'api/v1/device/screen-a/volume/-')).toBe(relativeSteps);
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('Not known yet');
    });

    it('phoneVolume output: a refused hardware step says why under the bar', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('output'));
      mixApi.routes['GET api/v1/device/screen-a/volume'] = () => Promise.resolve({ ok: true, level: 30 });
      mixApi.routes['GET api/v1/device/screen-a/volume/+'] = () => Promise.resolve({ ok: false, error: 'at its cap' });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
        await settle();
      });
      expect(screen.getByTestId('np-mix-words')).toHaveTextContent('Speaker: at its cap');
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('30%');
    });

    it('phoneVolume output: Master stays in the Sound sheet, after a Speaker row', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('output'));
      mixApi.routes['GET api/v1/device/screen-a/volume'] = () => Promise.resolve({ ok: true, level: 30 });
      mixApi.routes['GET api/v1/device/screen-a/volume/+'] = () => Promise.resolve({ ok: true, level: 32 });
      mixApi.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.resolve({ ok: true, appliedAs: { channel: 'master', level: 50, muted: false, revision: 4 } });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        await longPress(screen.getByRole('button', { name: 'Increase volume' }));
      });
      expect(mixApi.calls.filter((c) => c.path.startsWith('api/v1/device/screen-a/volume/'))).toEqual([]); // the hold did not step
      const rows = screen.getAllByTestId(/^phone-mix-row-/).map((el) => el.dataset.channel);
      expect(rows).toEqual(['speaker', 'master', 'video']);
      expect(within(screen.getByTestId('phone-mix-row-speaker')).getByTestId('phone-mix-level')).toHaveTextContent('30');
      fireEvent.click(screen.getByRole('button', { name: 'Speaker up' }));
      await settle();
      expect(within(screen.getByTestId('phone-mix-row-speaker')).getByTestId('phone-mix-level')).toHaveTextContent('32');
      expect(mixPuts()).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Master up' }));
      await settle();
      expect(mixPuts()).toEqual([expect.objectContaining({ channel: 'master', step: 1 })]);
      expect(config.setVolume).not.toHaveBeenCalled();
    });

    it('a screen with a mix shows no Sound button; a short press on the volume control steps and opens nothing', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('master'));
      mixApi.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.resolve({ ok: true, appliedAs: { channel: 'master', level: 50, muted: false, revision: 4 } });
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        expect(screen.queryByTestId('np-sound')).toBeNull();
        expect(screen.queryByRole('button', { name: /^sound$/i })).toBeNull();
        const plus = screen.getByRole('button', { name: 'Increase volume' });
        fireEvent.pointerDown(plus, { button: 0 });
        fireEvent.pointerUp(plus);
        fireEvent.click(plus);
        await settle();
      });
      expect(mixPuts()).toEqual([expect.objectContaining({ channel: 'master', step: 1 })]);
      expect(screen.queryAllByTestId(/^phone-mix-row-/)).toEqual([]);
    });

    it('no mix (404): no Sound button, and the single control keeps today\'s path', async () => {
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        expect(screen.queryByTestId('np-sound')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Decrease volume' }));
      });
      expect(config.setVolume).toHaveBeenCalledWith(70);
    });

    it('the Sound sheet draws the advertised channels; a refused Master press says why in the bar', async () => {
      mixApi.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(mixView('master'));
      mixApi.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.reject(Object.assign(new Error('HTTP 502'), { status: 502, body: { code: 'MIX_LOCKED' } }));
      await withPointer(true, async () => {
        render(<TransportBar target={remote} />);
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Increase volume' }));
        await settle();
      });
      expect(screen.getByTestId('np-mix-words')).toHaveTextContent('Locked on this screen');
      expect(screen.getByTestId('np-volume-level')).toHaveTextContent('45%');
      await longPress(screen.getByRole('button', { name: 'Increase volume' }));
      expect(screen.getAllByTestId(/^phone-mix-row-/).map((el) => el.dataset.channel)).toEqual(['master', 'video']);
    });

    it('this device (local) never asks for a mix', async () => {
      render(<TransportBar target="local" />);
      await settle();
      expect(mixApi.calls.filter((c) => c.path.includes('/mix'))).toEqual([]);
    });
  });
});
