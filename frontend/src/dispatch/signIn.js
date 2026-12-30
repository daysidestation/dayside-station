// Whose this client is. It is paired with the station as a device of its own, and the station's device list says whose
// device that is. Without a pairing it is whoever is signed in to the station in this browser.
// __docs/reference/core/prepared-builds.md
import { stationOrigin } from '../lib/stationAddress.js';
import { openStationSession, readStation } from '../modules/Station/stationSession.js';

const KEY = 'signIn';
const PATIENCE_MS = 10_000;

/** `memory` is storage that ends with the browser. The key itself stays in IndexedDB and cannot be read out. */
export function createSignIn(memory) {
  let current = null, asking = null;

  /** Trades the pairing for a sign-in of its owner: `{ id, token, user }`. Null without a pairing, or with no owner. */
  async function trade() {
    const station = await readStation();
    if (!station?.credentialId) return null;
    const session = await openStationSession({ browser: false }).catch(error => {
      if (error.status === 401 || error.status === 403) return null;   // Unpaired at home.
      throw error;
    });
    if (!session) return null;
    const response = await fetch(stationOrigin() + '/api/v1/auth/device-session', {
      // Without cookies: a person signed in to this browser must not decide whose client this is.
      method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(PATIENCE_MS), body: JSON.stringify({ token: true }),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.credential}`, 'X-Dayside-Device': `fleet:${station.id}` },
    });
    if (response.status === 401 || response.status === 403) return { id: station.id, token: null, user: null };
    if (!response.ok) throw Object.assign(new Error('The station did not answer the sign-in'), { status: response.status });
    const { token, user } = await response.json();
    return { id: station.id, token, user };
  }

  return {
    token: () => current?.token ?? null,
    current: () => current,
    /** What was kept from before, at once. */
    async recall() { return (current ??= (await memory.get(KEY))[KEY] ?? null); },
    /** Signs in unless that is done. `again` when the station no longer takes the sign-in it gave. */
    async open({ again = false } = {}) {
      if (!again && (await this.recall())?.token) return current;
      asking ??= trade().then(async made => { current = made; await memory.set({ [KEY]: made }); return made; })
        .finally(() => { asking = null; });
      return asking;
    },
  };
}
