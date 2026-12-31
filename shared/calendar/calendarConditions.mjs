/**
 * What a calendar says of today: whether it is one of some weekdays or dates, or in a
 * season. Shared by queries, menus and the art frame. Pure, over the days of
 * seasonCalendar.mjs. A date or season whose words cannot be read throws.
 *
 * Each answers `{holds, last}`. `last`: the last day, as a day number, on which the answer
 * is still the same; null when it does not change, or not within the year.
 */
import { WEEKDAYS, activeSeason, anchorDay } from './seasonCalendar.mjs';

/** @param {string[]} keys - of WEEKDAYS */
export function onWeekday(keys, today) {
  const from = WEEKDAYS.indexOf(today.weekday);
  const holds = keys.includes(today.weekday);
  for (let ahead = 1; ahead < 7; ahead += 1) {
    if (keys.includes(WEEKDAYS[(from + ahead) % 7]) !== holds) return { holds, last: today.num + ahead - 1 };
  }
  return { holds, last: null };
}

/**
 * @param {string[]} dates - year-less, as anchorDay reads them
 * @param {number[]} [years] - the years they are looked for in
 */
export function onDate(dates, today, years = [today.year - 1, today.year, today.year + 1]) {
  const days = new Set(dates.flatMap((date) => years.map((year) => anchorDay(date, year))));
  if (days.has(today.num)) {
    let last = today.num;
    while (days.has(last + 1)) last += 1;
    return { holds: true, last };
  }
  const next = Math.min(...[...days].filter((num) => num > today.num));
  return { holds: false, last: Number.isFinite(next) ? next - 1 : null };
}

/** @param {Array<{from: string, to: string}>} seasons - first to last day, both included */
export function inSeason(seasons, today) {
  const now = activeSeason(seasons, today);
  if (now) return { holds: true, last: now.end };
  const starts = seasons.flatMap(({ from }) => [today.year, today.year + 1].map((year) => anchorDay(from, year)));
  const next = Math.min(...starts.filter((num) => num > today.num));
  return { holds: false, last: Number.isFinite(next) ? next - 1 : null };
}
