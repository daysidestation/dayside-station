import {contentRequiresCamera} from '../../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';
// Regression (2026-12-09, living-room TV, a Bluey cast): the screen's command
// handler was stale, so the load went out as a page (URL) load. The page
// started plex:266151 at +6.5 s, never acked the dispatchId, and the URL-ack
// wait ran its full 15 s. The outcome watchdog armed only then, threw away
// every state because the command was unacknowledged, and 90 s later the start
// read "The screen did not confirm playback" for a cartoon that was playing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WakeAndLoadService } from '#apps/devices/services/WakeAndLoadService.mjs';
import { DeviceStartStatusService } from '#apps/devices/services/DeviceStartStatusService.mjs';
import { WaitingDeviceGateway } from '../../../_lib/waitingDeviceGateway.mjs';
import { testApplicationRuntime } from '../../../_lib/applicationRuntime.mjs';

const DEVICE = 'livingroom-tv';
const DISPATCH = '44db58bf-f18f-4d8c-98ca-6c5b72bdb431';
const EPISODE = 'plex:266151';
const SHOW = 'plex:59494';
const URL_ACK_TIMEOUT_MS = 15_000;

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function makeEventBus() {
  const handlers = new Map();
  return {
    publish(topic, payload) { (handlers.get(topic) || []).slice().forEach((h) => h(payload)); },
    subscribe(topic, handler) {
      if (!handlers.has(topic)) handlers.set(topic, []);
      handlers.get(topic).push(handler);
      return () => {
        const list = handlers.get(topic);
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    subscriberCount(topic) { return (handlers.get(topic) || []).length; },
    // Two sockets on the screen's topic, but its command handler is stale.
    getTopicSubscriberCount: () => 2,
    // The page never acks this dispatchId: the wait runs out.
    waitForMessage: (_predicate, timeoutMs) => new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`waitForMessage timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  };
}

// The TV before the cast: the menu, an idle owner from the previous page.
const baseline = {
  sessionId: 'menu-session', state: 'idle', currentItem: null,
  queue: { items: [], currentIndex: -1, upNextCount: 0, executionOrder: [] },
  meta: { ownerId: 'tv-owner', playbackOwner: { ownerInstanceId: 'player-old', playbackRevision: 3, queueRevision: 3 } },
};

// The freshly loaded page playing the episode under a new player instance.
function playingState(contentId = EPISODE, { state = 'playing', reason = 'change' } = {}) {
  return {
    deviceId: DEVICE, reason,
    snapshot: {
      sessionId: 'page-session', state,
      currentItem: { contentId, queueItemId: 'q0', format: 'video' },
      queue: { items: [{ contentId, queueItemId: 'q0' }], currentIndex: 0, upNextCount: 0, executionOrder: ['q0'] },
      meta: { ownerId: 'tv-owner', playbackOwner: { ownerInstanceId: 'player-new', playbackRevision: 1, queueRevision: 1 } },
    },
  };
}

describe('WakeAndLoadService — cold URL load confirmation', () => {
  let logger, eventBus, device, statuses, liveSnapshot, screenNowPlaying, progressEvents;

  const build = () => {
    statuses = new DeviceStartStatusService({
      progressGateway: {
        subscribeWakeProgress: (listener) => { statuses.listener = listener; return () => {}; },
        publishStartStatus: () => {},
      },
      logger: makeLogger(),
    });
    statuses.start();
    const broadcast = (payload) => {
      progressEvents.push(payload);
      if (payload.type === 'wake-progress') statuses.listener(payload.topic.replace(/^homeline:/, ''), payload);
    };
    return new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      deviceService: { get: () => device },
      readinessPolicy: { isReady: async () => ({ ready: true }) },
      screenGateway: new WaitingDeviceGateway({ eventBus, broadcastEvent: broadcast }),
      commandHandlerLivenessService: { isFresh: () => false },
      prewarmService: {
        prewarm: vi.fn().mockResolvedValue({ status: 'ok', token: 'tok', contentId: EPISODE, queueContentIds: [EPISODE, 'plex:266152'] }),
      },
      deviceLivenessService: { getLastSnapshot: () => liveSnapshot },
      screenNowPlaying: (deviceId) => screenNowPlaying(deviceId),
      logger,
    });
  };

  const logged = (level, event) => logger[level].mock.calls.filter(([name]) => name === event).map(([, data]) => data);
  const progress = (step, status) => progressEvents.find((e) => e.step === step && e.status === status);

  beforeEach(() => {
    vi.useFakeTimers();
    logger = makeLogger();
    eventBus = makeEventBus();
    progressEvents = [];
    liveSnapshot = { snapshot: baseline, online: true };
    screenNowPlaying = () => [];
    device = {
      id: DEVICE, screenPath: '/screen/living-room', defaultVolume: null,
      hasCapability: () => false,
      powerOn: async () => ({ ok: true, verified: true }),
      setVolume: async () => ({ ok: true }),
      prepareForContent: async () => ({ ok: true, coldRestart: false, cameraAvailable: true }),
      loadContent: vi.fn().mockResolvedValue({ ok: true }),
    };
  });

  afterEach(() => { vi.useRealTimers(); });

  it('replays the dispatch: a start before the URL-ack wait ends reads started, never timed out', async () => {
    const svc = build();
    const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });

    // The page parses the URL and starts the episode 6.5 s in, mid ack-wait.
    await vi.advanceTimersByTimeAsync(6_500);
    eventBus.publish(`device-state:${DEVICE}`, playingState());
    await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
    const result = await run;

    expect(result.ok).toBe(true);
    expect(logged('warn', 'wake-and-load.load.url-ack-missing')).toHaveLength(1);
    expect(logged('info', 'wake-and-load.playback.armed')[0]).toMatchObject({ commandAcknowledged: false, expectedContentId: EPISODE });
    expect(logged('info', 'wake-and-load.playback.confirmed')[0]).toMatchObject({
      dispatchId: DISPATCH, contentId: EPISODE, basis: 'resolved-queue', matchedBy: 'candidate', commandAcknowledged: false,
    });

    await vi.advanceTimersByTimeAsync(120_000);
    expect(logged('warn', 'wake-and-load.playback.timeout')).toHaveLength(0);
    expect(statuses.get(DEVICE)).toMatchObject({ dispatchId: DISPATCH, phase: 'started' });
    // The watchdog let go of the screen's state topic.
    expect(eventBus.subscriberCount(`device-state:${DEVICE}`)).toBe(0);
  });

  it('confirms an unacknowledged URL load from a playing state that arrives after arming', async () => {
    const svc = build();
    const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
    await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
    await run;
    expect(logged('info', 'wake-and-load.playback.confirmed')).toHaveLength(0);

    eventBus.publish(`device-state:${DEVICE}`, playingState(EPISODE, { reason: 'heartbeat' }));
    expect(progress('playback', 'confirmed')).toMatchObject({ dispatchId: DISPATCH, contentId: EPISODE });
    expect(statuses.get(DEVICE).phase).toBe('started');
  });

  it('checks the current session snapshot when arming', async () => {
    const svc = build();
    const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
    await vi.advanceTimersByTimeAsync(1_000);
    // The state reached the liveness cache by a path this dispatch did not see.
    liveSnapshot = { snapshot: playingState().snapshot, online: true };
    await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
    await run;
    expect(logged('info', 'wake-and-load.playback.confirmed')[0]).toMatchObject({ matchedBy: 'candidate' });
  });

  it('an unacknowledged dispatch is not confirmed by some other item playing', async () => {
    const svc = build();
    const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
    await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
    await run;
    eventBus.publish(`device-state:${DEVICE}`, playingState('plex:999'));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(logged('info', 'wake-and-load.playback.confirmed')).toHaveLength(0);
    expect(statuses.get(DEVICE).phase).toBe('failed');
  });

  describe('second source of truth before a timeout', () => {
    it('confirms from the session snapshot when it shows the expected content playing', async () => {
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      // The snapshot carries no owner revisions (an older page): the live
      // check cannot use it, the pre-timeout read can.
      const { snapshot } = playingState();
      liveSnapshot = { snapshot: { ...snapshot, meta: { ownerId: 'tv-owner' } }, online: true };
      await vi.advanceTimersByTimeAsync(90_000);

      expect(logged('warn', 'wake-and-load.playback.timeout')).toHaveLength(0);
      expect(logged('info', 'wake-and-load.playback.confirmed')[0]).toMatchObject({
        dispatchId: DISPATCH, contentId: EPISODE, matchedBy: 'snapshot',
      });
      expect(progress('playback', 'confirmed')).toMatchObject({ matchedBy: 'snapshot', sessionId: 'page-session' });
      expect(statuses.get(DEVICE).phase).toBe('started');
    });

    it('confirms from the play ledger when the screen holds the expected content playing', async () => {
      screenNowPlaying = (deviceId) => (deviceId === DEVICE ? [EPISODE] : []);
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      await vi.advanceTimersByTimeAsync(90_000);

      expect(logged('warn', 'wake-and-load.playback.timeout')).toHaveLength(0);
      expect(logged('info', 'wake-and-load.playback.confirmed')[0]).toMatchObject({ contentId: EPISODE, matchedBy: 'ledger' });
      expect(statuses.get(DEVICE).phase).toBe('started');
    });

    it('a snapshot from an offline screen, or a ledger entry for other content, does not confirm', async () => {
      screenNowPlaying = () => ['plex:999'];
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      liveSnapshot = { snapshot: playingState().snapshot, online: false };
      await vi.advanceTimersByTimeAsync(90_000);
      expect(logged('info', 'wake-and-load.playback.confirmed')).toHaveLength(0);
      expect(logged('warn', 'wake-and-load.playback.timeout')[0]).toMatchObject({
        snapshotState: 'offline', ledgerContentIds: ['plex:999'], reason: 'the screen went offline',
      });
    });

    it('a ledger read that throws is logged and the timeout stands', async () => {
      screenNowPlaying = () => { throw new Error('ledger down'); };
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      await vi.advanceTimersByTimeAsync(90_000);
      expect(logged('warn', 'wake-and-load.ledger-read-failed')[0]).toMatchObject({ deviceId: DEVICE, error: 'ledger down' });
      expect(logged('warn', 'wake-and-load.playback.timeout')).toHaveLength(1);
    });
  });

  describe('a real failure says why', () => {
    it('a screen that reported nothing since the start', async () => {
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      await vi.advanceTimersByTimeAsync(90_000);

      const [timeout] = logged('warn', 'wake-and-load.playback.timeout');
      expect(timeout).toMatchObject({
        commandAcknowledged: false, screenReported: false, pageStarted: false,
        lastScreenEvent: null, snapshotState: 'idle', snapshotContentId: null, ledgerContentIds: [],
        reason: 'the screen reported nothing after the start',
      });
      expect(progress('playback', 'timeout')).toMatchObject({
        reason: 'the screen reported nothing after the start',
        lastScreen: expect.objectContaining({ screenReported: false, snapshotState: 'idle' }),
      });
      expect(statuses.get(DEVICE)).toMatchObject({
        phase: 'failed',
        error: 'The screen did not confirm playback (the screen reported nothing after the start)',
      });
    });

    it('a screen that started its page but sits paused on the item', async () => {
      const svc = build();
      const run = svc.execute(DEVICE, { queue: SHOW }, { dispatchId: DISPATCH });
      await vi.advanceTimersByTimeAsync(5_000);
      eventBus.publish(`device-state:${DEVICE}`, playingState(EPISODE, { state: 'paused', reason: 'initial' }));
      await vi.advanceTimersByTimeAsync(URL_ACK_TIMEOUT_MS);
      await run;
      await vi.advanceTimersByTimeAsync(90_000);

      expect(logged('warn', 'wake-and-load.playback.timeout')[0]).toMatchObject({
        screenReported: true, pageStarted: true, lastScreenEvent: 'initial', lastScreenState: 'paused',
        lastScreenContentId: EPISODE, lastScreenEventAt: expect.any(String),
        reason: 'the screen last reported paused',
      });
    });
  });
});
