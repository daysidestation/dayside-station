import { Skeleton, SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { WeatherLayout } from './WeatherLayout.jsx';

/** Current weather before the reading arrives: icon, temperature and words beside the air reading. */
export function WeatherShape() {
  return (
    <WeatherLayout decorative
      icon={<Skeleton circle style={{ width: '70%', aspectRatio: 1, margin: '15%' }} />}
      temperature={<SkeletonText center width="2.5ch" />}
      description={<SkeletonText center width="9ch" />}
      air={<Skeleton circle style={{ width: '100%', height: '100%' }} />}
      airLabel={<SkeletonText center width="9ch" />}
      airQuality={<SkeletonText center width="2ch" />}
    />
  );
}

// Rises and falls like an ordinary day, and is the same on every load.
const HOURS = ['62%', '74%', '80%', '66%', '54%', '48%', '60%'];

/** The next 36 hours as bars, side by side with no gap, as the chart draws them. */
export function ForecastShape() {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'flex-end' }} aria-hidden="true">
      {HOURS.map((height, i) => <Skeleton key={i} radius="xs" style={{ flex: '1 1 0', width: 'auto', height }} />)}
    </div>
  );
}
