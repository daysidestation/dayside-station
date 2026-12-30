import { describe, it, expect, vi } from 'vitest';
import { DeviceFleetControlService } from './DeviceFleetControlService.mjs';

function makeDevice(power) {
  return {
    getState: vi.fn(async () => (power instanceof Error ? Promise.reject(power) : { power })),
    powerOn: vi.fn(async () => ({ ok: true, verified: true })),
    powerOff: vi.fn(async () => ({ ok: true })),
  };
}

function makeService(device, { activeCall = false, ...more } = {}) {
  return new DeviceFleetControlService({
    devices: { get: (id) => (id === 'livingroom-tv' ? device : null) },
    configuration: {},
    callControl: { hasActive: () => activeCall, forceEnd: vi.fn() },
    logger: { info: vi.fn(), warn: vi.fn() },
    ...more,
  });
}

describe('DeviceFleetControlService.toggle (a remote\'s power button)', () => {
  it('turns an off device on, and says so', async () => {
    const device = makeDevice({ state: 'off', displays: { tv: 'off' } });
    const result = await makeService(device).toggle('livingroom-tv');
    expect(device.powerOn).toHaveBeenCalledTimes(1);
    expect(device.powerOff).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: 'ok', result: { ok: true, verified: true, action: 'on' } });
  });

  it('turns an on device off', async () => {
    const device = makeDevice({ state: 'on', displays: { tv: 'on' } });
    const result = await makeService(device).toggle('livingroom-tv');
    expect(device.powerOff).toHaveBeenCalledTimes(1);
    expect(result.result.action).toBe('off');
  });

  it('reads one display when asked for one', async () => {
    const device = makeDevice({ state: 'on', displays: { tv: 'off', projector: 'on' } });
    const result = await makeService(device).toggle('livingroom-tv', 'tv');
    expect(device.powerOn).toHaveBeenCalledWith('tv');
    expect(result.result.action).toBe('on');
  });

  it('an unknown or unreadable state turns it on', async () => {
    for (const power of [{ state: 'unknown' }, null, new Error('HA down')]) {
      const device = makeDevice(power);
      expect((await makeService(device).toggle('livingroom-tv')).result.action).toBe('on');
    }
  });

  it('turning off during a video call is refused, as /off is', async () => {
    const device = makeDevice({ state: 'on' });
    expect(await makeService(device, { activeCall: true }).toggle('livingroom-tv')).toEqual({ kind: 'busy' });
    expect(device.powerOff).not.toHaveBeenCalled();
  });

  it('an unknown device is not_found', async () => {
    expect(await makeService(makeDevice({ state: 'on' })).toggle('nope')).toEqual({ kind: 'not_found' });
  });
});

describe('turning a screen off while a game is on it', () => {
  const setup = (activity, offered = [{ activityId: 'game-1', action: 'save-and-stop' }]) => {
    const device = makeDevice({ state: 'on' });
    const sessions = { activity: vi.fn(activity) };
    const service = makeService(device, { sessions, activities: { savingControlsOf: () => offered }, newCommandId: () => 'command-1' });
    return { device, sessions, service };
  };
  const ways = [['off', (service) => service.powerOff('livingroom-tv', {})], ['toggle', (service) => service.toggle('livingroom-tv')]];

  it.each(ways)('%s: the screen saves the game first', async (_way, turnOff) => {
    let saved;
    const { device, sessions, service } = setup(() => new Promise((resolve) => { saved = resolve; }));
    const off = turnOff(service);
    await vi.waitFor(() => expect(sessions.activity).toHaveBeenCalledWith('livingroom-tv',
      { activityId: 'game-1', action: 'save-and-stop', commandId: 'command-1', saves: true }));
    expect(device.powerOff).not.toHaveBeenCalled();
    saved({ ok: true });
    await off;
    expect(device.powerOff).toHaveBeenCalledTimes(1);
  });

  it.each([['does not answer in time', async () => ({ ok: false, code: 'DEVICE_REFUSED' })], ['cannot be asked', async () => { throw new Error('gone'); }]])(
    'turns off all the same when the screen %s', async (_what, activity) => {
      const { device, service } = setup(activity);
      expect((await service.powerOff('livingroom-tv', {})).kind).toBe('ok');
      expect(device.powerOff).toHaveBeenCalledTimes(1);
    });

  it('asks nothing of a screen that has nothing to save, nor of one that stays on for a call', async () => {
    const idle = setup(async () => ({ ok: true }), []);
    await idle.service.powerOff('livingroom-tv', {});
    expect(idle.sessions.activity).not.toHaveBeenCalled();
    const sessions = { activity: vi.fn() };
    const calling = makeService(makeDevice({ state: 'on' }), { activeCall: true, sessions, activities: { savingControlsOf: () => [{ activityId: 'g', action: 'a' }] } });
    expect(await calling.powerOff('livingroom-tv', {})).toEqual({ kind: 'busy' });
    expect(sessions.activity).not.toHaveBeenCalled();
  });
});
