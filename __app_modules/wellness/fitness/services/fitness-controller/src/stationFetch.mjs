import { readFileSync } from 'node:fs';

export const STATION_KEY_FILE = '/etc/dayside/garage-sensors.key';

/**
 * The header with this box's service key, for the station's own address, or null.
 *
 * The file holds the line `Authorization: Bearer <key>`. It is read on each call,
 * so a replaced key works without a restart. The key goes over HTTPS or WSS only.
 * Without a key file, a call is sent as it always was.
 * __docs/reference/iam/background-services.md
 */
export function stationAuthorization(url, {
  keyFile = process.env.GARAGE_SENSORS_KEY_FILE || STATION_KEY_FILE,
  read = readFileSync,
} = {}) {
  if (!['https:', 'wss:'].includes(new URL(url).protocol)) return null;
  try { return /^Authorization: (Bearer \S+)\s*$/i.exec(read(keyFile, 'utf8'))?.[1] ?? null; } catch { return null; }
}

/** fetch for the station's own API, with the key when there is one. It never follows a redirect. */
export function createStationFetch({ keyFile, read, fetchImpl = globalThis.fetch } = {}) {
  return (url, options = {}) => {
    const authorization = stationAuthorization(url, { keyFile, read });
    if (!authorization) return fetchImpl(url, options);
    return fetchImpl(url, { ...options, redirect: 'error', headers: { ...options.headers, Authorization: authorization } });
  };
}

/** The live connection, opened with the same key. `ws` follows no redirect unless told to. */
export function openStationSocket(WebSocket, url, options) {
  const authorization = stationAuthorization(url, options);
  return authorization ? new WebSocket(url, { headers: { Authorization: authorization } }) : new WebSocket(url);
}
