/**
 * Port: what the launch context knows about an occurrence's launches (S8).
 * `hasStarted` is true while a launch of one of its items has been admitted
 * and has not yet come back with a result; closing the date waits for it, up
 * to HOLD_DEFER_MAX_MS. Until Phase 9 the launch ledger answers it.
 *
 * @typedef {Object} ILaunchActivity
 * @property {(input: {householdId: string, occurrenceId: import('../../domain/ids.mjs').OccurrenceId}) => Promise<boolean>} hasStarted
 */

/** Whether `value` implements ILaunchActivity. */
export function isLaunchActivity(value) {
  return typeof value?.hasStarted === 'function';
}
