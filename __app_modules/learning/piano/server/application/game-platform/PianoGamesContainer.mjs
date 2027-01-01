import { OpponentLadder } from "../../domain/game-platform/OpponentLadder.mjs";
import { normalizeOpponentRoster } from "../../../../../../__capabilities/gaming/portable/opponents/profile.mjs";
import {
  DEFAULT_RESUME_MAX_DAYS, recordIntoSlot, selectResumable,
} from "../../../../../games/chess/portable/resumeSlot.mjs";

const resumeUnavailable = () => Object.assign(new Error('resume_unavailable'), { code: 'resume_unavailable' });

export class PianoGamesContainer {
  #games;
  #repository;
  #boardGameDayService;
  #logger;
  #dialogue;
  #rivalries;
  #rungLog;
  #now;
  #resumeQueues = new Map();

  constructor({
    games, repository, boardGameDayService = null, logger = null,
    dialogue = null, rivalries = null, rungLog = null, now = () => new Date(),
  }) {
    if (!games || !repository) throw new Error('PianoGamesContainer: games and repository required');
    this.#games = games;
    this.#repository = repository;
    this.#boardGameDayService = boardGameDayService;
    this.#logger = logger;
    this.#dialogue = dialogue;
    this.#rivalries = rivalries;
    this.#rungLog = rungLog;
    this.#now = now;
  }

  // Dated promotion log (PianoRungLog). Best-effort by contract, and guarded
  // again here: nothing about a log append may fail a game or an unlock.
  #noteRung(change) {
    try { this.#rungLog?.note?.(change); } catch { /* best-effort */ }
  }

  game(gameId) {
    const game = this.#games[gameId];
    if (!game) throw Object.assign(new Error('unknown_game'), { code: 'unknown_game' });
    return game;
  }

  async ladderAggregate(gameId, userId) {
    const game = this.game(gameId);
    // A solo game has no opponents, so nothing below applies to it.
    if (game.solo) throw Object.assign(new Error('unknown_game'), { code: 'unknown_game' });
    const progress = userId ? await this.#repository.readProgress(gameId, userId) : null;
    // Older repository adapters (and lightweight domain-test doubles) predate
    // authored roster configuration. Treat that capability as optional so the
    // shared ladder remains backward compatible while DataService-backed
    // installations still receive household overrides.
    const config = this.#repository.readConfig
      ? await this.#repository.readConfig(gameId, userId)
      : null;
    const pack = config?.ladder?.roster_pack || gameId;
    const authored = config?.ladder?.rosters?.[pack];
    const roster = Array.isArray(authored) && authored.length
      ? game.opponents.map((mechanics, index) => {
        const entry = authored[index];
        if (typeof entry === 'string') return { ...mechanics, name: entry };
        if (!entry || typeof entry !== 'object') return mechanics;
        return { ...mechanics, ...entry, dialogue: { ...mechanics.dialogue, ...entry.dialogue } };
      })
      : game.opponents;
    return { ladder: new OpponentLadder({ opponents: normalizeOpponentRoster(roster, pack), progress, ...game.promotion }), rosterPack: pack };
  }

  async ladder(gameId, userId) {
    if (this.game(gameId).solo) return null;
    return (await this.ladderAggregate(gameId, userId)).ladder.snapshot();
  }

  async resolveOpponent(gameId, userId, level) {
    const game = this.game(gameId);
    const { ladder, rosterPack } = await this.ladderAggregate(gameId, userId);
    const requestedPosition = game.positionFromLevel?.(level) ?? level;
    const resolved = ladder.resolve(requestedPosition);
    const position = resolved.level;
    return {
      ...resolved,
      level: game.levelFromPosition?.(position) ?? position,
      position,
      total: ladder.opponents.length,
      rosterPack,
    };
  }

  async chooseMove(gameId, request) {
    const game = this.game(gameId);
    const resolved = await this.resolveOpponent(gameId, request.userId, request.level);
    const move = await game.opponentGateway.chooseMove({ ...request, level: resolved.level, opponent: resolved.opponent });
    this.#logger?.info?.('piano-game.opponent.move', { gameId, level: resolved.level, gameSessionId: request.gameSessionId });
    return { move, opponent: resolved };
  }

  async dialogue(gameId, request) {
    this.game(gameId);
    if (!this.#dialogue) throw Object.assign(new Error('dialogue_unavailable'), { code: 'dialogue_unavailable' });
    return this.#dialogue.react(gameId, request);
  }

  async rivalry(gameId, userId, opponentId) {
    this.game(gameId);
    return this.#rivalries?.recall?.(gameId, userId, opponentId) || null;
  }

  async recordRivalry(gameId, record) {
    this.game(gameId);
    return this.#rivalries?.recordArchive?.(gameId, record) || false;
  }

  async readConfig(gameId, userId) {
    this.game(gameId);
    return this.#repository.readConfig(gameId, userId);
  }

  async writeConfig(gameId, userId, config) {
    this.game(gameId);
    const raisesAddressing = config?.addressing?.ladder?.unlocked_through !== undefined;
    const before = raisesAddressing
      ? (await this.readConfig(gameId, userId))?.addressing?.ladder?.unlocked_through ?? null
      : null;
    const written = await this.#repository.writeConfig(gameId, userId, config);
    const after = await this.readConfig(gameId, userId);
    if (raisesAddressing && written !== false) {
      this.#noteRung({
        userId, game: gameId, ladder: 'addressing',
        from: before, to: after?.addressing?.ladder?.unlocked_through ?? null,
      });
    }
    return after;
  }

  async recordGame(gameId, userId, record) {
    const { solo } = this.game(gameId);
    let replay = false;
    const saved = await this.#repository.saveRecord(gameId, userId, record, { onReplay: () => { replay = true; } });
    if (!saved) return { saved: false, ladder: null };
    if (replay) return { saved: true, ladder: solo ? null : (await this.ladderAggregate(gameId, userId)).ladder.snapshot() };
    if (solo) {
      const boardGameDay = this.#countDay(gameId, userId, record, { moveCount: record.moves?.length ?? 0 });
      // A finished game closes its resume slot: it must never come back.
      await this.#fileForResume(gameId, { ...record, user_id: userId });
      return { saved: true, ladder: null, boardGameDay };
    }
    const current = (await this.ladderAggregate(gameId, userId)).ladder;
    // The offline-fallback flag is decided before the ladder ever sees the
    // game: Connect Four/Checkers set ranked: false the moment Wi-Fi drops
    // the real opponent, and there is nothing worth persisting about a game
    // the local engine partly played — a fresh read next time reproduces the
    // same unpromoted state. OpponentLadder.record() also accepts `ranked`
    // now (for callers, like a migrated Chess ladder, that want the game kept
    // in the series as a not-counted entry instead) — this caller just
    // doesn't need that history for an offline fallback.
    const boardGameDay = this.#countDay(gameId, userId, record);
    if (record.ranked === false) return { saved: true, ladder: current.snapshot(), boardGameDay };
    const ladder = current.record(record.result, record.level, { help: record.help });
    const written = await this.#repository.writeProgress(gameId, userId, {
      unlockedThrough: ladder.unlockedThrough,
      series: ladder.series,
    });
    if (written !== false && ladder.unlockedThrough > current.unlockedThrough) {
      // Logged in the units the game stores and shows (chess zero-based).
      const game = this.game(gameId);
      const native = (position) => game.levelFromPosition?.(position) ?? position;
      this.#noteRung({
        userId, game: gameId, ladder: 'match',
        from: native(current.unlockedThrough), to: native(ladder.unlockedThrough),
      });
    }
    return { saved: true, ladder: ladder.snapshot(), boardGameDay };
  }

  #countDay(gameId, userId, record, extra = {}) {
    return this.#boardGameDayService?.record({
      learnerId: userId,
      gameId,
      gameSessionId: record.game_id,
      completed: record.completed,
      result: record.result,
      ...extra,
    }) ?? null;
  }

  boardGameDay(userId) {
    if (!this.#boardGameDayService) return null;
    return this.#boardGameDayService.current(userId);
  }

  async archiveGame(gameId, userSegment, record) {
    this.game(gameId);
    let replay = false;
    const archived = await this.#repository.saveArchive(gameId, userSegment, record, { onReplay: () => { replay = true; } });
    if (replay) return true;
    if (archived && record?.completed && record?.user_id) await this.#rivalries?.recordArchive?.(gameId, record);
    // Ending a game (`resigned`) closes it for good; leaving (`left`) keeps it.
    // A failed archive write must not stop that bookkeeping.
    await this.#fileForResume(gameId, record);
    return archived;
  }

  /**
   * THE SERVER'S COPY OF AN UNFINISHED GAME, for a game that declares
   * `resumable`. The same slot and the same rules as chess
   * (`games/chess/portable/resumeSlot.mjs`): a reload, a cleared localStorage
   * or a deploy mid-game must not cost a child the board. Guests have no
   * profile and are not kept.
   */
  async saveProgress(gameId, record) {
    if (!this.game(gameId).resumable) throw resumeUnavailable();
    if (!record?.user_id) return { applied: false, reason: 'guest' };
    return this.#serialResume(gameId, record.user_id, () => this.#applyResume(gameId, record));
  }

  /** The unfinished game this player picks up again, inside the chess resume window. */
  async resumable(gameId, userId) {
    if (!this.game(gameId).resumable) throw resumeUnavailable();
    const [slot, config] = await Promise.all([
      this.#repository.readResumeSlot(gameId, userId),
      this.#repository.readConfig ? this.#repository.readConfig(gameId, userId) : null,
    ]);
    const raw = config?.resume_max_days;
    const maxDays = raw === undefined || raw === null || raw === '' || !Number.isFinite(Number(raw))
      ? DEFAULT_RESUME_MAX_DAYS : Number(raw);
    return { game: selectResumable(slot, { now: this.#now(), maxDays }), window_days: maxDays };
  }

  // Writes for one player are serialised: a beacon on page-hide can land
  // beside a debounced save, and a read-modify-write would lose one of them.
  #serialResume(gameId, userId, work) {
    const key = `${gameId}:${userId}`;
    const run = (this.#resumeQueues.get(key) || Promise.resolve()).catch(() => {}).then(work);
    this.#resumeQueues.set(key, run);
    return run;
  }

  async #applyResume(gameId, record) {
    const userId = record.user_id;
    const result = recordIntoSlot(await this.#repository.readResumeSlot(gameId, userId), record, this.#now());
    if (!result.applied) return { applied: false, reason: result.reason, state: result.state };
    await this.#repository.writeResumeSlot(gameId, userId, result.slot);
    return { applied: true, state: result.state };
  }

  /** Best-effort: closing a slot never fails the record or archive that closed it. */
  async #fileForResume(gameId, record) {
    if (!this.#games[gameId]?.resumable || !record?.user_id) return;
    try {
      await this.#serialResume(gameId, record.user_id, () => this.#applyResume(gameId, record));
    } catch (error) {
      this.#logger?.warn?.('piano-game.resume.record-failed', { gameId, userId: record.user_id, error: error.message });
    }
  }

  dispose() {
    for (const game of Object.values(this.#games)) game.opponentGateway?.dispose?.();
  }
}

export default PianoGamesContainer;
