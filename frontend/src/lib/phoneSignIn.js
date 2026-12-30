// A page in the phone app whose session ended. The phone is its owner's
// (__docs/reference/devices/ownership.md): the app signs it in by itself, at most once a minute, and
// the page shares the app's cookies. So a 401 asks home a few times whether that has happened. One effort
// serves every refused read of the page. Nothing here draws; PhoneServiceAuth does.
import { clearToken, getToken, notifySessionChange, setSessionUser } from './auth.js';
import { getDeviceId } from './deviceIdentity.js';
import getLogger from './logging/Logger.js';
import { stationOrigin } from './stationAddress.js';

/** The waits before each question: 95 seconds in all, so one renewal of the app falls inside. */
export const PHONE_ASKS_MS = [0, 2_000, 5_000, 8_000, 15_000, 20_000, 20_000, 25_000];
const ASK_TIMEOUT_MS = 5_000;
/** The session was good all along: what was refused is not about it, and is not asked about again for a while. */
const NOT_THE_SESSION_MS = 60_000;

const RESTING = Object.freeze({ failed: false, asking: false });
let state = RESTING;
let pages = 0;
let effort = null;
let goodAt = -Infinity;
/** Whether the page was told once already that the session is good. Told each time, a read that is always refused would go round for ever. */
let told = false;
const listeners = new Set();

function set(next) {
  state = next;
  for (const listener of listeners) listener();
}

/** `failed`: the phone could not be signed in. `asking`: it is being tried. */
export const phoneSignInState = () => state;
export function watchPhoneSignIn(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Only a page that says when it failed is helped (PhoneServiceAuth). */
export function phonePage() {
  pages += 1;
  return () => { pages -= 1; if (!pages) { effort = null; goodAt = -Infinity; told = false; set(RESTING); } };
}

/** Somebody signed in by hand. */
export const phoneIsSignedIn = () => set(RESTING);

function expired(token) {
  try { return JSON.parse(atob(token.split('.')[1])).exp * 1000 <= Date.now(); } catch { return false; }
}

/** Who the cookie alone says this is. A token in the page would answer for itself. */
async function whoIsHere() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ASK_TIMEOUT_MS);
  try {
    const response = await fetch(`${stationOrigin()}/api/v1/auth/context`, { headers: { 'X-Dayside-Device': getDeviceId() }, signal: ctrl.signal });
    return response.ok ? (await response.json())?.user ?? null : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function run(mine) {
  for (const [turn, wait] of PHONE_ASKS_MS.entries()) {
    if (wait) await new Promise((done) => { setTimeout(done, wait); });
    if (effort !== mine) return false;
    const user = await whoIsHere();
    if (effort !== mine) return false;
    const token = getToken();
    // A sign-in somebody typed is not the app's to replace, unless its time is over.
    if (!user || (token && !expired(token))) continue;
    getLogger().info('phone.sign-in.back', { turn });
    // The first question already had it: renewed a moment ago, or never gone.
    const atOnce = turn === 0 && !token && !mine.asked;
    const tell = !atOnce || !told;
    told = atOnce;
    if (atOnce) goodAt = Date.now();
    effort = null;
    set(RESTING);
    setSessionUser(user);
    if (token) clearToken();
    else if (tell) notifySessionChange();
    return true;
  }
  getLogger().warn('phone.sign-in.failed', {});
  effort = null;
  set({ failed: true, asking: false });
  return false;
}

/**
 * Something was refused for want of a session. Resolves to true once the phone is signed in, false when it could
 * not be. Null where nobody waits for that: no phone page, or it failed already and nobody `asked` again.
 */
export function signPhoneIn({ asked = false } = {}) {
  if (!pages) return null;
  if (effort) { effort.asked ||= asked; return effort.done; }
  if (!asked && (state.failed || Date.now() - goodAt < NOT_THE_SESSION_MS)) return null;
  const mine = { asked };
  effort = mine;
  set({ failed: state.failed, asking: true });
  mine.done = run(mine);
  return mine.done;
}
