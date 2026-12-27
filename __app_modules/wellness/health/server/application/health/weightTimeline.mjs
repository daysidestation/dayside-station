import { isISODate } from '../../../portable/contracts/health/isoDate.mjs';

const DAY = 86400000;
const iso = time => new Date(time).toISOString().slice(0, 10);

// Calendar-aligned bins get narrower toward the present. Clip both ends
// at every change of granularity, including leap years and partial weeks.
function olderPeriods(first, split, through) {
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

export function weightTimeline({ through, from, readings, processed }) {
  const end = Date.parse(through);
  const split = end - 89 * DAY;
  const daily = {};
  const times = new Set();
  // Current source wins if an import used a different time zone for the same instant.
  // Match WeightProcessor's minimum measurement for each actual weigh-in day.
  for (const row of readings ?? []) {
    const { time, date, lbs } = row ?? {};
    if (!isISODate(date) || !Number.isFinite(lbs) || lbs <= 0 || times.has(time)) continue;
    if (time != null) times.add(time);
    if (date > through || (from && date < from)) continue;
    daily[date] = Math.min(daily[date] ?? Infinity, lbs);
  }
  for (const [date, row] of Object.entries(processed ?? {})) {
    if (date <= through && (!from || date >= from) && isISODate(date) && row?.measurement > 0) {
      daily[date] = row.measurement;
    }
  }
  const dates = Object.keys(daily).sort();
  const first = dates[0];
  const last = dates.at(-1);
  const archive = first ? olderPeriods(Date.parse(first), split, through) : [];
  let cursor = 0;
  for (const period of archive) {
    let sum = 0;
    let low = Infinity;
    let high = -Infinity;
    const before = cursor;
    while (cursor < dates.length && dates[cursor] <= period.to) {
      const value = daily[dates[cursor++]];
      low = Math.min(low, value);
      high = Math.max(high, value);
      sum += value;
    }
    const days = cursor - before;
    Object.assign(period, { days, low: days ? low : null, high: days ? high : null,
      mean: days ? Math.round(sum / days * 100) / 100 : null });
  }
  const recent = {};
  for (let t = split; t <= end; t += DAY) {
    const date = iso(t);
    const row = from && date < from ? {} : processed?.[date] ?? {};
    recent[date] = {
      measurement: daily[date] ?? null,
      lbs_adjusted_average: row.lbs_adjusted_average ?? null,
      water_weight: row.water_weight ?? null,
      calorie_balance: row.calorie_balance ?? null,
    };
  }
  return { through, first: first ?? null, latest: last ? { date: last, measurement: daily[last] } : null, archive, recent };
}
