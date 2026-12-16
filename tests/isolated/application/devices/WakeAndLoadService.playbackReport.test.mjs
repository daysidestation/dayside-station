import { contentRequiresCamera } from '../../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';
import { vi } from 'vitest';
import { WakeAndLoadService } from '#apps/devices/services/WakeAndLoadService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';
import { testApplicationRuntime } from '../../../_lib/applicationRuntime.mjs';

// A caller waiting for a playback report (the phone indicator) must be told
// when none will come, or it fails a dial that was delivered.

function makeEventBus({ ack = true } = {}) {
  const handlers = new Map();
  return {
    publish: (topic, payload) => (handlers.get(topic) || []).forEach((h) => h(payload)),
    subscribe: (topic, handler) => {
      if (!handlers.has(topic)) handlers.set(topic, []);
      handlers.get(topic).push(handler);
      return () => handlers.set(topic, handlers.get(topic).filter((h) => h !== handler));
    },
    getTopicSubscriberCount: () => 1,
    waitForMessage: async () => {
      if (!ack) throw new Error('ack-timeout');
      return { topic: 'device-ack', deviceId: 'tv', ok: true };
    },
  };
}

const device = {
  id: 'tv', screenPath: '/screen/tv', defaultVolume: 10, hasCapability: () => false,
  powerOn: async () => ({ ok: true, verified: true, elapsedMs: 1 }),
  setVolume: async () => ({ ok: true }),
  prepareForContent: async () => ({ ok: true, coldRestart: false, cameraAvailable: true }),
  loadContent: async () => ({ ok: true, url: '/screen/tv?play=plex:1', verified: true }),
};

function service({ observable = true, ack = true } = {}) {
  const gateway = new EventBusDeviceTransportGateway({ eventBus: makeEventBus({ ack }), broadcastEvent: vi.fn() });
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
    expect(result).toMatchObject({ ok: true, playbackReport: 'watched', commandAcknowledged: true });
  });

  test('a load no handler acknowledged says so, even though it succeeded', async () => {
    vi.useFakeTimers();
    const pending = service({ ack: false }).execute('tv', { 'play-next': 'plex:1', op: 'play-next' });
    await vi.runAllTimersAsync();
    const result = await pending;
    // Still watched: an unacknowledged load keeps its playback report.
    expect(result).toMatchObject({ ok: true, commandAcknowledged: false, playbackReport: 'watched' });
  });

  test('a load with no concrete item to match says no report will follow', async () => {
    vi.useFakeTimers();
    const result = await service().execute('tv', { open: 'menu' });
    expect(result).toMatchObject({ ok: true, playbackReport: 'none' });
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
