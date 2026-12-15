// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  daysideApi: vi.fn(),
  getDeviceId: vi.fn(() => 'admin-browser'),
}));

vi.mock('../../../lib/api.mjs', async importOriginal => ({ ...await importOriginal(), DaysideAPI: mocks.daysideApi }));
vi.mock('../../../lib/deviceIdentity.js', () => ({ getDeviceId: mocks.getDeviceId }));

import deviceConsoleApi from './deviceConsoleApi.js';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.daysideApi.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('deviceConsoleApi', () => {
  it('uses the registered device route for JSON reads and semantic mutations', async () => {
    const { signal } = new AbortController();
    await deviceConsoleApi.status('kitchen/tablet', { signal });
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/kitchen%2Ftablet/console/status',
      {}, 'GET', { signal },
    );

    await deviceConsoleApi.settings('tablet', { signal });
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/settings',
      {}, 'GET', { signal },
    );

    await deviceConsoleApi.action('tablet', 'load/url', { url: 'https://example.test/' });
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/actions/load%2Furl',
      { url: 'https://example.test/' },
      'POST',
    );

    await deviceConsoleApi.updateSetting('tablet', 'setting/name', false);
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/settings/setting%2Fname',
      { value: false },
      'PUT',
    );
  });

  it('reads, starts and ends a session on the console routes', async () => {
    const { signal } = new AbortController();
    await deviceConsoleApi.session('tablet', { signal });
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/session', {}, 'GET', { signal },
    );
    const start = { for: 'kid-a', experience: { kind: 'game', ref: 'game-one', title: 'Game One' }, durationMs: 900_000 };
    await deviceConsoleApi.startSession('tablet', start);
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/session', start, 'POST',
    );
    await deviceConsoleApi.endSession('tablet');
    expect(mocks.daysideApi).toHaveBeenLastCalledWith(
      '/api/v1/admin/household/devices/tablet/console/session/end', {}, 'POST',
    );
    await deviceConsoleApi.playback('tablet', { signal });
    expect(mocks.daysideApi).toHaveBeenLastCalledWith('/api/v1/device/tablet/session', {}, 'GET', { signal });
  });

  it('carries the unsupported code of a device without the session player', async () => {
    mocks.daysideApi.mockRejectedValueOnce(Object.assign(
      new Error('HTTP 501 - {"ok":false,"error":"This device cannot perform that action.","code":"DAYSIDE_ANDROID_UNSUPPORTED"}'),
      { status: 501 },
    ));
    await expect(deviceConsoleApi.session('tablet')).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_UNSUPPORTED', status: 501 });
  });

  it('returns the household members, or none', async () => {
    mocks.daysideApi.mockResolvedValueOnce({ members: [{ username: 'kid-a', type: 'family_member' }] });
    await expect(deviceConsoleApi.householdMembers()).resolves.toEqual([{ username: 'kid-a', type: 'family_member' }]);
    mocks.daysideApi.mockResolvedValueOnce({});
    await expect(deviceConsoleApi.householdMembers()).resolves.toEqual([]);
  });

  it('extracts the safe structured backend error from DaysideAPI failures', async () => {
    const upstream = Object.assign(
      new Error('Request failed - {"ok":false,"error":"Device is offline","code":"DEVICE_UNREACHABLE"}'),
      { status: 502 },
    );
    mocks.daysideApi.mockRejectedValueOnce(upstream);

    await expect(deviceConsoleApi.status('tablet')).rejects.toMatchObject({
      message: 'Device is offline',
      status: 502,
      code: 'DEVICE_UNREACHABLE',
    });
  });

  it('preserves ordinary DaysideAPI errors when no structured body is present', async () => {
    const upstream = Object.assign(new Error('Network unavailable'), { status: 0 });
    mocks.daysideApi.mockRejectedValueOnce(upstream);
    await expect(deviceConsoleApi.status('tablet')).rejects.toBe(upstream);
  });

  it('fetches screenshot blobs with bearer/device headers, abort signal, and capture timestamp', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    const response = {
      ok: true,
      status: 200,
      blob: vi.fn(async () => blob),
      headers: { get: vi.fn(name => (name === 'X-Captured-At' ? '2026-08-31T12:00:00.000Z' : null)) },
    };
    const fetch = vi.fn(async () => response);
    vi.stubGlobal('fetch', fetch);
    localStorage.setItem('ds_token', 'admin-token');
    const controller = new AbortController();

    await expect(deviceConsoleApi.screenshot('tablet', { signal: controller.signal }))
      .resolves.toEqual({ blob, capturedAt: '2026-08-31T12:00:00.000Z' });
    expect(fetch).toHaveBeenCalledWith(
      `${window.location.origin}/api/v1/admin/household/devices/tablet/console/screenshot`,
      {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer admin-token',
          'X-Dayside-Device': 'admin-browser',
        },
      },
    );
  });

  it('omits an empty bearer token and falls back to a local capture timestamp', async () => {
    const response = {
      ok: true,
      status: 200,
      blob: vi.fn(async () => new Blob(['png'])),
      headers: { get: vi.fn(() => null) },
    };
    const fetch = vi.fn(async () => response);
    vi.stubGlobal('fetch', fetch);

    const result = await deviceConsoleApi.screenshot('tablet');
    expect(result.capturedAt).toEqual(expect.any(String));
    expect(fetch.mock.calls[0][1].headers).toMatchObject({ 'X-Dayside-Device': 'admin-browser' });
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('surfaces safe JSON screenshot errors and handles non-JSON failures', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 504,
        json: vi.fn(async () => ({ error: 'Screenshot timed out' })),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: vi.fn(async () => { throw new Error('not json'); }),
      }));

    await expect(deviceConsoleApi.screenshot('tablet')).rejects.toMatchObject({
      message: 'Screenshot timed out',
      status: 504,
    });
    await expect(deviceConsoleApi.screenshot('tablet')).rejects.toMatchObject({
      message: 'Screenshot failed (502)',
      status: 502,
    });
  });
});
