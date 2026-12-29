import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LaunchService } from "../../../../__capabilities/device-dispatch/server/application/LaunchService.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

describe('LaunchService', () => {
  let service;
  let mockCatalog;
  let mockLauncher;
  let mockAdapter;

  beforeEach(() => {
    mockAdapter = {
      getItem: vi.fn().mockResolvedValue({
        id: 'retroarch:n64/mario-kart-64',
        title: 'Mario Kart 64',
        launchIntent: {
          target: 'com.retroarch/Activity',
          params: { ROM: '/path/rom.n64' }
        }
      })
    };

    mockCatalog = {
      resolve: vi.fn().mockReturnValue({
        source: 'retroarch',
        localId: 'n64/mario-kart-64'
      }),
      getItem: (...args) => mockAdapter.getItem(...args),
    };

    mockLauncher = {
      canLaunch: vi.fn().mockResolvedValue(true),
      launch: vi.fn().mockResolvedValue({ ok: true })
    };

    service = new LaunchService({
      contentCatalog: mockCatalog,
      deviceLauncher: mockLauncher,
      logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
    });
  });

  it('resolves content, validates device, and launches', async () => {
    const result = await service.launch({
      contentId: 'retroarch:n64/mario-kart-64',
      targetDeviceId: 'shield-tv'
    });

    expect(mockCatalog.resolve).toHaveBeenCalledWith('retroarch:n64/mario-kart-64');
    expect(mockAdapter.getItem).toHaveBeenCalledWith({ source: 'retroarch', localId: 'n64/mario-kart-64' });
    expect(mockLauncher.canLaunch).toHaveBeenCalledWith('shield-tv');
    expect(mockLauncher.launch).toHaveBeenCalledWith('shield-tv', {
      target: 'com.retroarch/Activity',
      params: { ROM: '/path/rom.n64' }
    });
    expect(result).toEqual(expect.objectContaining({
      success: true,
      contentId: 'retroarch:n64/mario-kart-64',
      targetDeviceId: 'shield-tv',
      title: 'Mario Kart 64'
    }));
  });

  it('resolves a direct-launch intent without invoking the device launcher', async () => {
    await expect(service.resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'shield-tv' })).resolves.toEqual({
      target: 'com.retroarch/Activity',
      params: { ROM: '/path/rom.n64' }
    });

    expect(mockCatalog.resolve).toHaveBeenCalledWith('retroarch:n64/mario-kart-64');
    expect(mockLauncher.launch).not.toHaveBeenCalled();
  });

  describe('prepareLaunch hook', () => {
    function withPrepare(prepareLaunch) {
      return new LaunchService({
        contentCatalog: mockCatalog,
        deviceLauncher: mockLauncher,
        prepareLaunch,
        logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
      });
    }

    it('runs before the device launch with the resolved item', async () => {
      const order = [];
      const prepareLaunch = vi.fn(async () => { order.push('prepare'); });
      mockLauncher.launch.mockImplementation(async () => { order.push('launch'); return { ok: true }; });
      await withPrepare(prepareLaunch).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'shield-tv' });
      expect(prepareLaunch).toHaveBeenCalledWith(expect.objectContaining({ title: 'Mario Kart 64' }));
      expect(order).toEqual(['prepare', 'launch']);
    });

    it('runs before a kiosk intent is handed back', async () => {
      const prepareLaunch = vi.fn().mockResolvedValue(undefined);
      await withPrepare(prepareLaunch).resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'shield-tv' });
      expect(prepareLaunch).toHaveBeenCalledTimes(1);
    });

    it('a throwing hook never blocks the launch', async () => {
      const prepareLaunch = vi.fn().mockRejectedValue(new Error('adb down'));
      const result = await withPrepare(prepareLaunch).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'shield-tv' });
      expect(result.success).toBe(true);
      expect(mockLauncher.launch).toHaveBeenCalled();
      await expect(withPrepare(prepareLaunch).resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'shield-tv' }))
        .resolves.toEqual(expect.objectContaining({ target: 'com.retroarch/Activity' }));
    });
  });

  it('fails at composition time when the content catalog contract is missing', () => {
    expect(() => new LaunchService({
      contentRegistry: mockCatalog,
      deviceLauncher: mockLauncher,
    })).toThrow('LaunchService requires contentCatalog with resolve() and getItem()');
  });

  it('throws ValidationError when content has no launchIntent', async () => {
    mockAdapter.getItem.mockResolvedValue({ id: 'plex:123', title: 'Movie', launchIntent: null });

    await expect(service.launch({ contentId: 'plex:123', targetDeviceId: 'shield-tv' }))
      .rejects.toThrow(ValidationError);
  });

  it('throws ValidationError when device cannot launch', async () => {
    mockLauncher.canLaunch.mockResolvedValue(false);

    await expect(service.launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'phone' }))
      .rejects.toThrow(ValidationError);
  });

  it('throws when content not found', async () => {
    mockAdapter.getItem.mockResolvedValue(null);

    await expect(service.launch({ contentId: 'retroarch:n64/missing', targetDeviceId: 'shield-tv' }))
      .rejects.toThrow();
  });

  describe('launch gate (may play start there?)', () => {
    const build = (launchGate, extra = {}) => new LaunchService({
      contentCatalog: mockCatalog, deviceLauncher: mockLauncher, launchGate,
      logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }, ...extra,
    });

    it('refuses with 403 PLAY_TIME_NEEDED and launches nothing when there is no paid time', async () => {
      const gate = vi.fn().mockResolvedValue({ allowed: false, reasons: ['no_play_time'] });
      const err = await build(gate).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 403, code: 'PLAY_TIME_NEEDED', details: { reasons: ['no_play_time'], deviceId: 'livingroom-tv' } });
      expect(gate).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'retroarch:n64/mario-kart-64', deviceId: 'livingroom-tv' }));
      expect(mockLauncher.launch).not.toHaveBeenCalled();
    });

    it('other refusals are NOT_ELIGIBLE', async () => {
      const err = await build(async () => ({ allowed: false, reasons: ['outside_play_window'] })).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 403, code: 'NOT_ELIGIBLE' });
    });

    it('launches when the gate allows or has no opinion', async () => {
      await build(async () => ({ allowed: true, reasons: [] })).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' });
      await build(async () => null).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' });
      expect(mockLauncher.launch).toHaveBeenCalledTimes(2);
    });

    it('withholds the kiosk intent for the calling device, or the content constraint device', async () => {
      const gate = vi.fn().mockResolvedValue({ allowed: false, reasons: ['no_play_time'] });
      const prepareLaunch = vi.fn();
      const err = await build(gate, { prepareLaunch }).resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 403, code: 'PLAY_TIME_NEEDED' });
      expect(prepareLaunch).not.toHaveBeenCalled();

      mockAdapter.getItem.mockResolvedValue({ id: 'x', title: 'X', deviceConstraint: 'android', launchIntent: { target: 't/a', params: {} } });
      const svc = build(gate, { findDeviceByConstraint: () => 'livingroom-tv' });
      await expect(svc.resolveIntent('retroarch:n64/mario-kart-64')).rejects.toMatchObject({ code: 'PLAY_TIME_NEEDED' });
      expect(gate).toHaveBeenLastCalledWith(expect.objectContaining({ deviceId: 'livingroom-tv' }));
    });

    it('hands the intent over when allowed', async () => {
      const intent = await build(async () => ({ allowed: true })).resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'livingroom-tv' });
      expect(intent).toEqual({ target: 'com.retroarch/Activity', params: { ROM: '/path/rom.n64' } });
    });
  });

  describe('authorizeStart (the one question every start asks)', () => {
    const contentId = 'retroarch:n64/sample-game';
    const closed = { monday: [{ start: '15:00', end: '17:00' }] };
    // Monday 13:00 UTC is before the window; in Nairobi it is 16:00, inside it.
    const mondayNoon = new Date('2026-06-01T13:00:00Z');
    let order;
    beforeEach(() => { vi.useFakeTimers({ now: mondayNoon, toFake: ['Date'] }); order = []; });
    afterEach(() => vi.useRealTimers());

    const refuse = code => Object.assign(new Error(code), { code, status: 403 });
    const build = (extra = {}) => new LaunchService({
      contentCatalog: mockCatalog, deviceLauncher: mockLauncher,
      householdTimezone: () => 'UTC',
      logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }, ...extra,
    });
    /** Every rule refuses, except those named. */
    const strict = (passing = []) => build({
      supervision: {
        authorize: async () => { order.push('supervision'); if (!passing.includes('supervision')) throw refuse('SUPERVISION_BLOCKED'); },
        runAuthorized: async (_context, effect) => effect(),
      },
      loadSchedule: () => { order.push('schedule'); return passing.includes('schedule') ? null : closed; },
      launchGate: async () => { order.push('gate'); return { allowed: false, reasons: ['no_play_time'] }; },
    });
    const ask = { contentId, deviceId: 'den-tv', accessContext: { deviceId: 'den-tv' } };

    it('asks supervision, then the schedule, then the gate, and the first refusal wins', async () => {
      await expect(strict().authorizeStart(ask)).rejects.toMatchObject({ code: 'SUPERVISION_BLOCKED' });
      expect(order.splice(0)).toEqual(['supervision']);
      await expect(strict(['supervision']).authorizeStart(ask)).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
      expect(order.splice(0)).toEqual(['supervision', 'schedule']);
      await expect(strict(['supervision', 'schedule']).authorizeStart(ask)).rejects.toMatchObject({ code: 'PLAY_TIME_NEEDED' });
      expect(order).toEqual(['supervision', 'schedule', 'gate']);
    });

    it('tells the gate who is asking', async () => {
      const launchGate = vi.fn(async () => null);
      await build({ launchGate }).authorizeStart({ contentId, deviceId: 'den-tv', senderId: 'child-a' });
      expect(launchGate).toHaveBeenCalledWith({ contentId, deviceId: 'den-tv', userId: 'child-a' });
      await build({ launchGate }).authorizeStart({ contentId, deviceId: 'den-tv' });
      expect(launchGate).toHaveBeenLastCalledWith({ contentId, deviceId: 'den-tv', userId: null });
    });

    it('refuses outside the schedule with 403 and the next window', async () => {
      await expect(build({ loadSchedule: () => closed }).authorizeStart({ contentId, deviceId: 'den-tv' }))
        .rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 403, details: { nextWindow: { day: 'monday', start: '15:00' } } });
    });

    it('reads the schedule in the household\'s timezone', async () => {
      await expect(build({ loadSchedule: () => closed, householdTimezone: () => 'Africa/Nairobi' })
        .authorizeStart({ contentId, deviceId: 'den-tv' })).resolves.toBeUndefined();
    });

    it('refuses a start that names no device', async () => {
      const launchGate = vi.fn(async () => null);
      await expect(build({ launchGate }).authorizeStart({ contentId, deviceId: null }))
        .rejects.toMatchObject({ code: 'NO_TARGET_DEVICE', status: 400 });
      expect(launchGate).not.toHaveBeenCalled();
    });

    it('needs no access context without supervision', async () => {
      await expect(build().authorizeStart({ contentId, deviceId: 'den-tv' })).resolves.toBeUndefined();
    });

    it('with supervision, takes only a context for the target device', async () => {
      const authorize = vi.fn(async () => {});
      const service = build({ supervision: { authorize } });
      await expect(service.authorizeStart({ ...ask, accessContext: { deviceId: 'hall-tv' } }))
        .rejects.toMatchObject({ code: 'KIOSK_TARGET_NOT_AUTHORIZED', status: 403 });
      await expect(service.authorizeStart({ ...ask, accessContext: null }))
        .rejects.toMatchObject({ code: 'KIOSK_TARGET_NOT_AUTHORIZED', status: 403 });
      expect(authorize).not.toHaveBeenCalled();
      await service.authorizeStart(ask);
      expect(authorize).toHaveBeenCalledWith({ deviceId: 'den-tv', activityId: contentId });
    });

    describe('play hours bind children, not parents', () => {
      const isParent = id => id === 'adult-a';
      const start = (extra, senderId) => build({ loadSchedule: () => closed, isParent, ...extra })
        .authorizeStart({ contentId, deviceId: 'den-tv', senderId });

      it('lets a parent start outside the hours, and still asks the gate', async () => {
        await expect(start({}, 'adult-a')).resolves.toBeUndefined();
        await expect(start({ launchGate: async () => ({ allowed: false, reasons: ['no_play_time'] }) }, 'adult-a'))
          .rejects.toMatchObject({ code: 'PLAY_TIME_NEEDED' });
      });

      it.each([['a child', 'child-a'], ['nobody known', null]])('binds %s', async (_who, senderId) => {
        await expect(start({}, senderId)).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
      });

      it('never takes a parent for granted when nobody can say', async () => {
        await expect(start({ isParent: undefined }, 'adult-a')).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
        await expect(start({ isParent: () => { throw new Error('unreadable'); } }, 'adult-a')).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
      });

      it('asks again next time, so a failed look-up does not keep a parent out', async () => {
        const answers = [() => { throw new Error('unreadable'); }, () => true];
        const service = build({ loadSchedule: () => closed, isParent: () => answers.shift()() });
        const request = { contentId, deviceId: 'den-tv', senderId: 'adult-a' };
        await expect(service.authorizeStart(request)).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
        await expect(service.authorizeStart(request)).resolves.toBeUndefined();
      });
    });

    describe('launch() and resolveIntent() both ask it', () => {
      it('are refused outside the schedule, before anything is prepared or started', async () => {
        const prepareLaunch = vi.fn();
        const service = build({ loadSchedule: () => closed, prepareLaunch });
        await expect(service.launch({ contentId, targetDeviceId: 'den-tv' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 403 });
        await expect(service.resolveIntent(contentId, undefined, { deviceId: 'den-tv' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 403 });
        expect(prepareLaunch).not.toHaveBeenCalled();
        expect(mockLauncher.launch).not.toHaveBeenCalled();
      });

      it('pass on who is asking', async () => {
        const launchGate = vi.fn(async () => null);
        const service = build({ launchGate });
        await service.launch({ contentId, targetDeviceId: 'den-tv', senderId: 'child-a' });
        await service.resolveIntent(contentId, undefined, { deviceId: 'den-tv', senderId: 'child-b' });
        expect(launchGate.mock.calls.map(([question]) => question.userId)).toEqual(['child-a', 'child-b']);
      });

      it('are refused without a device, and hand no intent over', async () => {
        await expect(build().launch({ contentId })).rejects.toMatchObject({ code: 'NO_TARGET_DEVICE', status: 400 });
        await expect(build().resolveIntent(contentId)).rejects.toMatchObject({ code: 'NO_TARGET_DEVICE', status: 400 });
        mockAdapter.getItem.mockResolvedValue({ id: 'x', title: 'X', deviceConstraint: 'android', launchIntent: { target: 't/a', params: {} } });
        await expect(build().launch({ contentId })).rejects.toMatchObject({ code: 'NO_MATCHING_DEVICE', status: 400 });
        await expect(build().resolveIntent(contentId)).rejects.toMatchObject({ code: 'NO_MATCHING_DEVICE', status: 400 });
      });
    });
  });
});
