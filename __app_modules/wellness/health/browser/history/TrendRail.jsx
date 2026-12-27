import { useExerciseMetric, exerciseSummary } from './ExerciseMetric.jsx';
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
  return <section className="health-activity-history" aria-label="Exercise history">
    <div className="health-trend-heading">
      <span>{picker}{data?.first && ' · ' + data.first.slice(0, 4) + '–' + date.slice(0, 4)}</span>
      <span>90 days · <strong>{data ? exerciseSummary(values, metric) : '—'}</strong></span>
    </div>
    <div className="health-trend-plot">
      {result.error ? <UnstyledButton onClick={result.reload}>Exercise history unavailable · Retry</UnstyledButton>
        : !data?.first ? <span role="status">{result.loading ? 'Loading exercise…' : 'No readings through this day'}</span>
        : <Suspense fallback={null}><ExerciseHistory data={data} selected={selected} /></Suspense>}
    </div>
    <div className="health-trend-note">
      <span>{pulse ? 'Average · ±1 SD and range when available' : data?.archive.length
        ? 'Logged days · min, middle 50%, median, max' : 'Daily totals'}</span>
      <span>{values.length} recorded days</span>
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
