/**
 * Port: what the launch context knows about an occurrence's launches (S8).
 * `isBeingLaunched` is true while a launch of one of its items is being begun
 * (reserved, not yet started, failed or expired); closing the date waits for it,
 * up to HOLD_DEFER_MAX_MS. A game already running does not hold the close. The
 * launch context's Launch aggregate answers it (Phase 9).
 *
 * @typedef {Object} ILaunchActivity
 * @property {(input: {householdId: string, occurrenceId: import('../../domain/ids.mjs').OccurrenceId}) => Promise<boolean>} isBeingLaunched
 */

/** Whether `value` implements ILaunchActivity. */
export function isLaunchActivity(value) {
  return typeof value?.isBeingLaunched === 'function';
}
