import {
  TOP_LEVEL, applyGameToProgress, availableOpponents, createLadderProgress, normalizeProgress,
  promotionIneligibility, promotionStatus, resolvePolicy, resolveRoster, roundStanding, rungForLevel,
} from "../../portable/ladder.mjs";

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => value !== null && value !== '' && Number.isFinite(Number(value));
const isLadder = (value) => isObject(value) && isNumber(value.unlocked_through)
  && (value.results == null || (Array.isArray(value.results) && value.results.every((entry) => isObject(entry) && isNumber(entry.level))));

/**
 * A player's position on the opponent ladder.
 *
 * The promotion arithmetic lives in the shared domain, because the kiosk has to
 * show a player where they stand and two implementations of one rule would
 * eventually disagree. What lives here is everything that only a server may do:
 * deciding when a game counts, and being the single writer of the file that
 * says how far a child has climbed.
 *
 * That the SERVER folds the result in matters. If the kiosk computed its own
 * promotions, a reloaded tab or a closed lid mid-write would lose a rung a child
 * had earned — the one piece of state here they would genuinely be upset to
 * lose.
 *
 * A guest has no ladder. There is nowhere to keep it and nobody to keep it for,
 * so a guest always faces the bottom of the roster.
 *
 * `readProgress` is for showing the ladder and may answer a file it cannot read
 * with nothing. `readProgressForUpdate` feeds a save: it answers `{ found, value }`,
 * where `found: false` means there is no file, and throws when there is one it
 * cannot read. `writeProgress(userId, next, before)` is told the level the save
 * started from, null for a player who had no ladder.
 */
export function createChessLadderService({ readConfig, readProgress, readProgressForUpdate, writeProgress, logger = null, now = () => new Date() }) {
  const policyFor = async (userId) => resolvePolicy(await readConfig(userId));
  const turns = new Map(); // userId -> the last write to that player's file: two at once would lose one of them
  const inTurn = (userId, work) => {
    const mine = (turns.get(userId) ?? Promise.resolve()).then(work, work);
    turns.set(userId, mine);
    const done = () => { if (turns.get(userId) === mine) turns.delete(userId); };
    mine.then(done, done);
    return mine;
  };

  /** The ladder a save starts from: null when the player has none yet. Throws when there is one that cannot be used. */
  const loadLadder = async (userId) => {
    const { found, value } = await readProgressForUpdate(userId);
    if (!found) return null;
    if (!isLadder(value)) throw Object.assign(new Error('the ladder on file is damaged'), { code: 'damaged' });
    return value;
  };

  /** One result into the player's file. Called in turn, never two at once for one player. */
  const fold = async (userId, record, config, policy) => {
    let stored;
    try { stored = await loadLadder(userId); } catch (error) {
      // Counting from nothing would write over every level they have climbed.
      logger?.warn?.('chess.ladder.unusable', { userId, gameId: record?.game_id ?? null, reason: error.code ?? error.name });
      return { promoted: false, persisted: false, status: null };
    }
    const roster = resolveRoster(config);
    const upNext = (level) => (level < TOP_LEVEL ? { level: level + 1, name: roster[level + 1]?.name ?? null } : null);
    const progress = normalizeProgress(stored);
    const known = record?.game_id ? progress.results.find((entry) => entry.game_id === record.game_id) : null;
    if (known) {
      logger?.info?.('chess.ladder.already-recorded', { userId, gameId: record.game_id });
      const level = progress.unlocked_through;
      return {
        promoted: false, persisted: true, repeated: true, from: level, to: level, next_opponent: null,
        counted: known.counted, not_counted: null, up_next: upNext(level), status: promotionStatus(progress, policy),
      };
    }
    const stamped = { ...record, ended_at: record?.ended_at || now().toISOString() };
    const notCounted = promotionIneligibility(stamped, policy, progress.unlocked_through);
    const outcome = applyGameToProgress(stored, stamped, policy);
    const { unlocked_through, results } = outcome.progress;
    // The results on file are kept as they are written there, with whatever else the file holds.
    const saved = await writeProgress(userId, {
      ...stored, unlocked_through, results: [...(stored?.results ?? []), results.at(-1)].slice(-results.length),
    }, stored ? progress.unlocked_through : null);
    if (!saved) {
      logger?.warn?.('chess.ladder.write-failed', { userId, level: outcome.to });
      return { promoted: false, persisted: false, status: promotionStatus(outcome.progress, policy) };
    }
    if (outcome.promoted) {
      logger?.info?.('chess.ladder.promoted', { userId, from: outcome.from, to: outcome.to });
    }
    return {
      promoted: outcome.promoted,
      persisted: true,
      from: outcome.from,
      to: outcome.to,
      next_opponent: outcome.promoted ? roster[outcome.to] : null,
      counted: notCounted === null,
      not_counted: notCounted,
      up_next: upNext(outcome.to),
      status: promotionStatus(outcome.progress, policy),
    };
  };

  return {
    /** Where this player stands: the roster they can face, and their next step. */
    async read(userId) {
      const config = await readConfig(userId);
      const policy = resolvePolicy(config);
      const roster = resolveRoster(config);
      const progress = userId
        ? normalizeProgress(await readProgress(userId))
        : createLadderProgress();
      const status = promotionStatus(progress, policy);
      return {
        roster,
        available: availableOpponents(progress, roster),
        current: roster[progress.unlocked_through] || roster[0],
        unlocked_through: progress.unlocked_through,
        status,
        // Where they stand, in the two shapes the lobby needs: cumulative
        // counts that only grow (the rows of trophies) and the windowed gate
        // numbers (the one sentence that states the requirement). Computed
        // here rather than shipping every archived result to the kiosk —
        // `results` is trimmed to window * LADDER_SIZE entries and the screen
        // needs four numbers from it.
        standing: roundStanding(progress, policy),
        policy,
        // A guest plays the bottom of the ladder and climbs nothing, and the
        // screen has to be able to say so rather than showing a stuck bar.
        persisted: !!userId,
      };
    },

    /**
     * Fold a finished game in, and report where it left the player.
     *
     * Refuses to write for a guest rather than pretending: there is no file to
     * write, and a silent no-op that returns "promoted" would put a character on
     * screen that vanishes on the next load.
     *
     * The answer carries what the result card says: whether this game counted,
     * which rule decided it when it did not, and who the player is climbing
     * toward. The ladder file is the player's only per-game history outside the
     * household archive, so every result is stamped with a real time.
     *
     * A tablet sends a result again when it did not hear that it arrived, so a
     * `game_id` already in the file changes nothing: the answer is `repeated`.
     *
     * `persisted: false` is a result that is not on file: the write failed, or the
     * ladder on file cannot be used and was left as it is. The tablet sends it again.
     */
    async recordGame(userId, record) {
      const config = await readConfig(userId);
      const policy = resolvePolicy(config);
      if (!userId) return { promoted: false, persisted: false, status: null };

      return inTurn(userId, () => fold(userId, record, config, policy));
    },

    /**
     * The engine settings for the level a player is asking to face, refusing to
     * look further up the ladder than they have climbed.
     *
     * The clamp is the whole "no skipping ahead" rule at its only load-bearing
     * point: everything else about it is presentation, and presentation can be
     * bypassed with a crafted request.
     */
    async rungFor(userId, requestedLevel) {
      const config = await readConfig(userId);
      const policy = resolvePolicy(config);
      const progress = userId ? normalizeProgress(await readProgress(userId)) : createLadderProgress();
      const asked = Number.isFinite(Number(requestedLevel)) ? Number(requestedLevel) : progress.unlocked_through;
      const level = Math.min(progress.unlocked_through, Math.max(0, Math.floor(asked)));
      return { rung: rungForLevel(level, policy), level, opponent: resolveRoster(config)[level] || null };
    },
  };
}

export default { createChessLadderService };
