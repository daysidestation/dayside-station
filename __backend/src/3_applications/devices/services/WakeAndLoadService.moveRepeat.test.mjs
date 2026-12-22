// A move (the phone's Move) loads once: the phone's retry of the same moveId, after
// it gave up waiting on a slow screen, is answered from the first load.
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { AUTOPLAY_ACTIONS, autoplayToAction, parseAutoplayParams } from '../../../../../frontend/src/lib/parseAutoplayParams.js';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('WakeAndLoadService: a repeated move', () => {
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
  const queueCommands = () => broadcast.mock.calls.map(([m]) => m).filter((m) => m?.command === 'queue');
  const MOVE = '7d351f79-6ee9-43e9-a8a4-3a497c680792';

  it('loads a move once; its retry gets the first answer and does not reach the screen', async () => {
    const first = await svc.execute('tv', { play: 'plex:775444', startSeconds: '56', moveId: MOVE }, { dispatchId: 'a' });
    expect(first.ok).toBe(true);
    const sent = queueCommands().length;
    const retry = await svc.execute('tv', { play: 'plex:775444', startSeconds: '60', moveId: MOVE }, { dispatchId: 'b' });
    expect(retry).toMatchObject({ ok: true, repeated: true, dispatchId: first.dispatchId });
    expect(queueCommands()).toHaveLength(sent);
    expect(log.info).toHaveBeenCalledWith('wake-and-load.move-repeated', expect.objectContaining({ deviceId: 'tv', moveId: MOVE }));
  });

  it('a new move of the same item is a new load', async () => {
    await svc.execute('tv', { play: 'plex:775444', moveId: MOVE }, { dispatchId: 'a' });
    const sent = queueCommands().length;
    await svc.execute('tv', { play: 'plex:775444', moveId: '4dc1e0ae-b836-494d-81ba-04e8516682bd' }, { dispatchId: 'b' });
    expect(queueCommands().length).toBeGreaterThan(sent);
  });

  it('a move that did not load is not remembered, so its retry tries again', async () => {
    device.loadContent.mockResolvedValue({ ok: false, error: 'boom' });
    eventBus.getTopicSubscriberCount.mockReturnValue(0);
    const failed = await svc.execute('tv', { play: 'plex:775444', moveId: MOVE }, { dispatchId: 'a' });
    expect(failed.ok).not.toBe(true);
    eventBus.getTopicSubscriberCount.mockReturnValue(1);
    const sent = queueCommands().length;
    const retry = await svc.execute('tv', { play: 'plex:775444', moveId: MOVE }, { dispatchId: 'b' });
    expect(retry.repeated).toBeUndefined();
    expect(queueCommands().length).toBeGreaterThan(sent);
  });

  it('a move carries the volume and fit it was heard and seen at', async () => {
    await svc.execute('tv', { play: 'plex:775444', moveId: MOVE, masterVolume: '35', fit: 'zoom' }, { dispatchId: 'a' });
    expect(queueCommands().at(-1).params).toMatchObject({ op: 'play-now', contentId: 'plex:775444', masterVolume: '35', fit: 'zoom' });
  });
});
