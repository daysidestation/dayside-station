/**
 * The state machines a page lets the station's operator read and move, for `dscli device state`.
 *
 * `read()` answers what the machine holds now, as plain data. `actions` are the moves it takes, each with one value.
 * Only the station's operator channel runs code in a page, so nobody at the screen can reach these.
 */
export const OPERATOR_MACHINES = '__daysideMachines';

/** Adds machines by name. Answers a function that takes them away again. */
export function exposeMachines(machines) {
  if (typeof window === 'undefined') return () => {};
  const all = window[OPERATOR_MACHINES] ??= {};
  Object.assign(all, machines);
  return () => { for (const [name, machine] of Object.entries(machines)) if (all[name] === machine) delete all[name]; };
}
