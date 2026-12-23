// A move's retry (same moveId) is answered from the first load, except on a
// hub speaker that, settled, reports a different TRACK than the move starts
// at: then the first load never landed and the retry is sent again. A
// speaker's fallback refs (its playlist, its lane), a report from before the
// settle grace, and any device that is not a hub speaker keep the first answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const MOVE = '7d351f79-6ee9-43e9-a8a4-3a497c680792';
const QUERY = { queue: 'plex:617243', startItem: 'plex:617794', startSeconds: '12', moveId: MOVE };
const T0 = Date.parse('2026-12-22T12:00:00.000Z');
const SETTLED = 9000; // past the 8 s settle grace
// The speaker's published queue: the container's tracks, as HubFleetBridge publishes them.
const QUEUE = { items: [
  { queueItemId: 'hub:test:0', contentId: 'plex:617793' },
  { queueItemId: 'hub:test:1', contentId: 'plex:617794' },
  { queueItemId: 'hub:test:2', contentId: 'plex:617795' },
], currentIndex: 0 };

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('WakeAndLoadService: a hub speaker\'s move retry', () => {
  let svc; let load; let lastSnapshot; let log; let now;
  beforeEach(() => {
    log = logger();
    lastSnapshot = null;
    now = T0;
    load = vi.fn(async (deviceId, _query, { dispatchId }) => ({ ok: true, deviceId, dispatchId, hubAck: 'timeout' }));
    svc = new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      clock: { now: () => now },
      deviceService: { get: vi.fn().mockReturnValue({ id: 'speaker-test', type: 'speaker' }) },
      readinessPolicy: { isReady: vi.fn().mockResolvedValue({ ready: true }) },
      hubSpeakerLoad: { owns: (id, device) => device?.type === 'speaker', load },
      deviceLivenessService: { getLastSnapshot: () => lastSnapshot },
      logger: log,
    });
  });
  /** The speaker reports `contentId` as current, seen `afterMs` after the first load. */
  const reports = (contentId, { afterMs = SETTLED, online = true } = {}) => {
    now = T0 + afterMs;
    lastSnapshot = { online, lastSeenAt: new Date(T0 + afterMs).toISOString(), snapshot: { state: 'playing', currentItem: { contentId }, queue: QUEUE } };
  };
  const moveTwice = async (query, contentId, opts) => {
    const first = await svc.execute('speaker-test', query, { dispatchId: 'a' });
    reports(contentId, opts);
    const retry = await svc.execute('speaker-test', query, { dispatchId: 'b' });
    return { first, retry };
  };

  it('sends the retry again when the settled speaker is on another track', async () => {
    const { retry } = await moveTwice(QUERY, 'plex:617793');
    expect(load).toHaveBeenCalledTimes(2);
    expect(retry.repeated).toBeUndefined();
    expect(log.info).toHaveBeenCalledWith('wake-and-load.move-resent', expect.objectContaining({
      deviceId: 'speaker-test', moveId: MOVE, startItem: 'plex:617794', currentItem: 'plex:617793',
    }));
  });

  it('a bare start item and another reported track also resends', async () => {
    await moveTwice({ ...QUERY, startItem: '617794' }, 'plex:617795');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('a bare start item equal to the reported plex track does not resend', async () => {
    const { retry } = await moveTwice({ ...QUERY, startItem: '617794' }, 'plex:617794');
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.repeated).toBe(true);
  });

  it('answers from the first load when the speaker is on the start item', async () => {
    const { first, retry } = await moveTwice(QUERY, 'plex:617794');
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry).toMatchObject({ ok: true, repeated: true, dispatchId: first.dispatchId });
  });

  it('the playlist fallback (the move\'s own container) does not resend', async () => {
    const { retry } = await moveTwice(QUERY, 'plex:617243');
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.repeated).toBe(true);
  });

  it('a playlist ref that is not one of the published tracks does not resend', async () => {
    await moveTwice(QUERY, 'plex:555555');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('the lane fallback does not resend', async () => {
    await moveTwice(QUERY, 'playback-hub:test');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a report from inside the settle grace does not resend', async () => {
    await moveTwice(QUERY, 'plex:617793', { afterMs: 5000 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('an offline speaker does not resend', async () => {
    await moveTwice(QUERY, 'plex:617793', { online: false });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a move that names no start item does not resend', async () => {
    await moveTwice({ play: 'plex:775444', moveId: MOVE }, 'plex:617793');
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('WakeAndLoadService: a screen\'s move retry', () => {
  it('never resends, whatever the screen reports', async () => {
    const log = logger();
    const ackHandlers = [];
    const broadcast = vi.fn((message) => { if (message?.type === 'command') ackHandlers.forEach((h) => h({ ok: true, commandId: message.commandId })); });
    const eventBus = {
      getTopicSubscriberCount: vi.fn().mockReturnValue(1),
      subscribePattern: vi.fn((_predicate, handler) => { ackHandlers.push(handler); return () => {}; }),
      subscribe: vi.fn().mockReturnValue(() => {}),
    };
    const device = {
      id: 'tv', screenPath: '/screen/tv', defaultVolume: 10,
      hasCapability: vi.fn().mockReturnValue(false),
      powerOn: vi.fn().mockResolvedValue({ ok: true, verified: true, elapsedMs: 50 }),
      setVolume: vi.fn().mockResolvedValue({ ok: true }),
      prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: false, cameraAvailable: true }),
      loadContent: vi.fn().mockResolvedValue({ ok: true }),
    };
    let now = T0;
    let lastSnapshot = null;
    const svc = new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      clock: { now: () => now },
      deviceService: { get: vi.fn().mockReturnValue(device) },
      readinessPolicy: { isReady: vi.fn().mockResolvedValue({ ready: true }) },
      screenGateway: new EventBusDeviceTransportGateway({ eventBus, broadcastEvent: broadcast }),
      prewarmService: { prewarm: vi.fn().mockResolvedValue({ status: 'ok', token: 't1', contentId: 'plex:617794', queueContentIds: ['plex:617794'] }) },
      hubSpeakerLoad: { owns: (id, d) => d?.type === 'speaker', load: vi.fn() },
      deviceLivenessService: { getLastSnapshot: () => lastSnapshot },
      logger: log,
    });
    const queueCommands = () => broadcast.mock.calls.map(([m]) => m).filter((m) => m?.command === 'queue');
    const query = { play: 'plex:617243', startItem: 'plex:617794', moveId: MOVE };
    const first = await svc.execute('tv', query, { dispatchId: 'a' });
    expect(first.ok).toBe(true);
    const sent = queueCommands().length;
    // A lagging report of another item, well past the settle grace.
    now = T0 + 30_000;
    lastSnapshot = { online: true, lastSeenAt: new Date(now).toISOString(), snapshot: { state: 'playing', currentItem: { contentId: 'plex:617793' }, queue: QUEUE } };
    const retry = await svc.execute('tv', query, { dispatchId: 'b' });
    expect(retry.repeated).toBe(true);
    expect(queueCommands()).toHaveLength(sent);
    expect(log.info).not.toHaveBeenCalledWith('wake-and-load.move-resent', expect.anything());
  });
});
