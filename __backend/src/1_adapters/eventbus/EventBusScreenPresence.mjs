/**
 * EventBusScreenPresence — browsers running the Media app publish
 * `playback_state` frames under their registered identity (see
 * EventBusPlaybackStateRelay). Each one is also a sign of life for the screen
 * registry: it refreshes lastSeen, and registers a browser that plays. An idle
 * tab sends these frames too, and is reported as not playing.
 *
 * Only an identity matching the connection's own `identify` claim counts (the
 * same rule the relay applies), and each browser is reported at most once per
 * `intervalMs` (default 60 s), or at once when it starts to play.
 */
const PLAYING = new Set(['playing', 'buffering', 'stalled', 'loading']);

export class EventBusScreenPresence {
  #bus;
  #onSeen;
  #clock;
  #intervalMs;
  #logger;
  /** @type {Map<string, {at: number, playing: boolean}>} */
  #last = new Map();

  /**
   * @param {{eventBus: Object, onSeen: ({id, name, room, playing}) => Promise<void>, clock?: {now: Function}, intervalMs?: number, logger?: Object}} deps
   */
  constructor({ eventBus, onSeen, clock = Date, intervalMs = 60_000, logger = console }) {
    this.#bus = eventBus;
    this.#onSeen = onSeen;
    this.#clock = clock;
    this.#intervalMs = intervalMs;
    this.#logger = logger;
  }

  attach() {
    this.#bus.onClientMessage((connectionId, message) => {
      if (message?.topic !== 'playback_state' || !message.identity) return;
      const registered = this.#bus.getClientMeta?.(connectionId)?.clientId;
      if (!registered || message.identity.clientId !== registered) return;
      const id = `browser:${registered}`;
      const now = this.#clock.now();
      const last = this.#last.get(id);
      const playing = PLAYING.has(message.state) && message.connected !== false;
      if (last && now - last.at < this.#intervalMs && (last.playing || !playing)) return;
      this.#last.set(id, { at: now, playing });
      const name = typeof message.identity.name === 'string' ? message.identity.name : null;
      const room = typeof message.identity.room === 'string' ? message.identity.room : null;
      const fail = (error) => this.#logger.warn?.('eventbus.screen_presence.failed', { id, error: error?.message });
      try {
        Promise.resolve(this.#onSeen({ id, name, room, playing })).catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }
}

export default EventBusScreenPresence;
