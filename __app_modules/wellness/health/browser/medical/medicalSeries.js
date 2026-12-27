import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';

export function medicalSeries(metrics, { metric, unit, days = 30 }, through) {
  if (!isISODate(through)) return [];
  const start = addCalendarDays(through, 1 - days);
  const points = [];
  for (const group of metrics) {
    if (group.metric !== metric) continue;
    for (const reading of group.readings) {
      const { date, value, value2 } = reading;
      if ((reading.unit ?? group.unit) !== unit || !Number.isFinite(value)) continue;
      if (!isISODate(date) || date < start || date > through) continue;
      points.push(Number.isFinite(value2) ? { date, value, value2 } : { date, value });
    }
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}
