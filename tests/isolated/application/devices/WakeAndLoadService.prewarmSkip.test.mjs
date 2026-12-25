import { contentRequiresCamera } from '../../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';
// Regression (2026-12-11, a phone moved youtube:V-pMq-Grr0A to the tablet):
// /load spent 5.3 s resolving the YouTube queue through yt-dlp, only for the
// prewarm to answer `not plex`; the screen was told to play after that. The
// prewarm now decides from the ref's source before any resolve, and the queue
// the watchdog may need is resolved later, only if the screen's report needs it.
//
// The real TranscodePrewarmService runs here with the catalog's resolve
// stubbed to take 5 s on fake timers, so before and after are measured.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WakeAndLoadService } from '#apps/devices/services/WakeAndLoadService.mjs';
import { TranscodePrewarmService } from '#apps/devices/services/TranscodePrewarmService.mjs';
import { WaitingDeviceGateway } from '../../../_lib/waitingDeviceGateway.mjs';
import { testApplicationRuntime } from '../../../_lib/applicationRuntime.mjs';

const DEVICE = 'tablet';
const DISPATCH = 'move-dispatch-1';
const RESOLVE_MS = 5000;

const makeLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function makeEventBus() {
  const handlers = new Map();
  return {
    publish(topic, payload) { (handlers.get(topic) || []).forEach((h) => h(payload)); },
    subscribe(topic, handler) {
      if (!handlers.has(topic)) handlers.set(topic, []);
      handlers.get(topic).push(handler);
      return () => {
        const list = handlers.get(topic);
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    getTopicSubscriberCount: () => 1,
    waitForMessage: vi.fn().mockResolvedValue({ topic: 'device-ack', deviceId: DEVICE, commandId: DISPATCH, ok: true }),
  };
}

const baseline = {
  sessionId: 'tablet-session', state: 'idle', currentItem: null,
  queue: { items: [], currentIndex: -1, upNextCount: 0, executionOrder: [] },
  meta: { ownerId: 'tablet-owner', playbackOwner: { ownerInstanceId: 'player-1', playbackRevision: 4, queueRevision: 4 } },
};

function playing(contentId, { queue = [contentId] } = {}) {
  return {
    deviceId: DEVICE, reason: 'change',
    snapshot: {
      ...baseline, state: 'playing',
      currentItem: { contentId, queueItemId: 'q0', format: 'video' },
      queue: { items: queue.map((id, i) => ({ contentId: id, queueItemId: `q${i}` })), currentIndex: 0, upNextCount: queue.length - 1, executionOrder: [] },
      meta: { ...baseline.meta, playbackOwner: { ownerInstanceId: 'player-1', playbackRevision: 5, queueRevision: 5 } },
    },
  };
}

/** The catalog: every source but Plex lacks playback preparation; every resolve takes 5 s. */
function makeCatalog({ withPreparationHook = true, playables = {} } = {}) {
  return {
    resolvePlayables: vi.fn((resolved, finalId) => new Promise((resolve) => {
      setTimeout(() => resolve(playables[finalId] ?? [{ id: finalId, source: resolved.source }]), RESOLVE_MS);
    })),
    preparePlayback: vi.fn(async (resolved) => (resolved.source === 'plex'
      ? { kind: 'ready', url: '/proxy/plex/x.mpd' } : { kind: 'unsupported', reason: 'not plex' })),
    ...(withPreparationHook ? {
      playbackPreparation: ({ source }) => (source === 'plex' ? { supported: true } : { supported: false, reason: 'not plex' }),
    } : {}),
  };
}

const progress = (broadcast, step, status) => broadcast.mock.calls.map(([e]) => e).find((e) => e.step === step && e.status === status);
const queueCommandAt = (broadcast) => broadcast.mock.calls.map(([e]) => e).find((e) => e?.command === 'queue');

describe('WakeAndLoadService — a source that cannot prepare sends its command at once', () => {
  let logger, broadcast, eventBus, catalog, prewarmService, svc;

  const build = (catalogOptions) => {
    catalog = makeCatalog(catalogOptions);
    prewarmService = new TranscodePrewarmService({
      contentIdResolver: { resolve: (ref) => { const [source, ...rest] = ref.split(':'); return { source, localId: rest.join(':') }; } },
      contentCatalog: catalog,
      queueService: { resolveQueue: vi.fn(async (items) => items) },
      httpClient: { get: vi.fn(async () => ({ status: 200 })) },
      clock: { now: () => Date.now() },
      createToken: () => 'testtoken0000000',
      scheduler: { after: () => () => {} },
      logger: makeLogger(),
    });
    vi.spyOn(prewarmService, 'queueContentIds');
    svc = new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      deviceService: { get: () => ({
        id: DEVICE, screenPath: '/screen/tablet', defaultVolume: null,
        hasCapability: () => false,
        powerOn: async () => ({ ok: true, skipped: 'no_device_control' }),
        setVolume: async () => ({ ok: true }),
        prepareForContent: async () => ({ ok: true, coldRestart: false, cameraSkipped: true }),
        loadContent: vi.fn().mockResolvedValue({ ok: true }),
      }) },
      readinessPolicy: { isReady: async () => ({ ready: true }) },
      screenGateway: new WaitingDeviceGateway({ eventBus, broadcastEvent: broadcast }),
      prewarmService, logger,
      deviceLivenessService: { getLastSnapshot: () => ({ snapshot: baseline }) },
    });
  };

  /** Run a load; return when its command went out and when it completed, in fake ms. */
  async function timedLoad(query) {
    const started = Date.now();
    let completedAt = null;
    let result = null;
    svc.execute(DEVICE, query, { dispatchId: DISPATCH }).then((r) => { result = r; completedAt = Date.now(); });
    let commandAt = null;
    for (let t = 0; t <= RESOLVE_MS * 3 && completedAt === null; t += 100) {
      if (commandAt === null && queueCommandAt(broadcast)) commandAt = Date.now() - started;
      await vi.advanceTimersByTimeAsync(100);
    }
    if (commandAt === null && queueCommandAt(broadcast)) commandAt = completedAt - started;
    return { result, commandMs: commandAt, totalMs: completedAt - started };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T21:46:41.317Z'));
    logger = makeLogger();
    broadcast = vi.fn();
    eventBus = makeEventBus();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('before: without the source check, the YouTube load waits out the 5 s resolve before its command', async () => {
    build({ withPreparationHook: false });
    const { result, commandMs } = await timedLoad({ play: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3' });
    expect(result.ok).toBe(true);
    expect(result.steps.prewarm).toEqual({ skipped: true, reason: 'not plex' });
    expect(commandMs).toBeGreaterThanOrEqual(RESOLVE_MS);
  });

  it('after: the YouTube load sends its command at once and resolves nothing', async () => {
    build();
    const { result, commandMs, totalMs } = await timedLoad({ play: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3' });
    expect(result.ok).toBe(true);
    expect(result.steps.prewarm).toEqual({ skipped: true, reason: 'not plex' });
    expect(commandMs).toBeLessThan(100);
    expect(totalMs).toBeLessThan(100);
    expect(catalog.resolvePlayables).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('wake-and-load.prewarm.skipped',
      expect.objectContaining({ reason: 'not plex', queueDeferred: true }));

    // The screen reports the requested video: confirmed by its id, no resolve.
    eventBus.publish(`device-state:${DEVICE}`, playing('youtube:V-pMq-Grr0A'));
    expect(progress(broadcast, 'playback', 'confirmed')).toEqual(expect.objectContaining({ contentId: 'youtube:V-pMq-Grr0A' }));
    expect(prewarmService.queueContentIds).not.toHaveBeenCalled();
    expect(catalog.resolvePlayables).not.toHaveBeenCalled();
  });

  it('a Plex load still waits for its prewarm (the transcode is worth it)', async () => {
    build();
    const { result, commandMs } = await timedLoad({ play: 'plex:9' });
    expect(result.steps.prewarm).toEqual(expect.objectContaining({ ok: true, contentId: 'plex:9' }));
    expect(commandMs).toBeGreaterThanOrEqual(RESOLVE_MS);
  });

  it('a non-Plex container is resolved only when the screen plays an item its id does not name', async () => {
    build({ playables: { 'watchlist:office': [{ id: 'files:news/a.mp4' }, { id: 'readalong:poetry/12' }] } });
    const { result, commandMs } = await timedLoad({ play: 'watchlist:office' });
    expect(result.ok).toBe(true);
    expect(commandMs).toBeLessThan(100);
    expect(prewarmService.queueContentIds).not.toHaveBeenCalled();

    eventBus.publish(`device-state:${DEVICE}`, playing('files:news/a.mp4', { queue: ['files:news/a.mp4', 'readalong:poetry/12'] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(progress(broadcast, 'playback', 'confirmed')).toBeUndefined();
    expect(prewarmService.queueContentIds).toHaveBeenCalledTimes(1);
    expect(prewarmService.queueContentIds).toHaveBeenCalledWith('watchlist:office', expect.objectContaining({ deviceId: DEVICE }));

    await vi.advanceTimersByTimeAsync(RESOLVE_MS);
    expect(progress(broadcast, 'playback', 'confirmed')).toEqual(expect.objectContaining({ contentId: 'files:news/a.mp4' }));
    expect(logger.info).toHaveBeenCalledWith('wake-and-load.playback.queue-resolved',
      expect.objectContaining({ basis: 'resolved-queue', resolvedCandidates: 2, ms: RESOLVE_MS }));
    expect(logger.info).toHaveBeenCalledWith('wake-and-load.playback.confirmed',
      expect.objectContaining({ basis: 'resolved-queue', matchedBy: 'candidate' }));
  });

  it('a deferred resolve that finds nothing falls back to the fresh owned playing state, with the ack', async () => {
    build({ playables: { 'watchlist:office': [] } });
    await timedLoad({ play: 'watchlist:office' });
    eventBus.publish(`device-state:${DEVICE}`, playing('files:news/a.mp4'));
    await vi.advanceTimersByTimeAsync(RESOLVE_MS);
    expect(logger.info).toHaveBeenCalledWith('wake-and-load.playback.confirmed',
      expect.objectContaining({ basis: 'fresh-owned-playing', matchedBy: 'fresh-owned-playing' }));
  });
});
