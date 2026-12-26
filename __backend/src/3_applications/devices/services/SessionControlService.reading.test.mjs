import { describe, expect, it, vi } from 'vitest';
import { SessionControlService } from './SessionControlService.mjs';
import { buildCommandEnvelope, validateCommandEnvelope } from '#shared-contracts/media/envelopes.mjs';

function make({ online = true, caps } = {}) {
  const transportGateway = {
    buildCommand: buildCommandEnvelope, validateCommand: validateCommandEnvelope,
    sendCommand: vi.fn(async (_target, envelope) => ({ ok: true, commandId: envelope.commandId })),
    waitForStateChange: vi.fn(),
  };
  const service = new SessionControlService({
    transportGateway,
    livenessService: { getLastSnapshot: () => (online ? { online: true, snapshot: {} } : { online: false, snapshot: null }) },
    clock: { now: () => 1_000 }, logger: { info: vi.fn(), warn: vi.fn() },
  });
  if (caps !== undefined) service.setHandlerLiveness({ isWarm: () => true, isFresh: () => true, capabilitiesOf: () => caps });
  return { service, transportGateway };
}
const lists = (reading) => ({ transport: ['play'], queue: [], config: [], input: ['navigate'], load: ['display'], reading });

describe('SessionControlService.reading (a command for the document on a screen)', () => {
  it('sends a reading envelope with the command params and the origin', async () => {
    const { service, transportGateway } = make();
    await service.reading('office-tv', { action: 'turn', to: 'next', commandId: 'r1', origin: { kind: 'device', id: 'fleet:phone' } });
    await service.reading('office-tv', { action: 'goTo', page: 12, commandId: 'r2' });
    const [target, first] = transportGateway.sendCommand.mock.calls[0];
    expect(target).toBe('office-tv');
    expect(first).toMatchObject({ command: 'reading', targetDevice: 'office-tv', commandId: 'r1', origin: { id: 'fleet:phone' } });
    expect(first.params).toEqual({ action: 'turn', to: 'next' });
    expect(transportGateway.sendCommand.mock.calls[1][1].params).toEqual({ action: 'goTo', page: 12 });
  });

  it('does not send to a screen known to be off', async () => {
    const { service, transportGateway } = make({ online: false });
    await expect(service.reading('tv', { action: 'close', commandId: 'r1' })).resolves.toMatchObject({ ok: false, code: 'DEVICE_OFFLINE' });
    expect(transportGateway.sendCommand).not.toHaveBeenCalled();
  });

  it('refuses a command the contract refuses before it reaches the bus', async () => {
    const { service, transportGateway } = make();
    await expect(service.reading('tv', { action: 'turn', commandId: 'r1' })).resolves.toMatchObject({ ok: false, code: 'INVALID_ENVELOPE' });
    expect(transportGateway.sendCommand).not.toHaveBeenCalled();
  });

  it('refuses a word the screen does not advertise, as it does an unadvertised press', async () => {
    const { service, transportGateway } = make({ caps: lists(['turn', 'goTo']) });
    const refused = await service.reading('tv', { action: 'zoom', to: 'in', commandId: 'r1' });
    expect(refused).toEqual({ ok: false, code: 'UNSUPPORTED', error: 'This device does not take reading "zoom"' });
    const press = await service.input('tv', { action: 'select', commandId: 'p1' });
    expect(press).toEqual({ ok: false, code: 'UNSUPPORTED', error: 'This device does not take input "select"' });
    await expect(service.reading('tv', { action: 'turn', to: 'prev', commandId: 'r2' })).resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand).toHaveBeenCalledOnce();
  });

  it('refuses every reading word on a screen that advertises no reading at all', async () => {
    const { service } = make({ caps: lists([]) });
    await expect(service.reading('tv', { action: 'close', commandId: 'r1' })).resolves.toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('does not refuse a screen whose capabilities are unknown', async () => {
    const { service, transportGateway } = make({ caps: null });
    await expect(service.reading('tv', { action: 'zoom', to: 'in', commandId: 'r1' })).resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand).toHaveBeenCalledOnce();
  });
});
