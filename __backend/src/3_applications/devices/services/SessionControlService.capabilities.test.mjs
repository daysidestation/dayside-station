import { describe, expect, it, vi } from 'vitest';
import { SessionControlService } from './SessionControlService.mjs';

// A command outside the capabilities a present receiver advertised is refused at once (UNSUPPORTED), no round trip.
function build({ caps }) {
  const transportGateway = {
    validateCommand: vi.fn(() => ({ valid: true, errors: [] })),
    sendCommand: vi.fn().mockResolvedValue({ ok: true, commandId: 'c1' }),
    buildCommand: vi.fn(),
    waitForStateChange: vi.fn(),
  };
  const control = new SessionControlService({
    transportGateway,
    livenessService: { getLastSnapshot: () => ({ online: true, snapshot: {} }) },
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  control.setHandlerLiveness({ isWarm: () => true, isFresh: () => true, capabilitiesOf: vi.fn(() => caps) });
  return { control, transportGateway };
}
const cmd = (command, params, id = 'c1') => ({ targetDevice: 'screen-a', command, commandId: id, params });
const caps = { transport: ['play', 'pause'], queue: [], config: ['volume'], input: ['home', 'escape'], load: ['play-now'] };

describe('SessionControlService capability gate', () => {
  it('refuses an unlisted command with UNSUPPORTED and sends nothing', async () => {
    const { control, transportGateway } = build({ caps });
    const result = await control.sendCommand(cmd('input', { action: 'navigate', direction: 'up' }));
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(result.error).toMatch(/navigate/);
    expect(transportGateway.sendCommand).not.toHaveBeenCalled();
  });
  it('refuses a queue edit the receiver does not list', async () => {
    const { control } = build({ caps });
    await expect(control.sendCommand(cmd('queue', { op: 'clear' }, 'c2'))).resolves.toMatchObject({ code: 'UNSUPPORTED' });
  });
  it('sends a listed command, and a load listed under load', async () => {
    const { control, transportGateway } = build({ caps });
    await expect(control.sendCommand(cmd('transport', { action: 'pause' }, 'c3'))).resolves.toMatchObject({ ok: true });
    await expect(control.sendCommand(cmd('queue', { op: 'play-now', contentId: 'plex:1' }, 'c4'))).resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand).toHaveBeenCalledTimes(2);
  });
  it('waits longer only for a control that says it saves first', async () => {
    const { control, transportGateway } = build({ caps: null });
    transportGateway.buildCommand = ({ targetDevice, command, commandId, params }) => cmd(command, params, commandId, targetDevice);
    await control.activity('screen-a', { activityId: 'a1', action: 'save-and-stop', saves: true, commandId: 'c6' });
    await control.activity('screen-a', { activityId: 'a2', action: 'end', commandId: 'c7' });
    expect(transportGateway.sendCommand.mock.calls.map(([, { params }, { timeoutMs }]) => [params, timeoutMs])).toEqual([
      [{ activityId: 'a1', action: 'save-and-stop' }, 12_000], [{ activityId: 'a2', action: 'end' }, 5000],
    ]);
  });
  it('sends anything when the receiver advertised none (unknown)', async () => {
    const { control, transportGateway } = build({ caps: null });
    await expect(control.sendCommand(cmd('input', { action: 'navigate', direction: 'up' }, 'c5'))).resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand).toHaveBeenCalledOnce();
  });
});
