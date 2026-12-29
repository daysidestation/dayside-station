import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDeviceReport, parseVitals } from './deviceReport.mjs';

const manifest = JSON.parse(readFileSync(new URL('./fixtures/hardware-manifest.v1.json', import.meta.url), 'utf8'));

const full = {
  protocol: 'device-report.v1', deviceId: 'den-tv', bootedAt: '2026-01-01T01:00:00Z', nextReportWithin: 60,
  build: { form: 'linux', target: 'den-tv', id: '0123456789abcdef', version: '2026.1.1', commit: 'c2b276458a', builtAt: '2026-01-01T00:00:00Z' },
  page: { build: 'abc123' }, vitals: { cpuPercent: 9, temperatureC: 54, throttled: false, link: 'ethernet', stationMs: 2 },
  health: [{ id: 'sensor-bridge', state: 'ok' }], attached: [{ id: 'ball', state: 'absent' }],
  endpoints: [{ id: 'main', screen: true, player: true }], commands: ['reload', 'restart'],
};

describe('device report', () => {
  it('keeps a full report as it was sent', () => {
    const { ok, report } = parseDeviceReport(full);
    expect(ok).toBe(true);
    expect(report).toEqual({ ...full, bootedAt: '2026-01-01T01:00:00.000Z',
      build: { ...full.build, builtAt: '2026-01-01T00:00:00.000Z' } });
  });

  it('takes a small board that sends only its build', () => {
    expect(parseDeviceReport({ protocol: 'device-report.v1', deviceId: 'mat', build: { id: '1.2' } }))
      .toEqual({ ok: true, report: { protocol: 'device-report.v1', deviceId: 'mat', build: { id: '1.2' }, vitals: {} } });
  });

  it('carries the hardware manifest, and drops one it cannot read without refusing the report', () => {
    expect(parseDeviceReport({ ...full, manifest }).report.manifest).toMatchObject({ schema: 'hardware-manifest.v1', readAt: manifest.readAt });
    expect(parseDeviceReport(full).report).not.toHaveProperty('manifest');
    for (const bad of [null, 'usb', { schema: 'hardware-manifest.v9', interfaces: {} }]) {
      const { ok, report } = parseDeviceReport({ ...full, manifest: bad });
      expect([ok, report.build.id, 'manifest' in report]).toEqual([true, full.build.id, false]);
    }
  });

  it('refuses another protocol, a bad id and a missing build', () => {
    expect(parseDeviceReport({ ...full, protocol: 'v2' }).error).toBe('unknown_protocol');
    expect(parseDeviceReport({ ...full, deviceId: '../x' }).error).toBe('device_id');
    expect(parseDeviceReport({ ...full, build: {} }).error).toBe('build');
    expect(parseDeviceReport(null).ok).toBe(false);
  });

  it('leaves out a reading it cannot trust instead of showing zero', () => {
    expect(parseVitals({ batteryPercent: 240, temperatureC: NaN, cpuPercent: '9', signalDbm: -60 })).toEqual({ signalDbm: -60 });
  });

  it('drops states it does not know, and people or addresses sent by mistake', () => {
    const { report } = parseDeviceReport({ ...full, ip: '192.0.2.1', user: 'someone', health: [{ id: 'a', state: 'fine' }] });
    expect(report.health).toEqual([]);
    expect(report).not.toHaveProperty('ip');
    expect(report).not.toHaveProperty('user');
  });
});
