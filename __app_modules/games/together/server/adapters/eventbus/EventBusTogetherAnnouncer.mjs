import { TOGETHER_TOPIC } from '../../../../../../shared/contracts/games/together.mjs';

/**
 * Puts each invitation change on the house event bus: `{ event, invitation }`
 * on `game-together`, and a screen's own view of its queue as
 * `{ event: 'screen', screenId, state }`. A screen that subscribes is sent
 * every open invitation at once (`replay: true`), so a screen that wakes or
 * reconnects mid-invitation starts from the truth.
 *
 * Best-effort: a lost broadcast is caught up by the screens' own reads, so a
 * transport error is logged and never fails the invitation.
 */
export class EventBusTogetherAnnouncer {
  #bus; #open; #forScreen; #logger;

  /**
   * @param {Object} deps
   * @param {Object} deps.eventBus  broadcast(topic, payload) [, onClientSubscription, sendToClient]
   * @param {() => Object[]} [deps.open]  the invitations to replay to a new subscriber
   * @param {(screenId: string) => Object} [deps.forScreen]  a screen's queue, for `screenChanged`
   */
  constructor({ eventBus, open = null, forScreen = null, logger = null }) {
    if (!eventBus?.broadcast) throw new Error('EventBusTogetherAnnouncer requires an eventBus with broadcast()');
    this.#bus = eventBus;
    this.#open = open;
    this.#forScreen = forScreen;
    this.#logger = logger;
    if (open && eventBus.onClientSubscription && eventBus.sendToClient) {
      eventBus.onClientSubscription((clientId, topics) => this.#replay(clientId, topics));
    }
  }

  changed(event, invitation) {
    try {
      this.#bus.broadcast(TOGETHER_TOPIC, { event, invitation });
    } catch (error) {
      this.#logger?.warn?.('together.broadcast-failed', { event, id: invitation?.id, error: error.message });
    }
  }

  screenChanged(screenId) {
    try {
      this.#bus.broadcast(TOGETHER_TOPIC, { event: 'screen', screenId, state: this.#forScreen?.(screenId) ?? null });
    } catch (error) {
      this.#logger?.warn?.('together.broadcast-failed', { event: 'screen', screenId, error: error.message });
    }
  }

  #replay(clientId, topics) {
    if (!(topics || []).includes(TOGETHER_TOPIC)) return;
    try {
      for (const invitation of this.#open() || []) {
        this.#bus.sendToClient(clientId, {
          topic: TOGETHER_TOPIC,
          timestamp: new Date().toISOString(),
          event: 'replay',
          replay: true,
          invitation,
        });
      }
    } catch (error) {
      this.#logger?.warn?.('together.replay-failed', { clientId, error: error.message });
    }
  }
}

export default EventBusTogetherAnnouncer;
