import { createContext, useContext, useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { useApiResource } from '@/lib/hooks/useApiResource.js';

const metrics = {
  minutes: ['Minutes', 'min'], calories: ['Calories', 'kcal'], heartRate: ['Heart rate', 'bpm'],
  miles: ['Miles', 'mi'], effort: ['Relative effort', 'pts'],
};

export const ExerciseMetric = createContext(null);

export const exerciseUnit = metric => metrics[metric][1];

export function formatExercise(value, metric) {
  if (value == null) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: metric === 'miles' ? 2 : 0 }) + ' ' + metrics[metric][1];
}

export function exerciseSummary(values, metric) {
  if (!values.length) return 'No readings';
  if (metric === 'heartRate') {
    const duration = values.reduce((sum, row) => sum + row.minutes, 0);
    return formatExercise(values.reduce((sum, row) => sum + row.minutes * row.mean, 0) / duration, metric) + ' avg';
  }
  const sum = values.reduce((a, b) => a + b, 0);
  const minutes = Math.round(sum);
  return metric === 'minutes' && minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' : formatExercise(sum, metric);
}

export function useExerciseMetric(date, minutesQuery) {
  const local = useState('minutes');
  const [metric, setMetric] = useContext(ExerciseMetric) ?? local;
  const alternate = useApiResource(metric === 'minutes' ? null :
    'api/v1/health/workouts?view=timeline&through=' + date + '&metric=' + metric,
    { enabled: metric !== 'minutes', swr: true, freshMs: 30000, label: 'exercise-metric' });
  const query = metric === 'minutes' ? minutesQuery : alternate;
  const data = query?.data?.through === date && (query.data.metric ?? 'minutes') === metric ? query.data : null;
  const picker = <Menu position="bottom-start" withinPortal>
    <Menu.Target>
      <UnstyledButton className="health-exercise-metric" aria-label={'Exercise metric, ' + metrics[metric][0]}>
        {metrics[metric][0]} <IconChevronDown size={13} aria-hidden="true" />
      </UnstyledButton>
    </Menu.Target>
    <Menu.Dropdown className="health-exercise-choices">
      {Object.entries(metrics).map(([key, [name]]) => <Menu.Item key={key} data-selected={key === metric || undefined} onClick={() => setMetric(key)}
        rightSection={key === metric ? <IconCheck size={15} /> : null}>{name}</Menu.Item>)}
    </Menu.Dropdown>
  </Menu>;
  return { metric, picker, data, query };
}

// A missing lower bound means we only have a recorded average and peak.
export function pulseBounds(p) {
  return { low: p.low ?? p.mean, high: p.high ?? p.mean, median: p.mean,
    q1: Math.max(p.low ?? p.mean, p.mean - (p.sd ?? 0)),
    q3: Math.min(p.high ?? p.mean, p.mean + (p.sd ?? 0)) };
}

export function pulseLabel(p) {
  return [Math.round(p.mean) + ' bpm avg', p.low != null && Math.round(p.low) + ' min',
    p.high != null && Math.round(p.high) + ' max', p.sd != null && 'SD ' + p.sd.toFixed(1)].filter(Boolean).join(' · ');
}

export function PulseMark({ pulse, min, max, horizontal = false }) {
  const { low, high, median, q1, q3 } = pulseBounds(pulse);
  const y = value => 96 - 92 * (value - min) / (max - min || 1);
  return <svg className="health-pulse" viewBox="0 0 12 100" preserveAspectRatio="none" aria-hidden="true">
    <g transform={horizontal ? 'translate(0 100) scale(1 -1)' : undefined}>
      <path d={`M6 ${y(low)} V${y(high)}`} stroke="currentColor" strokeWidth="1.5" />
      <rect x="1" width="10" y={y(q3)} height={y(q1) - y(q3)} fill="currentColor" opacity=".6" />
      <path d={`M0 ${y(median)} H12`} stroke="var(--health-figure)" strokeWidth="4" />
    </g>
  </svg>;
}
