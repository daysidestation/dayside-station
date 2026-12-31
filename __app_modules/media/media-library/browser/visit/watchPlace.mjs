/**
 * The place in a video watched together: `{ playing, position, at }`, moved by whoever leads. `at` is the moment on the
 * leader's own clock, so the other end has to know how far the two clocks are apart.
 */
const DAY_S = 86_400;
/** Stop this short of the end. A player that ends puts its video away. */
export const END_S = 0.75;
/** Further from the other end than this, a copy jumps. */
export const APART_S = 0.75;
/** A copy that opens slowly is sent ahead by what the last jump lost, up to this much. */
const MOST_LAG_S = 15;

/** Nobody has started it. */
export const beginning = Object.freeze({ playing: false, position: 0, at: 0 });

export function readWatchPlace(raw) {
  const { playing, position, at } = raw ?? {};
  return typeof playing === 'boolean' && Number.isFinite(position) && position >= 0 && position <= DAY_S && Number.isSafeInteger(at) && at >= 0
    ? { playing, position, at } : null;
}

/** So many places tell how the clocks differ. Older ones are forgotten, because a device may correct its clock. */
const HEARD = 8;
/**
 * What this end has heard of the leader's clock, with a place that has just arrived. Each is as old as its journey, so
 * the youngest one tells the most.
 */
export const hearClock = (heard, { at }, now) => [...heard, now - at].slice(-HEARD);
/** How far this clock is ahead of the leader's, or null before anything arrived. */
export const clockGap = heard => (heard.length ? Math.min(...heard) : null);

/** The place found on opening the page may be old. It can only show that this clock is behind. */
export const guessGap = ({ at }, now) => (at ? Math.min(0, now - at) : 0);

/** Where the video is now, by the last word of whoever leads. */
export function whereNow({ playing, position, at }, { now, gap = 0, duration }) {
  const there = playing ? position + Math.max(0, now - gap - at) / 1000 : position;
  return Number.isFinite(duration) && duration > 0 ? Math.min(there, Math.max(0, duration - END_S)) : there;
}

/** This copy moved ahead further than time did, and nobody here asked for it: a content filter skipped a scene. */
export const skippedAhead = (before, here, now) => here - before.here > Math.max(0, now - before.at) / 1000 + APART_S;

/** What a jump lost while the copy filled again, for the next one. */
export const nextLag = (lag, behind) => Math.max(0, Math.min(MOST_LAG_S, lag + behind));
