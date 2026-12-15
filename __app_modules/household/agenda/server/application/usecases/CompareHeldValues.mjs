/**
 * The dual-write check: what the closed occurrences say each item last played
 * (from held dates only), against the held values the planner reads today
 * (`legacy`, from the old held lists). A difference is logged as
 * `agenda.held.diff`, once per series until it changes, since planners read
 * often. Reads switch to the closed occurrences after one meeting night with none.
 * A read only: it never writes.
 */
import { heldValues } from '../../domain/services/rotation.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';

export class CompareHeldValues {
  constructor({ occurrences, logger = console }) {
    if (!isOccurrenceRepository(occurrences)) throw new Error('CompareHeldValues requires the occurrence repository');
    Object.assign(this, { occurrences, logger });
    // series -> the last difference logged for it
    this.logged = new Map();
  }

  /** `{householdId, seriesId, legacy: {itemId: value}}` → `{same, missing, extra, changed}`. */
  async execute({ householdId, seriesId, legacy }) {
    const closed = await this.occurrences.listClosed({ householdId, seriesId });
    const current = heldValues(closed);
    const old = Object.fromEntries(Object.entries(legacy ?? {}).filter(([, value]) => value !== undefined && value !== null));
    const missing = Object.keys(old).filter((key) => !(key in current)).sort();
    const extra = Object.keys(current).filter((key) => !(key in old)).sort();
    const changed = Object.keys(old)
      .filter((key) => key in current && JSON.stringify(current[key]) !== JSON.stringify(old[key]))
      .sort()
      .map((itemId) => ({ itemId, legacy: old[itemId], closed: current[itemId] }));
    const same = !missing.length && !extra.length && !changed.length;
    const signature = same ? null : JSON.stringify({ missing, extra, changed });
    const key = JSON.stringify([householdId, seriesId]);
    if (signature !== (this.logged.get(key) ?? null)) {
      if (same) {
        this.logger.info?.('agenda.held.same', { seriesId });
      } else {
        const heldDates = closed.filter((occurrence) => occurrence.status === 'held').map((occurrence) => occurrence.id.date).sort();
        this.logger.warn?.('agenda.held.diff', { seriesId, missing, extra, changed, heldDates });
      }
      this.logged.set(key, signature);
    }
    return { same, missing, extra, changed };
  }
}
