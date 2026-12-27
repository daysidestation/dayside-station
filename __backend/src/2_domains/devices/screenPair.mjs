/**
 * Two screens in one room: a TV that is switched on and off, and a monitor beside it. One of them is in charge.
 */

/** How long the TV must stay on or off before the charge changes. */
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
 * move, so the TV waits for it. A TV that is off cannot hold anything: nobody can see it.
 */
export function leadOf({ state, since, now, was, held }) {
  const wants = state === 'on' ? 'tv' : state === 'off' || state === 'no-picture' ? 'monitor' : was;
  if (wants === was || was === null) return wants;
  if (now - since < SETTLE_MS || (held && wants === 'tv')) return was;
  return wants;
}
