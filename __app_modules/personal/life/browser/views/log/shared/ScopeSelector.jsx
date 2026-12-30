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
  return (
    <div className="life-log-scopes">
      <SegmentedControl aria-label="Log time range" name="life-log-scope" size="xs"
        value={value} onChange={onChange} data={SCOPES} />
    </div>
  );
}
