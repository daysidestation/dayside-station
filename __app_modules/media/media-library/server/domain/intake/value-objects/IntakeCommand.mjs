/**
 * IntakeCommand Value Object
 * @module domains/media/intake/value-objects/IntakeCommand
 *
 * A transport command sent back to the phone that is streaming to a hub.
 * Immutable, value-equality semantics.
 */

import { ValidationError } from '#domains/core/errors/index.mjs';

/**
 * IntakeCommand value object.
 */
export class IntakeCommand {
  static VALUES = Object.freeze(['play', 'pause', 'stop', 'next', 'previous']);

  /** @type {string} */ #value;

  /**
   * @param {string} value - one of IntakeCommand.VALUES
   */
  constructor(value) {
    if (!IntakeCommand.VALUES.includes(value)) {
      throw new ValidationError(`IntakeCommand must be one of ${IntakeCommand.VALUES.join(', ')}`, {
        code: 'INVALID_INTAKE_COMMAND', field: 'command', value
      });
    }
    this.#value = value;
    Object.freeze(this);
  }

  /** @returns {string} */
  get value() { return this.#value; }

  /** @returns {string} */
  toString() { return this.#value; }

  /**
   * @param {IntakeCommand} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof IntakeCommand && other.value === this.#value;
  }
}

export default IntakeCommand;
