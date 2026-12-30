import { isGameId, playedGameId } from '#shared/contracts/media/itemFormat.mjs';

const lower = (id) => String(id).toLowerCase();
const NOBODY = 'nobody';
const REFUSALS = Object.freeze({
  PLAYER_UNKNOWN: 'There is no such player in this household',
  PLAYER_NOT_YOURS: 'You can only start your own game, or your child\'s',
  GAME_OWNED: 'This game keeps one person\'s progress, so it can only be opened for that person',
  BAD_START: 'This game cannot be started from the beginning like that',
});
const NOT_HERE = 'Games are not allowed on this screen right now';
const refuse = (code) => ({ ok: false, code, error: REFUSALS[code] });

/**
 * Sending a game to a screen: what the game is, whose saved game the send opens, and the grant that lets the screen
 * open it. The load that carries it asks here and knows no emulator.
 */
export class SendGame {
  #catalog; #catalogSource; #libraryLink; #players; #sentGames; #authorizeStart; #pageOf; #logger;
  /**
   * @param {object} deps
   * @param {{ resolve: Function, getItem: Function }} deps.contentCatalog
   * @param {string} deps.catalogSource                                 the catalog source that holds the games
   * @param {(catalogId: string) => object|null} deps.libraryLink       emulatorLibraryLinks
   * @param {{ isMember: Function, mayStartFor: Function }} deps.players
   * @param {ReturnType<typeof import('./sentGames.mjs').createSentGames>} deps.sentGames
   * @param {(start: { contentId, deviceId, senderId }) => Promise<void>} deps.authorizeStart  rejects with the refusal's
   *   `code` and `status` (LaunchService)
   * @param {(deviceId: string) => string} deps.pageOf  the page of a device that shows what is sent to it now
   * @param {object} [deps.logger]
   */
  constructor({ contentCatalog, catalogSource, libraryLink, players, sentGames, authorizeStart, pageOf, logger = null }) {
    this.#catalog = contentCatalog;
    this.#catalogSource = catalogSource;
    this.#libraryLink = libraryLink;
    this.#players = players;
    this.#sentGames = sentGames;
    this.#authorizeStart = authorizeStart;
    this.#pageOf = pageOf;
    this.#logger = logger;
  }

  /**
   * @param {string} contentId  a game's id, in the catalog or as a screen reports it
   * @returns {Promise<null | { contentId: string, opensAs: string, title: string, catalogSystem: string, systemLabel: string,
   *   library: null | { system: string, gameId: string }, reportsAs: string[] }>}  null for a game the household does
   *   not have; `library` is null when the web library has no copy; `opensAs` is what a screen is told to show
   */
  async describe(contentId) {
    if (!isGameId(contentId)) return null;
    const catalogId = contentId.slice(contentId.indexOf(':') + 1);
    const id = `${this.#catalogSource}:${catalogId}`;
    const place = this.#catalog.resolve(id);
    const item = place && await this.#catalog.getItem(place);
    if (!item) return null;
    const link = this.#libraryLink(catalogId);
    const catalogSystem = item.metadata?.console ?? catalogId.split('/')[0];
    return {
      contentId: id, opensAs: `app:game/${catalogId}`, title: item.title, catalogSystem,
      systemLabel: item.metadata?.parentTitle ?? catalogSystem,
      library: link && { system: link.system, gameId: link.gameId },
      reportsAs: [playedGameId({ catalogId }), id],
    };
  }

  /**
   * May this person open this game there, and whose? When they may, the grant is on record before the screen hears of
   * the game. Asked again with the same `sendId` (a retry of the load) it is the same send.
   * @param {object} send
   * @param {string} send.contentId       as `describe` gives it
   * @param {string|null} send.senderId   the signed-in member on a device of their own, never a field of the request
   * @param {{ account: string|null, atHome: boolean }} [send.asker]  who is signed in there, also on a shared screen,
   *   and whether the request is from home; it decides whose game may be named, never whose hours apply
   * @param {string} [send.player]        a member id, or `nobody`; without one, the sender
   * @param {'resume'|'new'} [send.start]
   * @returns {Promise<{ ok: true, player: string|null } | { ok: false, code: string, error: string }>}
   */
  async admit({ deviceId, contentId, senderId = null, asker = null, player, start = 'resume', sendId }) {
    const catalogId = contentId.slice(contentId.indexOf(':') + 1);
    const link = this.#libraryLink(catalogId);
    const whose = this.#whose({ link, senderId, asker, player, start });
    if (!whose.ok) return this.#refused({ deviceId, contentId, sendId }, whose);
    const screenId = this.#pageOf(deviceId);
    try { await this.#authorizeStart({ contentId, deviceId: screenId, senderId }); } catch (error) {
      if (!error.code || ![403, 409].includes(error.status)) throw error;
      const words = error.message === error.code ? NOT_HERE : error.message;
      return this.#refused({ deviceId, contentId, sendId }, { ok: false, code: error.code, error: words });
    }
    this.#sentGames.record({ sendId, screenId, system: link.system, gameId: link.gameId, catalogId, player: whose.player, startedBy: senderId, start });
    this.#logger?.info?.('emulator.send.admitted', { sendId, deviceId, screenId, contentId, player: whose.player, startedBy: senderId, start });
    return whose;
  }

  /** Take a send back: it was refused, or its game did not open. */
  release(sendId) { this.#sentGames.revoke(sendId); }

  #refused(send, refusal) {
    this.#logger?.info?.('emulator.send.refused', { ...send, code: refusal.code });
    return refusal;
  }

  #whose({ link, senderId, asker, player: named, start }) {
    const mayStart = (id) => this.#players.mayStartFor(senderId ?? asker?.account ?? null, id, { atHome: asker?.atHome === true });
    if (named !== undefined && named !== NOBODY) {
      if (typeof named !== 'string' || !this.#players.isMember(named)) return refuse('PLAYER_UNKNOWN');
      if (!mayStart(named)) return refuse('PLAYER_NOT_YOURS');
    }
    // With nothing to save there is nobody's game to open, whoever is named or owns it.
    const player = !link.savesHere || named === NOBODY ? null : named ?? (senderId && mayStart(senderId) ? senderId : null);
    if (link.savesHere && link.saveOwner && (!player || lower(player) !== lower(link.saveOwner))) return refuse('GAME_OWNED');
    if (start !== 'resume' && !(start === 'new' && player)) return refuse('BAD_START');
    return { ok: true, player };
  }
}
