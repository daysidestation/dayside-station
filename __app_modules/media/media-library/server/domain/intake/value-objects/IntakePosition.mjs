/**
 * IntakePosition Value Object
 * @module domains/media/intake/value-objects/IntakePosition
 *
 * A playback position reported by a phone: `ms` into the track, sampled at
 * `sampledAt` (epoch ms). `projectedMs` estimates the position at a later
 * time without another report. Immutable, value-equality semantics.
 */

import { ValidationError } from '#domains/core/errors/index.mjs';

const CODE = 'INVALID_INTAKE_POSITION';

function requireNonNegative(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(`IntakePosition.${field} must be a finite number >= 0`, {
      code: CODE, field, value
    });
  }
}

/**
 * IntakePosition value object.
 */
export class IntakePosition {
  /** @type {number} */ #ms;
  /** @type {number} */ #sampledAt;

  /**
   * @param {{ ms: number, sampledAt: number }} args
   */
  constructor({ ms, sampledAt } = {}) {
    requireNonNegative(ms, 'ms');
    requireNonNegative(sampledAt, 'sampledAt');
    this.#ms = ms;
    this.#sampledAt = sampledAt;
    Object.freeze(this);
  }

  /** @returns {number} */
  get ms() { return this.#ms; }
  /** @returns {number} epoch ms */
  get sampledAt() { return this.#sampledAt; }

  /**
   * Position at `now`: elapsed time is added only while playing, never
   * negative, and the result is clamped to `durationMs` when given.
   * @param {{ now: number, playing: boolean, durationMs?: number|null }} args
   * @returns {number}
   */
  projectedMs({ now, playing, durationMs = null }) {
    const elapsed = playing ? Math.max(0, now - this.#sampledAt) : 0;
    const projected = this.#ms + elapsed;
    return durationMs === null || durationMs === undefined
      ? projected
      : Math.min(projected, durationMs);
  }

  /**
   * @param {IntakePosition} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof IntakePosition
      && other.ms === this.#ms
      && other.sampledAt === this.#sampledAt;
  }
}

export default IntakePosition;
