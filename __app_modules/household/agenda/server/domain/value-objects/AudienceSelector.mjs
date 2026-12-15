/**
 * Who of the people present an item is for: everyone, only some, or all but some.
 * JSON: `{all: true}` | `{only: [ref]}` | `{except: [ref]}`.
 */
import { ParticipantRef, ValidationError } from '../ids.mjs';

const MODES = Object.freeze(['all', 'only', 'except']);

function invalid(value, message = 'Invalid audience') {
  return new ValidationError(message, { code: 'invalid_audience', field: 'audience', value });
}

function toRef(ref) {
  return ref instanceof ParticipantRef ? ref : ParticipantRef.parse(ref);
}

export class AudienceSelector {
  #mode;
  #refs;

  constructor(mode, refs) {
    this.#mode = mode;
    this.#refs = Object.freeze(refs);
    Object.freeze(this);
  }

  static all() { return new AudienceSelector('all', []); }

  /** Only these people (refs or ref strings). */
  static only(refs) { return AudienceSelector.#listed('only', refs); }

  /** Everyone but these people (refs or ref strings). */
  static except(refs) { return AudienceSelector.#listed('except', refs); }

  static #listed(mode, refs) {
    if (!Array.isArray(refs)) throw invalid({ [mode]: refs });
    return new AudienceSelector(mode, refs.map(toRef));
  }

  /** A selector read from its JSON; undefined or null is everyone. */
  static from(json) {
    if (json instanceof AudienceSelector) return json;
    if (json === undefined || json === null) return AudienceSelector.all();
    if (typeof json !== 'object' || Array.isArray(json)) throw invalid(json);
    const keys = Object.keys(json);
    if (keys.length !== 1 || !MODES.includes(keys[0])) throw invalid(json);
    const [mode] = keys;
    if (mode === 'all') {
      if (json.all !== true) throw invalid(json);
      return AudienceSelector.all();
    }
    return AudienceSelector.#listed(mode, json[mode]);
  }

  /** `all`, `only` or `except`. */
  get mode() { return this.#mode; }
  get refs() { return this.#refs; }

  /** The people of `refs` this selector keeps, in their input order. */
  apply(refs) {
    if (this.#mode === 'all') return [...refs];
    const listed = new Set(this.#refs.map(String));
    const keep = this.#mode === 'only';
    return refs.filter((ref) => listed.has(String(ref)) === keep);
  }

  /** The selector as plain data; the adapters store this. */
  toPlain() {
    return this.#mode === 'all' ? { all: true } : { [this.#mode]: this.#refs.map(String) };
  }
}
