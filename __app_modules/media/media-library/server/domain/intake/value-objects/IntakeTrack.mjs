/**
 * IntakeTrack Value Object
 * @module domains/media/intake/value-objects/IntakeTrack
 *
 * The track a phone reports while it streams audio to a playback hub as if
 * the hub were a speaker: title (required), artist, album, and length.
 * Immutable, value-equality semantics.
 */

import { ValidationError } from '#domains/core/errors/index.mjs';

const CODE = 'INVALID_INTAKE_TRACK';

/** null/undefined/'' → null; other strings kept; anything else throws. */
function optionalText(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new ValidationError(`IntakeTrack.${field} must be a string or null`, {
      code: CODE, field, value
    });
  }
  return value.length === 0 ? null : value;
}

/**
 * IntakeTrack value object.
 */
export class IntakeTrack {
  /** @type {string} */ #title;
  /** @type {string|null} */ #artist;
  /** @type {string|null} */ #album;
  /** @type {number|null} */ #durationMs;

  /**
   * @param {{ title: string, artist?: string|null, album?: string|null, durationMs?: number|null }} args
   */
  constructor({ title, artist = null, album = null, durationMs = null } = {}) {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new ValidationError('IntakeTrack.title must be a non-empty string', {
        code: CODE, field: 'title', value: title
      });
    }
    if (durationMs !== null && durationMs !== undefined
      && !(typeof durationMs === 'number' && Number.isInteger(durationMs) && durationMs >= 0)) {
      throw new ValidationError('IntakeTrack.durationMs must be an integer >= 0 or null', {
        code: CODE, field: 'durationMs', value: durationMs
      });
    }
    this.#title = title.trim();
    this.#artist = optionalText(artist, 'artist');
    this.#album = optionalText(album, 'album');
    this.#durationMs = durationMs ?? null;
    Object.freeze(this);
  }

  /** @returns {string} */
  get title() { return this.#title; }
  /** @returns {string|null} */
  get artist() { return this.#artist; }
  /** @returns {string|null} */
  get album() { return this.#album; }
  /** @returns {number|null} */
  get durationMs() { return this.#durationMs; }

  /**
   * @param {IntakeTrack} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof IntakeTrack
      && other.title === this.#title
      && other.artist === this.#artist
      && other.album === this.#album
      && other.durationMs === this.#durationMs;
  }

  /**
   * Plain, frozen view of the track. Deliberately not toJSON(): domain
   * objects do not define their serialized form (audit rule domains-tojson).
   * @returns {{ title: string, artist: string|null, album: string|null, durationMs: number|null }}
   */
  toSnapshot() {
    return Object.freeze({
      title: this.#title,
      artist: this.#artist,
      album: this.#album,
      durationMs: this.#durationMs
    });
  }
}

export default IntakeTrack;
