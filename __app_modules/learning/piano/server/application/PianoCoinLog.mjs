/**
 * Dates every sheet music coin, so the economy can count a week's coins
 * (`coins-bronze`, `coins-silver`, `coins-gold`; see PianoAchievementProvider).
 * Nothing else can: certification is re-derived on every read, and a coin
 * earned before this log shipped has no entry.
 *
 * A coin is a unit's certificate as the child sees it. The projection stores a
 * passage's first certificate as `silver` and draws it Bronze; a join's
 * `silver` is drawn Silver; `gold` is Gold on either.
 *
 * One entry per score, unit, bars and metal, for ever. The coach service calls
 * `note()` only for the coins one saved take earned.
 *
 * COINS FROM BEFORE THE LOG are written once per child by `seed()`, with
 * `at: null` (see coinsBeforeLog.mjs). They block a second coin for the same
 * music and count in no week.
 *
 * WHEN A PLAN IS EDITED a passage can come back under a new id with no
 * certificate. Its coins are drawn again as it is replayed, but music already
 * logged under a unit the plan no longer has earns no second entry.
 *
 * Best effort: `note()` never throws, because a failed append must never cost
 * a child the take they just saved. A lost append loses those coins.
 */
export const COIN_METALS = Object.freeze(['bronze', 'silver', 'gold']);

/** The coins this one saved take earned: units certified after it and not before. */
export function coinsEarned(before, after) {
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
 * Whether the log already holds this coin: the same unit, bars and metal, or the
 * same bars under a unit the plan no longer has (split, merged or renamed; an id
 * dealt again to other bars is another unit). A unit
 * still in the plan never blocks another, so a join and its halves each pay.
 */
function alreadyEarned({ unit, metal }, entries, units) {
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

export class PianoCoinLog {
  #store; #logger; #clock; #onEvidenceChanged;

  /** `onEvidenceChanged(source)` is told after coins land (the economy's Gem Board). */
  constructor({ store, logger = null, clock = () => new Date(), onEvidenceChanged = null }) {
    if (!store) throw new Error('PianoCoinLog requires a store');
    this.#store = store;
    this.#logger = logger;
    this.#clock = clock;
    this.#onEvidenceChanged = onEvidenceChanged;
  }

  /**
   * @param {object} args
   * @param {Array<{unitId: string, metal: string}>} args.coins  what the take earned (`coinsEarned`)
   * @param {Array<{id, kind?, inMeasure, outMeasure}>} args.segments  every unit of the plan it was played under
   * @returns {object[]} the appended entries
   */
  note({ userId, scoreId, coins = [], segments = [], fingerprint = null, at = null } = {}) {
    const base = { userId, scoreId };
    try {
      if (!userId || userId === 'guest' || !scoreId || !coins.length) return [];
      const units = segments.map((segment) => ({ id: segment.id, join: segment.kind === 'join', start: segment.inMeasure, end: segment.outMeasure }));
      const past = this.#store.list(String(userId)).filter((entry) => entry?.scoreId === scoreId);
      const added = [];
      for (const { unitId, metal } of coins) {
        const unit = units.find((item) => item.id === unitId);
        if (!unit || !COIN_METALS.includes(metal)) continue;
        if (alreadyEarned({ unit, metal }, past, units)) {
          this.#logger?.info?.('piano.coin-log.already-noted', { ...base, unitId, metal });
          continue;
        }
        added.push({ at: at ?? this.#clock().toISOString(), scoreId, unitId, metal, start: unit.start, end: unit.end, fingerprint });
      }
      if (!added.length) return [];
      if (this.#store.append(String(userId), added) === false) throw new Error('write returned false');
      this.#logger?.info?.('piano.coin-log.appended', { ...base, coins: added.map(({ unitId, metal }) => ({ unitId, metal })) });
      try { this.#onEvidenceChanged?.('piano.coin-log'); } catch { /* never fails the note */ }
      return added;
    } catch (error) {
      this.#logger?.warn?.('piano.coin-log.append-failed', { ...base, coins, error: error?.message ?? String(error) });
      return [];
    }
  }

  /** Whether this player's coins from before the log are written down. Throws as `list` does. */
  isSeeded(userId) {
    return this.#store.isSeeded(String(userId));
  }

  /**
   * Writes a player's coins from before the log, undated, and marks it done in the same write, so half a seed is
   * never taken for a whole one. Throws when it cannot: the caller must not date coins until it has worked.
   */
  seed(userId, coins) {
    const have = this.#store.list(String(userId));
    const same = (a, b) => ['scoreId', 'unitId', 'metal', 'start', 'end'].every((key) => a?.[key] === b[key]);
    const added = [];
    for (const coin of coins) {
      if (![...have, ...added].some((entry) => same(entry, coin))) added.push({ at: null, ...coin });
    }
    if (this.#store.append(String(userId), added, { seeded: true }) === false) throw new Error('write returned false');
    this.#logger?.info?.('piano.coin-log.seeded', { userId, coins: added.length });
    return added;
  }

  /** Every entry for one player, oldest first. Throws if the file cannot be read, or was here before and has gone or lost entries. */
  list(userId) {
    return this.#store.list(String(userId));
  }

  /**
   * One player's entries, for judging the week `{from, to}`. `fresh`: there is no log, and it is too soon after a
   * start to tell a player with no coins from a file that is missing for a moment. `created`: when the log was
   * started, which may be after a real one went missing. Throws as `list` does.
   * @returns {{entries: object[], fresh: boolean, exists: boolean, created: string|null}}
   */
  readForWeek(userId, week) {
    return this.#store.readForWeek(String(userId), week);
  }
}

export default PianoCoinLog;
