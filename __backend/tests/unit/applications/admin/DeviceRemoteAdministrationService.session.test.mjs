import { describe, expect, it, vi } from 'vitest';
import { DeviceRemoteAdministrationService } from '#apps/admin/DeviceRemoteAdministrationService.mjs';

const MEMBERS = ['parent-a', 'kid-a', 'kid-b'];
const validStart = (overrides = {}) => ({
  for: 'kid-a',
  experience: { kind: 'game', ref: 'pokemon-red', title: 'Pokémon Red' },
  durationMs: 30 * 60_000,
  reason: 'Math done',
  ...overrides,
});

function build({ gateway: gatewayOverrides = {}, members = () => MEMBERS, clock } = {}) {
  const gateway = {
    readSession: vi.fn(async () => ({ active: false, session: null })),
    startSession: vi.fn(async (_deviceId, session) => ({ ...session, remainingMs: session.durationMs })),
    endSession: vi.fn(async () => ({ ended: true })),
    ...gatewayOverrides,
  };
  const logger = { info: vi.fn(), warn: vi.fn() };
  let now = 1_765_300_000_000;
  const service = new DeviceRemoteAdministrationService({
    gateway,
    logger,
    readHouseholdMembers: members,
    clock: clock ?? (() => now),
  });
  return { service, gateway, logger, setNow: value => { now = value; } };
}

function expectInvalid(promise, field) {
  return expect(promise).rejects.toMatchObject({ code: 'INVALID_REMOTE_DEVICE_INPUT', context: { field } });
}

describe('DeviceRemoteAdministrationService sessions', () => {
  it('getSession reports a locked device', async () => {
    const { service, gateway } = build();
    await expect(service.getSession('tablet')).resolves.toMatchObject({ ok: true, active: false, session: null });
    expect(gateway.readSession).toHaveBeenCalledWith('tablet');
  });

  it('getSession passes an active session through', async () => {
    const session = { rev: 1, for: 'kid-a', experience: { kind: 'video', ref: 'plex:1', title: 'Film' }, durationMs: 60_000, remainingMs: 30_000 };
    const { service } = build({ gateway: { readSession: vi.fn(async () => ({ active: true, session })) } });
    await expect(service.getSession('tablet')).resolves.toMatchObject({ ok: true, active: true, session });
  });

  it('startSession assigns the rev, sends the normalised session and logs it', async () => {
    const { service, gateway, logger } = build();

    const result = await service.startSession('tablet', validStart());

    expect(gateway.startSession).toHaveBeenCalledWith('tablet', {
      rev: 1_765_300_000_000,
      for: 'kid-a',
      experience: { kind: 'game', ref: 'pokemon-red', title: 'Pokémon Red' },
      durationMs: 1_800_000,
      reason: 'Math done',
    });
    expect(result).toMatchObject({ ok: true, session: { rev: 1_765_300_000_000, remainingMs: 1_800_000 } });
    expect(logger.info).toHaveBeenCalledWith('device.session.started', expect.objectContaining({
      deviceId: 'tablet', for: 'kid-a', kind: 'game', ref: 'pokemon-red', rev: 1_765_300_000_000,
    }));
  });

  it('answers with the session it sent when the device does not echo one', async () => {
    const { service } = build({ gateway: { startSession: vi.fn(async () => null) } });
    const result = await service.startSession('tablet', validStart());
    expect(result.session).toMatchObject({ for: 'kid-a', experience: { ref: 'pokemon-red' } });
  });

  it('every rev it gives out is newer than the last, even when the clock stands still or goes back', async () => {
    const { service, gateway, setNow } = build();
    await service.startSession('tablet', validStart());
    await service.endSession('tablet');
    setNow(1_765_299_000_000);
    await service.startSession('tablet', validStart());

    const startRevs = gateway.startSession.mock.calls.map(([, session]) => session.rev);
    const endRev = gateway.endSession.mock.calls[0][1].rev;
    expect(endRev).toBeGreaterThan(startRevs[0]);
    expect(startRevs[1]).toBeGreaterThan(endRev);
  });

  it('accepts a video by content id and takes the ref as the title when none is given', async () => {
    const { service, gateway } = build();
    await service.startSession('tablet', validStart({ experience: { kind: 'video', ref: 'plex:266151' }, reason: undefined }));
    expect(gateway.startSession.mock.calls[0][1]).toMatchObject({
      experience: { kind: 'video', ref: 'plex:266151', title: 'plex:266151' },
      reason: '',
    });
  });

  it('accepts a duration sent as a numeric string', async () => {
    const { service, gateway } = build();
    await service.startSession('tablet', validStart({ durationMs: '900000' }));
    expect(gateway.startSession.mock.calls[0][1].durationMs).toBe(900_000);
  });

  it.each([
    [{ for: 'stranger' }, 'for'],
    [{ for: '' }, 'for'],
    [{ for: 7 }, 'for'],
    [{ durationMs: 59_999 }, 'durationMs'],
    [{ durationMs: 240 * 60_000 + 1 }, 'durationMs'],
    [{ durationMs: 1.5 }, 'durationMs'],
    [{ durationMs: undefined }, 'durationMs'],
    [{ experience: null }, 'experience'],
    [{ experience: { kind: 'chess', ref: 'x', title: 'x' } }, 'experience.kind'],
    [{ experience: { kind: 'game', ref: '../rom', title: 'x' } }, 'experience.ref'],
    [{ experience: { kind: 'video', ref: 'not a content id', title: 'x' } }, 'experience.ref'],
    [{ experience: { kind: 'game', ref: 'g', title: 'x', url: 'https://x.test/' } }, 'experience.url'],
    [{ reason: 'x'.repeat(201) }, 'reason'],
    [{ rev: 99 }, 'rev'],
  ])('refuses %j before reaching the device', async (overrides, field) => {
    const { service, gateway } = build();
    await expectInvalid(service.startSession('tablet', validStart(overrides)), field);
    expect(gateway.startSession).not.toHaveBeenCalled();
  });

  it('fails closed when the roster cannot be read', async () => {
    const throwing = build({ members: () => { throw new Error('unreadable'); } });
    await expectInvalid(throwing.service.startSession('tablet', validStart()), 'for');
    const absent = new DeviceRemoteAdministrationService({ gateway: { startSession: vi.fn() } });
    await expectInvalid(absent.startSession('tablet', validStart()), 'for');
  });

  it('logs and rethrows a failed start', async () => {
    const error = Object.assign(new Error('nope'), { code: 'DAYSIDE_ANDROID_UNREACHABLE' });
    const { service, logger } = build({ gateway: { startSession: vi.fn(async () => { throw error; }) } });
    await expect(service.startSession('tablet', validStart())).rejects.toBe(error);
    expect(logger.warn).toHaveBeenCalledWith('device.session.start.failed', expect.objectContaining({
      deviceId: 'tablet', for: 'kid-a', code: 'DAYSIDE_ANDROID_UNREACHABLE',
    }));
  });

  it('endSession sends a new rev and logs who and what it ended', async () => {
    const session = { rev: 1, for: 'kid-b', experience: { kind: 'video', ref: 'plex:9', title: 'Film' } };
    const { service, gateway, logger } = build({ gateway: { readSession: vi.fn(async () => ({ active: true, session })) } });

    const result = await service.endSession('tablet');

    expect(result).toMatchObject({ ok: true, ended: true, rev: 1_765_300_000_000 });
    expect(gateway.endSession).toHaveBeenCalledWith('tablet', { rev: 1_765_300_000_000 });
    expect(logger.info).toHaveBeenCalledWith('device.session.ended', {
      deviceId: 'tablet', for: 'kid-b', kind: 'video', ref: 'plex:9', rev: 1_765_300_000_000,
    });
  });

  it('endSession still ends when the session cannot be read first', async () => {
    const { service, gateway, logger } = build({
      gateway: { readSession: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'DAYSIDE_ANDROID_TIMEOUT' }); }) },
    });
    await service.endSession('tablet');
    expect(gateway.endSession).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('device.session.ended', expect.objectContaining({ for: null }));
  });

  it('endSession on a device without the session player is unsupported and sends nothing', async () => {
    const unsupported = Object.assign(new Error('x'), { code: 'DAYSIDE_ANDROID_UNSUPPORTED' });
    const { service, gateway } = build({ gateway: { readSession: vi.fn(async () => { throw unsupported; }) } });
    await expect(service.endSession('tablet')).rejects.toBe(unsupported);
    expect(gateway.endSession).not.toHaveBeenCalled();
  });
});
