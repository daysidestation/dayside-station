import { describe, it, expect, vi } from 'vitest';
import { HomeAssistantDeviceAdapter } from '#adapters/devices/HomeAssistantDeviceAdapter.mjs';

const quiet = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

/**
 * A fake HA: the on-script "runs" for `scriptRunsMs` (state 'on'), and the
 * sensor reports `sensorAfter` once it finishes (`sensorMeanwhile` while it runs).
 */
function fakeGateway({ scriptRunsMs, sensorAfter, sensorMeanwhile = 'off' }) {
  let startedAt = null; let runs = 0;
  const after = () => (typeof sensorAfter === 'function' ? sensorAfter(runs) : sensorAfter);
  const running = () => startedAt !== null && Date.now() - startedAt < scriptRunsMs;
  const gw = {
    runScript: vi.fn(async (id) => {
      if (id === 'script.tv_off') startedAt = null;
      else { startedAt = Date.now(); runs += 1; }
      return { ok: true };
    }),
    getState: vi.fn(async (id) => {
      if (id === 'script.tv_on') return { state: running() ? 'on' : 'off' };
      if (running()) return { state: sensorMeanwhile };
      return { state: startedAt === null ? 'off' : after() };
    }),
    waitForState: vi.fn(async (id, want, { timeoutMs, pollIntervalMs }) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        const s = (await gw.getState(id)).state;
        if (s === want) return { reached: true, elapsedMs: Date.now() - t0, finalState: s };
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
      return { reached: false, elapsedMs: Date.now() - t0, finalState: (await gw.getState(id)).state };
    }),
  };
  return gw;
}

const config = (extra = {}) => ({
  displays: { tv: { provider: 'homeassistant', on_script: 'script.tv_on', state_sensor: 'binary_sensor.tv', powerOnRetries: 3 } },
  powerOnWaitOptions: { timeoutMs: 30, pollIntervalMs: 5, scriptRunTimeoutMs: 500, ...extra },
});

describe('HomeAssistantDeviceAdapter powerOn with a slow on-script', () => {
  it('waits for a still-running script instead of re-calling it', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 120, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    const result = await adapter.powerOn('tv');
    expect(result.ok).toBe(true);
    expect(result.verified).toBe(true);
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
  });

  it('retries once the script has finished and the display is still off', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 40, sensorAfter: 'off' });
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    const result = await adapter.powerOn('tv');
    expect(result.ok).toBe(false);
    expect(gateway.runScript).toHaveBeenCalledTimes(3);
  });

  it('retries as before when the script finished quickly', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 0, sensorAfter: 'off' });
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    await adapter.powerOn('tv');
    expect(gateway.runScript).toHaveBeenCalledTimes(3);
  });

  it('does not call a script again that outlasts the wait', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 5000, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter(config({ scriptRunTimeoutMs: 40 }), { gateway, logger: quiet });
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: false, verifyFailed: true });
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: false, verifyFailed: true });
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
  });

  it('gives everybody who asks for a display meanwhile the same run', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    const answers = await Promise.all([adapter.powerOn('tv'), adapter.powerOn(), adapter.powerOn('tv')]);
    expect(answers.map(({ ok }) => ok)).toEqual([true, true, true]);
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
  });

  it('waits for a run that somebody else started', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'on' });
    await gateway.runScript('script.tv_on');
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: true, verified: true });
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
  });

  it('calls it again only when the display is known to be off', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 10, sensorAfter: 'unavailable' });
    const adapter = new HomeAssistantDeviceAdapter(config(), { gateway, logger: quiet });
    expect(await adapter.powerOn('tv')).toMatchObject({ ok: false, verifyFailed: true });
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
  });

  const displays = { tv: { on_script: 'script.tv_on', off_script: 'script.tv_off', state_sensor: 'binary_sensor.tv' } };
  const scripts = (gateway) => gateway.runScript.mock.calls.map(([script]) => script);

  it('switches off at once on a device without play_on, also while it is being switched on', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 5000, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), displays }, { gateway, logger: quiet });
    await gateway.runScript('script.tv_on');
    gateway.getState.mockClear();
    expect(await adapter.powerOff('tv')).toMatchObject({ ok: true });
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off']);
    expect(gateway.getState).not.toHaveBeenCalled();
  });

  it('with play_on, switches off only after a run that is under way', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), displays, offWaitsForOn: true }, { gateway, logger: quiet });
    const on = adapter.powerOn('tv');
    const off = adapter.powerOff('tv');
    await new Promise((r) => setTimeout(r, 20));
    expect(gateway.runScript).toHaveBeenCalledTimes(1);
    expect([(await on).ok, (await off).ok]).toEqual([true, true]);
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off']);
  });

  const playing = (gateway, extra) => new HomeAssistantDeviceAdapter({ ...config(extra), displays, offWaitsForOn: true }, { gateway, logger: quiet });
  const pass = (ms) => new Promise((r) => setTimeout(r, ms));
  const SWITCHED_OFF = { ok: false, code: 'SWITCHED_OFF', error: 'Switched off meanwhile' };

  it('with play_on, does not try again once it is asked to switch off', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: (runs) => (runs > 1 ? 'on' : 'off') });
    const adapter = playing(gateway);
    const on = adapter.powerOn('tv');
    await pass(10);
    expect((await adapter.powerOff('tv')).ok).toBe(true);
    expect(await on).toMatchObject(SWITCHED_OFF);
    // That would have the send try again 45 seconds later.
    expect(await on).not.toHaveProperty('verifyFailed');
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off']);
  });

  it('with play_on, says so too when the last try ended meanwhile, and for the whole device', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'off' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), offWaitsForOn: true, displays: { tv: { ...displays.tv, powerOnRetries: 1 } } }, { gateway, logger: quiet });
    const on = adapter.powerOn();
    await pass(10);
    expect((await adapter.powerOff()).ok).toBe(true);
    expect(await on).toMatchObject({ ...SWITCHED_OFF, verifyFailed: false });
  });

  it('without play_on, tries again as ever', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'off' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), displays }, { gateway, logger: quiet });
    const on = adapter.powerOn('tv');
    await pass(10);
    await adapter.powerOff('tv');
    expect(await on).toMatchObject({ ok: false, verifyFailed: true });
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off', 'script.tv_on']);
  });

  it('with play_on, a newer on takes back the off: on, off, on', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: (runs) => (runs > 1 ? 'on' : 'off') });
    const adapter = playing(gateway);
    const first = adapter.powerOn('tv');
    await pass(10);
    const off = adapter.powerOff('tv');
    await pass(10);
    const second = adapter.powerOn('tv');
    expect([(await first).ok, (await second).ok]).toEqual([true, true]);
    expect(await off).toMatchObject({ ok: false, error: 'Switched on again meanwhile' });
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_on']);
  });

  it('with play_on, one that gives way does not take back the off', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 60, sensorAfter: 'on' });
    const adapter = playing(gateway);
    void adapter.powerOn('tv');
    await pass(10);
    const off = adapter.powerOff('tv');
    await pass(10);
    expect(await adapter.powerOn('tv', { since: Date.now() })).toMatchObject(SWITCHED_OFF);
    expect((await off).ok).toBe(true);
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off']);
    // Nobody is switching it off now.
    await pass(5);
    expect((await adapter.powerOn('tv', { since: Date.now() })).ok).toBe(true);
  });

  it('with play_on, waits no longer than the device may take, says why, and does nothing more', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 150, sensorAfter: 'on' });
    const adapter = playing(gateway, { scriptRunTimeoutMs: 30 });
    void adapter.powerOn('tv');
    const asked = Date.now();
    const answers = await Promise.all([adapter.powerOff('tv'), adapter.powerOff('tv')]);
    expect(Date.now() - asked).toBeLessThan(130);
    for (const answer of answers) expect(answer).toMatchObject({ ok: false, error: 'Still being switched on. Try again in a moment.' });
    await pass(250);
    expect(scripts(gateway)).toEqual(['script.tv_on']);
    expect((await adapter.powerOff('tv')).ok).toBe(true);
    expect(scripts(gateway)).toEqual(['script.tv_on', 'script.tv_off']);
  });

  it.each([['the display', 'tv'], ['the whole device', undefined]])('with play_on, keeps a display on that is already lit when %s is used while an off waits', async (_what, display) => {
    const gateway = fakeGateway({ scriptRunsMs: 80, sensorAfter: 'on', sensorMeanwhile: 'on' });
    const adapter = playing(gateway);
    expect((await adapter.powerOn('tv')).ok).toBe(true);
    const off = adapter.powerOff('tv');
    await pass(10);
    adapter.keepOn(display);
    expect(await off).toMatchObject({ ok: false, error: 'Switched on again meanwhile' });
    expect(scripts(gateway)).toEqual(['script.tv_on']);
  });

  it('with play_on, a second try of a send from before the off leaves the display off', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 0, sensorAfter: 'on' });
    const adapter = playing(gateway);
    const sent = Date.now();
    await pass(5);
    await adapter.powerOff('tv');
    for (const on of [adapter.powerOn('tv', { since: sent }), adapter.powerOn(undefined, { since: sent })]) expect(await on).toMatchObject(SWITCHED_OFF);
    expect(scripts(gateway)).toEqual(['script.tv_off']);
    await pass(5);
    expect((await adapter.powerOn('tv', { since: Date.now() })).ok).toBe(true);
  });

  it('without play_on, a second try switches it on as ever', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 0, sensorAfter: 'on' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), displays }, { gateway, logger: quiet });
    await adapter.powerOff('tv');
    expect((await adapter.powerOn('tv', { since: 0 })).ok).toBe(true);
  });

  it('says at the top of an answer for the whole device why a display failed', async () => {
    const gateway = fakeGateway({ scriptRunsMs: 0, sensorAfter: 'on' });
    gateway.runScript.mockResolvedValue({ ok: false, error: 'No such script' });
    const adapter = new HomeAssistantDeviceAdapter({ ...config(), displays }, { gateway, logger: quiet });
    expect(await adapter.powerOff()).toMatchObject({ ok: false, error: 'No such script' });
    expect(await adapter.powerOn()).toMatchObject({ ok: false, error: 'No such script' });
  });
});
