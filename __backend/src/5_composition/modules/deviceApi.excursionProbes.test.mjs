import { describe, it, expect, vi } from 'vitest';
import { createExcursionProbes } from './deviceApi.mjs';
import { DaysideAndroidForegroundProbe } from '#adapters/devices/DaysideAndroidForegroundProbe.mjs';

const TOKEN = 'tok-super-secret';
const devices = {
  'adb-only': { content_control: { provider: 'websocket', fallback: { provider: 'adb', host: 'panel.test', port: 5555 } } },
  tablet: { content_control: { provider: 'dayside-android', host: 'kiosk.test', port: 8780, auth_ref: 'dayside-android' } },
  'tablet-no-host': { content_control: { provider: 'dayside-android', auth_ref: 'dayside-android' } },
  pc: { content_control: { provider: 'websocket' } },
};

function build({ httpClient } = {}) {
  const http = httpClient === undefined
    ? { get: vi.fn(async () => ({ status: 200, data: { ok: true, foreground: 'x.y', kioskInForeground: true } })), post: vi.fn(), delete: vi.fn() }
    : httpClient;
  const configService = {
    getDeviceConfig: vi.fn(id => devices[id]),
    getHouseholdAuth: vi.fn(() => ({ tablet: { token: TOKEN } })),
  };
  const probeFor = createExcursionProbes({
    configService, httpClient: http, kioskPackage: 'dayside-android', logger: { debug() {}, info() {}, warn() {} },
  });
  return { probeFor, configService, http };
}

describe('excursion probes by provider', () => {
  it.each(['adb-only', 'pc', 'missing', 'tablet-no-host'])('gives %s no probe', (id) => {
    expect(build().probeFor(id)).toBeNull();
  });

  it('gives a dayside-android device a probe that asks the app, with the per-device token', async () => {
    const { probeFor, http } = build();
    const probe = probeFor('tablet');

    expect(probe).toBeInstanceOf(DaysideAndroidForegroundProbe);
    await expect(probe.foreground()).resolves.toEqual({ package: 'dayside-android', activity: '' });
    const [url, config] = http.get.mock.calls[0];
    expect(url).toBe('http://kiosk.test:8780/lockdown');
    expect(config.headers['X-Dayside-Token']).toBe(TOKEN);
  });

  it('ignores an inline token and warns with the device id only', async () => {
    const warn = vi.fn();
    const http = { get: vi.fn(async () => ({ status: 200, data: { ok: true, kioskInForeground: true } })), post: vi.fn(), delete: vi.fn() };
    const probeFor = createExcursionProbes({
      configService: {
        getDeviceConfig: () => ({ content_control: { provider: 'dayside-android', host: 'kiosk.test', auth_ref: 'dayside-android', token: 'inline-token' } }),
        getHouseholdAuth: () => ({ tablet: { token: TOKEN } }),
      },
      httpClient: http, logger: { warn, debug() {} },
    });

    await probeFor('tablet').foreground();

    expect(http.get.mock.calls[0][1].headers['X-Dayside-Token']).toBe(TOKEN);
    expect(warn).toHaveBeenCalledWith('device.excursion.inline_token_ignored', { deviceId: 'tablet' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('inline-token');
  });

  it('gives a dayside-android device no probe when there is no http client', () => {
    expect(build({ httpClient: null }).probeFor('tablet')).toBeNull();
  });

  it('builds each probe once', () => {
    const { probeFor, configService } = build();
    expect(probeFor('tablet')).toBe(probeFor('tablet'));
    expect(configService.getDeviceConfig).toHaveBeenCalledTimes(1);
  });
});
