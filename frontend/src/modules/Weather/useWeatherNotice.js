import { useEffect, useState } from 'react';

/** How long to wait for a first answer before saying there is no weather. */
export const WEATHER_WAIT_MS = 10_000;

/**
 * What to say in place of the weather, or null while it is still loading or fine.
 * An answer without readings means no weather service has saved any here yet.
 */
export function useWeatherNotice(data, hasReadings) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (data) return undefined;
    const timer = setTimeout(() => setWaited(true), WEATHER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [data]);
  if (data ? hasReadings : !waited) return null;
  return 'Weather is not connected';
}
