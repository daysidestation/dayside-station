import { isISODate } from '../../../portable/contracts/health/isoDate.mjs';

const DAY = 86400000;
const iso = time => new Date(time).toISOString().slice(0, 10);

// Calendar-aligned bins get narrower toward the present. Clip both ends
// at every change of granularity, including leap years and partial weeks.
export function olderPeriods(first, split, through) {
  const anniversary = years => {
    const key = (Number(through.slice(0, 4)) - years) + through.slice(4);
    return Date.parse(isISODate(key) ? key : key.slice(0, 4) + '-02-28');
  };
  const periods = [];
  let end = split;
  for (const [unit, limit] of [['week', anniversary(1)], ['month', anniversary(3)],
    ['quarter', anniversary(10)], ['year', first]]) {
    const lower = Math.max(first, limit);
    while (end > lower) {
      const last = new Date(end - DAY);
      const month = last.getUTCMonth();
      const start = unit === 'week' ? last.getTime() - ((last.getUTCDay() + 6) % 7) * DAY
        : Date.UTC(last.getUTCFullYear(), unit === 'year' ? 0 : unit === 'quarter' ? month - month % 3 : month, 1);
      const begin = Math.max(start, lower);
      periods.push({ unit, from: iso(begin), to: iso(end - DAY) });
      end = begin;
    }
  }
  return periods.reverse();
}
