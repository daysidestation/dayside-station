// A cast to a screen that already has something open replaces the queue from outside. The player only seeds its
// current item when it has none, so it stayed on the old item (2026-12-21: the movie was queued, the garage stayed
// on the paused video). FitnessApp remounts the player once the replacement queue's first item is the cast one.

/** True when `queue`'s first item is the cast item `plexId` (a bare id or `plex:<id>`). */
export function queueStartsWith(queue, plexId) {
  const first = Array.isArray(queue) ? queue[0] : null;
  if (!first || plexId == null) return false;
  const want = String(plexId).replace(/^plex:/, '');
  return [first.id, first.plex, first.contentId, first.plexId]
    .filter((v) => v != null)
    .some((v) => String(v).replace(/^plex:/, '') === want);
}
