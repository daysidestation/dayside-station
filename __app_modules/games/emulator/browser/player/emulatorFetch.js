/**
 * emulatorFetch — fetch for the player's own requests (saves, checkpoints,
 * effects), carrying who is asking.
 *
 * The server decides whose saves a request may touch and whether it may run a
 * household effect from the request's identity (EmulatorAccessPolicy): a
 * signed-in person (Bearer token or the session cookie) or a declared fleet
 * screen (`X-Dayside-Device: fleet:<id>`). The save and effect clients use a
 * bare fetch, so this adds the same headers DaysideAPI sends, with the host's
 * fleet id in place of the page's own device id when the host names one.
 */

import { buildHeaders, fromAnotherPerson } from "../../../../../frontend/src/lib/api.mjs";
import { signPhoneIn } from "../../../../../frontend/src/lib/phoneSignIn.js";
import { getToken } from "../../../../../frontend/src/lib/auth.js";

function token() {
  try { return getToken(); } catch { return null; }
}

/** Header overrides for DaysideAPI calls made for this host. */
export function requestDeviceHeaders(requestDevice) {
  return requestDevice ? { 'X-Dayside-Device': requestDevice } : undefined;
}

/**
 * @param {object} [opts]
 * @param {string|null} [opts.requestDevice]  e.g. `fleet:garage-tv`; null keeps the page's id
 * @param {Function} [opts.fetchImpl]
 * @returns {(url: string, init?: object) => Promise<Response>}
 */
export function createEmulatorFetch({ requestDevice = null, fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  return async (url, init = {}) => {
    const base = buildHeaders(token(), false);
    if (requestDevice) base['X-Dayside-Device'] = requestDevice;
    const response = await fetchImpl(url, { ...init, headers: { ...base, ...(init.headers || {}) } });
    // Refused because somebody else is signed in on this phone by now: the page starts over.
    await fromAnotherPerson(response);
    // The save itself stays in its journal and goes out with the next one (checkpointSession.js).
    if (response?.status === 401) void signPhoneIn();
    return response;
  };
}

export default createEmulatorFetch;
