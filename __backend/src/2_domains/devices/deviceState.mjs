/**
 * Two separate answers about a device: is its software the newest for it, and can it be heard. Neither is ever
 * inferred from the other.
 */

/**
 * 'none'       nothing of ours is installed
 * 'unknown'    ours, but it has not said which build it runs
 * 'unlisted'   it said, and no build is listed for its target, so nothing can be compared
 * 'current'    the newest listed build for its own target
 * 'behind'     a newer build is listed for its own target
 *
 * The comparison is only ever with the device's own target. Station's latest commit says nothing about a device.
 */
export function softwareState({ ours, build = null, newest = null }) {
  if (!ours) return 'none';
  if (!build?.id) return 'unknown';
  if (!newest?.id) return 'unlisted';
  if (build.id === newest.id) return 'current';
  // A device installed from a build newer than the list is not behind; the list is.
  const ran = Date.parse(build.builtAt), listed = Date.parse(newest.builtAt);
  if (Number.isFinite(ran) && Number.isFinite(listed) && ran >= listed) return 'unlisted';
  return 'behind';
}

/** Use is kept by the quarter hour, for a day. */
export const USE_SLOT_MS = 15 * 60_000;
const USE_SLOTS = 96;

/** The quarter hours a device was in use, as slot numbers: the last day's, with this one added when it is in use now. */
export function recentUse(slots, now, inUse) {
  const current = Math.floor(now / USE_SLOT_MS);
  const kept = (Array.isArray(slots) ? slots : []).filter(slot => Number.isInteger(slot) && slot > current - USE_SLOTS && slot <= current);
  return inUse && !kept.includes(current) ? [...kept, current] : kept;
}

/**
 * 'connected'  heard from within its window, or its link is open now
 * 'asleep'     between wakes, or not heard lately, which is normal for it
 * 'not-heard'  past the time it should have reported
 * 'unknown'    never heard from, or nothing here can tell
 *
 * `state` is a reader's answer: online, quiet, offline or unknown. `asleep` says an online device is resting between
 * wakes now; `sleeps` that a long silence is normal for it.
 */
export function connectionState({ state, asleep = false, sleeps = false, lastSeenAt = null }) {
  if (state === 'online') return asleep ? 'asleep' : 'connected';
  if (state === 'quiet') return sleeps ? 'asleep' : 'not-heard';
  if (state === 'offline') return 'not-heard';
  return lastSeenAt ? 'not-heard' : 'unknown';
}
