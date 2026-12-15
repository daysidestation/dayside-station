/**
 * How a series item chooses its value for a meeting (C3). Weekly agendas use
 * four kinds, each with one pure evaluator in `services/selectionRules.mjs`:
 *
 *   - `repeat`: the item's own value every time (or the value last carried);
 *   - `rotate`: the next of `values`, or `over: 'people'` the next person
 *     present, through the `value` template;
 *   - `next`: the next entry of the ordered container `within`;
 *   - `pick`: chosen by hand; with nothing chosen, `when_empty` holds the last
 *     value or leaves the item off. `recent` is how many held meetings a
 *     chosen value is checked against for "used recently".
 */
import { ValidationError } from '../ids.mjs';

const KINDS = new Set(['repeat', 'rotate', 'next', 'pick']);
const WHEN_EMPTY = new Set(['hold', 'off']);
const OVER = new Set(['people']);

const invalid = (field, value, message = 'Invalid selection rule') => new ValidationError(message, { code: 'invalid_selection_rule', field, value });

const isText = (value) => typeof value === 'string' && value.trim().length > 0;

export class SelectionRule {
  #plain;

  constructor(plain) {
    this.#plain = Object.freeze(plain);
    Object.freeze(this);
  }

  /** From its plain form; absent is `repeat`. */
  static from(input) {
    if (input instanceof SelectionRule) return input;
    if (input === undefined || input === null) return new SelectionRule({ kind: 'repeat' });
    if (typeof input !== 'object' || !KINDS.has(input.kind)) throw invalid('rule.kind', input?.kind);
    const plain = { kind: input.kind };
    if (input.kind === 'rotate') {
      if (input.over !== undefined) {
        if (!OVER.has(input.over) || !isText(input.value)) throw invalid('rule.over', input.over, 'A rotation over people needs a value');
        plain.over = input.over;
        plain.value = input.value;
      } else {
        if (!Array.isArray(input.values) || !input.values.length || !input.values.every(isText)) throw invalid('rule.values', input.values, 'A rotation needs values, or people and a value');
        plain.values = Object.freeze([...input.values]);
      }
    }
    if (input.kind === 'next') {
      if (!isText(input.within)) throw invalid('rule.within', input.within);
      plain.within = input.within;
    }
    if (input.kind === 'pick') {
      if (!WHEN_EMPTY.has(input.when_empty)) throw invalid('rule.when_empty', input.when_empty);
      plain.when_empty = input.when_empty;
    }
    if (input.recent !== undefined) {
      if (!Number.isInteger(input.recent) || input.recent <= 0) throw invalid('rule.recent', input.recent);
      plain.recent = input.recent;
    }
    return new SelectionRule(plain);
  }

  get kind() { return this.#plain.kind; }
  get values() { return this.#plain.values ?? null; }
  get over() { return this.#plain.over ?? null; }
  get value() { return this.#plain.value ?? null; }
  get within() { return this.#plain.within ?? null; }
  get whenEmpty() { return this.#plain.when_empty ?? null; }
  get recent() { return this.#plain.recent ?? null; }

  toPlain() {
    const plain = { ...this.#plain };
    if (plain.values) plain.values = [...plain.values];
    return plain;
  }
}
