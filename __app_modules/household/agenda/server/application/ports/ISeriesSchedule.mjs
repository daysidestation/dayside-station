/**
 * Port: a series' schedule, for closing its dates. Interim, until the Series
 * aggregate (Phase 8) holds the recurrence and the occurrences hold their own
 * skips and moves: `facts` maps a meeting date (YYYY-MM-DD) to what the planner
 * changed for it (`skipped`, `movedTo`). Null for a series with no schedule
 * (missing, still on weekly plans).
 *
 * @typedef {Object} SeriesSchedule
 * @property {boolean} active
 * @property {import('../../domain/value-objects/Recurrence.mjs').Recurrence} recurrence
 * @property {Map<string, {skipped?: boolean, movedTo?: string|null}>} facts
 * @property {string|null} [heldThrough]  the last date the old held history holds (YYYY-MM-DD), while it is kept
 *
 * @typedef {Object} ISeriesSchedule
 * @property {(input: {householdId: string, seriesId: string}) => Promise<SeriesSchedule|null>} read
 */

/** Whether `value` implements ISeriesSchedule. */
export function isSeriesSchedule(value) {
  return typeof value?.read === 'function';
}
