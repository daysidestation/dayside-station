/**
 * The game part of a load: may this game open on that screen, and what became of it. Devices know no emulator: what a
 * game is, whose it is and the grant that lets a screen open it come through the `games` port.
 *
 * @module applications/devices/services
 */
import { gameRuntime } from '#shared-contracts/media/capabilities.mjs';
import { ERROR_CODES } from '#shared-contracts/media/errors.mjs';
import { gameStartFailure } from '#shared-contracts/media/gameStartFailures.mjs';
import { formatOf, isGameId, meterDeviceId } from '#shared-contracts/media/itemFormat.mjs';
import { isDisplayQuery } from './wakeAndLoadQuery.mjs';

/** A screen answers for a game once it has read it, and one that shows a game saves it before it opens anything. */
export const GAME_ACK_TIMEOUT_MS = 15_000;
/** How long a load waits for the screen to show what it was told to. */
export const OUTCOME_TIMEOUT_MS = 90_000;

/** The last screen state that shows a game: it saves before anything else opens. */
export const showsGame = (snapshot) => !!snapshot?.currentItem && formatOf(snapshot.currentItem) === 'game';

/**
 * @typedef {object} GamePort
 * @property {(contentId: string) => Promise<object|null>} describe  `{ contentId, opensAs, title, catalogSystem, systemLabel,
 *   library: { system, gameId }|null, reportsAs }`, or null for a game the household does not have
 * @property {(send: object) => Promise<{ ok: true } | { ok: false, code: string, error: string }>} admit  leaves the grant
 * @property {(sendId: string) => void} release  takes it back
 */
export class GameLoads {
  #games; #liveness; #meterIdOf; #newSendId; #logger;
  #underway = new Set();

  /**
   * @param {object} deps
   * @param {GamePort|null} deps.games  null: this station sends no games
   * @param {object|null} deps.liveness  CommandHandlerLivenessService: what a screen said it runs
   * @param {(deviceId: string) => string} deps.pageOf  the page of a device that shows what is sent to it now
   */
  constructor({ games, liveness, pageOf, newSendId, logger }) {
    this.#games = games;
    this.#liveness = liveness;
    this.#meterIdOf = (deviceId) => meterDeviceId(pageOf(deviceId));
    this.#newSendId = newSendId;
    this.#logger = logger;
  }

  /** The game a load sends, or null when it is no game's. @returns {GameLoad|null} */
  of(deviceId, query, { senderId = null, asker = null, sendId = null } = {}) {
    if (!this.#games || !isDisplayQuery(query) || !isGameId(query.display)) return null;
    return new GameLoad({
      deviceId, query, senderId, asker, sendId: sendId ?? this.#newSendId(), again: sendId !== null, games: this.#games,
      cannotRun: (game) => this.#cannotRun(deviceId, game), underway: this.#underway,
    });
  }

  /** Why this screen does not run the game, by what it said now or, when it is off, last. Only pages are sent games. */
  #cannotRun(deviceId, { library, catalogSystem, systemLabel }) {
    const said = this.#liveness?.capabilitiesOf?.(deviceId)?.games ?? this.#liveness?.lastGameWordsOf?.(deviceId) ?? null;
    if (!said) return 'This screen has not said which games it runs';
    const runtimeOf = (system) => gameRuntime({ games: said }, system);
    const onPage = library && runtimeOf(library.system);
    if (onPage === 'web') return null;
    return !library || onPage || runtimeOf(catalogSystem)
      ? 'No copy of this game for this kind of screen yet' : `Cannot run ${systemLabel} games`;
  }

  /**
   * A screen says a game did not start there.
   * @param {{ deviceId: string, contentId: string, code: string }} report  `deviceId` is the id the page meters with
   */
  startFailed({ deviceId, contentId, code }) {
    const load = [...this.#underway].findLast((one) => one.reached && one.isGame(contentId) && this.#meterIdOf(one.deviceId) === meterDeviceId(deviceId));
    if (!load) return;
    this.#logger.warn?.('wake-and-load.game.start-failed', { deviceId: load.deviceId, contentId, code });
    load.fail({ code, ...(gameStartFailure(code) ?? gameStartFailure('CORE_FAILED')) });
  }
}

/** One game on its way to one screen, from the question whether it may until its outcome is known. */
class GameLoad {
  #query; #senderId; #asker; #again; #games; #cannotRun; #underway;
  #game = null; #failure = null; #onFailed = null;

  constructor({ deviceId, query, senderId, asker, sendId, again, games, cannotRun, underway }) {
    this.deviceId = deviceId;
    this.sendId = sendId;
    /** Whether the screen may have opened it: something went out that it did not refuse. */
    this.reached = false;
    /** Whether the same send is tried again later. */
    this.retrying = false;
    this.#query = query;
    this.#senderId = senderId;
    this.#asker = asker;
    this.#again = again;
    this.#games = games;
    this.#cannotRun = cannotRun;
    this.#underway = underway;
  }

  /** What the screen is told to show. Whose game it is stays here. */
  get contentQuery() { return { display: this.#game.opensAs }; }
  get reportsAs() { return this.#game.reportsAs; }

  /** Asked before anything is switched on. @returns {Promise<{ code: string, error: string }|null>} the refusal */
  async refusal() {
    this.#game = await this.#games.describe(this.#query.display);
    if (!this.#game) return { code: ERROR_CODES.CONTENT_NOT_FOUND, error: gameStartFailure('NO_COPY').title };
    const cannot = this.#cannotRun(this.#game);
    if (cannot) return { code: 'UNSUPPORTED', error: cannot };
    const { player, start } = this.#query;
    const answer = await this.#games.admit({ deviceId: this.deviceId, contentId: this.#game.contentId, senderId: this.#senderId, asker: this.#asker, player, start, sendId: this.sendId });
    if (!answer.ok) return { code: answer.code, error: answer.error };
    this.#underway.add(this);
    return null;
  }

  isGame(contentId) { return this.#game.reportsAs.includes(contentId); }

  /** Whether a screen's state shows this game open. */
  isOpen(snapshot) {
    return showsGame(snapshot) && ['playing', 'paused'].includes(snapshot.state) && this.isGame(snapshot.currentItem.contentId);
  }

  /** @param {(failure: { code, title, detail }) => void} listener  told at once when the screen has said so already */
  onFailed(listener) {
    this.#onFailed = listener;
    if (this.#failure) listener(this.#failure);
  }

  fail(failure) {
    this.#failure = failure;
    this.over();
    this.#games.release(this.sendId);
    this.#onFailed?.(failure);
  }

  /** Nothing more is awaited of the screen. */
  over() { this.#underway.delete(this); }

  /** The load ended without it: the send is taken back, unless the game may be open or the send is tried again. */
  lost() {
    // A retry that is refused still holds the grant of the first try.
    const held = this.#underway.delete(this) || this.#again;
    if (held && !this.reached && !this.retrying) this.#games.release(this.sendId);
  }
}
