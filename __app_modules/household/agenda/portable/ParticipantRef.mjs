/**
 * A named person who takes part in an item: a household user or a guest.
 * The only module that builds or parses a participant ref. Shared by the
 * server and the browser; no clock, no I/O.
 *
 * Canonical spelling (the key everywhere): `<kind>:<id>`, kind `user` or `guest`.
 * A nameless seat (`anon:`) is not a participant ref and is refused.
 */
import { ValidationError } from './errors.mjs';

const KINDS = Object.freeze(['user', 'guest']);
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

function invalid(value, message = 'Invalid participant ref') {
  return new ValidationError(message, { code: 'invalid_participant_ref', field: 'participant', value });
}

export class ParticipantRef {
  #kind;
  #id;

  constructor(kind, id) {
    this.#kind = kind;
    this.#id = id;
    Object.freeze(this);
  }

  /** The ref of `kind` (`user` | `guest`) and `id`. */
  static of(kind, id) {
    if (!KINDS.includes(kind)) throw invalid(`${kind}:${id}`, 'Invalid participant kind');
    if (typeof id !== 'string' || !ID.test(id)) throw invalid(`${kind}:${id}`, 'Invalid participant id');
    return new ParticipantRef(kind, id);
  }

  /** `user:<id>` or `guest:<id>`. */
  static parse(text) {
    if (typeof text !== 'string') throw invalid(text);
    const colon = text.indexOf(':');
    if (colon < 0) throw invalid(text);
    const kind = text.slice(0, colon);
    const id = text.slice(colon + 1);
    if (!KINDS.includes(kind) || !ID.test(id)) throw invalid(text);
    return new ParticipantRef(kind, id);
  }

  /** `parse`, or null for text that is not a participant ref. */
  static tryParse(text) {
    try {
      return ParticipantRef.parse(text);
    } catch (error) {
      if (error instanceof ValidationError) return null;
      throw error;
    }
  }

  /** The ref of a person record `{kind, id}`. */
  static fromPerson(person) {
    return ParticipantRef.of(person?.kind, person?.id);
  }

  get kind() { return this.#kind; }
  get id() { return this.#id; }

  toString() { return `${this.#kind}:${this.#id}`; }

  toJSON() { return this.toString(); }

  equals(other) {
    return other instanceof ParticipantRef && other.kind === this.#kind && other.id === this.#id;
  }

  /** The id an item's runtime knows the person by: a user's bare id, `guest:<id>` for a guest. */
  runtimeId() { return this.#kind === 'user' ? this.#id : this.toString(); }

  /** The program's `people[].id` form: `user-<id>`, `guest-<id>`. */
  entryKey() { return `${this.#kind}-${this.#id}`; }
}
