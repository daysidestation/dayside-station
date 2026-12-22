/**
 * The demo's script: four weeks of written-out household life that repeats.
 *
 * A date always lands on the same script day, so history stays put when the
 * calendar moves on, and four whole weeks keep weekdays on weekdays.
 * Stories that must always be current (a returned worksheet, a passage half
 * learned) are placed by days before today instead: D-0 is today, D-1
 * yesterday.
 */
import { shiftDate } from './random.mjs';

export const SCRIPT_DAYS = 28;

/** How far back most apps go. Life has its own, longer history. */
export const HISTORY_DAYS = 28;

/** 0 to 27 for a `YYYY-MM-DD` date; 0, 7, 14 and 21 are Mondays. */
export function scriptDay(date) {
  const days = Math.floor(Date.parse(date + 'T00:00:00Z') / 86_400_000) - 4; // 1970-01-05 was a Monday
  return ((days % SCRIPT_DAYS) + SCRIPT_DAYS) % SCRIPT_DAYS;
}

/** The date `count` days before today: `dDay(today, 1)` is yesterday. */
export const dDay = (today, count) => shiftDate(today, -count);

/** Every date in the window, oldest first, today last. */
export const historyDates = (today, days = HISTORY_DAYS) =>
  Array.from({ length: days }, (_, index) => dDay(today, days - 1 - index));
