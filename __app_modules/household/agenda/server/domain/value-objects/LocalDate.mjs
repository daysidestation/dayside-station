/**
 * A calendar date in a series' timezone, never a JS `Date` (S2). The only
 * timezone maths in the agenda domain lives in the two functions below,
 * `localDateOf(instant, tz)` and `instantOf(localDate, localTime, tz)`.
 */
import { ValidationError, isCalendarDate } from '../ids.mjs';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE_MS = 60 * 1000; // literal: a unit
const DAY_MS = 24 * 60 * MINUTE_MS;

export class LocalDate {
  #text;

  constructor(text) {
    this.#text = text;
    Object.freeze(this);
  }

  /** `YYYY-MM-DD`, a real calendar date. */
  static parse(text) {
    if (!isCalendarDate(text)) {
      throw new ValidationError('Invalid date', { code: 'invalid_local_date', field: 'date', value: text });
    }
    return new LocalDate(text);
  }

  /** A LocalDate as is, or parsed from its text. */
  static from(value) {
    return value instanceof LocalDate ? value : LocalDate.parse(value);
  }

  toString() { return this.#text; }

  /** The date `days` calendar days later (earlier when negative); never by adding hours. */
  addDays(days) {
    const value = new Date(`${this.#text}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return new LocalDate(value.toISOString().slice(0, 10)); // literal: the date part of an ISO timestamp
  }

  /** 0 for the first weekday of the enum the series calendar names its day with. */
  weekdayIndex() {
    return new Date(`${this.#text}T00:00:00Z`).getUTCDay();
  }

  compare(other) {
    const text = String(other);
    if (this.#text === text) return 0;
    return this.#text < text ? -1 : 1;
  }

  equals(other) {
    return other instanceof LocalDate && other.toString() === this.#text;
  }
}

/** The local wall clock of an instant: `YYYY-MM-DD HH:MM`, which sorts as time does. */
function wallClock(ms, timezone) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const parts = Object.fromEntries(format.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** The zone's offset at an instant, in ms (local wall clock read as UTC, minus the instant). */
function offsetAt(ms, timezone) {
  const wall = wallClock(ms, timezone);
  return Date.parse(`${wall.replace(' ', 'T')}:00Z`) - Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

/** The calendar date of `instant` in `timezone`. */
export function localDateOf(instant, timezone) {
  const ms = new Date(instant).getTime();
  if (!Number.isFinite(ms)) {
    throw new ValidationError('Invalid instant', { code: 'invalid_instant', field: 'instant', value: instant });
  }
  return new LocalDate(wallClock(ms, timezone).slice(0, 10)); // literal: the date part of an ISO timestamp
}

/**
 * The instant at which `localDate` `localTime` ('HH:MM') happens in `timezone`.
 * A time the clocks skip (spring forward) resolves to the next valid instant,
 * the moment of the jump; a time that happens twice (fall back) resolves to the
 * later one, so a date never closes early.
 */
export function instantOf(localDate, localTime, timezone) {
  if (typeof localTime !== 'string' || !TIME.test(localTime)) {
    throw new ValidationError('Invalid time', { code: 'invalid_local_time', field: 'time', value: localTime });
  }
  const target = `${LocalDate.from(localDate)} ${localTime}`;
  const naive = Date.parse(`${target.replace(' ', 'T')}:00Z`);
  const offsets = new Set([offsetAt(naive - DAY_MS, timezone), offsetAt(naive, timezone), offsetAt(naive + DAY_MS, timezone)]);
  const matches = [...offsets].map((offset) => naive - offset).filter((ms) => wallClock(ms, timezone) === target);
  if (matches.length) {
    return new Date(Math.max(...matches));
  }
  // In the gap: the first minute whose wall clock is past the target.
  let low = naive - Math.max(...offsets);
  let high = naive - Math.min(...offsets);
  if (low > high) [low, high] = [high, low];
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS; // literal: halving the search
    if (wallClock(middle, timezone) > target) high = middle;
    else low = middle;
  }
  return new Date(high);
}
