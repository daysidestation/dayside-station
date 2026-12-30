// Which station this page talks to. A page the station serves talks to the address it came from, and nothing here is
// set. A client with pages of its own (Dayside Dispatch) names its station in its start-up code, before the first
// request. It is never read from the page's address, a message or storage, so nothing a page is given can move it.
let chosen = null;
let asked = false;

/** `origin`: the station, over HTTPS. `token()`: this client's own sign-in, or null for the browser's. Once, and first. */
export function talkTo({ origin, token = () => null }) {
  if (asked || chosen) throw new Error('The station is already in use');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('A station is an HTTPS address');
  chosen = Object.freeze({ origin, token });
}

export function stationOrigin() {
  asked = true;
  return chosen?.origin ?? (globalThis.window?.location?.origin || '');
}

/** The socket's address at the same station. */
export function stationSocket() {
  asked = true;
  const { protocol, host } = chosen ? new URL(chosen.origin) : window.location;
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws`;
}

/** `{ token }` for a client that keeps its own sign-in; null for a page of the station. */
export const ownSignIn = () => (chosen ? { token: chosen.token() } : null);
