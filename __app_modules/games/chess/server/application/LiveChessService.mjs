import {
  createGame, describeGame, isPromotion, playMove,
} from "../../../../../__capabilities/gaming/portable/rulesets/chess/index.mjs";
import { isUnderWay, LIVE_CHESS_RESULT_REASONS } from "../../portable/liveChess.mjs";

/**
 * Live chess between two people: one at the piano (the host, who offers the
 * game) and one in any browser (the guest, who joins it).
 *
 * THE SERVER HOLDS THE GAME. Each screen sends what its player did (a move, a
 * presence beat, a resignation); this service checks it against the rules and
 * the turn, and every change goes out to both screens as the whole game
 * (`announcer.changed(event, game)`). A screen that missed a message reads the
 * next one, or asks again: the snapshot is the truth, never a delta.
 *
 * Nobody is ever walled by the other player. There is no move clock (a chord at
 * the piano is slow, and a child must not lose on time to a sibling). A player
 * who goes quiet is shown as away; once away long enough the one still there may
 * end the game, and the sweep ends a game nobody comes back to. Either side may
 * resign or leave at any time.
 *
 * A GAME CAN WAIT. `pause` and `resume` are called inside the station, and no
 * route reaches them. A paused game takes no moves and no ending, nobody in it is
 * away, and the sweep leaves it alone however long it lasts. Leaving its board
 * does nothing, so a screen may open something else meanwhile.
 *
 * What a live game counts toward: the match gate, never the chess ladder (owner,
 * 2026-12-15), and never game time (owner, 2026-12-31). A game that reaches a
 * result is recorded on the board-game day of each player who belongs to the
 * household (`boardGameDay.record`).
 *
 * The host is always one of the household. The guest may be a VISITOR from
 * outside it, whose id starts `visitor-`, and who has no day to record.
 *
 * In memory. The deploy gate holds while a piano game is on screen; should the
 * process restart anyway, the piano re-hosts the game from its own move list
 * (`offer({ restore })`) and the moves are replayed through the rules here.
 * `exportGame` gives that list for a game the station keeps itself.
 */

export const LIVE_CHESS_TIMING = Object.freeze({
  /** A seat quiet this long is away. The screens beat every 10 s. */
  awayAfterMs: 30_000,
  /** Away this long, the player still there may end the game. */
  endOfferAfterMs: 120_000,
  /** Away this long, the sweep ends the game. */
  abandonAfterMs: 600_000,
  /** An offer nobody joins ends after this long. */
  offerExpiresAfterMs: 600_000,
  /** An ended game is still served (for the result screen) this long. */
  forgetEndedAfterMs: 600_000,
  /** Two players' next game swaps colours when it starts this soon after their last one. */
  rematchWindowMs: 3_600_000,
});

/** Endings that are a result of the game, and so a completed board game. */
const RESULT_REASONS = new Set(LIVE_CHESS_RESULT_REASONS);

export class LiveChessError extends Error {
  constructor(code, message, { status = 409, game = null } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.game = game;
  }
}

const other = (color) => (color === 'w' ? 'b' : 'w');

/** A visitor's ids are their own, so a visitor can never play as one of the household. */
const VISITOR_PREFIX = 'visitor-';

const invalidVisitor = (message) => new LiveChessError('invalid_visitor', message, { status: 400 });

const cleanPlayer = (player) => {
  const id = typeof player?.id === 'string' ? player.id.trim() : '';
  if (!id || id.length > 64 || /[\s/\\]/.test(id)) return null;
  const name = typeof player?.name === 'string' && player.name.trim() ? player.name.trim().slice(0, 40) : id;
  const visitor = id.startsWith(VISITOR_PREFIX);
  if (player.visitor !== undefined && typeof player.visitor !== 'boolean') throw invalidVisitor('visitor is true or false');
  if (player.visitor && !visitor) throw invalidVisitor(`A visitor's id starts with ${VISITOR_PREFIX}`);
  return { id, name, visitor };
};
const isSquare = (value) => typeof value === 'string' && /^[a-h][1-8]$/.test(value);

export class LiveChessService {
  #games = new Map();
  /** `${a}|${b}` (sorted ids) → { white, endedAt }: who had White last time. */
  #pairs = new Map();
  #announcer; #boardGameDay; #clock; #idFactory; #logger; #timing;

  constructor({
    announcer = null, boardGameDay = null,
    clock = () => Date.now(), idFactory, logger = null, timing = {},
  } = {}) {
    if (typeof idFactory !== 'function') throw new Error('LiveChessService requires idFactory');
    this.#announcer = announcer;
    this.#boardGameDay = boardGameDay;
    this.#clock = clock;
    this.#idFactory = idFactory;
    this.#logger = logger;
    this.#timing = { ...LIVE_CHESS_TIMING, ...timing };
  }

  get timing() { return this.#timing; }

  /** Open, playing and paused games, and ones that ended a moment ago (for their result screen). */
  list() {
    return [...this.#games.values()].map((g) => this.#snapshot(g));
  }

  get(id) {
    const game = this.#games.get(id);
    if (!game) throw new LiveChessError('not_found', 'No such live game', { status: 404 });
    return this.#snapshot(game);
  }

  /**
   * The piano offers a game. One game per host: offering again while one is open,
   * being played or paused hands that one back. `restore` re-hosts a game the
   * server lost (a restart): the piano's own move list, or what `exportGame`
   * gave, replayed through the rules. It may name the host itself. With `paused`
   * the game comes back paused.
   *
   * When the game is already here, a longer list that goes on from its moves
   * replaces them. Otherwise the game here stays as it is.
   *
   * `fromRequest`: anybody can send a request, and read a game's moves. So a
   * request only brings back a game that is missing, never paused, and a game
   * that is here stays as it is. Its host is the one beside `restore`.
   */
  async offer({ host, deviceId = null, restore: given = null } = {}, { fromRequest = false } = {}) {
    const restore = given && fromRequest ? { ...given, host: undefined, paused: undefined } : given;
    const who = cleanPlayer(host ?? restore?.host);
    if (!who) throw new LiveChessError('player_required', 'A host is required', { status: 400 });
    if (who.visitor) throw invalidVisitor('A visitor cannot host a game');
    if (restore) return this.#restore(who, deviceId, restore, { fromRequest });
    const current = this.#activeFor(who.id);
    if (current) return this.#snapshot(current);
    const now = this.#clock();
    const game = {
      id: `live-${this.#idFactory()}`,
      state: 'open',
      host: { ...who, color: null, deviceId },
      guest: null,
      record: createGame(),
      moves: [],
      result: null,
      boardGameDay: {},
      seen: { [who.id]: now },
      away: {},
      createdAt: now,
      startedAt: null,
      endedAt: null,
      revision: 1,
    };
    this.#games.set(game.id, game);
    this.#log('info', 'chess.live.offered', { gameId: game.id, host: who.id, deviceId });
    return this.#changed('offered', game);
  }

  async join(id, { player, deviceId = null } = {}) {
    const who = cleanPlayer(player);
    if (!who) throw new LiveChessError('player_required', 'A player is required', { status: 400 });
    const game = this.#find(id);
    if (game.state === 'playing' && game.guest?.id === who.id) {
      this.#beat(game, who.id);
      return this.#snapshot(game);
    }
    if (game.state === 'paused' && [game.host.id, game.guest.id].includes(who.id)) return this.#snapshot(game);
    if (game.state !== 'open') throw this.#refuse(game, 'not_open', 'This game is not waiting for a player', { by: who.id });
    if (who.id === game.host.id) throw this.#refuse(game, 'own_game', 'You cannot join your own game', { by: who.id });
    const hostColor = this.#hostColorFor(game.host.id, who.id);
    const now = this.#clock();
    game.host.color = hostColor;
    game.guest = { ...who, color: other(hostColor), deviceId };
    game.state = 'playing';
    game.startedAt = now;
    // The host's last beat stands: a stale offer's host shows as away at once.
    game.seen[who.id] = now;
    this.#log('info', 'chess.live.joined', {
      gameId: game.id, host: game.host.id, guest: who.id, hostColor, deviceId,
    });
    return this.#changed('joined', game);
  }

  /**
   * One move. `ply` is the number of moves the sender saw on the board, so a
   * move sent twice (a retry) lands once, and a move made on a stale board is
   * refused with the board as it is.
   */
  async move(id, { by, ply, from, to, promotion = null } = {}) {
    const game = this.#find(id);
    const seat = this.#seat(game, by);
    if (game.state !== 'playing') throw this.#refuse(game, 'not_playing', 'This game is not being played', { by });
    if (!isSquare(from) || !isSquare(to) || !Number.isInteger(ply) || ply < 0) {
      throw new LiveChessError('invalid_move', 'A move needs ply, from and to', { status: 400, game: this.#snapshot(game) });
    }
    this.#beat(game, by);
    if (ply < game.moves.length) {
      const prior = game.moves[ply];
      if (prior && prior.by === by && prior.from === from && prior.to === to) return this.#snapshot(game);
      throw this.#refuse(game, 'stale_ply', 'The board has moved on', { by, ply });
    }
    if (ply > game.moves.length) throw this.#refuse(game, 'stale_ply', 'That move is ahead of the board', { by, ply });
    const status = describeGame(game.record);
    if (status.turn !== seat.color) throw this.#refuse(game, 'not_your_turn', 'It is not your turn', { by, ply });
    const promo = isPromotion(game.record.fen, from, to) ? (['q', 'r', 'b', 'n'].includes(promotion) ? promotion : 'q') : undefined;
    const played = playMove(game.record, promo ? { from, to, promotion: promo } : { from, to });
    if (played.error) throw this.#refuse(game, 'illegal_move', 'That move is not legal', { by, ply, from, to });
    game.record = played.game;
    game.moves.push({
      ply, by, color: seat.color, from, to, san: played.move.san,
      ...(played.move.promotion ? { promotion: played.move.promotion } : {}),
      ...(played.move.captured ? { captured: played.move.captured } : {}),
    });
    this.#log('info', 'chess.live.moved', { gameId: game.id, by, ply, san: played.move.san });
    const after = describeGame(game.record);
    if (after.game_over) {
      return this.#end(game, after.outcome, { winner: after.winner ?? null, event: 'moved' });
    }
    return this.#changed('moved', game);
  }

  /** A screen says its player is still there. */
  async presence(id, { by } = {}) {
    const game = this.#find(id);
    this.#seat(game, by);
    if (game.state === 'ended' || game.state === 'paused') return this.#snapshot(game);
    if (this.#beat(game, by)) return this.#changed('back', game);
    return this.#snapshot(game);
  }

  async resign(id, { by } = {}) {
    const game = this.#find(id);
    const seat = this.#seat(game, by);
    if (game.state !== 'playing') throw this.#refuse(game, 'not_playing', 'This game is not being played', { by });
    return this.#end(game, 'resigned', { winner: other(seat.color), by });
  }

  /** Leaving: an offer nobody took is withdrawn; a game in play ends with no winner; a paused game keeps waiting. */
  async leave(id, { by } = {}) {
    const game = this.#find(id);
    this.#seat(game, by);
    if (game.state === 'ended' || game.state === 'paused') return this.#snapshot(game);
    if (game.state === 'open') return this.#end(game, 'withdrawn', { winner: null, by });
    return this.#end(game, 'left', { winner: null, by });
  }

  /** The player still there ends a game whose partner has been away long enough. */
  async end(id, { by } = {}) {
    const game = this.#find(id);
    const seat = this.#seat(game, by);
    if (game.state !== 'playing') throw this.#refuse(game, 'not_playing', 'This game is not being played', { by });
    const partner = seat.id === game.host.id ? game.guest : game.host;
    const awayMs = this.#clock() - (game.seen[partner.id] ?? 0);
    if (awayMs < this.#timing.endOfferAfterMs) {
      throw this.#refuse(game, 'partner_present', 'Your partner is still here', { by, awayMs });
    }
    return this.#end(game, 'abandoned', { winner: null, by });
  }

  /** The game waits until `resume`. */
  async pause(id) {
    const game = this.#find(id);
    if (game.state === 'paused') return this.#snapshot(game);
    if (game.state !== 'playing') throw this.#refuse(game, 'not_playing', 'This game is not being played');
    this.#setState(game, 'paused');
    this.#log('info', 'chess.live.paused', { gameId: game.id, plies: game.moves.length });
    return this.#changed('paused', game);
  }

  /** The game goes on, and both players have their full time to come back to it. */
  async resume(id) {
    const game = this.#find(id);
    if (game.state === 'playing') return this.#snapshot(game);
    if (game.state !== 'paused') throw this.#refuse(game, 'not_paused', 'This game is not paused');
    this.#setState(game, 'playing');
    this.#log('info', 'chess.live.resumed', { gameId: game.id, plies: game.moves.length });
    return this.#changed('resumed', game);
  }

  /**
   * What `offer({ restore })` needs to bring this game back: plain data, to be saved.
   * Whoever saves it must delete it when the game ends. Once the station has forgotten
   * the ended game, an old copy brings it back, and finishing it credits the players again.
   */
  exportGame(id) {
    const game = this.#find(id);
    if (!isUnderWay(game)) throw this.#refuse(game, 'not_playing', 'This game is not being played');
    const seat = ({ id: playerId, name, visitor, deviceId }) => ({ id: playerId, name, visitor, deviceId });
    return {
      id: game.id,
      host: seat(game.host),
      guest: seat(game.guest),
      hostColor: game.host.color,
      moves: game.moves.map(({ from, to, promotion }) => ({ from, to, ...(promotion && { promotion }) })),
      paused: game.state === 'paused',
    };
  }

  /** Marks the quiet as away, ends what nobody came back to, forgets old results. */
  async sweep() {
    const now = this.#clock();
    for (const game of [...this.#games.values()]) {
      if (game.state === 'ended') {
        if (now - game.endedAt >= this.#timing.forgetEndedAfterMs) this.#games.delete(game.id);
        continue;
      }
      if (game.state === 'open') {
        if (now - game.createdAt >= this.#timing.offerExpiresAfterMs) {
          this.#log('info', 'chess.live.swept', { gameId: game.id, reason: 'expired' });
          await this.#end(game, 'expired', { winner: null });
        }
        continue;
      }
      if (game.state === 'paused') continue;
      const seats = [game.host, game.guest];
      if (seats.some((s) => now - (game.seen[s.id] ?? 0) >= this.#timing.abandonAfterMs)) {
        this.#log('info', 'chess.live.swept', { gameId: game.id, reason: 'abandoned' });
        await this.#end(game, 'abandoned', { winner: null });
        continue;
      }
      let event = null;
      for (const s of seats) {
        const quietMs = now - (game.seen[s.id] ?? 0);
        if (quietMs >= this.#timing.awayAfterMs && !game.away[s.id]) {
          game.away[s.id] = 'away';
          event = 'away';
          this.#log('info', 'chess.live.away', { gameId: game.id, player: s.id });
        }
        // Said once more when the one still there may end the game, so their
        // screen shows End game then rather than at its next read.
        if (quietMs >= this.#timing.endOfferAfterMs && game.away[s.id] === 'away') {
          game.away[s.id] = 'endable';
          event = 'end-offered';
          this.#log('info', 'chess.live.end-offered', { gameId: game.id, away: s.id });
        }
      }
      if (event) await this.#changed(event, game);
    }
  }

  // --- internals ---

  #find(id) {
    const game = this.#games.get(id);
    if (!game) throw new LiveChessError('not_found', 'No such live game', { status: 404 });
    return game;
  }

  #seat(game, by) {
    if (by && by === game.host.id) return game.host;
    if (by && by === game.guest?.id) return game.guest;
    throw new LiveChessError('not_a_player', 'Not a player in this game', { status: 403, game: this.#snapshot(game) });
  }

  #activeFor(playerId) {
    for (const game of this.#games.values()) {
      if (game.state === 'ended') continue;
      if (game.host.id === playerId) return game;
    }
    return null;
  }

  /** Between playing and paused. Either way nobody is away, and both are counted as seen now. */
  #setState(game, state) {
    const now = this.#clock();
    game.state = state;
    game.seen = { [game.host.id]: now, [game.guest.id]: now };
    game.away = {};
  }

  /** True when the seat was away and is back. */
  #beat(game, playerId) {
    game.seen[playerId] = this.#clock();
    if (!game.away[playerId]) return false;
    delete game.away[playerId];
    this.#log('info', 'chess.live.back', { gameId: game.id, player: playerId });
    return true;
  }

  #hostColorFor(hostId, guestId) {
    const last = this.#pairs.get([hostId, guestId].sort().join('|'));
    if (!last || this.#clock() - last.endedAt > this.#timing.rematchWindowMs) return 'w';
    return last.white === hostId ? 'b' : 'w';
  }

  #refuse(game, code, message, facts = {}) {
    this.#log('info', 'chess.live.refused', { gameId: game.id, code, ...facts });
    return new LiveChessError(code, message, { status: 409, game: this.#snapshot(game) });
  }

  async #restore(who, deviceId, restore, { fromRequest }) {
    const guest = cleanPlayer(restore.guest);
    const id = typeof restore.id === 'string' && /^live-[\w-]{1,64}$/.test(restore.id) ? restore.id : null;
    const hostColor = restore.hostColor === 'b' ? 'b' : 'w';
    if (!guest || !id || guest.id === who.id) {
      throw new LiveChessError('invalid_restore', 'A restore needs the game id and the guest', { status: 400 });
    }
    const existing = this.#games.get(id);
    if (existing && fromRequest) return this.#snapshot(existing);
    const list = Array.isArray(restore.moves) ? restore.moves : [];
    if (existing) return this.#restoreOver(existing, { hostId: who.id, guestId: guest.id, hostColor, list, paused: restore.paused });
    const { record, moves } = this.#replay(list, { hostId: who.id, guestId: guest.id, hostColor });
    const now = this.#clock();
    const game = {
      id,
      state: restore.paused === true ? 'paused' : 'playing',
      host: { ...who, color: hostColor, deviceId: deviceId ?? restore.host?.deviceId ?? null },
      guest: { ...guest, color: other(hostColor), deviceId: restore.guestDeviceId ?? restore.guest.deviceId ?? null },
      record,
      moves,
      result: null,
      boardGameDay: {},
      seen: { [who.id]: now, [guest.id]: now },
      away: {},
      createdAt: now,
      startedAt: now,
      endedAt: null,
      revision: 1,
    };
    this.#games.set(id, game);
    return this.#restored(game);
  }

  /** A restore of a game that is here. Its moves are replaced only by more moves of the same game, and a result never is. */
  #restoreOver(game, { hostId, guestId, hostColor, list, paused }) {
    const keep = (because) => {
      this.#log('warn', 'chess.live.restore-refused', { gameId: game.id, because, plies: game.moves.length, offeredPlies: list.length });
      return this.#snapshot(game);
    };
    if (game.host.id !== hostId || game.guest?.id !== guestId || game.host.color !== hostColor) return keep('other-seats');
    const same = (a, b) => a.from === b?.from && a.to === b?.to && (a.promotion ?? null) === (b?.promotion ?? null);
    if (!game.moves.slice(0, list.length).every((move, ply) => same(move, list[ply]))) return keep('other-moves');
    if (list.length <= game.moves.length) return this.#snapshot(game);
    if (game.state === 'ended') return keep('ended');
    let replayed;
    try {
      replayed = this.#replay(list, { hostId, guestId, hostColor });
    } catch {
      return keep('does-not-replay');
    }
    Object.assign(game, replayed);
    // A page that says nothing of a pause does not know of one.
    const state = typeof paused === 'boolean' ? (paused ? 'paused' : 'playing') : game.state;
    if (state !== game.state) this.#setState(game, state);
    return this.#restored(game);
  }

  /** A move list played through the rules from the start. */
  #replay(list, { hostId, guestId, hostColor }) {
    let record = createGame();
    const moves = [];
    for (const [ply, m] of list.entries()) {
      const color = ply % 2 === 0 ? 'w' : 'b';
      const played = playMove(record, m?.promotion ? { from: m.from, to: m.to, promotion: m.promotion } : { from: m?.from, to: m?.to });
      if (played.error) throw new LiveChessError('invalid_restore', `Move ${ply + 1} does not replay`, { status: 400 });
      record = played.game;
      moves.push({
        ply, by: color === hostColor ? hostId : guestId, color, from: m.from, to: m.to, san: played.move.san,
        ...(played.move.promotion ? { promotion: played.move.promotion } : {}),
        ...(played.move.captured ? { captured: played.move.captured } : {}),
      });
    }
    return { record, moves };
  }

  #restored(game) {
    this.#log('info', 'chess.live.restored', {
      gameId: game.id, host: game.host.id, guest: game.guest.id, plies: game.moves.length, state: game.state,
    });
    const status = describeGame(game.record);
    if (status.game_over) return this.#end(game, status.outcome, { winner: status.winner ?? null, event: 'restored' });
    return this.#changed('restored', game);
  }

  async #end(game, reason, { winner = null, by = null, event = 'ended' } = {}) {
    // Ended once: a result is never overwritten.
    if (game.state === 'ended') return this.#snapshot(game);
    const now = this.#clock();
    game.state = 'ended';
    game.endedAt = now;
    game.result = { reason, winner, by };
    if (game.guest) {
      this.#pairs.set([game.host.id, game.guest.id].sort().join('|'), {
        white: game.host.color === 'w' ? game.host.id : game.guest.id, endedAt: now,
      });
      // A resignation before both players have moved is not a game played.
      const played = reason !== 'resigned' || game.moves.length >= 2;
      if (RESULT_REASONS.has(reason) && played) this.#recordDay(game, winner);
    }
    this.#log('info', 'chess.live.ended', {
      gameId: game.id, reason, winner, by, plies: game.moves.length,
      host: game.host.id, guest: game.guest?.id ?? null,
    });
    return this.#changed(event === 'ended' ? 'ended' : event, game);
  }

  #recordDay(game, winner) {
    if (!this.#boardGameDay?.record) return;
    for (const seat of [game.host, game.guest]) {
      if (seat.visitor) continue;
      const result = winner === null ? 'draw' : (winner === seat.color ? 'win' : 'loss');
      try {
        game.boardGameDay[seat.id] = this.#boardGameDay.record({
          learnerId: seat.id,
          gameId: 'chess',
          gameSessionId: game.id,
          completed: true,
          result,
          moveCount: game.moves.length,
        });
      } catch (error) {
        this.#log('warn', 'chess.live.board-game-day-failed', { gameId: game.id, player: seat.id, error: error.message });
      }
    }
  }

  async #changed(event, game) {
    game.revision += 1;
    const snapshot = this.#snapshot(game);
    try {
      await this.#announcer?.changed?.(event, snapshot);
    } catch (error) {
      this.#log('warn', 'chess.live.announce-failed', { gameId: game.id, event, error: error.message });
    }
    return snapshot;
  }

  #snapshot(game) {
    const status = describeGame(game.record);
    const now = this.#clock();
    const seat = (s) => (s ? {
      id: s.id, name: s.name, color: s.color, visitor: s.visitor,
      // Which screen the seat is on.
      deviceId: s.deviceId ?? null,
      away: Boolean(game.away[s.id]),
      awayMs: game.away[s.id] ? Math.max(0, now - (game.seen[s.id] ?? now)) : 0,
    } : null);
    return {
      id: game.id,
      state: game.state,
      revision: game.revision,
      host: seat(game.host),
      guest: seat(game.guest),
      fen: game.record.fen,
      turn: status?.turn ?? 'w',
      check: Boolean(status?.check),
      moves: game.moves.map((m) => ({ ...m })),
      result: game.result ? { ...game.result } : null,
      boardGameDay: { ...game.boardGameDay },
      createdAt: new Date(game.createdAt).toISOString(),
      startedAt: game.startedAt ? new Date(game.startedAt).toISOString() : null,
      endedAt: game.endedAt ? new Date(game.endedAt).toISOString() : null,
      timing: { awayAfterMs: this.#timing.awayAfterMs, endOfferAfterMs: this.#timing.endOfferAfterMs },
    };
  }

  #log(level, event, facts) {
    try { this.#logger?.[level]?.(event, facts); } catch { /* logging never breaks a game */ }
  }
}

export function createLiveChessService(options) {
  return new LiveChessService(options);
}

export default LiveChessService;
