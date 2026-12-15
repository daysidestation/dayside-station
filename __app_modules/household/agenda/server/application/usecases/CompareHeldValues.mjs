/**
 * The dual-write check: what the closed occurrences say each item last played
 * (from held dates only), against the held values the planner reads today
 * (`legacy`, from the old held lists), and which dates each holds
 * (`legacyHeldDates`): a date held in one and not the other (a meeting lapsed in
 * the date files but held in the old history) shows even when every latest value
 * agrees. A date still closing (open, launched) is not counted yet. A difference
 * is logged as `agenda.held.diff`, once per series until it changes, since
 * planners read often. No difference is logged as `agenda.held.same`, at the
 * first comparison and then once per series and household day (a heartbeat,
 * as `agenda.occurrence.same`), so a quiet log tells a clean series from a
 * check that is not running. It runs whichever way held reads go (the
 * `held_reads` setting). A bonus meeting (an extra, Phase 9) is in the date
 * files only, so it is left out of both sides. A read only: it never writes.
 */
import { heldValues } from '../../domain/services/rotation.mjs';
import { localDateOf } from '../../domain/value-objects/LocalDate.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';

export class CompareHeldValues {
  /**
   * @param {object} [deps.clock]  now, for the daily heartbeat
   * @param {string} [deps.timezone]  the household's, for the heartbeat's day
   */
  constructor({ occurrences, logger = console, clock = () => new Date(), timezone = 'UTC' }) {
    if (!isOccurrenceRepository(occurrences)) throw new Error('CompareHeldValues requires the occurrence repository');
    Object.assign(this, { occurrences, logger, clock, timezone });
    // series -> the last difference logged for it (null: same)
    this.logged = new Map();
    // series -> the household day `same` was last logged
    this.sameOn = new Map();
  }

  /**
   * `{householdId, seriesId, legacy: {itemId: value}, legacyHeldDates?: string[]}` →
   * `{same, missing, extra, changed, heldOnlyInLegacy, heldOnlyInClosed}`.
   */
  async execute({ householdId, seriesId, legacy, legacyHeldDates = null }) {
    const closed = (await this.occurrences.listClosed({ householdId, seriesId })).filter((occurrence) => occurrence.origin !== 'extra');
    const heldDates = closed.filter((occurrence) => occurrence.status === 'held').map((occurrence) => occurrence.id.date).sort();
    let heldOnlyInLegacy = [];
    let heldOnlyInClosed = [];
    if (Array.isArray(legacyHeldDates)) {
      const open = await this.occurrences.listOpen({ householdId, seriesId });
      const closing = new Set(open.filter((occurrence) => occurrence.launchedAt && occurrence.origin !== 'extra').map((occurrence) => occurrence.id.date));
      const inClosed = new Set(heldDates);
      const inLegacy = new Set(legacyHeldDates);
      heldOnlyInLegacy = [...inLegacy].filter((date) => !inClosed.has(date) && !closing.has(date)).sort();
      heldOnlyInClosed = heldDates.filter((date) => !inLegacy.has(date));
    }
    const current = heldValues(closed);
    const old = Object.fromEntries(Object.entries(legacy ?? {}).filter(([, value]) => value !== undefined && value !== null));
    const missing = Object.keys(old).filter((key) => !(key in current)).sort();
    const extra = Object.keys(current).filter((key) => !(key in old)).sort();
    const changed = Object.keys(old)
      .filter((key) => key in current && JSON.stringify(current[key]) !== JSON.stringify(old[key]))
      .sort()
      .map((itemId) => ({ itemId, legacy: old[itemId], closed: current[itemId] }));
    const same = !missing.length && !extra.length && !changed.length && !heldOnlyInLegacy.length && !heldOnlyInClosed.length;
    const signature = same ? null : JSON.stringify({ missing, extra, changed, heldOnlyInLegacy, heldOnlyInClosed });
    const key = JSON.stringify([householdId, seriesId]);
    if (same) {
      const day = localDateOf(this.clock(), this.timezone).toString();
      if (!(this.logged.has(key) && this.logged.get(key) === null && this.sameOn.get(key) === day)) {
        this.logged.set(key, null);
        this.sameOn.set(key, day);
        this.logger.info?.('agenda.held.same', { seriesId, day });
      }
    } else if (this.logged.get(key) !== signature) {
      this.logged.set(key, signature);
      this.logger.warn?.('agenda.held.diff', { seriesId, missing, extra, changed, heldOnlyInLegacy, heldOnlyInClosed, heldDates });
    }
    return { same, missing, extra, changed, heldOnlyInLegacy, heldOnlyInClosed };
  }
}
