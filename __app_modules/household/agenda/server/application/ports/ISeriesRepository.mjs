/**
 * Port: where a series aggregate is kept. A save names the version it read;
 * a stale one is refused with code `stale_version` and nothing is written (C4).
 * A malformed stored series fails the read loudly, naming where it is.
 *
 * @typedef {Object} ISeriesRepository
 * @property {(input: {householdId: string, seriesId: string}) => Promise<import('../../domain/entities/Series.mjs').Series>} get
 * @property {(input: {householdId: string, series: import('../../domain/entities/Series.mjs').Series, expectedVersion: number}) => Promise<number>} save
 *   Saves and returns the new version.
 */

/** Whether `value` implements ISeriesRepository. */
export function isSeriesRepository(value) {
  return ['get', 'save'].every((name) => typeof value?.[name] === 'function');
}
