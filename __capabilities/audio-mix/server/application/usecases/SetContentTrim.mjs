/**
 * SetContentTrim — a person sets the loudness of what is playing from the
 * screen's own volume control: one content trim (a show's, an episode's, a
 * playlist's) is written, whatever it held.
 *
 * Content trims are the household's, not one device's, but the change is
 * made from a screen with a mix (unknown device: DEVICE_NOT_FOUND; a device
 * with no mix: NO_MIX), answers that screen's view with the new trim, and
 * goes out on its topic as a `kind: 'content-trim'` change (no channel, so
 * no toast). Logged `audio-mix.content-trim.changed {selector, db, previous, origin}`.
 */
import { isMixOrigin } from '#shared/contracts/audio-mix/channels.mjs';
import { MIX_REFUSAL_CODES, isContentTrimValue } from '#shared/contracts/audio-mix/mixCommand.mjs';

export class SetContentTrim {
  #access;
  #publisher;

  constructor({ access, publisher }) {
    this.#access = access;
    this.#publisher = publisher;
  }

  /**
   * @param {{deviceId: string, selector: string, db: number, origin?: string}} input
   * @returns {Promise<{ok: true, selector: string, db: number, previous: number|null, view: object} | {ok: false, code: string}>}
   */
  async execute({ deviceId, selector, db, origin = 'local-touch' }) {
    if (!isMixOrigin(origin) || !isContentTrimValue({ selector, db })) return { ok: false, code: MIX_REFUSAL_CODES.INVALID_VALUE };
    const outcome = await this.#access.withMix(deviceId, async ({ mix, settings }) => {
      const set = await this.#access.setContentTrim(selector, db);
      if (!set?.ok) return { result: { refused: set?.code ?? 'TRIMS_UNREADABLE' } };
      return { result: { set, view: await this.#access.viewOf(mix, settings) } };
    });
    if (outcome.ok === false) return outcome; // DEVICE_NOT_FOUND | NO_MIX
    if (outcome.refused) return { ok: false, code: outcome.refused };
    const { set, view } = outcome;
    this.#publisher.changed({
      deviceId,
      view,
      change: { kind: 'content-trim', channel: null, selector, db: set.db, previous: set.previous, origin, revision: view.revision ?? null },
    });
    return { ok: true, selector, db: set.db, previous: set.previous, view };
  }
}

export default SetContentTrim;
