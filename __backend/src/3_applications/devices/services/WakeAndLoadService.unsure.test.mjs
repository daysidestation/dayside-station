// An `unsure` broadcast replays a silent screen's last snapshot. The outcome
// watcher must not take it for a report from the screen, nor confirm from it.
import { describe, it, expect, vi } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

function makeEventBus() {
  const handlers = new Map();
  return {
    publish: (topic, payload) => (handlers.get(topic) || []).forEach((h) => h(payload)),
    subscribe: (topic, handler) => {
      if (!handlers.has(topic)) handlers.set(topic, []);
      handlers.get(topic).push(handler);
      return () => { const l = handlers.get(topic); const i = l.indexOf(handler); if (i >= 0) l.splice(i, 1); };
    },
    getTopicSubscriberCount: () => 1,
    waitForMessage: async () => ({ topic: 'device-ack', deviceId: 'screen-test', commandId: 'test-dispatch-1', ok: true }),
  };
}

const device = {
  id: 'screen-test', screenPath: '/screen/test', defaultVolume: 10, hasCapability: () => false,
  powerOn: async () => ({ ok: true, verified: true, elapsedMs: 1 }), setVolume: async () => ({ ok: true }),
  prepareForContent: async () => ({ ok: true, coldRestart: false, cameraAvailable: true }),
  loadContent: async () => ({ ok: true, url: '/screen/test?queue=plex:1', verified: true }),
};

describe('WakeAndLoadService outcome watcher and unsure', () => {
  it('confirms from a live change but not from an unsure replay of the same snapshot', async () => {
    vi.useFakeTimers();
    try {
      const broadcast = vi.fn();
      const eventBus = makeEventBus();
      const baseline = {
        sessionId: 's-1', state: 'paused', currentItem: { contentId: 'plex:old', format: 'video' },
        queue: { items: [{ contentId: 'plex:old', queueItemId: 'old', format: 'video' }], currentIndex: 0, upNextCount: 0, executionOrder: ['old'] },
        config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
        meta: { ownerId: 'o', updatedAt: new Date().toISOString(), playbackOwner: { ownerInstanceId: 'p-1', playbackRevision: 2, queueRevision: 3, contentId: 'plex:old', queueItemId: 'old' } },
      };
      const svc = new WakeAndLoadService({ contentRequiresCamera, ...testApplicationRuntime(),
        deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
        screenGateway: new EventBusDeviceTransportGateway({ eventBus, broadcastEvent: broadcast }),
        deviceLivenessService: { getLastSnapshot: () => ({ snapshot: baseline }) },
        logger: { debug() {}, info() {}, warn() {}, error() {} } });
      await svc.execute('screen-test', { play: 'plex:1' });
      const playing = {
        ...baseline, state: 'playing', currentItem: { contentId: 'plex:1', format: 'video' },
        meta: { ...baseline.meta, playbackOwner: { ownerInstanceId: 'p-1', playbackRevision: 3, queueRevision: 4, contentId: 'plex:1', queueItemId: 'new' } },
      };
      eventBus.publish('device-state:screen-test', { deviceId: 'screen-test', reason: 'unsure', snapshot: playing });
      expect(broadcast).not.toHaveBeenCalledWith(expect.objectContaining({ step: 'playback', status: 'confirmed' }));
      eventBus.publish('device-state:screen-test', { deviceId: 'screen-test', reason: 'change', snapshot: playing });
      expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ step: 'playback', status: 'confirmed' }));
    } finally { vi.useRealTimers(); }
  });
});
