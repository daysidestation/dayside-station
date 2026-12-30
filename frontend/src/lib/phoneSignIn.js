// A page in the phone app whose session ended. The phone is its owner's
// (__docs/reference/devices/ownership.md): the app signs it in by itself, at most once a minute, and
// the page shares the app's cookies. So a 401 asks home a few times whether that has happened. One effort
// serves every refused read of the page. Nothing here draws; PhoneServiceAuth does.
import { clearToken, getToken, getUser, notifySessionChange, setSessionUser } from './auth.js';
import { inPhoneApp } from './daysideKiosk.js';
import { getDeviceId } from './deviceIdentity.js';
import getLogger from './logging/Logger.js';
import { stationOrigin } from './stationAddress.js';

/** The waits before each question: 95 seconds in all, so one renewal of the app falls inside. */
export const PHONE_ASKS_MS = [0, 2_000, 5_000, 8_000, 15_000, 20_000, 20_000, 25_000];
const ASK_TIMEOUT_MS = 5_000;
/** The session was good all along: what was refused is not about it, and is not asked about again for a while. */
const NOT_THE_SESSION_MS = 60_000;

const RESTING = Object.freeze({ failed: false, asking: false, nobodys: false, over: false });
let state = RESTING;
let pages = 0;
let effort = null;
/** When the session was last known to be good. */
let goodAt = -Infinity;
/** Whether the page was told once already that the session is good. Told each time, a read that is always refused would go round for ever. */
let told = false;
/** Whose page this is, also after the session ended or somebody else's took its place. */
let person = null;
/** Whether the phone has an owner. Asked once; undefined until home has said. */
let owned;
let looking = null;
/** A typed sign-in that home refused by name: over, whatever it says of itself. */
let ended = null;
let healing = null;
const listeners = new Set();

function set(next) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * `failed`: the phone could not be signed in. `asking`: it is being tried. `nobodys`: it failed because the phone
 * has no owner. `over`: somebody else is signed in now, so the page starts again.
 */
export const phoneSignInState = () => state;
export function watchPhoneSignIn(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Only a page that says when it failed is helped (PhoneServiceAuth). */
export function phonePage() {
  pages += 1;
  person = getUser()?.sub ?? person;
  return () => {
    pages -= 1;
    // A page that is over stays closed until it is loaded again.
    if (!pages && !state.over) reset();
  };
}

function reset() {
  end(false);
  goodAt = -Infinity;
  told = false;
  person = null;
  owned = undefined;
  ended = null;
  healing = null;
  set(RESTING);
}
/** Test seam: the page is loaded again. */
export const _resetPhoneSignInForTests = reset;

function end(result) {
  const mine = effort;
  effort = null;
  mine?.end(result);
}

function typedToken() {
  try { return getToken(); } catch { return null; }
}

/**
 * Who this page believes it is: whoever typed a sign-in here, else the person it was opened for. Sent with each request,
 * so that home refuses a change once somebody else is signed in (`statedPerson`). Null outside the phone app.
 */
export function phonePerson() {
  if (!inPhoneApp()) return null;
  if (state.over) return person;
  const token = typedToken();
  const typed = token ? payload(token).sub : null;
  if (typed) return typed;
  if (!pages) return getUser()?.sub ?? null;
  person ??= getUser()?.sub ?? null;
  return person;
}

function payload(token) {
  try { return JSON.parse(atob(token.split('.')[1])); } catch { return {}; }
}
const expired = (token) => payload(token).exp * 1000 <= Date.now();

/** What home says of the page: by its cookie alone, or by the sign-in somebody typed. Null when it did not answer. */
async function context(token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ASK_TIMEOUT_MS);
  const whose = !token && owned === undefined ? `?device=${encodeURIComponent(window.dayside?.deviceId ?? '')}` : '';
  try {
    const response = await fetch(`${stationOrigin()}/api/v1/auth/context${whose}`, {
      headers: { 'X-Dayside-Device': getDeviceId(), ...(token && { Authorization: `Bearer ${token}` }) }, signal: ctrl.signal,
    });
    if (!response.ok) return null;
    const answer = await response.json();
    // A home that does not know the question is not asked it again either.
    if (whose) owned = answer?.deviceOwned ?? null;
    return answer;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a typed sign-in is over, by what home says of it. One from before sessions is told only by a refusal of its own. */
const isOver = (token, theirs) => !theirs.user && (expired(token) || ended === token || Boolean(payload(token).sid));

/**
 * One look: `{ user }` when the phone is signed in, `{ works: true }` when the typed sign-in still is, `{ unanswered: true }`
 * when home did not say, else `{}`.
 */
async function look() {
  const own = await context();
  if (!own) return { unanswered: true };
  const { user } = own;
  const token = getToken();
  if (!token || expired(token) || payload(token).sub === user?.sub) return user ? { user } : {};
  // Somebody typed another sign-in. It is theirs until home says that it ended.
  const theirs = await context(token);
  if (!theirs) return { unanswered: true };
  if (theirs.user) return { works: true };
  return user && isOver(token, theirs) ? { user } : {};
}
const lookNow = () => (looking ??= look().finally(() => { looking = null; }));

/** Another person's page must not go on as this one's: what is typed in it would be sent in the wrong name. */
function startOver() {
  person = phonePerson();
  getLogger().info('phone.sign-in.other-person', {});
  set({ ...RESTING, over: true });
  end(false);
  setSessionUser(null);
  if (getToken()) clearToken();
}

/** Home refused a change because somebody else is signed in by now. */
export function phoneIsSomebodyElses() {
  startOver();
  // A page inside PhoneServiceAuth is loaded again by it, once it is closed.
  if (!pages) window.location.reload();
}

/**
 * Home refused a request made with the typed sign-in `token`, or did not know it. Once it is over it is dropped, on
 * every page: kept, it would hide the cookie's person and have each change refused. Resolves to 'same' when the cookie
 * is the same person's, so the page goes on; 'over' when it is not, and the page starts over; null when nothing was
 * dropped. `said`: home refused it by name. `theirs`: what home's context said to it, when that was the request.
 */
export async function typedSignInRefused(token, { said = false, theirs = null } = {}) {
  if (said && token) ended = token;
  // A page inside PhoneServiceAuth waits for the app first, and says so (`run`).
  if (!token || pages || state.over || token !== typedToken()) return null;
  healing ??= heal(token, theirs).finally(() => { healing = null; });
  return healing;
}

async function heal(token, said) {
  const theirs = said ?? (expired(token) || ended === token ? {} : await context(token));
  if (!theirs || !isOver(token, theirs)) return null;
  const own = await context();
  if (!own || state.over || token !== typedToken()) return null;
  if (own.user?.sub !== payload(token).sub) { phoneIsSomebodyElses(); return 'over'; }
  setSessionUser(own.user);
  clearToken();
  return 'same';
}

/** Takes what a look found. False when it found nobody. */
function settle({ user, works }, { atOnce = false } = {}) {
  if (state.over) return true;
  if (!user && !works) return false;
  goodAt = Date.now();
  if (works) { set(RESTING); end(false); return true; }
  const token = getToken();
  const before = token ? payload(token).sub ?? null : person ?? getUser()?.sub ?? null;
  if ((token || before) && before !== user.sub) { startOver(); return true; }
  const tell = !atOnce || !told;
  told = atOnce;
  person = user.sub;
  set(RESTING);
  setSessionUser(user);
  end(true);
  if (token) clearToken();
  else if (tell) notifySessionChange();
  return true;
}

/** Somebody signed in by hand. As another person, the page starts over. */
export function phoneIsSignedIn() {
  const now = getUser()?.sub ?? null;
  if (person && now && person !== now) {
    set({ ...RESTING, over: true });
    end(false);
    return;
  }
  person = now ?? person;
  set(RESTING);
  end(true);
}

async function run(mine) {
  for (const [turn, wait] of PHONE_ASKS_MS.entries()) {
    if (wait) await new Promise((done) => { setTimeout(done, wait); });
    if (effort !== mine) return;
    const found = await lookNow();
    if (effort !== mine) return;
    // The first question already had it: renewed a moment ago, or never gone.
    if (settle(found, { atOnce: turn === 0 && !getToken() && !mine.asked })) {
      getLogger().info('phone.sign-in.back', { turn });
      return;
    }
    // Nobody will sign in a phone without an owner.
    if (owned === false) break;
  }
  getLogger().warn('phone.sign-in.failed', { nobodys: owned === false });
  set({ ...RESTING, failed: true, nobodys: owned === false });
  end(false);
}

/**
 * Something was refused for want of a session. Resolves to true once the phone is signed in, false when it could
 * not be. Null where nobody waits for that: no phone page, or it failed already and nobody `asked` again.
 */
export function signPhoneIn({ asked = false } = {}) {
  if (!pages || state.over) return null;
  if (effort) { effort.asked ||= asked; return effort.done; }
  if (!asked && (state.failed || phoneSessionIsGood())) return null;
  person ??= getUser()?.sub ?? null;
  const mine = { asked };
  mine.done = new Promise((resolve) => { mine.end = resolve; });
  effort = mine;
  set({ ...state, asking: true });
  void run(mine);
  return mine.done;
}

/** The session is good, so what is refused is refused for another reason. */
export const phoneSessionIsGood = () => pages > 0 && Date.now() - goodAt < NOT_THE_SESSION_MS;

/** What a page of the phone app says where a browser would ask for a sign-in. The notice beside the page has the rest. */
export const phoneRefusedWords = () => (phoneSessionIsGood() ? 'This phone’s owner isn’t allowed to do that.'
  : 'This phone isn’t signed in yet. Try again.');

/** Whether a call failed because the phone is not signed in, also when the caller stopped waiting for it. */
export const phoneNotSignedIn = (error) => inPhoneApp()
  && (error?.status === 401 || (error?.name === 'AbortError' && (state.asking || state.failed)));

/** Whether a request made at `askedAt` was sent before the phone was signed in again. */
export const askedBeforeSignIn = (askedAt) => phoneSessionIsGood() && askedAt < goodAt;

/**
 * Before a change goes out while the phone is not known to be signed in: looks once who it is now. The person may
 * be signed in again, or somebody else may have taken over, whose name it must not be sent in. False when home did
 * not answer: nobody knows whose the change would be, so it is not sent.
 */
export async function beforePhoneChange() {
  if (!pages || !(state.asking || state.failed)) return true;
  const found = await lookNow();
  settle(found);
  return !found.unanswered;
}

/** After a change was refused: looks once, unless the session is known to be good, so that the page says the right reason. */
export async function afterRefusedChange() {
  if (!pages || state.over || phoneSessionIsGood()) return;
  const found = await lookNow();
  if (!phoneSessionIsGood()) settle(found);
}
