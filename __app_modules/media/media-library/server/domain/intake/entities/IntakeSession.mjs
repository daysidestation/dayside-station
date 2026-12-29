/**
 * IntakeSession Entity
 * @module domains/media/intake/entities/IntakeSession
 *
 * A phone streaming audio to a playback hub as if the hub were a speaker.
 * The hub reports the phone's media session (an "observation"); this entity
 * holds the latest one so a screen can show title, artist and progress.
 *
 * Identity: `sourceId` (the phone's slug).
 *
 * Observation shape (from the hub, already parsed):
 *   { status, positionMs, track: { title, artist, album, durationMs }, sampledAt }
 * or null when nothing is playing.
 *
 * Immutability: `observe(observation)` returns a NEW session (or the same
 * instance when nothing differs); the receiver is never mutated.
 */

import { ValidationError } from '#domains/core/errors/index.mjs';
import { IntakeTrack } from '../value-objects/IntakeTrack.mjs';
import { IntakePosition } from '../value-objects/IntakePosition.mjs';

const CODE = 'INVALID_INTAKE_SESSION';
const SOURCE_ID = /^[a-z0-9-]+$/;
const TRANSPORTS = Object.freeze(['playing', 'paused', 'stopped']);
const SEEKING = Object.freeze(['forward-seek', 'reverse-seek']);

/**
 * Reported status → transport. Seeking counts as playing; anything else
 * unknown (error, null, a status this code has not seen) counts as paused.
 * @param {*} status
 * @returns {'playing'|'paused'|'stopped'}
 */
function toTransport(status) {
  if (TRANSPORTS.includes(status)) return status;
  if (SEEKING.includes(status)) return 'playing';
  return 'paused';
}

/** @returns {boolean} the observation names a track */
function hasTitle(observation) {
  const title = observation?.track?.title;
  return typeof title === 'string' && title.trim().length > 0;
}

/** AVRCP reports 0xFFFFFFFF (and some phones more) for "not supported". */
const AVRCP_UNKNOWN = 0xFFFFFFFF;

/**
 * Reported duration → ms or null. 0 and >= 0xFFFFFFFF mean unknown; a
 * fractional value is rounded. Anything else odd is left for IntakeTrack
 * to reject.
 */
function toDurationMs(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  if (value === 0 || value >= AVRCP_UNKNOWN) return null;
  return Math.round(value);
}

/** Reported position → ms; null and >= 0xFFFFFFFF mean 0. */
function toPositionMs(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' && value >= AVRCP_UNKNOWN) return 0;
  return value;
}

/** Observation → constructor parts (caller has checked hasTitle). */
function partsFrom(observation) {
  const { title, artist = null, album = null, durationMs = null } = observation.track;
  return {
    transport: toTransport(observation.status),
    track: new IntakeTrack({ title, artist, album, durationMs: toDurationMs(durationMs) }),
    position: new IntakePosition({
      ms: toPositionMs(observation.positionMs),
      sampledAt: observation.sampledAt
    })
  };
}

/**
 * IntakeSession entity.
 */
export class IntakeSession {
  static TRANSPORTS = TRANSPORTS;
  /** While playing, an observation within this of the projection is poll noise. */
  static UNCHANGED_TOLERANCE_MS = 1500;
  /** While playing, an observation further than this from the projection is a seek. */
  static SEEK_THRESHOLD_MS = 3000;

  /** @type {string} */ #sourceId;
  /** @type {string} */ #sourceName;
  /** @type {'playing'|'paused'|'stopped'} */ #transport;
  /** @type {IntakeTrack} */ #track;
  /** @type {IntakePosition} */ #position;

  /**
   * @param {{
   *   sourceId: string, sourceName: string,
   *   transport: 'playing'|'paused'|'stopped',
   *   track: IntakeTrack, position: IntakePosition
   * }} args
   */
  constructor({ sourceId, sourceName, transport, track, position } = {}) {
    if (typeof sourceId !== 'string' || !SOURCE_ID.test(sourceId)) {
      throw new ValidationError('IntakeSession.sourceId must match /^[a-z0-9-]+$/', {
        code: CODE, field: 'sourceId', value: sourceId
      });
    }
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
      throw new ValidationError('IntakeSession.sourceName must be a non-empty string', {
        code: CODE, field: 'sourceName', value: sourceName
      });
    }
    if (!TRANSPORTS.includes(transport)) {
      throw new ValidationError(`IntakeSession.transport must be one of ${TRANSPORTS.join(', ')}`, {
        code: CODE, field: 'transport', value: transport
      });
    }
    if (!(track instanceof IntakeTrack)) {
      throw new ValidationError('IntakeSession.track must be an IntakeTrack', {
        code: CODE, field: 'track', value: track
      });
    }
    if (!(position instanceof IntakePosition)) {
      throw new ValidationError('IntakeSession.position must be an IntakePosition', {
        code: CODE, field: 'position', value: position
      });
    }
    this.#sourceId = sourceId;
    this.#sourceName = sourceName;
    this.#transport = transport;
    this.#track = track;
    this.#position = position;
    Object.freeze(this);
  }

  /**
   * @param {{ sourceId: string, sourceName: string, observation: object|null }} args
   * @returns {IntakeSession|null} null when there is no observation or no title
   */
  static fromObservation({ sourceId, sourceName, observation }) {
    if (!hasTitle(observation)) return null;
    return new IntakeSession({ sourceId, sourceName, ...partsFrom(observation) });
  }

  /** @returns {string} */
  get sourceId() { return this.#sourceId; }
  /** @returns {string} */
  get sourceName() { return this.#sourceName; }
  /** @returns {'playing'|'paused'|'stopped'} */
  get transport() { return this.#transport; }
  /** @returns {IntakeTrack} */
  get track() { return this.#track; }
  /** @returns {IntakePosition} */
  get position() { return this.#position; }

  /**
   * Fold a new observation into the session.
   *
   * The hub stamps a new sampledAt on every poll, so position is judged
   * against what this session already predicts:
   *   - transport or track differs → 'changed'
   *   - not playing: same ms → 'unchanged'; other ms → 'changed' (seek)
   *   - playing: distance from projectedPositionMs(observation.sampledAt)
   *       <= UNCHANGED_TOLERANCE_MS → 'unchanged' (keeps the old anchor so
   *       the projection stays continuous)
   *       >  SEEK_THRESHOLD_MS      → 'changed' (seek)
   *       otherwise                 → 'progressed' (re-anchored on the observation)
   * 'unchanged' returns this same instance.
   *
   * Throws ValidationError on a malformed observation (e.g. no sampledAt).
   * @param {object|null} observation
   * @returns {{ kind: 'unchanged'|'progressed'|'changed'|'ended', session: IntakeSession|null }}
   */
  observe(observation) {
    if (!hasTitle(observation)) return { kind: 'ended', session: null };
    const next = partsFrom(observation);
    const replace = (kind) => ({
      kind,
      session: new IntakeSession({ sourceId: this.#sourceId, sourceName: this.#sourceName, ...next })
    });
    if (next.transport !== this.#transport || !next.track.equals(this.#track)) return replace('changed');
    if (this.#transport !== 'playing') {
      return next.position.ms === this.#position.ms
        ? { kind: 'unchanged', session: this }
        : replace('changed');
    }
    const drift = Math.abs(next.position.ms - this.projectedPositionMs(next.position.sampledAt));
    if (drift <= IntakeSession.UNCHANGED_TOLERANCE_MS) return { kind: 'unchanged', session: this };
    return replace(drift > IntakeSession.SEEK_THRESHOLD_MS ? 'changed' : 'progressed');
  }

  /**
   * @param {number} now epoch ms
   * @returns {number}
   */
  projectedPositionMs(now) {
    return this.#position.projectedMs({
      now,
      playing: this.#transport === 'playing',
      durationMs: this.#track.durationMs
    });
  }

  /**
   * Plain, frozen view for screens and transport.
   * @param {number} now epoch ms
   */
  toSnapshot(now) {
    return Object.freeze({
      sourceId: this.#sourceId,
      sourceName: this.#sourceName,
      transport: this.#transport,
      track: this.#track.toSnapshot(),
      positionMs: Math.round(this.projectedPositionMs(now)),
      sampledAt: this.#position.sampledAt
    });
  }
}

export default IntakeSession;
