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
    <div className="life-log-filters" role="radiogroup" aria-label="Log time range">
      {SCOPES.map(scope => (
        <label key={scope.value}>
          <input type="radio" name="life-log-scope" checked={value === scope.value} onChange={() => onChange(scope.value)} />
          {scope.label}
        </label>
      ))}
    </div>
  );
}
