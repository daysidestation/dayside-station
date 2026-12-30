/** A load sets the device's default volume, unless its caller asks to keep the volume as it is. */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

async function load(options, { query = {}, own = true, sessionControlService, ...extra } = {}) {
  const device = { defaultVolume: 50, hasCapability: name => own && name === 'volume', setVolume: vi.fn(async () => ({ ok: true })),
    prepareForContent: vi.fn(async () => ({ ok: true, coldRestart: false })), loadContent: vi.fn(async () => ({ ok: true })), ...extra };
  const runtime = testApplicationRuntime();
  const service = new WakeAndLoadService({ ...runtime,
    scheduler: { ...runtime.scheduler, wait: async () => {}, after: () => () => {}, withDeadline: work => work },
    sessionControlService, contentRequiresCamera: () => false, isPagedDocument: () => false,
    deviceLivenessService: { getLastSnapshot: () => null },
    deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
    screenGateway: { publishProgress: vi.fn(), screenSubscriberCount: () => 1, buildCommand: x => x, publishScreenCommand: vi.fn(),
      awaitCommandAck: async () => ({ ok: true }), canObserveDeviceState: () => true, subscribeDeviceState: () => () => {} },
    commandHandlerLivenessService: { isFresh: () => true, capabilitiesOf: () => null }, logger });
  const result = await service.execute('tv', { display: 'app:screen-view/tv', ...query }, { dispatchId: 'd-1', deferredRetry: false, ...options });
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

  describe('on a television that was just turned on', () => {
    const turnedOn = answers => ({ hasCapability: () => true, powerOn: async () => ({ ok: true, verified: true }),
      setVolume: vi.fn(async () => answers.shift() ?? { ok: true }) });
    const notYet = { ok: false, reason: 'unavailable' };
    const settle = () => new Promise(done => setTimeout(done, 20));

    it('sets the level as soon as the television takes one', async () => {
      const { device } = await load({}, turnedOn([notYet, { ok: false, reason: 'off' }]));
      await settle();
      expect(device.setVolume.mock.calls).toEqual([[50], [50], [50]]);
    });

    it('stops when the load was cancelled, and gives up in the end', async () => {
      let over = false;
      const first = turnedOn(Array(99).fill(notYet));
      first.setVolume.mockImplementation(async () => { over = first.setVolume.mock.calls.length > 1; return notYet; });
      await load({ isCancelled: () => over }, first);
      await settle();
      expect(first.setVolume.mock.calls.length).toBeLessThanOrEqual(3);
      const never = turnedOn(Array(99).fill(notYet));
      await load({}, never);
      await settle();
      expect(never.setVolume).toHaveBeenCalledTimes(21);
    });
  });

  describe('on a screen with no volume of its own', () => {
    const page = answer => ({ config: vi.fn(async () => answer) });

    it('has the page set the level that was asked for, before it loads', async () => {
      const sessionControlService = page({ ok: true });
      const { device, result } = await load({}, { own: false, query: { volume: '0' }, sessionControlService });
      expect(sessionControlService.config).toHaveBeenCalledWith('tv', { setting: 'volume', value: 0, commandId: expect.any(String) });
      expect(device.setVolume).not.toHaveBeenCalled();
      expect(result).toMatchObject({ ok: true, steps: { volume: { ok: true } } });
    });

    it('starts nothing when it was to be muted and could not be', async () => {
      const { result } = await load({}, { own: false, query: { volume: '0' }, sessionControlService: page({ ok: false, code: 'MIX_LOCKED' }) });
      expect(result).toMatchObject({ ok: false, code: 'NOT_MUTED', failedStep: 'volume' });
      expect(result.steps.load).toBeUndefined();
    });

    it('leaves the level alone when none was asked for', async () => {
      const sessionControlService = page({ ok: true });
      await load({}, { own: false, sessionControlService });
      expect(sessionControlService.config).not.toHaveBeenCalled();
    });
  });
});
