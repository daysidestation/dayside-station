import { Button } from '@/lib/ui';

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
      {CATEGORIES.filter(c => journal || c.value !== 'journal').map(({ value, label }) => (
        <label key={value}>
          <input type="checkbox" checked={selected.includes(value)}
            onChange={event => onChange(event.target.checked ? [...selected, value] : selected.filter(v => v !== value))} />
          {label}
        </label>
      ))}
      {selected.length > 0 && <Button bare className="life-action" onClick={() => onChange([])}>Clear filters</Button>}
    </div>
  );
}
