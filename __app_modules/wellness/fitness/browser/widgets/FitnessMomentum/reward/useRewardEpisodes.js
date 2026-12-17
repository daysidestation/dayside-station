// useRewardEpisodes.js — each child's reward-episode status for the home view.
// One read for every child (GET api/v1/fitness/reward-episodes?childIds=),
// every 30 s, on any State Gates message (an entitlement may have changed) and
// when the page comes back into view. A failed read keeps the last statuses, so
// a badge never blinks out on a network hiccup.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { useWebSocketSubscription } from '@/hooks/useWebSocket.js';
import getLogger from '@/lib/logging/Logger.js';

export const REWARD_STATUS_POLL_MS = 30_000;
const PATH = 'api/v1/fitness/reward-episodes';

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'fitness-reward-episodes' }));

/**
 * @param {string[]} childIds
 * @returns {{ byChild: Record<string, {childId: string, state: string}>, refresh: () => Promise<void> }}
 */
export function useRewardEpisodes(childIds) {
  const key = (Array.isArray(childIds) ? childIds : []).filter(Boolean).join(',');
  const [byChild, setByChild] = useState({});
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const refresh = useCallback(async () => {
    if (!key) { setByChild({}); return; }
    const version = ++generation.current;
    try {
      const rows = await DaysideAPI(`${PATH}?${new URLSearchParams({ childIds: key })}`);
      if (!mounted.current || version !== generation.current) return;
      const next = {};
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row && typeof row.childId === 'string') next[row.childId] = row;
      }
      setByChild(next);
    } catch (error) {
      logger().warn('fitness.reward_episode.status_failed', { error: error?.message, status: error?.status ?? null });
    }
  }, [key]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REWARD_STATUS_POLL_MS);
    const onVisible = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh]);

  useWebSocketSubscription('state-gates', () => { void refresh(); }, [refresh]);

  return { byChild, refresh };
}

export default useRewardEpisodes;
