/**
 * Two screens in one room: a TV that is switched on and off, and a monitor beside it. One of them is in charge.
 */

/** How long the TV must stay off before the charge changes, or on when a piano take has to move to it. */
export const SETTLE_MS = 4000;

/**
 * `power` is what the house says ('on', 'off' or anything else for not known). `connected` is what the machine that
 * feeds the TV says, null when it has not said lately.
 * @returns {'on'|'off'|'no-picture'|'unknown'}
 */
export function displayState({ power, connected }) {
  if (power === 'off') return 'off';
  if (power !== 'on' || typeof connected !== 'boolean') return 'unknown';
  return connected ? 'on' : 'no-picture';
}

/**
 * Who is in charge, 'tv' or 'monitor'; null while that was never known. `held`: something on the monitor that cannot
 * move, so the TV waits for it. A TV that is off cannot hold anything: nobody can see it. `open`: a piano take
 * is going on at the monitor, which a flicker must not break off. Otherwise a TV that comes on is in charge at once:
 * what is on it is being looked at.
 */
export function leadOf({ state, since, now, was, held, open = false }) {
  const wants = state === 'on' ? 'tv' : state === 'off' || state === 'no-picture' ? 'monitor' : was;
  if (wants === was || was === null) return wants;
  const settled = now - since >= SETTLE_MS;
  if (wants === 'tv') return held || (open && !settled) ? was : wants;
  return settled ? wants : was;
}
