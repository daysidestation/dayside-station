import { addCalendarDays, localDateKey } from '@/lib/calendarDay.js';
import { sourceLabel } from './SourceIcon.jsx';

const RANGES = { week: 7, month: 30, season: 90, year: 365, decade: 3650 };

export function periodEnding(scope, end) {
  if (!end || end === localDateKey()) return { scope };
  return { start: addCalendarDays(end, 1 - RANGES[scope]), end };
}

export function isVisible(source, enabled) {
  if (source === 'journalist') return enabled('journal');
  if (source === 'location-waypoints') return enabled('map');
  return true;
}

// Absence is unknown, not a value of zero. Keep the complete date axis.
export function sourceCatalog(days, enabled) {
  const catalog = new Map();
  for (const date of Object.keys(days).sort()) {
    const day = days[date];
    for (const [source, record] of Object.entries(day.sources ?? {})) {
      if (!isVisible(source, enabled)) continue;
      const summary = day.summaries?.find(entry => entry.source === source);
      if (!catalog.has(source)) {
        const category = summary?.category || Object.keys(day.categories ?? {}).find(c => source in day.categories[c]);
        catalog.set(source, { source, label: sourceLabel(source), category, dates: [] });
      }
      catalog.get(source).dates.push({ date, text: summary?.text, record });
    }
  }
  return [...catalog.values()].sort((a, b) => b.dates.length - a.dates.length || a.label.localeCompare(b.label));
}

const measures = {
  fitness: [['steps', 'Steps'], ['stepsAvgHR', 'Average heart rate (bpm)']],
  weight: [['lbs', 'Weight (lb)'], ['fatPercent', 'Body fat (%)']],
  nutrition: [['calories', 'Energy (kcal)'], ['protein', 'Protein (g)'], ['carbs', 'Carbohydrates (g)']],
  journalist: [['wordCount', 'Journal words'], ['totalMessages', 'Entries']],
  todoist: [['total', 'Tasks']], clickup: [['total', 'Tasks']], gmail: [['total', 'Messages']],
};

export function metrics(catalog) {
  return catalog.flatMap(({ source, label, dates }) => {
    const numeric = (measures[source] ?? []).map(([field, name]) => ({
      title: name + ' · ' + label,
      values: dates.map(({ date, record }) => ({ date, value: record?.[field] }))
        .filter(row => Number.isFinite(row.value)),
    })).filter(metric => metric.values.length);
    const counts = dates.filter(({ record }) => Array.isArray(record)).map(({ date, record }) => ({ date, value: record.length }));
    if (counts.length) numeric.push({ title: label + ' records', values: counts });
    return numeric;
  });
}
