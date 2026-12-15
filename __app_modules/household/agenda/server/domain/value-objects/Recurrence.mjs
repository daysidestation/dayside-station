/**
 * When a series meets: its timezone, the local time a meeting rolls over the
 * morning after, and weekly rules, each in force from its `since` (a rule with
 * no `since` has been in force from the start). Weekly only (Y2).
 *
 * Rules are append-only (S7): a new rule needs `since` after today, and a rule
 * already in force is never changed or removed. A rule not yet in force may be
 * replaced by a later change. With no rules nothing recurs: a series of one-off
 * meetings (O7) still has a timezone and a rollover time, which close them.
 */
import { ValidationError } from '../ids.mjs';
import { LocalDate } from './LocalDate.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const FREQUENCIES = new Set(['weekly']);

const invalid = (field, value) => new ValidationError('Invalid recurrence', { code: 'invalid_recurrence', field, value });

function validZone(timezone) {
  if (typeof timezone !== 'string' || !timezone) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export class Recurrence {
  #timezone;
  #rolloverTime;
  #rules;

  constructor(timezone, rolloverTime, rules) {
    this.#timezone = timezone;
    this.#rolloverTime = rolloverTime;
    this.#rules = rules;
    Object.freeze(this);
  }

  /** `{timezone, rolloverTime, rules: [{frequency, day, since?}]}`. */
  static from(input) {
    if (!input || typeof input !== 'object') throw invalid('recurrence', input);
    if (!validZone(input.timezone)) throw invalid('timezone', input.timezone);
    if (typeof input.rolloverTime !== 'string' || !TIME.test(input.rolloverTime)) throw invalid('rolloverTime', input.rolloverTime);
    if (!Array.isArray(input.rules)) throw invalid('rules', input.rules);
    const rules = input.rules.map((rule, index) => {
      if (!FREQUENCIES.has(rule?.frequency)) throw invalid(`rules.${index}.frequency`, rule?.frequency);
      const weekday = WEEKDAYS.indexOf(rule.day);
      if (weekday < 0) throw invalid(`rules.${index}.day`, rule.day);
      const since = rule.since === undefined || rule.since === null ? null : LocalDate.parse(rule.since);
      return Object.freeze({ frequency: rule.frequency, day: rule.day, weekday, since });
    });
    rules.sort((a, b) => (a.since === null ? -1 : b.since === null ? 1 : a.since.compare(b.since)));
    return new Recurrence(input.timezone, input.rolloverTime, Object.freeze(rules));
  }

  get timezone() { return this.#timezone; }
  get rolloverTime() { return this.#rolloverTime; }
  get rules() { return this.#rules; }

  /** The first date any rule names as its start, or null when a rule has been in force from the start (or there is none). */
  get startsOn() {
    return this.#rules[0]?.since ?? null;
  }

  /** Whether any date recurs. */
  get hasRules() { return this.#rules.length > 0; }

  /** Whether the rule in force on `date` makes it a meeting date. */
  produces(date) {
    const local = LocalDate.from(date);
    return this.ruleOn(local)?.weekday === local.weekdayIndex();
  }

  /**
   * Whether `date` falls on the day of a rule that was in force before it but
   * is not the rule in force on it (S7): such a date exists only if something
   * is stored for it.
   */
  matchesSupersededRule(date) {
    const local = LocalDate.from(date);
    const current = this.ruleOn(local);
    return this.#rules.some((rule) => rule !== current && (rule.since === null || rule.since.compare(local) <= 0) && rule.weekday === local.weekdayIndex());
  }

  /**
   * This recurrence with `{frequency, day}` in force from `since` (S7). `since`
   * must be after `today`. A rule not yet in force whose `since` is on or after
   * the new one's is replaced; a rule in force is never touched.
   */
  withRule(rule, since, today) {
    const start = LocalDate.from(since);
    if (start.compare(today) <= 0) {
      throw new ValidationError('A new meeting day must start after today', { code: 'recurrence_since_not_future', field: 'since', value: start.toString() });
    }
    const kept = this.#plainRules().filter((entry) => !entry.since || entry.since <= today.toString() || entry.since < start.toString());
    return Recurrence.from({ ...this.toPlain(), rules: [...kept, { frequency: rule?.frequency, day: rule?.day, since: start.toString() }] });
  }

  /**
   * This recurrence with its rules set back to `plain.rules` (the inverse of
   * `withRule`). Only rules not yet in force on `today` may differ.
   */
  restore(plain, today) {
    const target = Recurrence.from({ ...this.toPlain(), rules: plain?.rules });
    const key = (entry) => JSON.stringify(entry);
    const before = new Set(this.#plainRules().map(key));
    const after = new Set(target.#plainRules().map(key));
    const changed = [...this.#plainRules().filter((entry) => !after.has(key(entry))), ...target.#plainRules().filter((entry) => !before.has(key(entry)))];
    const inForce = changed.find((entry) => !entry.since || entry.since <= today.toString());
    if (inForce) {
      throw new ValidationError('A meeting day already in force cannot change', { code: 'recurrence_since_not_future', field: 'since', value: inForce.since ?? null });
    }
    return target;
  }

  #plainRules() {
    return this.#rules.map((rule) => ({ frequency: rule.frequency, day: rule.day, ...(rule.since ? { since: rule.since.toString() } : {}) }));
  }

  toPlain() {
    return { timezone: this.#timezone, rolloverTime: this.#rolloverTime, rules: this.#plainRules() };
  }

  /** The rule in force on `date`: the latest whose `since` is on or before it. */
  ruleOn(date) {
    let found = null;
    for (const rule of this.#rules) {
      if (rule.since === null || rule.since.compare(date) <= 0) found = rule;
    }
    return found;
  }

  /** The meeting dates from `from` through `through`, inclusive, by the rule in force on each. */
  datesBetween(from, through) {
    const dates = [];
    for (let date = LocalDate.from(from); date.compare(through) <= 0; date = date.addDays(1)) {
      const rule = this.ruleOn(date);
      if (rule && rule.weekday === date.weekdayIndex()) dates.push(date);
    }
    return dates;
  }
}
