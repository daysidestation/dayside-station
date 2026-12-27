import { isISODate } from '../../../portable/contracts/health/isoDate.mjs';
import { olderPeriods } from './calendarPeriods.mjs';

const DAY = 86400000;

// Older imports serialized midnight UTC as a local JS Date string.
function calendarDate(key) {
  if (isISODate(key)) return key;
  if (!/^[A-Z][a-z]{2} .* GMT[+-]\d{4}/.test(key)) return null;
  const time = Date.parse(key);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : null;
}

function reading(session, metric) {
  const raw = { minutes: session.minutes, miles: session.distance, calories: session.calories,
    effort: session.suffer_score ?? session.sufferScore }[metric];
  if (raw == null || raw === '' || !Number.isFinite(+raw) || +raw < 0) return null;
  return metric === 'miles' ? raw / 1609.344 : +raw;
}

// Pool the first two moments by duration. Don't invent a lower whisker
// or a deviation for a day that only has the device's average and peak.
function pulseStats(rows) {
  const minutes = rows.reduce((sum, row) => sum + row.minutes, 0);
  const mean = rows.reduce((sum, row) => sum + row.mean * row.minutes, 0) / minutes;
  const sd = rows.every(r => r.sd != null) ? Math.sqrt(rows.reduce((sum, row) =>
    sum + row.minutes * (row.sd ** 2 + (row.mean - mean) ** 2), 0) / minutes) : null;
  return { minutes, mean, sd,
    low: rows.every(r => r.low != null) ? Math.min(...rows.map(r => r.low)) : null,
    high: rows.every(r => r.high != null) ? Math.max(...rows.map(r => r.high)) : null };
}

function distribution(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const quantile = q => {
    const pos = (sorted.length - 1) * q;
    const i = Math.floor(pos);
    return sorted[i] + (pos - i) * (sorted[Math.ceil(pos)] - sorted[i]);
  };
  return { low: sorted[0], q1: quantile(.25), median: quantile(.5), q3: quantile(.75), high: sorted.at(-1) };
}

export function exerciseTimeline(source, through, metric = 'minutes', enrich = (_, row) => row) {
  const daily = new Map();
  const seen = new Set();
  const split = Date.parse(through) - 89 * DAY;
  const pulse = metric === 'heartRate';
  // Prefer canonical keys when a re-import contains the same activity ID.
  const entries = Object.entries(source ?? {}).sort(([a], [b]) => Number(isISODate(b)) - Number(isISODate(a)));
  for (const [key, sessions] of entries) {
    const date = calendarDate(key);
    if (!date || !Array.isArray(sessions)) continue;
    for (const session of sessions) {
      if (!session || !(reading(session, 'minutes') > 0)) continue;
      if (session.id != null) {
        const id = String(session.id);
        if (seen.has(id)) continue;
        seen.add(id);
      }
      if (date > through) continue;
      let value;
      if (pulse) {
        const row = Date.parse(date) >= split ? enrich(date, session) : session;
        const stats = row.pulse ?? { mean: Number(row.avgHeartrate), high: Number(row.maxHeartrate) || null };
        if (!(stats.mean > 0 && Number.isFinite(stats.mean))) continue;
        value = { ...stats, minutes: Number(session.minutes) };
      } else value = reading(session, metric);
      if (value == null) continue;
      if (!daily.has(date)) daily.set(date, []);
      daily.get(date).push(value);
    }
  }
  const dates = [...daily.keys()].sort();
  for (const [date, rows] of daily) daily.set(date, pulse ? pulseStats(rows) : rows.reduce((sum, n) => sum + n, 0));
  const first = dates[0] ?? null;
  const archive = first ? olderPeriods(Date.parse(first), split, through) : [];
  let i = 0;
  for (const period of archive) {
    const values = [];
    while (i < dates.length && dates[i] <= period.to) values.push(daily.get(dates[i++]));
    period.days = values.length;
    if (pulse) {
      if (values.length) Object.assign(period, pulseStats(values));
      continue;
    }
    const total = values.reduce((sum, n) => sum + n, 0);
    const span = (Date.parse(period.to) - Date.parse(period.from)) / DAY + 1;
    // Retain the calendar-day mean for existing consumers.
    Object.assign(period, { total, mean: values.length ? Math.round(total * 10 / span) / 10 : null });
    if (values.length) Object.assign(period, distribution(values));
  }
  const recent = Array.from({ length: 90 }, (_, j) => {
    const date = new Date(split + j * DAY).toISOString().slice(0, 10);
    return { date, [metric]: daily.get(date) ?? null };
  });
  return { metric, through, first, archive, recent };
}
