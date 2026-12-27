import { olderPeriods } from './calendarPeriods.mjs';
import { isISODate } from '../../../portable/contracts/health/isoDate.mjs';

const DAY = 86400000;
const iso = time => new Date(time).toISOString().slice(0, 10);

export function weightTimeline({ through, from, readings, processed, history = false }) {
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
  // Only the on-demand browser needs a daily index for custom ranges.
  // Omit raw timestamps, duplicate readings and unrelated health metrics.
  if (history) return Object.fromEntries(dates.map(date => [date, { measurement: daily[date] }]));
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
