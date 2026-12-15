/**
 * When a series meets: its timezone, the local time a meeting rolls over the
 * morning after, and weekly rules, each in force from its `since` (a rule with
 * no `since` has been in force from the start). Weekly only (Y2). The rule
 * commands, and the append-only check on past rules, arrive with Phase 7.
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
    if (!Array.isArray(input.rules) || !input.rules.length) throw invalid('rules', input.rules);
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

  /** The first date any rule names as its start, or null when a rule has been in force from the start. */
  get startsOn() {
    return this.#rules[0].since;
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
