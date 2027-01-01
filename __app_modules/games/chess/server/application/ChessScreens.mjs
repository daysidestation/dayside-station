import { LiveChessError } from "./LiveChessService.mjs";

export const CHESS_SCREEN_TIMING = Object.freeze({
  /** How long each question about a screen may take. No answer by then counts as busy. */
  answerWithinMs: 4_000,
  /** Waking a TV and loading its page can take over a minute. */
  openWithinMs: 180_000,
  /** A loaded page says what it shows within a few seconds. */
  showsWithinMs: 45_000,
  lookEveryMs: 500,
  /** How long the result stays up. */
  goHomeAfterMs: 60_000,
});

/**
 * A live game on the screens of the house, for people to watch.
 *
 * NOTHING IS TAKEN OVER WITHOUT ASKING. A press asks at that moment what the screen is doing. Something playing, a
 * reading session, an arcade game or a call makes it busy, and so does any of them that cannot be read: "I could not
 * tell" is not "nobody is using it". A screen known to be off is free, unless something is being loaded on it: that one
 * is only just waking up. `replace` is the person saying
 * yes to taking it. Even then the load itself is refused while the screen is in a call.
 *
 * ONE PRESS AT A TIME per screen: a press holds the screen from before its first question until its answer, so two
 * people pressing together cannot both find it free.
 *
 * `show` answers once the screen is admitted, not once it is open, because no request can wait out a sleeping TV. The
 * opening goes on here and `list` says how it stands. A screen counts as open when it says itself that it shows this
 * game: a load can be reported as done with nothing on the screen, or be answered with the result of somebody else's.
 *
 * `goHomeAfterMs` after the game ends the screen goes home, once, and only if it still shows this game and is in no
 * call. That holds for every game it was sent: when another one fails to open, the board that stayed up still goes home,
 * at once if its time has passed meanwhile. What was sent where is in memory. So when a game ends, every screen that says
 * it shows the game counts as sent too, because the station may have started again since.
 */
export class ChessScreens {
  /** screenId → the press being answered: { gameId, replace, admitted }. */
  #asking = new Map();
  /** screenId → the game last sent there: { gameId, screenId, state: 'opening'|'open'|'failed', cancelled }. */
  #views = new Map();
  /** Every game sent to a screen, or found on one at its end, and not seen off yet: { gameId, screenId, due }. `due` waits for an opening to end. */
  #boards = new Set();
  /** screenId → settles when the last load there is over. The house takes one load per screen at a time. */
  #loads = new Map();
  #games; #screens; #busy; #scheduler; #clock; #logger; #timing;

  /**
   * @param {Object} deps
   * @param {{ get(id: string): Object }} deps.games  throws for a game nobody knows
   * @param {Object} deps.screens  list() → { id, name }[]; isOff(id) → true only when that is known;
   *   showing(id) → the game id on the screen, or null; load(id, gameId, { isCancelled }) → true when it was loaded;
   *   goHome(id) → { ok, code }, where code says why it did not
   * @param {Object} deps.busy  loading, playing, reading, arcade and call: (id) → true or false. Anything else counts as busy.
   * @param {Object} deps.scheduler  after, wait, withDeadline
   */
  constructor({ games, screens, busy, scheduler, clock = () => Date.now(), logger = null, timing = {} }) {
    this.#games = games;
    this.#screens = screens;
    this.#busy = busy;
    this.#scheduler = scheduler;
    this.#clock = clock;
    this.#logger = logger;
    this.#timing = { ...CHESS_SCREEN_TIMING, ...timing };
  }

  /** Every screen, and how this game stands on it: 'opening', 'open', 'failed' or null. */
  async list(gameId) {
    this.#games.get(gameId);
    return Promise.all(this.#screens.list().map(async ({ id, name }) => ({ id, name, state: await this.#stateOf(id, gameId) })));
  }

  async show(gameId, { screenId, replace = false } = {}) {
    if (this.#games.get(gameId).state === 'ended') throw new LiveChessError('game_over', 'This game is over');
    if (!this.#screens.list().some(({ id }) => id === screenId)) {
      throw new LiveChessError('no_such_screen', 'No such screen', { status: 404 });
    }
    const asking = this.#asking.get(screenId);
    if (asking && asking.gameId !== gameId) throw this.#refuse(screenId, gameId, ['another-press']);
    if (asking && (asking.replace || !replace)) {
      await asking.admitted;
      return this.list(gameId);
    }
    // The same game, and this person has already said yes: their press follows the one being answered.
    if (asking) {
      await asking.admitted.catch(() => {});
      return this.show(gameId, { screenId, replace });
    }
    const view = this.#views.get(screenId);
    if (view?.state === 'opening') {
      if (view.gameId === gameId) return this.list(gameId);
      if (!replace) throw this.#refuse(screenId, gameId, ['opening-another-game']);
    }
    const press = { gameId, replace };
    this.#asking.set(screenId, press);
    press.admitted = this.#admit(gameId, screenId, replace).finally(() => this.#asking.delete(screenId));
    await press.admitted;
    return this.list(gameId);
  }

  /** What the referee announces. Only the end of a game matters here. */
  changed(_event, game) {
    if (game?.state !== 'ended') return;
    for (const { id: screenId } of this.#screens.list()) {
      const board = { gameId: game.id, screenId, due: false };
      if (this.#screens.showing(screenId) === game.id && !this.#boardOf(board)) this.#boards.add(board);
    }
    for (const board of this.#boards) {
      if (board.gameId === game.id && !this.#isOpening(board.screenId, game.id)) this.#leaveLater(board);
    }
  }

  // --- internals ---

  async #stateOf(screenId, gameId) {
    // A page behind a dark panel still says what it shows.
    if (this.#screens.showing(screenId) === gameId && !await this.#isOff(screenId)) return 'open';
    const view = this.#views.get(screenId);
    return view?.gameId === gameId && view.state !== 'open' ? view.state : null;
  }

  async #admit(gameId, screenId, replace) {
    const [off, inUse] = await Promise.all([this.#isOff(screenId), this.#inUse(screenId)]);
    const view = { gameId, screenId, state: 'opening', cancelled: false };
    if (!off && this.#screens.showing(screenId) === gameId) {
      this.#take(view);
      this.#settled(view, 'open');
      return;
    }
    const because = off ? inUse.filter((kind) => kind.startsWith('loading')) : inUse;
    if (because.length && !replace) throw this.#refuse(screenId, gameId, because);
    this.#log('info', 'chess.screen.opening', { gameId, screenId, off, replaced: because });
    this.#take(view);
    void this.#open(view);
  }

  #take(view) {
    const before = this.#views.get(view.screenId);
    if (before) before.cancelled = true;
    this.#views.set(view.screenId, view);
    if (!this.#boardOf(view)) this.#boards.add({ gameId: view.gameId, screenId: view.screenId, due: false });
    // Its opening will not be settled any more, and its page may still come up.
    if (before?.state === 'opening' && this.#isOver(before.gameId)) this.#leaveLater(this.#boardOf(before));
  }

  #boardOf({ gameId, screenId }) {
    return [...this.#boards].find((board) => board.gameId === gameId && board.screenId === screenId);
  }

  #isOpening(screenId, gameId = null) {
    const view = this.#views.get(screenId);
    return view?.state === 'opening' && (!gameId || view.gameId === gameId);
  }

  async #open(view) {
    const { gameId, screenId } = view;
    const startedAt = this.#clock();
    const until = startedAt + this.#timing.openWithinMs;
    const isCancelled = () => view.cancelled || this.#clock() >= until;
    const inTime = (work) => this.#scheduler.withDeadline(work, { milliseconds: Math.max(0, until - this.#clock()) });
    let shows = false;
    try {
      await inTime(this.#loads.get(screenId));
      if (isCancelled()) return;
      const load = Promise.resolve().then(() => this.#screens.load(screenId, gameId, { isCancelled }));
      this.#loads.set(screenId, load.then(() => {}, () => {}));
      if (await inTime(load) === true) {
        const lookUntil = Math.min(until, this.#clock() + this.#timing.showsWithinMs);
        shows = this.#screens.showing(screenId) === gameId;
        while (!shows && !view.cancelled && this.#clock() < lookUntil) {
          await this.#scheduler.wait(this.#timing.lookEveryMs);
          shows = this.#screens.showing(screenId) === gameId;
        }
      }
    } catch (error) {
      this.#log('warn', 'chess.screen.load-failed', { gameId, screenId, error: error?.message });
    } finally {
      if (!view.cancelled) {
        this.#log(shows ? 'info' : 'warn', shows ? 'chess.screen.opened' : 'chess.screen.not-opened', { gameId, screenId, tookMs: this.#clock() - startedAt });
        this.#settled(view, shows ? 'open' : 'failed');
      }
    }
  }

  /** A game that ended while its screen was opening, or that the station has already forgotten, still gets its minute. */
  #settled(view, state) {
    view.state = state;
    if (this.#isOver(view.gameId)) this.#leaveLater(this.#boardOf(view));
    for (const board of this.#boards) if (board.due && board.screenId === view.screenId) this.#leaveNow(board);
  }

  #isOver(gameId) {
    try { return this.#games.get(gameId).state === 'ended'; } catch { return true; }
  }

  #leaveLater(board) {
    this.#scheduler.after(this.#timing.goHomeAfterMs, () => this.#leaveNow(board));
  }

  #leaveNow(board) {
    board.due = false;
    return this.#leave(board).catch((error) => {
      this.#log('warn', 'chess.screen.home-failed', { gameId: board.gameId, screenId: board.screenId, error: error?.message });
    });
  }

  async #leave(board) {
    const { gameId, screenId } = board;
    const inCall = await this.#ask('call', screenId);
    // Another game is on its way here. Whether this board stays up is known when that is over.
    if (this.#isOpening(screenId)) {
      board.due = true;
      return;
    }
    this.#boards.delete(board);
    if (this.#views.get(screenId)?.gameId === gameId) this.#views.delete(screenId);
    // Looked at last, so nothing somebody opened meanwhile is closed.
    if (inCall || this.#screens.showing(screenId) !== gameId) {
      this.#log('info', 'chess.screen.left-alone', { gameId, screenId, inCall });
      return;
    }
    const answer = await this.#screens.goHome(screenId);
    if (answer?.ok === true) this.#log('info', 'chess.screen.home', { gameId, screenId });
    else this.#log('warn', 'chess.screen.home-failed', { gameId, screenId, code: answer?.code ?? null });
  }

  async #isOff(screenId) {
    try { return await this.#inTime(() => this.#screens.isOff(screenId)) === true; } catch { return false; }
  }

  async #inUse(screenId) {
    return (await Promise.all(Object.keys(this.#busy).map((kind) => this.#ask(kind, screenId)))).filter(Boolean);
  }

  /** Null when the screen is certainly free of this kind of use. Otherwise its name, or that it could not be read. */
  async #ask(kind, screenId) {
    try {
      const answer = await this.#inTime(() => this.#busy[kind](screenId));
      if (answer === false) return null;
      if (answer === true) return kind;
    } catch (error) {
      this.#log('warn', 'chess.screen.unreadable', { screenId, kind, error: error?.message });
    }
    return `${kind}-unreadable`;
  }

  #inTime(read) {
    return this.#scheduler.withDeadline(Promise.resolve().then(read), { milliseconds: this.#timing.answerWithinMs });
  }

  #refuse(screenId, gameId, because) {
    this.#log('info', 'chess.screen.busy', { gameId, screenId, because });
    return new LiveChessError('screen_busy', 'This screen is in use');
  }

  #log(level, event, facts) { this.#logger?.[level]?.(event, facts); }
}

export default ChessScreens;
