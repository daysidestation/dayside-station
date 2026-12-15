import { pianoToolResponse, inDaylightShell } from './pianoPageTools.js';
// bridgeWifiProbe — the piano kiosk's answer to "what did the tablet's Wi-Fi
// look like when the video stalled?".
//
// The tablet app samples WifiManager + TrafficStats (the piano page tool
// `wifi`). Registered as the Player's link probe, it turns every
// `playback.stalled` on this kiosk into a `playback.stalled.link` row carrying
// RSSI, link speed, band, BSSID and recent throughput. 2026-10-28 incident:
// ops:docs/_wip/bugs/2026-10-28-piano-lesson-video-stalls.md
import { registerPlaybackLinkProbe, LINK_PROBE_TIMEOUT_MS } from '../../../../../__capabilities/playback/browser/linkProbe.mjs';
const RECENT_KEEP = 6;

const pick = (s) => (s ? {
  rssi: s.rssi ?? null,
  linkSpeedMbps: s.linkSpeedMbps ?? null,
  rxLinkSpeedMbps: s.rxLinkSpeedMbps ?? null,
  freqMhz: s.freqMhz ?? null,
  band: s.band ?? null,
  bssid: s.bssid ?? null,
  rxKbps: s.rxKbps ?? null,
  degraded: s.degraded ?? null,
  degradedReason: s.degradedReason ?? null,
  ageMs: s.ageMs ?? null,
} : null);

/** Fetch the bridge's Wi-Fi view and compact it for a log row. Throws on failure. */
export async function fetchBridgeWifi({ timeoutMs = LINK_PROBE_TIMEOUT_MS - 200 } = {}) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('bridge-wifi-timeout')), timeoutMs);
  });
  try {
    const res = await Promise.race([pianoToolResponse('wifi', []), timeout]);
    if (!res.ok) throw new Error(`bridge-wifi-http-${res.status}`);
    const body = await res.json();
    const recent = Array.isArray(body?.recent) ? body.recent.slice(-RECENT_KEEP) : [];
    return {
      source: 'daylight-android',
      current: pick(body?.current),
      // Throughput trend just before the stall, oldest first.
      recentRxKbps: recent.map((s) => s?.rxKbps ?? null),
      recentRssi: recent.map((s) => s?.rssi ?? null),
      roams: body?.roams ?? null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Register the probe on the tablet (inside the Dayside Station app). Returns unregister. */
export function installBridgeWifiProbe() {
  if (!inDaylightShell()) return () => {};
  return registerPlaybackLinkProbe(() => fetchBridgeWifi());
}
