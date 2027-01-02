/** A wake that loads nothing (a reading session, a lesson) starts a dark screen at its default volume. */
import { describe, it, expect, vi } from 'vitest';
import { WakeScreenForBroadcast } from './WakeScreenForBroadcast.mjs';
import { WakeVolume } from './WakeVolume.mjs';

const settle = () => new Promise(done => setTimeout(done, 20));

function room({ state = 'off', answers = [], device: extra = {}, read, withDeadline = work => work } = {}) {
  const calls = [];
  const logger = { debug() {}, info: vi.fn(), warn: vi.fn() };
  const device = {
    defaultVolume: 15, volumePolicy: { cap: null, boostMax: null }, hasCapability: name => name === 'volume',
    powerOn: vi.fn(async () => { calls.push('power'); state = 'on'; return { ok: true, verified: true }; }),
    setVolume: vi.fn(async level => { calls.push(`volume ${level}`); return answers.shift() ?? { ok: true }; }),
    prepareForContent: vi.fn(async () => ({ ok: true })), ...extra,
  };
  const isDisplayOn = vi.fn(read ?? (async () => ({ on: state === 'on', state, source: 'sensor' })));
  const devices = { get: () => device };
  let id = 0;
  const wakeVolume = new WakeVolume({ devices, displayPower: { isDisplayOn }, logger,
    scheduler: { wait: async () => {}, withDeadline }, newId: () => `wake-${++id}` });
  return { service: new WakeScreenForBroadcast({ devices, wakeVolume }), device, calls, logger, isDisplayOn };
}
const warned = logger => logger.warn.mock.calls.map(([event]) => event);

describe('waking a screen for a broadcast', () => {
  it('sets the default volume of a screen that was off before it answers', async () => {
    const { service, calls } = room();
    expect(await service.execute({ target: 'tv' })).toMatchObject({ ok: true });
    expect(calls).toEqual(['power', 'volume 15']);
  });

  it('leaves a screen that was on at the level somebody chose', async () => {
    const { service, device } = room({ state: 'on' });
    await service.execute({ target: 'tv' });
    expect(device.powerOn).toHaveBeenCalled();
    expect(device.setVolume).not.toHaveBeenCalled();
  });

  it('sets it once: neither a second wake nor a wake that only prepares resets it', async () => {
    const { service, device } = room();
    await service.execute({ target: 'tv' });
    await service.execute({ target: 'tv' });
    await service.execute({ target: 'tv', prepareOnly: true });
    expect(device.setVolume).toHaveBeenCalledTimes(1);
  });

  it('tries again while the television is still starting, also through a second wake', async () => {
    const { service, device } = room({ answers: [{ ok: false, reason: 'unavailable' }, { ok: false, reason: 'off' }] });
    await service.execute({ target: 'tv' });
    await service.execute({ target: 'tv' });
    await settle();
    expect(device.setVolume.mock.calls).toEqual([[15], [15], [15]]);
  });

  it.each([
    ['is refused', async () => ({ ok: false, error: 'refused' })],
    ['throws', async () => { throw new Error('gone'); }],
  ])('answers as before and warns when the level %s', async (_, setVolume) => {
    const { service, logger } = room({ device: { setVolume } });
    expect(await service.execute({ target: 'tv' })).toMatchObject({ ok: true, foreground: { ok: true } });
    expect(warned(logger)).toEqual(['wake-and-load.volume.failed']);
  });

  it('does not wait for a level that never answers, and brings the screen forward meanwhile', async () => {
    let expire;
    const withDeadline = (work, { errorFactory }) => Promise.race([work, new Promise((_, no) => { expire = () => no(errorFactory()); })]);
    const { service, device, logger } = room({ withDeadline, device: { setVolume: () => new Promise(() => {}) } });
    const wake = service.execute({ target: 'tv' });
    await settle();
    expect(device.prepareForContent).toHaveBeenCalled();
    expire();
    expect(await wake).toMatchObject({ ok: true });
    expect(warned(logger)).toEqual(['wake-and-load.volume.failed']);
  });

  it('warns when the television never takes a level', async () => {
    const { service, logger } = room({ answers: Array(99).fill({ ok: false, reason: 'off' }) });
    await service.execute({ target: 'tv' });
    await settle();
    expect(warned(logger)).toEqual(['wake-and-load.volume.never-ready']);
  });

  it('wakes a screen whose power cannot be read, and leaves its level', async () => {
    const { service, device, logger } = room({ read: async () => { throw new Error('no answer'); } });
    expect(await service.execute({ target: 'tv' })).toMatchObject({ ok: true });
    expect(device.setVolume).not.toHaveBeenCalled();
    expect(warned(logger)).toEqual(['wake-and-load.volume.power-unread']);
  });

  it('changes nothing for a device with no default volume', async () => {
    const { service, device, isDisplayOn } = room({ device: { defaultVolume: null } });
    await service.execute({ target: 'tv' });
    expect(device.setVolume).not.toHaveBeenCalled();
    expect(isDisplayOn).not.toHaveBeenCalled();
  });

  it('keeps the default under the everyday cap', async () => {
    const { service, device } = room({ device: { volumePolicy: { cap: 10, boostMax: 40 } } });
    await service.execute({ target: 'tv' });
    expect(device.setVolume).toHaveBeenCalledWith(10);
  });
});
