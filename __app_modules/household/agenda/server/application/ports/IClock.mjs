/**
 * Port: the time now (H8). The agenda's use cases read it once per call and
 * pass the instant into the domain, which never reads a clock.
 *
 * @typedef {() => Date} IClock
 */

/** Whether `value` implements IClock. */
export function isClock(value) {
  return typeof value === 'function';
}
