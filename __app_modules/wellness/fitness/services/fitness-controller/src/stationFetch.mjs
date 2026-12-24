import { readFileSync } from 'node:fs';

export const STATION_KEY_FILE = '/etc/dayside/garage-sensors.key';

/**
 * fetch for the station's own API, with this box's service key when it has one.
 *
 * The file holds the line `Authorization: Bearer <key>`. It is read on each call,
 * so a replaced key works without a restart. The key goes over HTTPS only and never
 * follows a redirect. Without a key file, a call is sent as it always was.
 * __docs/reference/iam/background-services.md
 */
export function createStationFetch({
  keyFile = process.env.GARAGE_SENSORS_KEY_FILE || STATION_KEY_FILE,
  fetchImpl = globalThis.fetch,
  read = readFileSync,
} = {}) {
  const key = () => {
    try { return /^Authorization: (Bearer \S+)\s*$/i.exec(read(keyFile, 'utf8'))?.[1] ?? null; } catch { return null; }
  };
  return (url, options = {}) => {
    const authorization = new URL(url).protocol === 'https:' ? key() : null;
    if (!authorization) return fetchImpl(url, options);
    return fetchImpl(url, { ...options, redirect: 'error', headers: { ...options.headers, Authorization: authorization } });
  };
}
