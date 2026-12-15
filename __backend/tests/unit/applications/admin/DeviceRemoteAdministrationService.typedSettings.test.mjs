import { describe, expect, it, vi } from 'vitest';
import { DeviceRemoteAdministrationService } from '#apps/admin/DeviceRemoteAdministrationService.mjs';

const typed = () => [
  { key: 'webview.startUrl', type: 'string', value: 'https://dayside.test/piano', default: '', overridden: true },
  { key: 'webview.loadTimeoutSec', type: 'number', value: 20, default: 20, overridden: false },
  { key: 'debug.execEnabled', type: 'boolean', value: false, default: false, overridden: false },
  { key: 'update.channel', type: 'enum', value: 'stable' },
  { key: 'webview.bridgeOrigins', type: 'string', value: 'https://dayside.test' },
  { key: 'control.port', type: 'integer', value: 8780 },
  { key: 'lockdown.allowedApps', type: 'string', value: 'org.example.player' },
  { key: 'lockdown.required', type: 'BOOLEAN'.toLowerCase(), value: true },
  { key: 'webview.zoom', type: 'integer', value: 100 },
  { key: 'screen.brightness', type: 'integer', value: 120 },
  { key: 'pairing.token', type: 'string', value: 'do-not-show' },
];

function build(overrides = {}) {
  const gateway = {
    readStatus: vi.fn(async () => ({
      provider: 'dayside-android',
      device: { id: 'tablet' },
      summary: {},
      details: {},
    })),
    readTypedSettings: vi.fn(async () => typed()),
    writeSetting: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
  const logger = { info: vi.fn(), warn: vi.fn() };
  return { service: new DeviceRemoteAdministrationService({ gateway, logger }), gateway, logger };
}

describe('DeviceRemoteAdministrationService on a device that describes its own settings', () => {
  it('passes the provider through in the status and lists the actions the console offers', async () => {
    const { service } = build();

    const status = await service.getStatus('tablet');

    expect(status.provider).toBe('dayside-android');
    expect(status.capabilities.actions).toContain('screen-on');
    expect(status.capabilities.actions).not.toContain('screensaver-start');
    expect(status.capabilities.actions).not.toContain('screensaver-stop');
  });

  it('lists every setting the device lists and makes the typed ones editable', async () => {
    const { service, gateway } = build();

    const { settings } = await service.getSettings('tablet');

    expect(gateway.readTypedSettings).toHaveBeenCalledWith('tablet');
    expect(settings).toEqual([
      // Listed, never editable: these widen what the device will do or who may drive it.
      { key: 'control.port', type: 'number', value: 8780, editable: false, sensitive: false },
      { key: 'debug.execEnabled', type: 'boolean', value: false, editable: false, sensitive: false },
      { key: 'lockdown.allowedApps', type: 'string', value: 'org.example.player', editable: false, sensitive: false },
      { key: 'lockdown.required', type: 'boolean', value: true, editable: false, sensitive: false },
      { key: 'pairing.token', type: 'string', value: null, editable: false, sensitive: true },
      // An integer is shown and edited as a number; the whole-number check is on write.
      { key: 'screen.brightness', type: 'number', value: 120, editable: true, sensitive: false },
      { key: 'update.channel', type: 'string', value: 'stable', editable: false, sensitive: false },
      { key: 'webview.bridgeOrigins', type: 'string', value: 'https://dayside.test', editable: false, sensitive: false },
      { key: 'webview.loadTimeoutSec', type: 'number', value: 20, editable: true, sensitive: false },
      { key: 'webview.startUrl', type: 'string', value: 'https://dayside.test/piano', editable: false, sensitive: false },
      { key: 'webview.zoom', type: 'number', value: 100, editable: true, sensitive: false },
    ]);
  });

  it.each([
    ['webview.loadTimeoutSec', 30, 30, 'number'],
    ['webview.loadTimeoutSec', '45', 45, 'number'],
    ['webview.zoom', '125', 125, 'number'],
    ['screen.brightness', 255, 255, 'number'],
    ['screen.brightness', '100000', 100000, 'number'],
    ['screen.brightness', -5, -5, 'number'],
    ['webview.loadTimeoutSec', 2.5, 2.5, 'number'],
  ])('writes %s = %j with its type kept', async (key, value, written, type) => {
    const { service, gateway } = build();

    const result = await service.updateSetting('tablet', key, value);

    expect(gateway.writeSetting).toHaveBeenCalledWith('tablet', key, written);
    expect(result.setting).toEqual({ key, type, value: written, editable: true, sensitive: false });
  });

  it.each([
    ['a key the device does not list', 'webview.notThere', true],
    ['a credential-like key', 'pairing.token', 'x'],
    ['a setting whose type it cannot edit', 'update.channel', 'beta'],
    ['a debug setting', 'debug.execEnabled', true],
    ['another debug setting', 'debug.anythingElse', true],
    ['the bridge origins', 'webview.bridgeOrigins', 'https://evil.test'],
    ['the start URL', 'webview.startUrl', 'https://evil.test/'],
    ['a control setting', 'control.port', 9999],
    ['a lockdown setting', 'lockdown.allowedApps', 'com.android.settings'],
    ['lockdown.required', 'lockdown.required', false],
    ['a non-number for a number', 'webview.loadTimeoutSec', 'soon'],
    ['a fraction for an integer', 'screen.brightness', 12.5],
    ['a non-number for an integer', 'screen.brightness', 'bright'],
    ['an empty value for an integer', 'screen.brightness', ''],
    ['a string for a whole number', 'webview.zoom', 'big'],
  ])('refuses %s without writing', async (_label, key, value) => {
    const { service, gateway } = build();
    await expect(service.updateSetting('tablet', key, value)).rejects.toMatchObject({ code: 'INVALID_REMOTE_DEVICE_INPUT' });
    expect(gateway.writeSetting).not.toHaveBeenCalled();
  });

  it('refuses debug.execEnabled as not editable, and never reaches the gateway', async () => {
    const { service, gateway } = build();
    const error = await service.updateSetting('tablet', 'debug.execEnabled', true).catch(e => e);

    expect(error.code).toBe('INVALID_REMOTE_DEVICE_INPUT');
    expect(error.message).toBe('Setting is not editable from the Admin console: debug.execEnabled');
    expect(gateway.writeSetting).not.toHaveBeenCalled();
  });

  it('surfaces a gateway failure while reading the settings', async () => {
    const gatewayError = Object.assign(new Error('Kiosk app is unreachable'), { name: 'DeviceRemoteGatewayError', code: 'DAYSIDE_ANDROID_UNREACHABLE' });
    const { service } = build({ readTypedSettings: vi.fn(async () => { throw gatewayError; }) });
    await expect(service.updateSetting('tablet', 'webview.zoom', 110)).rejects.toBe(gatewayError);
  });

  it('refuses the key when the settings cannot be read for any other reason', async () => {
    const { service, gateway } = build({ readTypedSettings: vi.fn(async () => { throw new Error('devices file unreadable'); }) });
    await expect(service.updateSetting('tablet', 'webview.zoom', 110))
      .rejects.toMatchObject({ code: 'INVALID_REMOTE_DEVICE_INPUT' });
    expect(gateway.writeSetting).not.toHaveBeenCalled();
  });

  it('refuses a key the device does not describe, such as an old Fully setting name', async () => {
    const { service, gateway } = build();
    await expect(service.updateSetting('tablet', 'keepScreenOn', true))
      .rejects.toMatchObject({ code: 'INVALID_REMOTE_DEVICE_INPUT' });
    expect(gateway.writeSetting).not.toHaveBeenCalled();
  });
});
