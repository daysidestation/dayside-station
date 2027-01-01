import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LaunchService } from "../../../../__capabilities/device-dispatch/server/application/LaunchService.mjs";
import { LaunchOrders } from "../../../../__capabilities/device-dispatch/server/application/LaunchOrders.mjs";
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

  it('resolves a game reference before checking play hours, supervision and metering', async () => {
    const launchGate = vi.fn(async () => null);
    const recordStart = vi.fn();
    const launch = new LaunchService({ contentCatalog: mockCatalog, deviceLauncher: mockLauncher, launchGate, recordStart });
    await launch.launch({ contentId: 'game:n64/mario-kart-64', targetDeviceId: 'tv' });
    const contentId = 'retroarch:n64/mario-kart-64';
    expect(mockCatalog.resolve).toHaveBeenCalledWith(contentId);
    expect(launchGate).toHaveBeenCalledWith(expect.objectContaining({ contentId }));
    expect(recordStart).toHaveBeenCalledWith(expect.objectContaining({ contentId }));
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

    it('refuses with 409 PLAY_TIME_NEEDED and launches nothing when there is no paid time', async () => {
      const gate = vi.fn().mockResolvedValue({ allowed: false, reasons: ['no_play_time'] });
      const err = await build(gate).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 409, code: 'PLAY_TIME_NEEDED', details: { reasons: ['no_play_time'], deviceId: 'livingroom-tv' } });
      expect(gate).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'retroarch:n64/mario-kart-64', deviceId: 'livingroom-tv' }));
      expect(mockLauncher.launch).not.toHaveBeenCalled();
    });

    it('other refusals are NOT_ELIGIBLE', async () => {
      const err = await build(async () => ({ allowed: false, reasons: ['outside_play_window'] })).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 409, code: 'NOT_ELIGIBLE' });
    });

    it('launches when the gate allows or has no opinion', async () => {
      await build(async () => ({ allowed: true, reasons: [] })).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' });
      await build(async () => null).launch({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'livingroom-tv' });
      expect(mockLauncher.launch).toHaveBeenCalledTimes(2);
    });

    it('withholds the kiosk intent for the calling device', async () => {
      const gate = vi.fn().mockResolvedValue({ allowed: false, reasons: ['no_play_time'] });
      const prepareLaunch = vi.fn();
      const err = await build(gate, { prepareLaunch }).resolveIntent('retroarch:n64/mario-kart-64', undefined, { deviceId: 'livingroom-tv' }).catch((e) => e);
      expect(err).toMatchObject({ status: 409, code: 'PLAY_TIME_NEEDED' });
      expect(prepareLaunch).not.toHaveBeenCalled();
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

    it('refuses outside the schedule with 409 and the next window', async () => {
      await expect(build({ loadSchedule: () => closed }).authorizeStart({ contentId, deviceId: 'den-tv' }))
        .rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 409, details: { nextWindow: { day: 'monday', start: '15:00' } } });
    });

    it('says in words when games open again', async () => {
      await expect(build({ loadSchedule: () => closed, householdTimezone: () => 'UTC' }).authorizeStart({ contentId, deviceId: 'den-tv' }))
        .rejects.toMatchObject({ details: { opensAgain: expect.stringMatching(/^(today|tomorrow|on Monday) at 3:00 PM$/) } });
    });

    it('a game opened on a page is asked about the play hours alone', async () => {
      const launchGate = vi.fn(async () => ({ allowed: false })), authorize = vi.fn();
      const service = build({ loadSchedule: () => closed, launchGate, supervision: { authorize }, isParent: id => id === 'adult-a' });
      await expect(service.authorizeOpened({ contentId: 'arcade:gb/sample-game' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 409 });
      await expect(service.authorizeOpened({ contentId: 'arcade:gb/sample-game', senderId: 'child-a' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
      await expect(service.authorizeOpened({ contentId: 'arcade:gb/sample-game', senderId: 'adult-a' })).resolves.toBeUndefined();
      expect(launchGate).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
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

    it('supervision alone decides, about the screen that will show it, and hears nothing of another screen\'s approval', async () => {
      const authorize = vi.fn(async () => {});
      const service = build({ supervision: { authorize } });
      for (const accessContext of [null, { deviceId: 'hall-tv', requestId: 'approved-there' }]) {
        await service.authorizeStart({ ...ask, accessContext });
        expect(authorize).toHaveBeenLastCalledWith({ deviceId: 'den-tv', activityId: contentId });
      }
      await service.authorizeStart({ ...ask, accessContext: { deviceId: 'den-tv', requestId: 'approved-here' } });
      expect(authorize).toHaveBeenLastCalledWith({ deviceId: 'den-tv', requestId: 'approved-here', activityId: contentId });
      authorize.mockRejectedValue(refuse('SUPERVISION_BLOCKED'));
      await expect(service.authorizeStart({ ...ask, accessContext: null })).rejects.toMatchObject({ code: 'SUPERVISION_BLOCKED' });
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

    describe('play hours that cannot be read', () => {
      const unreadable = () => { throw Object.assign(new Error('bad line: secret-name: ['), { name: 'YAMLException', mark: { line: 4 } }); };
      const logger = () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() });
      const start = senderId => ({ contentId, deviceId: 'den-tv', senderId });

      it('refuse everyone but a parent, and say so', async () => {
        const service = build({ loadSchedule: unreadable, isParent: id => id === 'adult-a' });
        for (const id of ['child-a', null]) {
          await expect(service.authorizeStart(start(id))).rejects.toMatchObject({ code: 'SCHEDULE_UNREADABLE', status: 409 });
        }
        await expect(service.authorizeStart(start('adult-a'))).resolves.toBeUndefined();
      });

      it('log the cause once until they can be read again, without the file\'s text', async () => {
        const log = logger();
        let broken = true;
        const service = build({ loadSchedule: () => (broken ? unreadable() : null), logger: log });
        const attempt = () => service.authorizeStart(start(null)).catch(() => {});
        await attempt(); await attempt();
        expect(log.error.mock.calls).toEqual([['launch.service.scheduleUnreadable', { cause: 'YAMLException', line: 5 }]]);
        broken = false; await attempt();
        broken = true; await attempt();
        expect(log.error).toHaveBeenCalledTimes(2);
      });

      it.each([null, undefined])('are no limit when there are none (%s)', async schedule => {
        await expect(build({ loadSchedule: () => schedule }).authorizeStart(start(null))).resolves.toBeUndefined();
      });
    });

    describe('an intent asked for without a device (a page from before it named itself)', () => {
      const isParent = () => true;
      it('is handed over in play hours, and logged', async () => {
        const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const launchGate = vi.fn(async () => null);
        await expect(build({ logger, launchGate }).resolveIntent(contentId, undefined, { senderId: 'adult-a' })).resolves.toMatchObject({ target: 'com.retroarch/Activity' });
        expect(logger.warn).toHaveBeenCalledWith('launch.service.unknownDevice', { contentId });
        expect(launchGate).toHaveBeenCalledWith({ contentId, deviceId: null, userId: null });
      });
      it('is bound by the hours, whoever is signed in', async () => {
        await expect(build({ loadSchedule: () => closed, isParent }).resolveIntent(contentId, undefined, { senderId: 'adult-a' }))
          .rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE' });
      });
      it('is still refused by the gate', async () => {
        await expect(build({ launchGate: async () => ({ allowed: false, reasons: ['x'] }) }).resolveIntent(contentId)).rejects.toMatchObject({ code: 'NOT_ELIGIBLE' });
      });
      it('is refused under supervision', async () => {
        await expect(build({ supervision: { authorize: async () => {} } }).resolveIntent(contentId)).rejects.toMatchObject({ code: 'NO_TARGET_DEVICE', status: 400 });
      });
    });

    describe('an order from Admin names the sender', () => {
      const setUp = () => {
        const launchOrders = new LaunchOrders({ newId: randomUUID });
        const service = build({ loadSchedule: () => closed, isParent: id => id === 'adult-a', launchOrders });
        const from = senderId => launchOrders.mint({ deviceId: 'den-tablet', contentId, senderId });
        const ask = (orderId, rest = {}) => service.resolveIntent(contentId, undefined, { deviceId: 'den-tablet', orderId, ...rest });
        return { from, ask };
      };
      const refused = { code: 'OUTSIDE_SCHEDULE' };

      it('lets a parent\'s launch start outside the hours, once', async () => {
        const { from, ask } = setUp();
        const id = from('adult-a');
        await expect(ask(id)).resolves.toMatchObject({ target: 'com.retroarch/Activity' });
        await expect(ask(id)).rejects.toMatchObject(refused);
      });
      it('binds a child\'s, and one for another device', async () => {
        const { from, ask } = setUp();
        await expect(ask(from('child-a'))).rejects.toMatchObject(refused);
        await expect(ask(from('adult-a'), { deviceId: 'hall-tablet' })).rejects.toMatchObject(refused);
      });
      it('that is no good is not made good by a session', async () => {
        await expect(setUp().ask('made-up', { senderId: 'adult-a' })).rejects.toMatchObject(refused);
      });
    });

    describe('launch() and resolveIntent() both ask it', () => {
      it('are refused outside the schedule, before anything is prepared or started', async () => {
        const prepareLaunch = vi.fn();
        const service = build({ loadSchedule: () => closed, prepareLaunch });
        await expect(service.launch({ contentId, targetDeviceId: 'den-tv' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 409 });
        await expect(service.resolveIntent(contentId, undefined, { deviceId: 'den-tv' })).rejects.toMatchObject({ code: 'OUTSIDE_SCHEDULE', status: 409 });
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

      it('launch() is refused without a device', async () => {
        await expect(build().launch({ contentId })).rejects.toMatchObject({ code: 'NO_TARGET_DEVICE', status: 400 });
      });
    });
  });
});
