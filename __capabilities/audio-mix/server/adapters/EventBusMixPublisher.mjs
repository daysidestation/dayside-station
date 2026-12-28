/**
 * EventBusMixPublisher — `MixChanged` goes out on `device-mix:<deviceId>`
 * as `{ type: 'mix-changed', mix: <view>, change }` for the screen's runtime
 * and the phone (a content trim's change is `kind: 'content-trim'`, logged
 * `audio-mix.content-trim.changed`); `MixRefused` is only logged. A bus failure is logged and
 * never fails the change that was already saved.
 */
import { DEVICE_MIX_TOPIC } from '#shared/contracts/media/topics.mjs';
import { IMixEventPublisher } from '../application/ports/IMixEventPublisher.mjs';

export class EventBusMixPublisher extends IMixEventPublisher {
  #eventBus;
  #logger;

  #pagesOf;

  /** @param {(deviceId: string) => string[]} [deps.pagesOf] further pages of a device, each of which listens under its own id */
  constructor({ eventBus, pagesOf = () => [], logger = console }) {
    super();
    this.#eventBus = eventBus;
    this.#pagesOf = pagesOf;
    this.#logger = logger;
  }

  changed({ deviceId, view, change }) {
    if (change?.kind === 'content-trim') {
      this.#logger.info?.('audio-mix.content-trim.changed', {
        deviceId, selector: change.selector, db: change.db, previous: change.previous ?? null, origin: change.origin ?? null,
      });
    } else {
      this.#logger.info?.('audio-mix.changed', {
        deviceId,
        channel: change?.channel ?? null,
        level: change?.level ?? null,
        muted: change?.muted ?? null,
        previous: change?.previous ?? null,
        origin: change?.origin ?? null,
        revision: change?.revision ?? null,
      });
    }
    try {
      for (const id of [deviceId, ...this.#pagesOf(deviceId)]) this.#eventBus?.broadcast?.(DEVICE_MIX_TOPIC(id), { type: 'mix-changed', mix: view, change });
    } catch (err) {
      this.#logger.warn?.('audio-mix.broadcast-failed', { deviceId, error: err?.message ?? String(err) });
    }
  }

  refused({ deviceId, channel, code, origin }) {
    this.#logger.info?.('audio-mix.refused', { deviceId, channel, code, origin });
  }
}

export default EventBusMixPublisher;
