import { Button } from '@/lib/ui';
import { Chip } from '@mantine/core';

const CATEGORIES = [
  { value: 'health', label: 'Health' },
  { value: 'fitness', label: 'Fitness' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'productivity', label: 'Productivity' },
  { value: 'social', label: 'Social' },
  { value: 'journal', label: 'Journal' },
  { value: 'finance', label: 'Finance' },
  { value: 'music', label: 'Music' },
];

export function CategoryFilter({ selected = [], journal = true, onChange }) {
  return (
    <div role="group" aria-label="Filter log by category" className="life-log-filters">
      <Chip.Group multiple value={selected} onChange={onChange}>
        {CATEGORIES.filter(c => journal || c.value !== 'journal').map(({ value, label }) => (
          <Chip key={value} value={value}>{label}</Chip>
        ))}
      </Chip.Group>
      {selected.length > 0 && <Button variant="plain" density="compact" onClick={() => onChange([])}>Clear filters</Button>}
    </div>
  );
}
