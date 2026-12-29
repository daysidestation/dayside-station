/**
 * OpenIntakeStream use case — the audio a phone is streaming to a hub, for a
 * screen to play.
 *
 * Error policy: EntityNotFoundError for an unknown source (router → 404);
 * the gateway's infrastructure error bubbles.
 */

import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

export class OpenIntakeStream {
  /** @type {import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway} */ #gateway;

  /**
   * @param {{ gateway: import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway }} deps
   */
  constructor({ gateway } = {}) {
    if (!gateway) throw new Error('OpenIntakeStream: gateway required');
    this.#gateway = gateway;
  }

  /**
   * @param {string} sourceId
   * @param {{ signal?: AbortSignal }} [options] aborting ends the stream
   * @returns {Promise<{ stream: import('node:stream').Readable, contentType: string }>}
   */
  async execute(sourceId, { signal } = {}) {
    const source = await this.#gateway.readSource(sourceId);
    if (!source) throw new EntityNotFoundError('IntakeSource', sourceId);
    return this.#gateway.openStream(sourceId, { signal });
  }
}

export default OpenIntakeStream;
