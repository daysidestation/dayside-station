/**
 * Days, weeks and months of a place as spans of time. Pure: days are the day
 * numbers of seasonCalendar.mjs, and the caller gives the time and its zone.
 */
const DAY_MS = 86400000;

/** A day number as its date, `YYYY-MM-DD`. */
export const dateOfDay = (num) => new Date(num * DAY_MS).toISOString().slice(0, 10);

const FIRST = {
  day: (num) => num,
  // Day 0 (1970-01-01) was a Thursday; a week begins on Monday.
  week: (num) => num - ((num + 3) % 7),
  month: (num) => num - (Number(dateOfDay(num).slice(8)) - 1),
};
const NEXT = {
  day: (first) => first + 1,
  week: (first) => first + 7,
  month: (first) => FIRST.month(first + 31),
};

/**
 * The day, week or month a day is in: its first day and the first day after it.
 * Null for a word that names none.
 * @param {'day'|'week'|'month'} per
 * @param {number} num
 * @returns {{first: number, next: number}|null}
 */
export function periodOf(per, num) {
  if (!Object.hasOwn(FIRST, per ?? '')) return null;
  const first = FIRST[per](num);
  return { first, next: NEXT[per](first) };
}

/** The clock on the wall in a zone, as if it were UTC. */
function wallOf(at, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(at));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
}

/** When a day begins in a zone. */
export function dayStart(num, timeZone) {
  const midnight = num * DAY_MS;
  const near = midnight - (wallOf(midnight, timeZone) - midnight);
  // Once more: the clocks may have changed between the two.
  return new Date(midnight - (wallOf(near, timeZone) - near));
}
