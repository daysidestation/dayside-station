import { lazy, Suspense, useState } from 'react';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { UnstyledButton } from '@mantine/core';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const ExerciseHistory = lazy(() => import('./ExerciseHistory.jsx'));

function Activity({ date, active }) {
  const query = useApiResource('api/v1/health/workouts?view=timeline&through=' + date, {
    enabled: active, swr: true, freshMs: 30000, label: 'exercise-timeline',
  });
  return <ActivityHistory date={date} query={query} />;
}

export function ActivityHistory({ date, query }) {
  const data = query.data?.through === date ? query.data : null;
  if (query.error) return <UnstyledButton onClick={query.reload}>Exercise history unavailable · Retry</UnstyledButton>;
  if (!data) return <span role="status">{query.loading ? 'Loading exercise…' : 'Exercise history unavailable'}</span>;
  if (!data.first) return <span>No exercise logged through this day</span>;
  const days = data.recent.filter(day => day.minutes > 0);
  const total = Math.round(days.reduce((sum, day) => sum + day.minutes, 0));
  return <section className="health-activity-history" aria-label="Exercise history">
    <div className="health-trend-heading">
      <span>Logged minutes · {data.first.slice(0, 4)}–{date.slice(0, 4)}</span>
      <span>90 days · <strong>{Math.floor(total / 60)}h {total % 60}m</strong></span>
    </div>
    <div className="health-trend-plot"><Suspense fallback={null}><ExerciseHistory data={data} /></Suspense></div>
    <div className="health-trend-note">
      <span>{data.archive.length ? 'Earlier bars show average minutes per calendar day' : 'Daily minutes'}</span>
      <span>{days.length} active days · {Math.round(total / 90)} min/day</span>
    </div>
  </section>;
}

export function TrendRail({ weight, workouts, date, active }) {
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
    {workouts(exercise ? <Activity date={date} active={active} /> : null)}
  </div>;
}
