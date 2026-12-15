/**
 * Where an item sits on one date, relative to the series order (O4):
 * `{section, after}`, `after` being an item id, `start`, or (absent) the end
 * of the section. An anchor that no longer exists is not an error here; the
 * resolver puts the item at the end of its section and reports it.
 * `section` null is the last section.
 */
import { ValidationError } from '../ids.mjs';
import { ItemId } from './ItemId.mjs';

const invalid = (field, value) => new ValidationError('Invalid placement', { code: 'invalid_placement', field, value });

export class Placement {
  #section;
  #after;

  constructor(section, after) {
    this.#section = section;
    this.#after = after;
    Object.freeze(this);
  }

  static from(input) {
    if (input instanceof Placement) return input;
    if (!input || typeof input !== 'object') throw invalid('placement', input);
    const section = input.section ?? null;
    if (section !== null && (typeof section !== 'string' || !section)) throw invalid('placement.section', input.section);
    let after = 'end';
    if (input.after === 'start') after = 'start';
    else if (input.after !== undefined && input.after !== null && input.after !== 'end') {
      after = input.after instanceof ItemId ? input.after : ItemId.parse(input.after);
    }
    return new Placement(section, after);
  }

  /** At the end of the last section. */
  static end() { return new Placement(null, 'end'); }

  get section() { return this.#section; }
  /** An ItemId, `start` or `end`. */
  get after() { return this.#after; }

  toPlain() {
    const plain = { section: this.#section };
    if (this.#after !== 'end') plain.after = String(this.#after);
    return plain;
  }
}
