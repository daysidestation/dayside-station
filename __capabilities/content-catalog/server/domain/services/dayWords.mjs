/**
 * The words for days that a household writes in `days:`, one list for menus, programs, the
 * queue and queries: full and short names, `M T W Th F`, the presets, several joined by `•`,
 * and in a list the numbers 1 (Monday) to 7. A word nobody knows counts for nothing beside the
 * others, and is named so that whoever wrote it can be told. An empty word in a list is such a word.
 *
 * @module content-catalog/domain/services/dayWords
 */
import { WEEKDAYS } from '#shared/calendar/seasonCalendar.mjs';

const WORDS = Object.freeze({
  daily: WEEKDAYS,
  weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  weekend: ['sat', 'sun'],
  mwf: ['mon', 'wed', 'fri'],
  tth: ['tue', 'thu'],
  sunday: ['sun'], sun: ['sun'],
  monday: ['mon'], mon: ['mon'], m: ['mon'],
  tuesday: ['tue'], tue: ['tue'], t: ['tue'],
  wednesday: ['wed'], wed: ['wed'], w: ['wed'],
  thursday: ['thu'], thu: ['thu'], th: ['thu'],
  friday: ['fri'], fri: ['fri'], f: ['fri'],
  saturday: ['sat'], sat: ['sat'],
  1: ['mon'], 2: ['tue'], 3: ['wed'], 4: ['thu'], 5: ['fri'], 6: ['sat'], 7: ['sun'],
});

const wordsOf = (days) => (typeof days === 'string' && days !== '' ? days.split('•') : Array.isArray(days) ? days : [])
  .map((day) => (typeof day === 'string' ? day.trim() : day));

/**
 * @param {string|Array} days
 * @returns {{keys: string[], unknown: Array}} `keys`: of WEEKDAYS; `unknown`: the words nobody knows
 */
export function daysIn(days) {
  const keys = new Set();
  const unknown = [];
  for (const word of wordsOf(days)) {
    const known = ['string', 'number'].includes(typeof word) ? String(word).toLowerCase() : null;
    if (known !== null && Object.hasOwn(WORDS, known)) WORDS[known].forEach((key) => keys.add(key));
    else unknown.push(word);
  }
  return { keys: [...keys], unknown };
}

/** Whether `days` allows a weekday, a key of WEEKDAYS. With no word in it, it allows every day. */
export function daysAllow(days, weekday) {
  const { keys, unknown } = daysIn(days);
  return (!keys.length && !unknown.length) || keys.includes(weekday);
}
