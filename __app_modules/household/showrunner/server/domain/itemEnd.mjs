/** How long a screen must say an item is over before anything is done about it. */
export const END_HOLD_MS = 3000;

/** Content ids are the same words, or the same words without the source in front. */
export function sameContent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const bare = (id) => id.slice(id.indexOf(':') + 1);
  return (a.includes(':') !== b.includes(':')) && bare(a) === bare(b);
}

/**
 * One look at the screen an item was put on. An item has ended when this process
 * saw it playing, and the screen has since said ended, stopped, ready, or idle with
 * nothing else on it, for END_HOLD_MS. A screen that is away, paused, loading,
 * buffering or stalled has ended nothing. `other`: something else has been playing there for as long.
 *
 * @param {{ content: string, seen?: boolean, since?: number|null }} watch
 * @param {{ online: boolean, state: string|null, content: string|null }} screen
 * @returns {{ watch: object, outcome: 'ended'|'other'|null }}
 */
export function observeItem(watch, screen, now) {
  const going = { ...watch, since: null, sign: null };
  if (!screen?.online) return { watch: going, outcome: null };
  const same = sameContent(screen.content, watch.content);
  if (screen.state === 'playing' && same) return { watch: { ...going, seen: true }, outcome: null };
  if (!watch.seen) return { watch: going, outcome: null };
  let sign = null;
  if (['ended', 'stopped', 'ready'].includes(screen.state) || (screen.state === 'idle' && (!screen.content || same))) sign = 'ended';
  else if (screen.state === 'playing' && screen.content) sign = 'other';
  if (!sign) return { watch: going, outcome: null };
  const since = watch.sign === sign && watch.since != null ? watch.since : now;
  return { watch: { ...watch, since, sign }, outcome: now - since >= END_HOLD_MS ? sign : null };
}
