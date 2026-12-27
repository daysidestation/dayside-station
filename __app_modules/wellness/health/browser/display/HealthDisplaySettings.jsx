import { IconBadge } from '@tabler/icons-react';
import { useHealthDisplayPreferences } from "./HealthDisplayPreferences.jsx";

export default function HealthDisplaySettings() {
  const { densityPlacement, setDensityPlacement } = useHealthDisplayPreferences();
  return <div className="health-settings__row">
    <IconBadge size={20} stroke={1.6} aria-hidden="true" />
    <div>
      <strong>Energy density badge</strong>
      <span>Position beside the food name</span>
    </div>
    <fieldset className="health-display-settings" aria-label="Density badge placement">
      {['before', 'after'].map(value => {
        const label = value === 'before' ? 'Before' : 'After';
        return <label key={value} data-selected={densityPlacement === value}>
          <input type="radio" name="density-placement" aria-label={label + ' food name'} value={value}
            checked={densityPlacement === value} onChange={() => setDensityPlacement(value)} />
          {label}
        </label>;
      })}
    </fieldset>
  </div>;
}
