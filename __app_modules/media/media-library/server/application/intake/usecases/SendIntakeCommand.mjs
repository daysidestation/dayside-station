/**
 * SendIntakeCommand use case — one transport command (play, pause, stop,
 * next, previous) back to a phone streaming to a hub.
 *
 * After the phone accepts, asks for an immediate observer tick (`refresh`)
 * so screens settle on the new state at once. A failed refresh is logged and
 * swallowed: the command itself already succeeded.
 *
 * Error policy:
 *   - ValidationError for an unknown command (router → 400); the gateway is
 *     never called.
 *   - EntityNotFoundError for an unknown source (router → 404).
 *   - The gateway's infrastructure error bubbles when the phone refuses.
 */

import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { IntakeCommand } from '../../../domain/intake/value-objects/IntakeCommand.mjs';

export class SendIntakeCommand {
  /** @type {import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway} */ #gateway;
  /** @type {(() => Promise<unknown>)|null} */ #refresh;
  /** @type {object} */ #logger;

  /**
   * @param {{
   *   gateway: import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway,
   *   refresh?: (() => Promise<unknown>)|null,
   *   logger?: object
   * }} deps
   */
  constructor({ gateway, refresh = null, logger } = {}) {
    if (!gateway) throw new Error('SendIntakeCommand: gateway required');
    this.#gateway = gateway;
    this.#refresh = refresh;
    this.#logger = logger || console;
  }

  /**
   * @param {string} sourceId
   * @param {string} command one of IntakeCommand.VALUES
   * @returns {Promise<{ ok: true }>}
   */
  async execute(sourceId, command) {
    const cmd = new IntakeCommand(command);
    const source = await this.#gateway.readSource(sourceId);
    if (!source) throw new EntityNotFoundError('IntakeSource', sourceId);
    await this.#gateway.send(sourceId, cmd.value);
    try {
      await this.#refresh?.();
    } catch (err) {
      this.#logger.debug?.('intake.command.refresh_failed', { sourceId, command: cmd.value, error: err?.message });
    }
    return { ok: true };
  }
}

export default SendIntakeCommand;
