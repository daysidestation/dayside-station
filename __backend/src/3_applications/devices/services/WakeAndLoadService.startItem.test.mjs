// `/device/:id/load?queue=<show>&startItem=<episode>` (2026-12-09, a restarted
// Bluey episode lost its show): the screen's queue begins at that episode, on
// the warm command and on the cold URL alike, and the prewarm prepares the
// episode the screen plays first.
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { AUTOPLAY_ACTIONS, autoplayToAction, parseAutoplayParams } from '../../../../../frontend/src/lib/parseAutoplayParams.js';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('WakeAndLoadService: a queue begun at an item', () => {
  let svc; let device; let broadcast; let eventBus; let prewarmService; let log;
  beforeEach(() => {
    log = logger();
    // The screen answers every command it is sent on device-ack:<id>, the one ack wait.
    const ackHandlers = [];
    broadcast = vi.fn((message) => { if (message?.type === 'command') ackHandlers.forEach((h) => h({ ok: true, commandId: message.commandId })); });
    eventBus = {
      getTopicSubscriberCount: vi.fn().mockReturnValue(1),
      subscribePattern: vi.fn((_predicate, handler) => { ackHandlers.push(handler); return () => {}; }),
      subscribe: vi.fn().mockReturnValue(() => {}),
    };
    device = {
      id: 'tv', screenPath: '/screen/tv', defaultVolume: 10,
      hasCapability: vi.fn().mockReturnValue(false),
      powerOn: vi.fn().mockResolvedValue({ ok: true, verified: true, elapsedMs: 50 }),
      setVolume: vi.fn().mockResolvedValue({ ok: true }),
      prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: false, cameraAvailable: true }),
      loadContent: vi.fn().mockResolvedValue({ ok: true }),
    };
    prewarmService = { prewarm: vi.fn().mockResolvedValue({ status: 'ok', token: 't1', contentId: 'plex:266151', queueContentIds: ['plex:266151'] }) };
    svc = new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      deviceService: { get: vi.fn().mockReturnValue(device) },
      readinessPolicy: { isReady: vi.fn().mockResolvedValue({ ready: true }) },
      screenGateway: new EventBusDeviceTransportGateway({ eventBus, broadcastEvent: broadcast }),
      prewarmService,
      logger: log,
    });
  });
  const queueParams = () => broadcast.mock.calls.map(([m]) => m).filter((m) => m?.command === 'queue').at(-1)?.params;

  it('warm: the play-now carries startItem, and the prewarm is asked for the same start', async () => {
    await svc.execute('tv', { queue: 'plex:59493', startItem: 'plex:266151', shuffle: '1' }, { dispatchId: 'd' });
    expect(prewarmService.prewarm).toHaveBeenCalledWith('plex:59493', expect.objectContaining({ start: 'plex:266151', shuffle: true }));
    expect(queueParams()).toMatchObject({ op: 'play-now', contentId: 'plex:59493', startItem: 'plex:266151', shuffle: '1', prewarmContentId: 'plex:266151' });
  });

  it('cold: the page URL carries startItem onto the queue the screen mounts', async () => {
    eventBus.getTopicSubscriberCount.mockReturnValue(0);
    await svc.execute('tv', { queue: 'plex:59493', startItem: 'plex:266151' }, { dispatchId: 'cold' });
    const coldQuery = device.loadContent.mock.calls.at(-1)[1];
    expect(autoplayToAction(parseAutoplayParams(`?${new URLSearchParams(coldQuery)}`, AUTOPLAY_ACTIONS)).payload)
      .toMatchObject({ contentId: 'plex:59493', startItem: 'plex:266151' });
  });

  // A hand-off from the phone also says where the item was and how fast it played.
  it('warm and cold: a hand-off position and speed reach the screen beside startItem', async () => {
    const handoff = { queue: 'plex:226458', startItem: 'plex:643870', startSeconds: '978', playbackRate: '2' };
    await svc.execute('tv', { ...handoff }, { dispatchId: 'd' });
    expect(queueParams()).toMatchObject({ op: 'play-now', contentId: 'plex:226458', startItem: 'plex:643870', startSeconds: '978', playbackRate: '2' });
    eventBus.getTopicSubscriberCount.mockReturnValue(0);
    await svc.execute('tv', { ...handoff }, { dispatchId: 'cold' });
    const coldQuery = device.loadContent.mock.calls.at(-1)[1];
    expect(autoplayToAction(parseAutoplayParams(`?${new URLSearchParams(coldQuery)}`, AUTOPLAY_ACTIONS)).payload)
      .toMatchObject({ contentId: 'plex:226458', startItem: 'plex:643870', startSeconds: '978', playbackRate: '2' });
  });

  // A paused phone's hand-off: the screen holds the item paused, so it never
  // reports playing; like a paused adopt, nothing waits for it to.
  it('a paused hand-off reaches the screen and is not watched for playing', async () => {
    await svc.execute('tv', { queue: 'plex:226458', startItem: 'plex:643870', startSeconds: '978', paused: '1' }, { dispatchId: 'p' });
    expect(queueParams()).toMatchObject({ startSeconds: '978', paused: '1' });
    expect(log.info).toHaveBeenCalledWith('wake-and-load.outcome.unwatched', expect.objectContaining({ reason: 'paused' }));
    log.info.mockClear();
    await svc.execute('tv', { queue: 'plex:226458', startItem: 'plex:643870' }, { dispatchId: 'q' });
    expect(log.info).not.toHaveBeenCalledWith('wake-and-load.outcome.unwatched', expect.anything());
  });

  // A move (the phone's Move): its id and source reach the screen on the warm command
  // and the cold URL, and every progress event names it, so the start status on
  // device-start:<target> tells the paused source screen its move started.
  it('warm and cold: a move\'s id and source reach the screen; progress events carry the id', async () => {
    const move = { play: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3', moveId: 'mv-42', moveFrom: 'office-tv', moveFromName: 'Office TV' };
    await svc.execute('tv', { ...move }, { dispatchId: 'd' });
    expect(queueParams()).toMatchObject({ op: 'play-now', contentId: 'youtube:V-pMq-Grr0A', moveId: 'mv-42', moveFrom: 'office-tv', moveFromName: 'Office TV' });
    const progress = broadcast.mock.calls.map(([m]) => m).filter((m) => m?.type === 'wake-progress');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((m) => m.moveId === 'mv-42')).toBe(true);

    eventBus.getTopicSubscriberCount.mockReturnValue(0);
    // A second move of the same item (a repeat of mv-42 is answered from the first load).
    await svc.execute('tv', { ...move, moveId: 'mv-43' }, { dispatchId: 'cold' });
    const coldQuery = device.loadContent.mock.calls.at(-1)[1];
    expect(autoplayToAction(parseAutoplayParams(`?${new URLSearchParams({ ...coldQuery, dispatchId: 'cold' })}`, AUTOPLAY_ACTIONS)).payload)
      .toMatchObject({ contentId: 'youtube:V-pMq-Grr0A', moveId: 'mv-43', moveFrom: 'office-tv', startSeconds: '1426.3' });
  });
});

