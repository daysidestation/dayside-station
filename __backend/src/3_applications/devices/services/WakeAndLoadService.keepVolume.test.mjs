/** A load sets the device's default volume, unless its caller asks to keep the volume as it is. */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

async function load(options) {
  const device = { defaultVolume: 50, hasCapability: name => name === 'volume', setVolume: vi.fn(async () => ({ ok: true })),
    prepareForContent: vi.fn(async () => ({ ok: true, coldRestart: false })), loadContent: vi.fn(async () => ({ ok: true })) };
  const runtime = testApplicationRuntime();
  const service = new WakeAndLoadService({ ...runtime,
    scheduler: { ...runtime.scheduler, wait: async () => {}, after: () => () => {}, withDeadline: work => work },
    contentRequiresCamera: () => false, isPagedDocument: () => false,
    deviceLivenessService: { getLastSnapshot: () => null },
    deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
    screenGateway: { publishProgress: vi.fn(), screenSubscriberCount: () => 1, buildCommand: x => x, publishScreenCommand: vi.fn(),
      awaitCommandAck: async () => ({ ok: true }), canObserveDeviceState: () => true, subscribeDeviceState: () => () => {} },
    commandHandlerLivenessService: { isFresh: () => true, capabilitiesOf: () => null }, logger });
  const result = await service.execute('tv', { display: 'app:screen-view/tv' }, { dispatchId: 'd-1', deferredRetry: false, ...options });
  return { device, result };
}

describe('wake-and-load: volume', () => {
  it('sets the default level on an ordinary load', async () => {
    const { device } = await load({});
    expect(device.setVolume).toHaveBeenCalledWith(50);
  });

  it('leaves the volume alone when asked to keep it, and still loads', async () => {
    const { device, result } = await load({ keepVolume: true });
    expect(device.setVolume).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, steps: { volume: { skipped: true } } });
  });
});
