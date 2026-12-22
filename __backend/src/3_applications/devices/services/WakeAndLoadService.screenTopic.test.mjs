/**
 * Remote-control protocol step 6 at the wake-and-load seam: a warm load goes to the device through the gateway's one
 * command door, the ack wait is armed BEFORE the command goes out, and a receiver that said what it takes is held to
 * it (step 3's capability gate, for loads too). Written to the new contract; the old one is the gateway test.
 */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

function build({ capabilities = null, ack = { ok: true } } = {}) {
  const calls = [];
  const device = { hasCapability: () => false,
    prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: false }), loadContent: vi.fn().mockResolvedValue({ ok: true }) };
  const gateway = {
    publishProgress: vi.fn(), screenSubscriberCount: () => 1, buildCommand: vi.fn((x) => x),
    publishScreenCommand: vi.fn(() => calls.push('publish')),
    awaitCommandAck: vi.fn(() => { calls.push('await'); return Promise.resolve(ack); }),
  };
  const liveness = { isFresh: () => true, capabilitiesOf: () => capabilities };
  const svc = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera: () => false,
    deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
    screenGateway: gateway, commandHandlerLivenessService: liveness, logger });
  return { svc, gateway, device, calls };
}

const caps = (load) => ({ transport: ['play'], queue: [], config: [], input: [], load });

describe('wake-and-load warm load (step 6)', () => {
  it('arms the ack wait before it publishes the command', async () => {
    const { svc, gateway, calls } = build();
    const result = await svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'd-1', deferredRetry: false });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['await', 'publish']);
    expect(gateway.awaitCommandAck).toHaveBeenCalledWith('tv', 'd-1', 4000);
  });

  it('sends the load when the receiver advertises it', async () => {
    const { svc, gateway } = build({ capabilities: caps(['play-now']) });
    expect((await svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'd-1', deferredRetry: false })).ok).toBe(true);
    expect(gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
  });

  it('sends the load when the receiver advertised nothing (unknown takes everything)', async () => {
    const { svc, gateway } = build({ capabilities: null });
    expect((await svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'd-1', deferredRetry: false })).ok).toBe(true);
    expect(gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
  });

  it('refuses a load the receiver does not take: UNSUPPORTED at once, nothing published, no URL load', async () => {
    const { svc, gateway, device } = build({ capabilities: caps(['display']) });
    const result = await svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'd-1', deferredRetry: false });
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED', failedStep: 'load' });
    expect(result.error).toMatch(/load "play-now"/);
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
    expect(gateway.awaitCommandAck).not.toHaveBeenCalled();
    expect(device.loadContent).not.toHaveBeenCalled();
    expect(gateway.publishProgress).toHaveBeenCalledWith(expect.objectContaining({ step: 'load', status: 'failed' }));
  });

  it('refuses a display on a receiver that takes no display', async () => {
    const { svc, gateway } = build({ capabilities: caps(['play-now']) });
    const result = await svc.execute('tv', { display: 'art:quiet' }, { dispatchId: 'd-2', deferredRetry: false, guardAmbience: () => true });
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
  });

  it('falls back to the page URL load when the receiver refuses the command (unchanged)', async () => {
    const { svc, device } = build({ ack: { ok: false, error: 'Nothing to load' } });
    const result = await svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'd-3', deferredRetry: false });
    expect(device.loadContent).toHaveBeenCalled();
    expect(result.steps.load).toMatchObject({ method: 'url-fallback' });
  });
});
