// rewardPlayItem.js — a reward claim as a fitness play-queue item. The same
// shape the Up Next card hands to onPlay (FitnessUpNextWidget), plus `reward`,
// which the player reads to govern on the claimer alone and to report the
// completion (useRewardEpisodeCompletion: reward.childId + contentId).
import { DaysideMediaPath } from '@/lib/api.mjs';

/**
 * 'source:localId' → { source, localId }, split at the first colon; null when
 * either half is missing.
 */
export function splitContentId(contentId) {
  if (typeof contentId !== 'string') return null;
  const colon = contentId.indexOf(':');
  if (colon <= 0 || colon === contentId.length - 1) return null;
  return { source: contentId.slice(0, colon), localId: contentId.slice(colon + 1) };
}

/**
 * @param {{ episodeId: string, schoolDay: string, title?: string|null, duration?: number|null }} claim
 * @param {string} childId
 * @returns {object|null} the queue item, or null when the claim names nothing playable
 */
export function rewardPlayItem(claim, childId) {
  const parts = splitContentId(claim?.episodeId);
  if (!childId || !parts) return null;
  const contentId = claim.episodeId;
  const { source, localId } = parts;
  return {
    id: localId,
    contentId,
    contentSource: source,
    type: 'episode',
    title: claim.title ?? null,
    videoUrl: DaysideMediaPath(`api/v1/play/${source}/${localId}`),
    image: DaysideMediaPath(`api/v1/display/${source}/${localId}`),
    duration: claim.duration ?? null,
    labels: [],
    reward: { childId, schoolDay: claim.schoolDay ?? null },
  };
}

export default rewardPlayItem;
