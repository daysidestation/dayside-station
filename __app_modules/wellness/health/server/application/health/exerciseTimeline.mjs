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

export function exerciseTimeline(source, through) {
  const minutes = new Map();
  const seen = new Set();
  // Prefer canonical keys when a re-import contains the same activity ID.
  const entries = Object.entries(source ?? {}).sort(([a], [b]) => Number(isISODate(b)) - Number(isISODate(a)));
  for (const [key, sessions] of entries) {
    const date = calendarDate(key);
    if (!date || !Array.isArray(sessions)) continue;
    for (const session of sessions) {
      const value = Number(session?.minutes);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (session.id != null) {
        const id = String(session.id);
        if (seen.has(id)) continue;
        seen.add(id);
      }
      if (date <= through) minutes.set(date, (minutes.get(date) ?? 0) + value);
    }
  }
  const dates = [...minutes.keys()].sort();
  const first = dates[0] ?? null;
  const end = Date.parse(through);
  const split = end - 89 * DAY;
  const archive = first ? olderPeriods(Date.parse(first), split, through) : [];
  let i = 0;
  for (const period of archive) {
    const start = i;
    let total = 0;
    while (i < dates.length && dates[i] <= period.to) total += minutes.get(dates[i++]);
    const span = (Date.parse(period.to) - Date.parse(period.from)) / DAY + 1;
    Object.assign(period, { days: i - start, total, mean: total ? Math.round(total * 10 / span) / 10 : null });
  }
  const recent = Array.from({ length: 90 }, (_, j) => {
    const date = new Date(split + j * DAY).toISOString().slice(0, 10);
    return { date, minutes: minutes.get(date) ?? null };
  });
  return { through, first, archive, recent };
}
