import { useMemo } from 'react';
import { useRewardState } from './useRewards.js';

/** Current deliveries include the closing week's settlement. Historical
 * selections retain only events for the selected server study week. */
export function useRewardEvents(options) {
  return useRewardEventFeed(options).events;
}

// Internal ceremony owners key their queue by resetKey, even when React
// batches a new delivery together with the server's baseline replacement.
export function useRewardEventFeed(options) {
  const { events, view, resetKey, surfaceClaims } = useRewardState(options, true);
  const period = options?.period ?? 'current';
  const week = period === 'previous' ? view?.week : period;
  const selected = useMemo(() => period === 'current' ? events : events.filter(event => event.week === week),
    [events, period, week]);
  return { events: selected, resetKey, surfaceClaims };
}
