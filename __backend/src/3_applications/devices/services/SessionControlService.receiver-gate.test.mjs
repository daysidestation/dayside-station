import { describe, expect, it, vi } from 'vitest';
import { SessionControlService } from './SessionControlService.mjs';

// A device that publishes state but has no command handler mounted (a kiosk with no receiver) is refused at once,
// not after the ack timeout.
function build({ snapshot = { online: true, snapshot: { state: 'paused' } }, warm = true, fresh = false } = {}) {
  const transportGateway = {
    validateCommand: vi.fn(() => ({ valid: true, errors: [] })),
    sendCommand: vi.fn().mockResolvedValue({ ok: true, commandId: 'c1' }),
    buildCommand: vi.fn(),
    waitForStateChange: vi.fn(),
  };
  const control = new SessionControlService({
    transportGateway,
    livenessService: { getLastSnapshot: () => snapshot },
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  const handlers = { isWarm: () => warm, isFresh: vi.fn(() => fresh) };
  control.setHandlerLiveness(handlers);
  return { control, transportGateway, handlers };
}
const command = (id = 'c1') => ({ targetDevice: 'kiosk', command: 'transport', commandId: id, params: { action: 'pause' } });

describe('SessionControlService receiver gate', () => {
  it('answers NO_RECEIVER at once when the device is online but no handler is fresh', async () => {
    const { control, transportGateway } = build();
    await expect(control.sendCommand(command())).resolves.toMatchObject({ ok: false, code: 'NO_RECEIVER' });
    expect(transportGateway.sendCommand).not.toHaveBeenCalled();
  });

  it('sends when a handler is fresh', async () => {
    const { control, transportGateway, handlers } = build({ fresh: true });
    await expect(control.sendCommand(command())).resolves.toMatchObject({ ok: true });
    expect(handlers.isFresh).toHaveBeenCalledWith('kiosk');
    expect(transportGateway.sendCommand).toHaveBeenCalledOnce();
  });

  it('does not refuse before the tracker is warm: a restart has heard no heartbeat yet', async () => {
    const { control, transportGateway } = build({ warm: false });
    await expect(control.sendCommand(command())).resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand).toHaveBeenCalledOnce();
  });

  it('leaves a device with no published state to the ack path, and an offline one to DEVICE_OFFLINE', async () => {
    const unknown = build({ snapshot: null });
    await expect(unknown.control.sendCommand(command())).resolves.toMatchObject({ ok: true });
    const offline = build({ snapshot: { online: false, snapshot: {} } });
    await expect(offline.control.sendCommand(command('c2'))).resolves.toMatchObject({ code: 'DEVICE_OFFLINE' });
  });

  it('is off when no tracker was handed over', async () => {
    const { control } = build();
    control.setHandlerLiveness(null);
    await expect(control.sendCommand(command())).resolves.toMatchObject({ ok: true });
  });
});
