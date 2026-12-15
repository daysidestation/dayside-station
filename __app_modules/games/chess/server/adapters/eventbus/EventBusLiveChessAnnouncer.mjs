import { LIVE_CHESS_TOPIC } from "../../../portable/liveChess.mjs";

/**
 * Puts each live-chess change on the house event bus: the whole game on
 * `chess-live`, as `{ event, game }`. A screen that subscribes is sent every
 * game being offered or played at once (`replay: true`), so a tablet page that
 * opens mid-offer, or a socket that reconnects mid-game, starts from the truth
 * rather than waiting for the next move.
 *
 * Best-effort: a lost broadcast is caught up by the screens' own reads, so a
 * transport error is logged and never fails the game.
 */
export class EventBusLiveChessAnnouncer {
  #bus; #games; #logger;

  /**
   * @param {Object} deps
   * @param {Object} deps.eventBus   broadcast(topic, payload) [, onClientSubscription, sendToClient]
   * @param {() => Object[]} [deps.games]  the games to replay to a new subscriber
   */
  constructor({ eventBus, games = null, logger = null }) {
    if (!eventBus?.broadcast) throw new Error('EventBusLiveChessAnnouncer requires an eventBus with broadcast()');
    this.#bus = eventBus;
    this.#games = games;
    this.#logger = logger;
    if (games && eventBus.onClientSubscription && eventBus.sendToClient) {
      eventBus.onClientSubscription((clientId, topics) => this.#replay(clientId, topics));
    }
  }

  changed(event, game) {
    try {
      this.#bus.broadcast(LIVE_CHESS_TOPIC, { event, game });
    } catch (error) {
      this.#logger?.warn?.('chess.live.broadcast-failed', { event, gameId: game?.id, error: error.message });
    }
  }

  #replay(clientId, topics) {
    if (!(topics || []).includes(LIVE_CHESS_TOPIC)) return;
    try {
      for (const game of this.#games() || []) {
        if (game.state === 'ended') continue;
        this.#bus.sendToClient(clientId, {
          topic: LIVE_CHESS_TOPIC,
          timestamp: new Date().toISOString(),
          event: 'replay',
          replay: true,
          game,
        });
      }
    } catch (error) {
      this.#logger?.warn?.('chess.live.replay-failed', { clientId, error: error.message });
    }
  }
}

export default EventBusLiveChessAnnouncer;
