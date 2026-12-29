import { useMemo } from 'react';
import { useRewardState } from './useRewards.js';

/** Current deliveries include the closing week's settlement. Historical
 * selections retain only events for the selected server study week. */
export function useRewardEvents(options) {
  const { events, view } = useRewardState(options, true);
  const period = options?.period ?? 'current';
  const week = period === 'previous' ? view?.week : period;
  return useMemo(() => period === 'current' ? events : events.filter(event => event.week === week),
    [events, period, week]);
}
