/**
 * Port: where occurrences are kept, one per OccurrenceId. A date with nothing
 * stored reads as `Occurrence.planned(id)` at version 0 (M4). A save names the
 * version it read; a stale one is refused with code `stale_version` and nothing
 * is written (C4). A malformed stored occurrence fails the read loudly, naming
 * where it is, and is never treated as missing or rewritten (Review Focus 5).
 * A held occurrence is never removed.
 *
 * @typedef {Object} IOccurrenceRepository
 * @property {(input: {householdId: string, occurrenceId: import('../../domain/ids.mjs').OccurrenceId}) => Promise<import('../../domain/entities/Occurrence.mjs').Occurrence>} get
 * @property {(input: {householdId: string, occurrence: import('../../domain/entities/Occurrence.mjs').Occurrence, expectedVersion: number}) => Promise<number>} save
 *   Saves and returns the new version.
 * @property {(input: {householdId: string, seriesId: string, invalid?: object[]}) => Promise<import('../../domain/entities/Occurrence.mjs').Occurrence[]>} listOpen  With `invalid`, an unreadable date is skipped and named there; without it, reads are strict.
 *   The stored occurrences not yet closed (S9: small and future-only).
 * @property {(input: {householdId: string, seriesId: string, heldOn?: {from?: string, through?: string}, invalid?: object[]}) => Promise<import('../../domain/entities/Occurrence.mjs').Occurrence[]>} listClosed
 *   Closed occurrences whose closing local date is in the range (S9), whatever date their id names.
 * @property {(input: {householdId: string, seriesId: string, before?: string}) => Promise<import('../../domain/entities/Occurrence.mjs').Occurrence|null>} latestHeld
 *   The held occurrence that met last, before a local date when given (H9).
 */

/** Whether `value` implements IOccurrenceRepository. */
export function isOccurrenceRepository(value) {
  return ['get', 'save', 'listOpen', 'listClosed', 'latestHeld'].every((name) => typeof value?.[name] === 'function');
}
