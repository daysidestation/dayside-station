/**
 * What this screen knows about its latest workout, kept across a page reload.
 *
 *   { sessionId, at }   under way: `at` is when it was last seen running
 *   { endedAt }         ended by itself: straps still worn must wait out the cooldown
 *
 * A reload is not the end of a workout. Without this the straps still being
 * worn started a second one seconds later (2026-12-29: 25 minutes, a long press
 * on the footer, and a new workout beside the first).
 */
const KEY = 'fitness.live-workout.v1';
const TOUCH_MS = 5_000;
/** A page that comes back within this carries on the workout it was showing. */
export const RELOAD_RESUME_MS = 5 * 60_000;

let lastTouch = 0;

function write(value) {
  try {
    if (value) globalThis.localStorage?.setItem(KEY, JSON.stringify(value));
    else globalThis.localStorage?.removeItem(KEY);
  } catch { /* best effort: without storage a reload behaves as before */ }
}

function read() {
  try { return JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); }
  catch { return null; }
}

/** The workout is running. Cheap to call often: it writes every few seconds at most. */
export function markWorkoutLive(sessionId, now = Date.now()) {
  if (!sessionId || (now - lastTouch >= 0 && now - lastTouch < TOUCH_MS)) return;
  lastTouch = now;
  write({ sessionId, at: now });
}

/** The workout ended. `cooldown` false: somebody ended it, so a new one may start at once. */
export function markWorkoutEnded({ cooldown, now = Date.now() }) {
  lastTouch = 0;
  write(cooldown ? { endedAt: now } : null);
}

/** The id of the workout a reload cut short, or null. */
export function interruptedWorkout(now = Date.now()) {
  const kept = read();
  const age = now - Number(kept?.at);
  return typeof kept?.sessionId === 'string' && age >= 0 && age < RELOAD_RESUME_MS ? kept.sessionId : null;
}

/** When the last workout ended by itself, or 0. */
export function lastWorkoutEndedAt(now = Date.now()) {
  const at = Number(read()?.endedAt);
  return Number.isFinite(at) && at <= now ? at : 0;
}
