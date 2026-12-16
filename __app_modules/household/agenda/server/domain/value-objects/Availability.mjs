/**
 * On which meeting dates a series item is listed (C3): `{span?, on?, off?, offFrom?}`.
 *
 *   - `on` dates are always listed, and on;
 *   - inside the `span` (`from`, optional `until`) it is on, except `off`
 *     dates and every date from `offFrom`, where it is listed but off;
 *   - with neither a span nor `on` dates it is on every date, but with an
 *     empty `on` list and no span (`{on: []}`: an item unticked on every date)
 *     it is on no date;
 *   - otherwise it is absent (not listed at all).
 */
import { ValidationError } from '../ids.mjs';
import { LocalDate } from './LocalDate.mjs';

const invalid = (field, value) => new ValidationError('Invalid availability', { code: 'invalid_availability', field, value });

function dates(list, field) {
  if (list === undefined || list === null) return Object.freeze([]);
  if (!Array.isArray(list)) throw invalid(field, list);
  return Object.freeze([...new Set(list.map((date) => LocalDate.from(date).toString()))].sort());
}

export class Availability {
  #span;
  #on;
  #off;
  #offFrom;
  #none;

  constructor({ span, on, off, offFrom, none = false }) {
    this.#none = none;
    this.#span = span;
    this.#on = on;
    this.#off = off;
    this.#offFrom = offFrom;
    Object.freeze(this);
  }

  static from(input) {
    if (input instanceof Availability) return input;
    if (input === undefined || input === null) return new Availability({ span: null, on: Object.freeze([]), off: Object.freeze([]), offFrom: null });
    if (typeof input !== 'object' || Array.isArray(input)) throw invalid('availability', input);
    let span = null;
    if (input.span !== undefined && input.span !== null) {
      if (typeof input.span !== 'object') throw invalid('availability.span', input.span);
      const from = LocalDate.from(input.span.from);
      const until = input.span.until === undefined || input.span.until === null ? null : LocalDate.from(input.span.until);
      if (until && until.compare(from) < 0) throw invalid('availability.span.until', input.span.until);
      span = Object.freeze({ from, until });
    }
    return new Availability({
      span,
      on: dates(input.on, 'availability.on'),
      off: dates(input.off, 'availability.off'),
      offFrom: input.offFrom === undefined || input.offFrom === null ? null : LocalDate.from(input.offFrom),
      none: !span && Array.isArray(input.on) && input.on.length === 0,
    });
  }

  /** `on`, `off` or `absent` on a meeting date. */
  stateOn(date) {
    const text = LocalDate.from(date).toString();
    if (this.#on.includes(text)) return 'on';
    if (!this.#span) {
      if (this.#on.length || this.#none) return 'absent';
    } else {
      if (this.#span.from.compare(text) > 0) return 'absent';
      if (this.#span.until && this.#span.until.compare(text) < 0) return 'absent';
    }
    if (this.#off.includes(text)) return 'off';
    if (this.#offFrom && this.#offFrom.compare(text) <= 0) return 'off';
    return 'on';
  }

  toPlain() {
    const plain = {};
    if (this.#span) plain.span = { from: this.#span.from.toString(), ...(this.#span.until ? { until: this.#span.until.toString() } : {}) };
    if (this.#on.length || this.#none) plain.on = [...this.#on];
    if (this.#off.length) plain.off = [...this.#off];
    if (this.#offFrom) plain.offFrom = this.#offFrom.toString();
    return plain;
  }
}
