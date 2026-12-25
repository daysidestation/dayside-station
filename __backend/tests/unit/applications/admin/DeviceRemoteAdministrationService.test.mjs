import { describe, expect, it, vi } from 'vitest';
import { DeviceRemoteAdministrationService } from '#apps/admin/DeviceRemoteAdministrationService.mjs';

const ACTIONS = [
  'screen-on',
  'screen-off',
  'set-brightness',
  'load-start-url',
  'load-url',
  'refresh',
  'reset-webview',
  'foreground',
  'restart-app',
  'kiosk-lock',
  'kiosk-unlock',
  'maintenance-enable',
  'maintenance-disable',
  'overlay-message',
  'set-volume',
  'speak',
  'launch-app',
  'reboot',
  'owner-release',
  'owner-resume',
  'home-lock',
  'drill-kiosk-loss',
  'drill-piano-power',
];

function buildGateway(overrides = {}) {
  return {
    readStatus: vi.fn(async () => ({ device: { id: 'tablet' }, summary: {}, details: {} })),
    captureScreenshot: vi.fn(async () => ({ buffer: Buffer.from('png'), contentType: 'image/png' })),
    readTypedSettings: vi.fn(async () => [
      { key: 'webview.loadTimeoutSec', type: 'integer', value: 20 },
      { key: 'webview.immersive', type: 'boolean', value: true },
      { key: 'webview.homeLabel', type: 'string', value: 'Home' },
    ]),
    executeAction: vi.fn(async () => ({ status: 'OK' })),
    writeSetting: vi.fn(async () => ({ status: 'OK' })),
    ...overrides,
  };
}

function expectInvalid(promise, field) {
  return expect(promise).rejects.toMatchObject({
    name: 'ValidationError',
    code: 'INVALID_REMOTE_DEVICE_INPUT',
    context: { field },
  });
}

describe('DeviceRemoteAdministrationService', () => {
  it('publishes the exact safe action surface with normalized status', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });
    const result = await service.getStatus('tablet');

    expect(result.ok).toBe(true);
    expect(result.capabilities.actions).toEqual(ACTIONS);
    expect(result.capabilities.actions).not.toContain('inject-js');
    expect(result.fetchedAt).toEqual(expect.any(String));
    expect(gateway.readStatus).toHaveBeenCalledWith('tablet');
  });

  it('offers only the actions the device says it can carry out, and never one it does not know', async () => {
    const gateway = buildGateway({
      readStatus: vi.fn(async () => ({
        device: { id: 'tablet' }, summary: {}, details: {},
        actions: ['screen-on', 'home-lock', 'reboot', 'inject-js'],
      })),
    });
    const result = await new DeviceRemoteAdministrationService({ gateway }).getStatus('tablet');
    expect(result.capabilities.actions).toEqual(['screen-on', 'reboot', 'home-lock']);
    expect(result).not.toHaveProperty('actions');
  });

  it('has the lock checked again after an action that changes it, and only then', async () => {
    const recheckLock = vi.fn(async () => {});
    const gateway = { executeAction: vi.fn(async () => ({ ok: true })) };
    const withRecheck = new DeviceRemoteAdministrationService({ gateway, recheckLock, logger: {} });
    await withRecheck.performAction('tablet', 'owner-resume');
    await withRecheck.performAction('tablet', 'kiosk-unlock');
    await withRecheck.performAction('tablet', 'screen-on');
    expect(recheckLock.mock.calls).toEqual([['tablet'], ['tablet']]);
    gateway.executeAction.mockRejectedValueOnce(new Error('down'));
    await expect(withRecheck.performAction('tablet', 'kiosk-lock')).rejects.toThrow('down');
    expect(recheckLock).toHaveBeenCalledTimes(2);
  });

  it('home-lock takes no parameters', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });
    await service.performAction('tablet', 'home-lock', {});
    expect(gateway.executeAction).toHaveBeenCalledWith('tablet', 'home-lock', {});
    await expectInvalid(service.performAction('tablet', 'home-lock', { unlock: true }), 'unlock');
  });

  it('passes screenshot capture through without altering binary data', async () => {
    const screenshot = { buffer: Buffer.from('png'), contentType: 'image/png', capturedAt: 'now' };
    const gateway = buildGateway({ captureScreenshot: vi.fn(async () => screenshot) });
    const service = new DeviceRemoteAdministrationService({ gateway });

    await expect(service.getScreenshot('tablet')).resolves.toBe(screenshot);
    expect(gateway.captureScreenshot).toHaveBeenCalledWith('tablet');
  });

  it('masks every credential-like key, whatever its type', async () => {
    const service = new DeviceRemoteAdministrationService({
      gateway: buildGateway({
        readTypedSettings: vi.fn(async () => [
          { key: 'auth.password', type: 'string', value: 'hidden' },
          { key: 'api.secret', type: 'string', value: 'hidden' },
          { key: 'pairing.accessToken', type: 'string', value: 'hidden' },
          { key: 'device.credential', type: 'string', value: 'hidden' },
          { key: 'webview.immersive', type: 'boolean', value: true },
        ]),
      }),
    });

    const result = await service.getSettings('tablet');
    for (const key of ['auth.password', 'api.secret', 'pairing.accessToken', 'device.credential']) {
      expect(result.settings.find(setting => setting.key === key)).toMatchObject({
        value: null,
        sensitive: true,
        editable: false,
      });
    }
    expect(result.settings.find(setting => setting.key === 'webview.immersive')).toMatchObject({
      value: true, type: 'boolean', editable: true, sensitive: false,
    });
    expect(result.settings.map(setting => setting.key)).toEqual(
      [...result.settings.map(setting => setting.key)].sort((left, right) => left.localeCompare(right)),
    );
  });

  it.each([
    ['screen-on', {}, {}],
    ['screen-off', {}, {}],
    ['set-brightness', { level: '137' }, { level: 137 }],
    ['load-start-url', {}, {}],
    ['load-url', { url: 'https://example.test/a?b=1' }, { url: 'https://example.test/a?b=1' }],
    ['refresh', {}, {}],
    ['reset-webview', {}, {}],
    ['foreground', {}, {}],
    ['restart-app', {}, {}],
    ['kiosk-lock', {}, {}],
    ['kiosk-unlock', {}, {}],
    ['maintenance-enable', {}, {}],
    ['maintenance-disable', {}, {}],
    ['overlay-message', { text: '  Dinner is ready  ' }, { text: 'Dinner is ready' }],
    ['overlay-message', { text: '   ' }, { text: '' }],
    ['set-volume', { level: '42' }, { level: 42 }],
    ['speak', { text: '  Hello  ', locale: 'en_US' }, { text: 'Hello', locale: 'en-US' }],
    ['launch-app', { package: 'org.example.player_2' }, { package: 'org.example.player_2' }],
    ['reboot', {}, {}],
    ['owner-release', {}, {}],
    ['owner-resume', {}, {}],
  ])('normalizes and executes %s', async (action, input, expected) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });

    await expect(service.performAction('tablet', action, input)).resolves.toMatchObject({
      ok: true,
      action,
    });
    expect(gateway.executeAction).toHaveBeenCalledWith('tablet', action, expected);
  });

  it.each([
    ['set-brightness', { level: -1 }, 'level'],
    ['set-brightness', { level: 256 }, 'level'],
    ['set-brightness', { level: 1.5 }, 'level'],
    ['set-volume', { level: 101 }, 'level'],
    ['set-volume', { level: '' }, 'level'],
    ['load-url', { url: 'javascript:alert(1)' }, 'url'],
    ['load-url', { url: '/relative' }, 'url'],
    ['load-url', { url: 'file:///tmp/private' }, 'url'],
    ['overlay-message', { text: 'x'.repeat(501) }, 'text'],
    ['speak', { text: '' }, 'text'],
    ['speak', { text: 'x'.repeat(501) }, 'text'],
    ['speak', { text: 'hello', locale: 'english-US' }, 'locale'],
    ['launch-app', { package: 'bad package' }, 'package'],
    ['launch-app', { package: 'singleword' }, 'package'],
    ['launch-app', { package: 'org.example;rm' }, 'package'],
    ['load-url', { url: 'https://example.test/', host: 'attacker.test' }, 'host'],
    ['launch-app', { package: 'org.example.player', intent: 'android.intent.action.VIEW' }, 'intent'],
    ['screen-on', { debug: true }, 'debug'],
    ['screen-on', [], 'params'],
    ['screen-on', 'host=attacker.test', 'params'],
    ['inject-js', { code: 'alert(1)' }, 'action'],
    ['shell', { command: 'id' }, 'action'],
  ])('rejects unsafe or malformed action input %# before reaching the gateway', async (action, input, field) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });

    await expectInvalid(service.performAction('tablet', action, input), field);
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it.each([
    ['screensaver-start', {}],
    ['screensaver-stop', {}],
  ])('refuses %s, which the kiosk app has no equivalent for', async (action, input) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });
    await expectInvalid(service.performAction('tablet', action, input), 'action');
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it.each([
    ['webview.loadTimeoutSec', '30', 30],
    ['webview.immersive', false, false],
    ['webview.homeLabel', '  Kitchen  ', 'Kitchen'],
  ])('normalizes typed setting %s', async (key, input, expected) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });

    await expect(service.updateSetting('tablet', key, input)).resolves.toMatchObject({
      ok: true,
      setting: { key, value: expected, editable: true, sensitive: false },
    });
    expect(gateway.writeSetting).toHaveBeenCalledWith('tablet', key, expected);
  });

  it.each([
    ['webview.immersive', 'true', 'value'],
    ['webview.loadTimeoutSec', 0.5, 'value'],
    ['auth.password', 'replacement-secret', 'key'],
    ['keepScreenOn', false, 'key'],
    ['injectJsCode', 'alert(1)', 'key'],
  ])('rejects an unlisted or invalid setting input %#', async (key, value, field) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway });

    await expectInvalid(service.updateSetting('tablet', key, value), field);
    expect(gateway.writeSetting).not.toHaveBeenCalled();
  });

  it('logs mutation metadata without logging URLs, speech, overlay text, or setting values', async () => {
    const gateway = buildGateway();
    const logger = { info: vi.fn(), warn: vi.fn() };
    const service = new DeviceRemoteAdministrationService({ gateway, logger });

    await service.performAction('tablet', 'speak', { text: 'private words', locale: 'en-US' });
    await service.updateSetting('tablet', 'webview.homeLabel', 'https://private.example/path');
    const logs = JSON.stringify(logger.info.mock.calls);

    expect(logs).toContain('tablet');
    expect(logs).toContain('speak');
    expect(logs).toContain('webview.homeLabel');
    expect(logs).not.toContain('private words');
    expect(logs).not.toContain('private.example');
  });

  it('logs stable failure metadata and rethrows gateway errors', async () => {
    const error = Object.assign(new Error('private upstream detail'), { code: 'DAYSIDE_ANDROID_TIMEOUT' });
    const gateway = buildGateway({
      executeAction: vi.fn(async () => { throw error; }),
      writeSetting: vi.fn(async () => { throw error; }),
    });
    const logger = { info: vi.fn(), warn: vi.fn() };
    const service = new DeviceRemoteAdministrationService({ gateway, logger });

    await expect(service.performAction('tablet', 'screen-on')).rejects.toBe(error);
    await expect(service.updateSetting('tablet', 'webview.immersive', true)).rejects.toBe(error);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private upstream detail');
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe('DeviceRemoteAdministrationService: the kiosk-loss drill', () => {
  const logger = () => ({ info: vi.fn(), warn: vi.fn() });
  const idle = { gameOnScreen: false, childActive: false };

  it('takes no parameters', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle: vi.fn(async () => idle) });
    await expectInvalid(service.performAction('tablet', 'drill-kiosk-loss', { now: true }), 'now');
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it('runs on an idle device, after asking whether it is idle', async () => {
    const gateway = buildGateway();
    const checkDeviceIdle = vi.fn(async () => idle);
    const log = logger();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle, logger: log });
    const result = await service.performAction('tablet', 'drill-kiosk-loss', {});
    expect(checkDeviceIdle).toHaveBeenCalledWith('tablet');
    expect(gateway.executeAction).toHaveBeenCalledWith('tablet', 'drill-kiosk-loss', {});
    expect(result).toMatchObject({ ok: true, action: 'drill-kiosk-loss' });
    expect(log.info).toHaveBeenCalledWith('admin.deviceRemote.drill.idle', expect.objectContaining({ deviceId: 'tablet' }));
  });

  it.each([
    [{ gameOnScreen: true, childActive: false }, 'DRILL_REFUSED_GAME_ON_SCREEN'],
    [{ gameOnScreen: true, childActive: true }, 'DRILL_REFUSED_GAME_ON_SCREEN'],
    [{ gameOnScreen: false, childActive: true }, 'DRILL_REFUSED_CHILD_ACTIVE'],
  ])('refuses while someone could be using it: %j', async (state, code) => {
    const gateway = buildGateway();
    const log = logger();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle: vi.fn(async () => state), logger: log });
    await expect(service.performAction('tablet', 'drill-kiosk-loss', {})).rejects.toMatchObject({ name: 'ConflictError', code });
    expect(gateway.executeAction).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('admin.deviceRemote.drill.refused', expect.objectContaining({ deviceId: 'tablet', code }));
  });

  it('fails closed when it cannot tell whether anyone is there', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({
      gateway, checkDeviceIdle: vi.fn(async () => { throw new Error('log store down'); }), logger: logger(),
    });
    await expect(service.performAction('tablet', 'drill-kiosk-loss', {})).rejects.toMatchObject({ code: 'DRILL_IDLE_UNKNOWN' });
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it('fails closed with no idle check at all', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway, logger: logger() });
    await expect(service.performAction('tablet', 'drill-kiosk-loss', {})).rejects.toMatchObject({ code: 'DRILL_IDLE_UNKNOWN' });
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ gameOnScreen: false }],
    [{ childActive: false }],
    [{ gameOnScreen: 'no', childActive: false }],
    [{ gameOnScreen: false, childActive: 0 }],
  ])('fails closed on an idle state it cannot read: %j', async (state) => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle: vi.fn(async () => state), logger: logger() });
    await expect(service.performAction('tablet', 'drill-kiosk-loss', {})).rejects.toMatchObject({ code: 'DRILL_IDLE_UNKNOWN' });
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it('refuses a device that has no idle rule', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle: vi.fn(async () => null), logger: logger() });
    await expect(service.performAction('shield', 'drill-kiosk-loss', {})).rejects.toMatchObject({ code: 'DRILL_NO_IDLE_RULE' });
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });

  it('never asks the idle check for an ordinary action', async () => {
    const gateway = buildGateway();
    const checkDeviceIdle = vi.fn(async () => ({ gameOnScreen: true, childActive: true }));
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle });
    await service.performAction('tablet', 'refresh', {});
    expect(checkDeviceIdle).not.toHaveBeenCalled();
    expect(gateway.executeAction).toHaveBeenCalled();
  });
});

describe('DeviceRemoteAdministrationService: who asked', () => {
  it('logs the account on success and on failure, and null when nobody was signed in', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    const executeAction = vi.fn(async () => ({}));
    const service = new DeviceRemoteAdministrationService({ gateway: buildGateway({ executeAction }), logger: log });
    await service.performAction('tablet', 'kiosk-unlock', {}, 'test-parent');
    await service.performAction('tablet', 'kiosk-unlock');
    expect(log.info.mock.calls.map(([, data]) => data.actorId)).toEqual(['test-parent', null]);
    executeAction.mockRejectedValue(new Error('down'));
    await expect(service.performAction('tablet', 'kiosk-unlock', {}, 'test-parent')).rejects.toThrow('down');
    expect(log.warn).toHaveBeenCalledWith('admin.deviceRemote.action.failed', expect.objectContaining({ actorId: 'test-parent' }));
  });
});

describe('DeviceRemoteAdministrationService: the piano power drill', () => {
  const logger = () => ({ info: vi.fn(), warn: vi.fn() });
  const idle = { gameOnScreen: false, childActive: false };

  it('runs on the server, never on the device, after asking whether the device is idle', async () => {
    const gateway = buildGateway();
    const checkDeviceIdle = vi.fn(async () => idle);
    const drill = vi.fn(async () => ({ ok: true, drillId: '0a1b2c3d', offMs: 90_000 }));
    const log = logger();
    const service = new DeviceRemoteAdministrationService({
      gateway, checkDeviceIdle, hostActions: { 'drill-piano-power': drill }, logger: log,
    });
    const result = await service.performAction('tablet', 'drill-piano-power', {});
    expect(checkDeviceIdle).toHaveBeenCalledWith('tablet');
    expect(drill).toHaveBeenCalledWith('tablet');
    expect(gateway.executeAction).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, action: 'drill-piano-power', result: { drillId: '0a1b2c3d', offMs: 90_000 } });
    expect(log.info).toHaveBeenCalledWith('admin.deviceRemote.action.completed', expect.objectContaining({ action: 'drill-piano-power' }));
  });

  it('takes no parameters', async () => {
    const drill = vi.fn();
    const service = new DeviceRemoteAdministrationService({
      gateway: buildGateway(), checkDeviceIdle: vi.fn(async () => idle), hostActions: { 'drill-piano-power': drill },
    });
    await expectInvalid(service.performAction('tablet', 'drill-piano-power', { offMs: 1 }), 'offMs');
    expect(drill).not.toHaveBeenCalled();
  });

  it.each([
    [{ gameOnScreen: true, childActive: false }, 'DRILL_REFUSED_GAME_ON_SCREEN'],
    [{ gameOnScreen: false, childActive: true }, 'DRILL_REFUSED_CHILD_ACTIVE'],
  ])('is idle-only: %j', async (state, code) => {
    const drill = vi.fn();
    const service = new DeviceRemoteAdministrationService({
      gateway: buildGateway(), checkDeviceIdle: vi.fn(async () => state), hostActions: { 'drill-piano-power': drill }, logger: logger(),
    });
    await expect(service.performAction('tablet', 'drill-piano-power', {})).rejects.toMatchObject({ code });
    expect(drill).not.toHaveBeenCalled();
  });

  it('passes on the drill\'s own refusal as a conflict with its code and words', async () => {
    const log = logger();
    const service = new DeviceRemoteAdministrationService({
      gateway: buildGateway(),
      checkDeviceIdle: vi.fn(async () => idle),
      hostActions: { 'drill-piano-power': vi.fn(async () => ({ ok: false, code: 'DRILL_PIANO_OFF', message: 'The piano is off.' })) },
      logger: log,
    });
    await expect(service.performAction('tablet', 'drill-piano-power', {}))
      .rejects.toMatchObject({ name: 'ConflictError', code: 'DRILL_PIANO_OFF', message: 'The piano is off.' });
    expect(log.warn).toHaveBeenCalledWith('admin.deviceRemote.drill.refused', expect.objectContaining({ deviceId: 'tablet', code: 'DRILL_PIANO_OFF' }));
  });

  it('is refused where no server runs it, and never sent to the device', async () => {
    const gateway = buildGateway();
    const service = new DeviceRemoteAdministrationService({ gateway, checkDeviceIdle: vi.fn(async () => idle), logger: logger() });
    await expect(service.performAction('tablet', 'drill-piano-power', {})).rejects.toMatchObject({ code: 'DRILL_UNAVAILABLE' });
    expect(gateway.executeAction).not.toHaveBeenCalled();
  });
});
