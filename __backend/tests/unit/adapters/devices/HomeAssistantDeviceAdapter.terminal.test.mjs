import { describe, it, expect, vi } from 'vitest';
import { HomeAssistantDeviceAdapter } from '#adapters/devices/HomeAssistantDeviceAdapter.mjs';
import { EventBusDisplayPower } from '#adapters/devices/EventBusDisplayPower.mjs';

const logger = { info() {}, warn() {}, error() {} };

function setup({ stop = 'off', answer = { success: true }, reaches = true } = {}) {
  let listener;
  const sent = [];
  const eventBus = {
    onClientMessage: (fn) => { listener = fn; },
    broadcast: (topic, message) => {
      sent.push({ topic, ...message });
      if (answer) listener('box', { topic: 'display.power.result', requestId: message.requestId, ...answer });
    },
  };
  const gateway = {
    runScript: vi.fn(),
    getState: vi.fn(async (id) => (stop === null ? null : { state: id === 'input_boolean.stop' ? stop : 'off' })),
    waitForState: vi.fn(async () => ({ reached: reaches, finalState: reaches ? 'on' : 'off' })),
  };
  const power = new EventBusDisplayPower({ eventBus, timeoutMs: 20 });
  const adapter = new HomeAssistantDeviceAdapter({
    displays: { tv: { provider: 'terminal', state_sensor: 'binary_sensor.tv', blocked_by: 'input_boolean.stop', settle_ms: 1, powerOnRetries: 3 } },
  }, { gateway, logger, terminal: (p) => power.send('gym-tv', p) });
  return { adapter, gateway, sent };
}

describe('a display powered by its own terminal', () => {
  it('asks the terminal, not a script, and verifies with the sensor', async () => {
    const { adapter, gateway, sent } = setup();
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: true, verified: true });
    expect(sent).toEqual([expect.objectContaining({ topic: 'display.power.request', deviceId: 'gym-tv', power: 'on' })]);
    expect(gateway.runScript).not.toHaveBeenCalled();
  });
  it('sends again while the sensor still says off', async () => {
    const { adapter, sent } = setup({ reaches: false });
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: false, verifyFailed: true });
    expect(sent).toHaveLength(3);
  });
  it.each(['on', 'unavailable', null])('refuses power-on when the stop switch is %s', async (stop) => {
    const { adapter, sent } = setup({ stop });
    expect((await adapter.powerOn('tv')).ok).toBe(false);
    expect(sent).toHaveLength(0);
  });
  it('powers off even while stopped', async () => {
    const { adapter, sent } = setup({ stop: 'on' });
    expect((await adapter.powerOff('tv')).ok).toBe(true);
    expect(sent[0].power).toBe('off');
  });
  it.each([[null, 'did not answer'], [{ success: false, error: 'no serial port' }, 'no serial port']])('reports a terminal failure', async (answer, error) => {
    const { adapter } = setup({ answer });
    expect((await adapter.powerOff('tv')).error).toContain(error);
  });
});
