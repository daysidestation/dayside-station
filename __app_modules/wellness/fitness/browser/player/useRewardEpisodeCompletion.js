/**
 * Reports a reward episode's completion to the server.
 *
 * Reads the playback percent every 5 s while mounted; the first time it is
 * >= 90 it POSTs the completion, once per contentId. A failed POST is retried
 * on the next tick. Does nothing for an item without `reward`.
 */
import { useEffect, useRef } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { getLogger } from '@/lib/logging/Logger.js';

export const REWARD_COMPLETE_PERCENT = 90;
export const REWARD_POLL_MS = 5000;

export function useRewardEpisodeCompletion({ item, getPercent }) {
  const getPercentRef = useRef(getPercent);
  getPercentRef.current = getPercent;
  const sentRef = useRef(null);
  const warnedRef = useRef({ id: null, at: 0 });
  const contentId = item?.contentId ?? null;
  const childId = item?.reward?.childId ?? null;
  const hasReward = Boolean(item?.reward);

  useEffect(() => {
    if (!hasReward || !childId || !contentId) return undefined;
    if (sentRef.current === contentId) return undefined;
    let cancelled = false;
    let inflight = false;
    const timer = setInterval(async () => {
      if (cancelled || inflight || sentRef.current === contentId) return;
      const percent = getPercentRef.current?.();
      if (!Number.isFinite(percent) || percent < REWARD_COMPLETE_PERCENT) return;
      inflight = true;
      try {
        await DaysideAPI(
          `api/v1/fitness/reward-episodes/${encodeURIComponent(childId)}/complete`,
          { episodeId: contentId, percent },
          'POST'
        );
        sentRef.current = contentId;
        getLogger().child({ component: 'FitnessPlayer' })
          .info('fitness.reward_episode.complete_sent', { childId, episodeId: contentId, percent });
      } catch (err) {
        // retried on the next tick; surfaced at most once a minute per item
        const now = Date.now();
        if (now - warnedRef.current.at >= 60000 || warnedRef.current.id !== contentId) {
          warnedRef.current = { id: contentId, at: now };
          getLogger().child({ component: 'FitnessPlayer' })
            .warn('fitness.reward_episode.complete_failed', { childId, episodeId: contentId, error: err?.message });
        }
      } finally {
        inflight = false;
      }
    }, REWARD_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [hasReward, childId, contentId]);
}

export default useRewardEpisodeCompletion;
