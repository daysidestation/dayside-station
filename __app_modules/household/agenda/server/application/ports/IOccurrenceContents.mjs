/**
 * Port: what a date showed, to hold it: its items in order, each with the value
 * it played (`once` when that value was for the date only), and its people.
 * Null while it cannot be told yet (a content source still failing), so the
 * close waits. Interim: until OccurrenceResolver (Phase 7) the date's written
 * list answers it, once the legacy job has held that list.
 *
 * @typedef {Object} OccurrenceContents
 * @property {Array<{itemId: string, title?: string, label?: string, image?: string, value?: unknown, once?: boolean}>} items
 * @property {Array<{ref: string, display: {name: string, avatar: unknown}|null}>} participants
 *
 * @typedef {Object} IOccurrenceContents
 * @property {(input: {householdId: string, occurrenceId: import('../../domain/ids.mjs').OccurrenceId, extra?: boolean}) => Promise<OccurrenceContents|null>} read  `extra`: a bonus meeting (Phase 9)
 */

/** Whether `value` implements IOccurrenceContents. */
export function isOccurrenceContents(value) {
  return typeof value?.read === 'function';
}
