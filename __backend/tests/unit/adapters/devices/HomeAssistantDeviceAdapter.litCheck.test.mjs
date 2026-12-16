// A power-threshold "on" is not a lit screen.
//
// 2026-12-16 18:52:43Z: the living-room TV's threshold sensor (plug > 30 W)
// read "on" at ~33 W while the panel stayed dark for six minutes and the TV's
// own network entity stayed unavailable. The adapter logged
// device.ha.powerOn.verified and nothing tried again. A lit panel draws ~75 W.
import { describe, it, expect, vi } from 'vitest';
import { HomeAssistantDeviceAdapter } from '#adapters/devices/HomeAssistantDeviceAdapter.mjs';

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() });

/** Fake HA: the threshold sensor reads "on"; the plug reads `watts()`; the TV entity reads `entity()`. */
function fakeGateway({ watts, entity = () => 'unavailable', onService = () => {} }) {
  return {
    runScript: vi.fn(async () => ({ ok: true })),
    waitForState: vi.fn(async () => ({ reached: true, finalState: 'on' })),
    getState: vi.fn(async (id) => {
      if (id === 'binary_sensor.tv_power') return { state: 'on' };
      if (id === 'sensor.tv_plug_power') return { state: String(watts()) };
      if (id === 'media_player.tv') return { state: entity() };
      return { state: 'off' };
    }),
    callService: vi.fn(async (domain, service, data) => { onService(`${domain}.${service}`, data); return { ok: true }; }),
  };
}

const display = (litCheck) => ({
  displays: {
    tv: {
      provider: 'homeassistant', on_script: 'script.tv_on', state_sensor: 'binary_sensor.tv_power',
      powerOnRetries: 1, ...(litCheck && { lit_check: litCheck }),
    },
  },
});

const REWAKE = [
  { service: 'remote.turn_off', entity_id: 'remote.streamer' },
  { delay_ms: 1 },
  { service: 'remote.turn_on', entity_id: 'remote.streamer' },
];

describe('HomeAssistantDeviceAdapter powerOn lit check', () => {
  it('does not call a dark panel drawing 33 W verified', async () => {
    const gateway = fakeGateway({ watts: () => 33 });
    const log = logger();
    const adapter = new HomeAssistantDeviceAdapter(
      display({ power_sensor: 'sensor.tv_plug_power', on_watts: 60, on_entity: 'media_player.tv', timeoutMs: 20, pollIntervalMs: 5 }),
      { gateway, logger: log },
    );
    const result = await adapter.powerOn('tv');
    expect(result.verified).toBe(false);
    expect(result.verifyFailed).toBe(true);   // non-fatal to wake-and-load: content still loads
    expect(result.watts).toBe(33);
    expect(log.error).toHaveBeenCalledWith('device.ha.powerOn.unverified', expect.objectContaining({ watts: 33, onWatts: 60 }));
    expect(log.info).not.toHaveBeenCalledWith('device.ha.powerOn.verified', expect.anything());
  });

  it('re-wakes once, then verifies when the panel lights', async () => {
    let w = 33;
    const calls = [];
    const gateway = fakeGateway({ watts: () => w, onService: (svc) => { calls.push(svc); if (svc === 'remote.turn_on') w = 75; } });
    const log = logger();
    const adapter = new HomeAssistantDeviceAdapter(
      display({ power_sensor: 'sensor.tv_plug_power', on_watts: 60, timeoutMs: 10, pollIntervalMs: 2, rewake: REWAKE }),
      { gateway, logger: log },
    );
    const result = await adapter.powerOn('tv');
    expect(calls).toEqual(['remote.turn_off', 'remote.turn_on']);
    expect(gateway.callService).toHaveBeenCalledWith('remote', 'turn_off', { entity_id: 'remote.streamer' });
    expect(result).toMatchObject({ ok: true, verified: true, rewoke: true, watts: 75 });
    expect(log.warn).toHaveBeenCalledWith('device.ha.powerOn.unlit', expect.objectContaining({ watts: 33 }));
  });

  it('reports unverified when the re-wake does not light it either', async () => {
    const gateway = fakeGateway({ watts: () => 33 });
    const log = logger();
    const adapter = new HomeAssistantDeviceAdapter(
      display({ power_sensor: 'sensor.tv_plug_power', on_watts: 60, timeoutMs: 5, pollIntervalMs: 2, rewake: REWAKE }),
      { gateway, logger: log },
    );
    const result = await adapter.powerOn('tv');
    expect(gateway.callService).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, verified: false, verifyFailed: true, lit: false });
    expect(log.error).toHaveBeenCalledWith('device.ha.powerOn.unverified', expect.objectContaining({ rewoke: true }));
  });

  it('a lit panel at low draw is still lit when the TV entity says on', async () => {
    const gateway = fakeGateway({ watts: () => 41, entity: () => 'on' });
    const adapter = new HomeAssistantDeviceAdapter(
      display({ power_sensor: 'sensor.tv_plug_power', on_watts: 60, on_entity: 'media_player.tv', timeoutMs: 5, pollIntervalMs: 2, rewake: REWAKE }),
      { gateway, logger: logger() },
    );
    const result = await adapter.powerOn('tv');
    expect(result).toMatchObject({ ok: true, verified: true, lit: true });
    expect(gateway.callService).not.toHaveBeenCalled();
  });

  it('without lit_check, behaviour is unchanged (threshold "on" is verified)', async () => {
    const gateway = fakeGateway({ watts: () => 33 });
    const adapter = new HomeAssistantDeviceAdapter(display(null), { gateway, logger: logger() });
    const result = await adapter.powerOn('tv');
    expect(result).toMatchObject({ ok: true, verified: true });
    expect(gateway.callService).not.toHaveBeenCalled();
  });
});
