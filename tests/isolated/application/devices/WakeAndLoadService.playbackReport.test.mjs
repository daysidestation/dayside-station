import { contentRequiresCamera } from '../../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';
import { vi } from 'vitest';
import { WakeAndLoadService } from '#apps/devices/services/WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { testApplicationRuntime } from '../../../_lib/applicationRuntime.mjs';

// A caller waiting for a playback report (the phone indicator) must be told
// when none will come, or it fails a dial that was delivered.

function makeEventBus() {
  const handlers = new Map();
  return {
    publish: (topic, payload) => (handlers.get(topic) || []).forEach((h) => h(payload)),
    subscribe: (topic, handler) => {
      if (!handlers.has(topic)) handlers.set(topic, []);
      handlers.get(topic).push(handler);
      return () => handlers.set(topic, handlers.get(topic).filter((h) => h !== handler));
    },
    getTopicSubscriberCount: () => 1,
    waitForMessage: async () => ({ topic: 'device-ack', deviceId: 'tv', ok: true }),
  };
}

const device = {
  id: 'tv', screenPath: '/screen/tv', defaultVolume: 10, hasCapability: () => false,
  powerOn: async () => ({ ok: true, verified: true, elapsedMs: 1 }),
  setVolume: async () => ({ ok: true }),
  prepareForContent: async () => ({ ok: true, coldRestart: false, cameraAvailable: true }),
  loadContent: async () => ({ ok: true, url: '/screen/tv?play=plex:1', verified: true }),
};

function service({ observable = true } = {}) {
  const gateway = new EventBusDeviceTransportGateway({ eventBus: makeEventBus(), broadcastEvent: vi.fn() });
  if (!observable) gateway.canObserveDeviceState = () => false;
  return new WakeAndLoadService({
    contentRequiresCamera, ...testApplicationRuntime(),
    deviceService: { get: () => device },
    readinessPolicy: { isReady: async () => ({ ready: true }) },
    screenGateway: gateway,
    deviceLivenessService: { getLastSnapshot: () => null },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
}

describe('WakeAndLoadService playbackReport', () => {
  afterEach(() => vi.useRealTimers());

  test('a watched load says a report will follow', async () => {
    vi.useFakeTimers();
    const result = await service().execute('tv', { play: 'plex:1' });
    expect(result).toMatchObject({ ok: true, playbackReport: 'watched' });
  });

  test('a screen whose state cannot be observed says none will follow', async () => {
    vi.useFakeTimers();
    const result = await service({ observable: false }).execute('tv', { play: 'plex:1' });
    expect(result).toMatchObject({ ok: true, playbackReport: 'none' });
  });

  test('a paused load is never watched, and says so', async () => {
    vi.useFakeTimers();
    const result = await service().execute('tv', { play: 'plex:1', paused: '1' });
    expect(result).toMatchObject({ ok: true, playbackReport: 'none' });
  });
});
