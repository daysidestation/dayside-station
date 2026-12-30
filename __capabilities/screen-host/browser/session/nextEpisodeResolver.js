// The episodes after one in its show, for a screen whose queue would end on a
// TV episode (Next is never a dead end for an episode).
//
// Asks the show's queue begun at the episode (`/api/v1/queue/<showId>?start=`):
// the show in its own order with `startIndex` at the episode, so what follows
// it is the next episode, rolling into the next season after a finale. Each
// later episode comes with its own saved place. An episode the show does not
// list (or no showId) has no next episode.
import { encodeContentId } from '../../../../frontend/src/lib/contentIdPath.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenNextEpisode' });
  return _logger;
}

/** How many episodes one extension adds; the next is asked when the last of them starts. */
export const NEXT_EPISODE_BATCH = 5;

export function createNextEpisodeResolver({ api = DaysideAPI, batch = NEXT_EPISODE_BATCH } = {}) {
  return async function resolveNextEpisodes({ current, exclude = [] } = {}) {
    const showId = current?.showId;
    const contentId = current?.contentId;
    if (typeof showId !== 'string' || !showId || typeof contentId !== 'string' || !contentId) return [];
    let answer;
    try {
      answer = await api(`api/v1/queue/${encodeContentId(showId)}?start=${encodeURIComponent(contentId)}`);
    } catch (err) {
      logger().warn('next-episode.unreadable', { showId, contentId, error: String(err?.message ?? err) });
      return [];
    }
    const items = Array.isArray(answer?.items) ? answer.items : [];
    const at = items.findIndex((item) => item?.contentId === contentId);
    if (at < 0) {
      logger().info('next-episode.not-in-show', { showId, contentId });
      return [];
    }
    const skip = new Set(exclude);
    return items.slice(at + 1).filter((item) => item?.contentId && !skip.has(item.contentId)).slice(0, batch);
  };
}
