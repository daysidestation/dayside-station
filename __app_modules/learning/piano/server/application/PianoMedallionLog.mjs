/**
 * Dates every sheet music medallion, so the economy can count a week's medallions
 * (`medallions-bronze`, `medallions-silver`, `medallions-gold`; see PianoAchievementProvider).
 * Nothing else can: certification is re-derived on every read, and a medallion
 * earned before this log shipped has no entry.
 *
 * A medallion is a unit's certificate as the child sees it. The projection stores a
 * passage's first certificate as `silver` and draws it Bronze; a join's
 * `silver` is drawn Silver; `gold` is Gold on either.
 *
 * One entry per score, unit, bars and metal, for ever. The coach service calls
 * `note()` only for the medallions one saved take earned.
 *
 * MEDALLIONS FROM BEFORE THE LOG are written once per child by `seed()`, with
 * `at: null` (see medallionsBeforeLog.mjs). They block a second medallion for the same
 * music and count in no week.
 *
 * WHEN A PLAN IS EDITED a passage can come back under a new id with no
 * certificate. Its medallions are drawn again as it is replayed, but music already
 * logged under a unit the plan no longer has earns no second entry.
 *
 * A failed append must never cost a child the take they just saved, so `note()`
 * throws only when asked (`strict`). The coach service asks, and keeps what was
 * not noted for the child's next event. Until then `hold()` makes the log read as
 * unreadable for the contests, as it does while the older medallions cannot be read.
 */
export const MEDALLION_METALS = Object.freeze(['bronze', 'silver', 'gold']);

/** The medallions this one saved take earned: units certified after it and not before. */
export function medallionsEarned(before, after) {
  const was = new Map(before.segments.map((segment) => [segment.id, segment.certification ?? {}]));
  return after.segments.flatMap((segment) => {
    const prior = was.get(segment.id) ?? {};
    const out = [];
    if (segment.certification?.silver && !prior.silver) out.push({ unitId: segment.id, metal: segment.kind === 'join' ? 'silver' : 'bronze' });
    if (segment.certification?.gold && !prior.gold) out.push({ unitId: segment.id, metal: 'gold' });
    return out;
  });
}

/** Bronze and Silver prove the same thing, the bars played on your own; Gold proves them in time. */
const proofOf = (metal) => (metal === 'gold' ? 'gold' : 'own');

/**
 * Whether the log already holds this medallion: the same unit, bars and metal, or the
 * same bars under a unit the plan no longer has (split, merged or renamed; an id
 * dealt again to other bars is another unit). A unit
 * still in the plan never blocks another, so a join and its halves each pay.
 */
export function alreadyEarned({ unit, metal }, entries, units) {
  if (entries.some((entry) => entry.unitId === unit.id && entry.metal === metal && entry.start === unit.start && entry.end === unit.end)) return true;
  const retired = entries.filter((entry) => proofOf(entry.metal) === proofOf(metal)
    && !units.some((now) => now.id === entry.unitId && now.start === entry.start && now.end === entry.end));
  if (retired.some((entry) => entry.start <= unit.start && entry.end >= unit.end)) return true;
  // A join is new work even when each half was earned: only one longer unit can have covered it.
  if (unit.join) return false;
  for (let bar = unit.start; bar <= unit.end; bar += 1) {
    if (!retired.some((entry) => entry.start <= bar && entry.end >= bar)) return false;
  }
  return true;
}

export class PianoMedallionLog {
  #store; #logger; #clock; #onEvidenceChanged;
  #held = new Map(); // userId -> why medallions are missing from the log
  #lookForOwed = null;
  #unseeded = new Set(); // players whose older medallions could not be written down

  /** `onEvidenceChanged(source)` is told after medallions land (the economy's Rewards Board). */
  constructor({ store, logger = null, clock = () => new Date(), onEvidenceChanged = null }) {
    if (!store) throw new Error('PianoMedallionLog requires a store');
    this.#store = store;
    this.#logger = logger;
    this.#clock = clock;
    this.#onEvidenceChanged = onEvidenceChanged;
  }

  /**
   * @param {object} args
   * @param {Array<{unitId: string, metal: string}>} args.medallions  what the take earned (`medallionsEarned`)
   * @param {Array<{id, kind?, inMeasure, outMeasure}>} args.segments  every unit of the plan it was played under
   * @param {boolean} [args.strict]  throw when the medallions could not be written
   * @returns {object[]} the appended entries
   */
  note({ userId, scoreId, medallions = [], segments = [], fingerprint = null, at = null, strict = false } = {}) {
    const base = { userId, scoreId };
    try {
      if (!userId || userId === 'guest' || !scoreId || !medallions.length) return [];
      const judged = this.#judge({ userId, scoreId, medallions, segments });
      for (const { unit, metal, held } of judged) if (held) this.#logger?.info?.('piano.medallion-log.already-noted', { ...base, unitId: unit.id, metal });
      const added = judged.filter(({ held }) => !held)
        .map(({ unit, metal }) => ({ at: at ?? this.#clock().toISOString(), scoreId, unitId: unit.id, metal, start: unit.start, end: unit.end, fingerprint }));
      if (!added.length) return [];
      if (this.#store.append(String(userId), added) === false) throw new Error('write returned false');
      this.#logger?.info?.('piano.medallion-log.appended', { ...base, medallions: added.map(({ unitId, metal }) => ({ unitId, metal })) });
      try { this.#onEvidenceChanged?.('piano.medallion-log'); } catch { /* never fails the note */ }
      return added;
    } catch (error) {
      this.#logger?.warn?.('piano.medallion-log.append-failed', { ...base, medallions, error: error?.message ?? String(error) });
      if (strict) throw error;
      return [];
    }
  }

  /** Each known medallion of a take with its unit, and whether the log has it already. Throws as `list` does. */
  #judge({ userId, scoreId, medallions, segments }) {
    const units = segments.map((segment) => ({ id: segment.id, join: segment.kind === 'join', start: segment.inMeasure, end: segment.outMeasure }));
    const past = this.#store.list(String(userId)).filter((entry) => entry?.scoreId === scoreId);
    return medallions.flatMap(({ unitId, metal }) => {
      const unit = units.find((item) => item.id === unitId);
      return unit && MEDALLION_METALS.includes(metal) ? [{ unit, metal, held: alreadyEarned({ unit, metal }, past, units) }] : [];
    });
  }

  /** Whether `note` would still write a medallion of this take. Throws as `list` does. */
  owes({ userId, scoreId, medallions = [], segments = [] }) {
    return medallions.length > 0 && this.#judge({ userId, scoreId, medallions, segments }).some(({ held }) => !held);
  }

  /** `look(userId)` runs before each `readForWeek`: it finds what a save from before a restart still owes. */
  beforeRead(look) {
    this.#lookForOwed = look;
  }

  /** The piece levels held before the log, kept with it until the piece log can take them. */
  levelsBefore(userId) {
    return this.#store.levelsBefore(String(userId));
  }

  /** Medallions this player has earned are not in the log: `readForWeek` throws until `release`, so no contest is decided without them. */
  hold(userId, reason) {
    this.#held.set(String(userId), reason);
  }

  release(userId) {
    this.#held.delete(String(userId));
  }

  /** Whether this player's medallions from before the log are written down. Throws as `list` does. */
  isSeeded(userId) {
    return this.#store.isSeeded(String(userId));
  }

  /**
   * Writes a player's medallions from before the log, undated, and marks it done in the same write, so half a seed is
   * never taken for a whole one. `levels` are the piece levels held then, for `levelsBefore`: by the time a damaged
   * piece log is repaired, the practice records can have changed. Throws when it cannot: the caller must not date
   * medallions until it has worked.
   */
  seed(userId, medallions, levels = []) {
    const have = this.#store.list(String(userId));
    const same = (a, b) => ['scoreId', 'unitId', 'metal', 'start', 'end'].every((key) => a?.[key] === b[key]);
    const added = [];
    for (const medallion of medallions) {
      if (![...have, ...added].some((entry) => same(entry, medallion))) added.push({ at: null, ...medallion });
    }
    if (this.#store.append(String(userId), added, { seeded: true, levels }) === false) throw new Error('write returned false');
    this.#logger?.info?.('piano.medallion-log.seeded', { userId, medallions: added.length });
    return added;
  }

  /**
   * The medallions from before the log could not be written down. The contests must not read that as "no medallions": an empty
   * log that says so is left on disk, for after a restart. Never throws.
   */
  seedFailed(userId) {
    this.#unseeded.add(String(userId));
    try { this.#store.start(String(userId)); } catch { /* the disk may be the reason; this process still knows */ }
  }

  /** Every entry for one player, oldest first. Throws if the file cannot be read, or was here before and has gone or lost entries. */
  list(userId) {
    return this.#store.list(String(userId));
  }

  /**
   * One player's entries, for judging the week `{from, to}`. `fresh`: there is no log, and it is too soon after a
   * start to tell a player with no medallions from a file that is missing for a moment. `created`: when the log was
   * started, which may be after a real one went missing. Throws as `list` does, and while medallions are missing from the log.
   * @returns {{entries: object[], fresh: boolean, exists: boolean, created: string|null}}
   */
  readForWeek(userId, week) {
    this.#lookForOwed?.(String(userId));
    const held = this.#held.get(String(userId));
    if (held) throw new Error(`Medallion log is incomplete: ${held}`);
    if (this.#unseeded.has(String(userId)) && !this.isSeeded(userId)) throw new Error('Medallion log is incomplete: the medallions from before it are not written down');
    return this.#store.readForWeek(String(userId), week);
  }
}

export default PianoMedallionLog;
