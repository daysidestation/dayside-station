import { Select, useCompactViewport } from '@/lib/ui';
import { SegmentedControl } from '@mantine/core';

const SCOPES = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'season', label: 'Season' },
  { value: 'year', label: 'Year' },
  { value: 'decade', label: 'Decade' },
];

export function ScopeSelector({ value, onChange }) {
  if (useCompactViewport()) {
    return <Select density="compact" value={value} aria-label="Log time range"
      onChange={event => onChange(event.target.value)}>
      {SCOPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </Select>;
  }
  return (
    <div className="life-log-scopes">
      <SegmentedControl aria-label="Log time range" name="life-log-scope" size="sm"
        value={value} onChange={onChange} data={SCOPES} />
    </div>
  );
}
