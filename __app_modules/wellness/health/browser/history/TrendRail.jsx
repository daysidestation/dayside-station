import { useExerciseMetric, exerciseSummary, formatExercise, exerciseUnit } from './ExerciseMetric.jsx';
import { lazy, Suspense, useState } from 'react';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { UnstyledButton } from '@mantine/core';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const ExerciseHistory = lazy(() => import('./ExerciseHistory.jsx'));

function Activity({ date, active, selected }) {
  const query = useApiResource('api/v1/health/workouts?view=timeline&through=' + date, {
    enabled: active, swr: true, freshMs: 30000, label: 'exercise-timeline',
  });
  return <ActivityHistory date={date} selected={selected} query={query} />;
}

export function ActivityHistory({ date, query, selected = date }) {
  const { metric, picker, data, query: result } = useExerciseMetric(date, query);
  const values = data?.recent.map(day => day[metric]).filter(value => value != null) ?? [];
  const pulse = metric === 'heartRate';
  const average = !pulse && values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  let run = 0, longest = 0;
  for (const row of data?.recent ?? []) {
    run = row[metric] == null ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  const loading = <span role="status">Loading exercise…</span>;
  return <section className="health-activity-history" aria-label="Exercise history" aria-busy={result.loading}>
    <div className="health-activity-summary">
      {picker}
      <span>{pulse ? '90-day average' : '90-day total'}<strong>{data ? exerciseSummary(values, metric) : '—'}</strong></span>
      <span>Days logged<strong>{data ? values.length + ' / 90' : '—'}</strong></span>
      {pulse ? <span aria-hidden="true" /> : <span>Per logged day<strong>{formatExercise(average, metric)}</strong></span>}
      <span>Best streak<strong>{longest ? longest + (longest === 1 ? ' day' : ' days') : '—'}</strong></span>
    </div>
    <div className="health-trend-plot">
      {result.error ? <UnstyledButton onClick={result.reload}>Exercise history unavailable · Retry</UnstyledButton>
        : result.loading ? loading
        : !data?.first ? <span role="status">No readings through this day</span>
        : <Suspense fallback={loading}><ExerciseHistory data={data} selected={selected} /></Suspense>}
    </div>
    <div className="health-activity-key">
      {data?.first && <>
        <span>{exerciseUnit(metric)} · {pulse ? 'Mean, ±1 SD and range when recorded' : data.archive.length ? 'Median · middle 50% · ▲ off scale' : 'Daily totals'}</span>
        {!pulse && <span className="health-activity-key__average">7-day avg on logged days</span>}
      </>}
    </div>
  </section>;
}

export function TrendRail({ weight, workouts, date, active, selected }) {
  const [exercise, setExercise] = useState(false);
  const label = exercise ? 'Expand weight' : 'Expand exercise';
  const Arrow = exercise ? IconChevronRight : IconChevronLeft;
  return <div className="health-trend-rail" data-wide={exercise ? 'exercise' : 'weight'}>
    <div className="health-trend-main">
      {weight(exercise)}
      <UnstyledButton className="health-trend-divider" aria-label={label} title={label}
        onClick={() => setExercise(wide => !wide)}>
        <Arrow size={18} stroke={2} aria-hidden="true" />
      </UnstyledButton>
    </div>
    {workouts(exercise ? <Activity selected={selected} date={date} active={active} /> : null)}
  </div>;
}
