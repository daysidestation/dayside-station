// @vitest-environment dayside-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchBridgeWifi, installBridgeWifiProbe } from './bridgeWifiProbe.js';
import { probePlaybackLink } from '../../../../../__capabilities/playback/browser/player/lib/linkProbe.js';

const okBody = {
  ok: true,
  current: { rssi: -79, linkSpeedMbps: 6, freqMhz: 2437, band: '2.4GHz', bssid: 'aa:bb', rxKbps: 310, degraded: true, degradedReason: 'rssi,linkSpeed', ageMs: 0, ssid: 'x' },
  recent: Array.from({ length: 10 }, (_, i) => ({ rssi: -70 - i, rxKbps: 1000 - i * 50 })),
  roams: 2,
};
const installWifi = (body) => { const wifi = vi.fn(() => body); window.dayside = { deviceId: 'piano', piano: { wifi } }; return wifi; };

let off = () => {};
afterEach(() => { off(); off = () => {}; delete window.dayside; });

describe('fetchBridgeWifi', () => {
  it('asks the app for a sample and compacts it (no SSID, last 6 throughput samples)', async () => {
    const wifi = installWifi(okBody);
    const r = await fetchBridgeWifi();
    expect(wifi).toHaveBeenCalledTimes(1);
    expect(r.current).toEqual(expect.objectContaining({ rssi: -79, linkSpeedMbps: 6, band: '2.4GHz', bssid: 'aa:bb', rxKbps: 310, degraded: true }));
    expect(r.current).not.toHaveProperty('ssid');
    expect(r.recentRxKbps).toHaveLength(6);
    expect(r.recentRxKbps.at(-1)).toBe(550);
    expect(r.roams).toBe(2);
  });

  it('throws on a refused sample (the probe turns it into { error })', async () => {
    installWifi({ ok: false });
    await expect(fetchBridgeWifi()).rejects.toThrow(/409/);
  });
});

describe('installBridgeWifiProbe', () => {
  it('registers as the Player link probe inside the app', async () => {
    installWifi(okBody);
    off = installBridgeWifiProbe();
    const r = await probePlaybackLink();
    expect(r.source).toBe('dayside-android');
  });

  it('does nothing off the tablet', async () => {
    off = installBridgeWifiProbe();
    await expect(probePlaybackLink()).resolves.toBeNull();
  });
});
