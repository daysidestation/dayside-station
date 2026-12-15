/**
 * A value chosen for one date in place of what the rule would give (O5):
 * `once` shows it on that date only and the rule goes on as if untouched;
 * `carry` makes the rule continue from it.
 */
import { ValidationError } from '../ids.mjs';

const MODES = new Set(['once', 'carry']);
const invalid = (field, value) => new ValidationError('Invalid selection', { code: 'invalid_selection', field, value });

export class Selection {
  #value;
  #mode;

  constructor(value, mode) {
    this.#value = value;
    this.#mode = mode;
    Object.freeze(this);
  }

  static from(input) {
    if (input instanceof Selection) return input;
    if (!input || typeof input !== 'object') throw invalid('selection', input);
    if (input.value === undefined || input.value === null || input.value === '') throw invalid('selection.value', input.value);
    if (!MODES.has(input.mode)) throw invalid('selection.mode', input.mode);
    return new Selection(input.value, input.mode);
  }

  get value() { return this.#value; }
  get mode() { return this.#mode; }

  toPlain() { return { value: this.#value, mode: this.#mode }; }
}
