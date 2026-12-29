/**
 * Notes the moment a whole piece first becomes all Bronze, all Silver or all
 * Gold, so the economy's `piano-whole-piece` milestone (and `piano-piece`, for
 * Silver and Gold) can date it. It also dates a piece's
 * Polish marks and diamond (`polish-mark-50`, `polish-mark-75`,
 * `polish-diamond`; see PianoPolishReward); the `piano-polish-diamond`
 * milestone reads the diamond. Nothing else can: passage
 * certification is re-derived on every read and has no whole-piece date.
 *
 * A piece and level are noted once. The coach service calls `note()` only when
 * one saved take moved the piece from "not all" to "all" (see
 * PianoLearnCoachService), so legacy credit and re-derived history never
 * reach this file.
 *
 * Levels reached before Bronze was noted here are written once per player by
 * `seed()` with `at: null`: they stop the level being noted again and are never
 * a milestone.
 *
 * Best-effort, always: `note()` never throws, because a failed append must
 * never cost a child the take they just saved. A lost append loses that gem;
 * it can never pay twice.
 */
/**
 * Every level an entry may have. `polish-gem` is retired and nothing writes it any more. It stays
 * because logs still hold such entries: they are dated history, which cannot be made again, and the
 * `piano-polish-gem` milestone reads them when an old week is priced.
 */
export const PIECE_LEVELS = Object.freeze(['bronze', 'silver', 'gold', 'polish-gem', 'polish-mark-50', 'polish-mark-75', 'polish-diamond']);
const ENTRY_KEYS = new Set(['at', 'scoreId', 'level', 'passages', 'fingerprint']);

export class PianoPieceLog {
  #store; #logger; #clock; #onEvidenceChanged;
  #held = new Set(); // players with a level that could not be written yet
  #lookForOwed = null;

  /** `onEvidenceChanged(source)` is told after an entry lands (Bronze, Silver, Gold, Polish: the economy's Rewards Board). */
  constructor({ store, logger = null, clock = () => new Date(), onEvidenceChanged = null }) {
    this.#onEvidenceChanged = onEvidenceChanged;
    if (!store) throw new Error('PianoPieceLog requires a store');
    this.#store = store;
    this.#logger = logger;
    this.#clock = clock;
  }

  /** @returns {object|null} the appended entry, or null when nothing was noted; `strict` throws when it could not be written */
  note({ userId, scoreId, level, passages = null, fingerprint = null, at = null, detail = null, strict = false } = {}) {
    const base = { userId, scoreId, level };
    try {
      if (!userId || userId === 'guest' || !scoreId || !PIECE_LEVELS.includes(level)) return null;
      if (this.#store.list(String(userId)).some((entry) => entry?.scoreId === scoreId && entry?.level === level)) {
        this.#logger?.info?.('piano.piece-log.already-noted', base);
        return null;
      }
      // `detail` adds facts about the earning take (a Polish run's tempo and
      // score); it can never overwrite the entry's identity or date.
      const extra = detail && typeof detail === 'object'
        ? Object.fromEntries(Object.entries(detail).filter(([key]) => !ENTRY_KEYS.has(key)))
        : {};
      const entry = { at: at ?? this.#clock().toISOString(), scoreId, level, passages, fingerprint, ...extra };
      if (this.#store.append(String(userId), entry) === false) throw new Error('write returned false');
      this.#logger?.info?.('piano.piece-log.appended', { ...base, passages });
      try { this.#onEvidenceChanged?.('piano.piece-log'); } catch { /* never fails the note */ }
      return entry;
    } catch (error) {
      this.#logger?.warn?.('piano.piece-log.append-failed', { ...base, error: error?.message ?? String(error) });
      if (strict) throw error;
      return null;
    }
  }

  /**
   * Levels a player held before their medallions were dated, undated. A piece already here at any higher level gets an
   * undated Bronze too: its passages may have been cut again since. Marks it done, also with nothing to add. Throws when it cannot write.
   */
  seed(userId, levels) {
    const have = this.list(userId);
    const higher = have.filter((entry) => entry?.scoreId && entry.level !== 'bronze')
      .map((entry) => ({ scoreId: entry.scoreId, level: 'bronze', passages: null, fingerprint: entry.fingerprint ?? null }));
    const added = [];
    const known = new Set(have.map((entry) => JSON.stringify([entry?.scoreId, entry?.level])));
    for (const { scoreId, level, passages = null, fingerprint = null } of [...levels, ...higher]) {
      const key = JSON.stringify([scoreId, level]);
      if (known.has(key)) continue;
      known.add(key);
      added.push({ at: null, scoreId, level, passages, fingerprint });
    }
    if (this.#store.seed(String(userId), added, this.#clock().toISOString()) === false) throw new Error('write returned false');
  }

  /** Whether the levels from before medallions were dated are written down. Throws as `list` does. */
  isSeeded(userId) {
    return this.#store.isSeeded(String(userId));
  }

  /** A level this player earned is not in the log yet: `checkComplete` throws until `release`. */
  hold(userId) {
    this.#held.add(String(userId));
  }

  release(userId) {
    this.#held.delete(String(userId));
  }

  /** `look(userId)` runs before each `checkComplete`: it finds what a save from before a restart still owes. */
  beforeRead(look) {
    this.#lookForOwed = look;
  }

  /** Throws while a level this player earned is missing, so an award that waits for it never reads as not earned. */
  checkComplete(userId) {
    this.#lookForOwed?.(String(userId));
    if (this.#held.has(String(userId))) throw new Error('Piece log is incomplete: an earned level could not be written');
  }

  /** Has this player a `level` entry for the piece? Throws if the file cannot be read. */
  has(userId, scoreId, level) {
    return this.list(userId).some((entry) => entry?.scoreId === scoreId && entry?.level === level);
  }

  /** Every entry for one player, oldest first. Throws if the file cannot be read. */
  list(userId) {
    return this.#store.list(String(userId));
  }
}

export default PianoPieceLog;
