/**
 * What a move needs to know about its source: who holds the playback, and the queue the destination takes.
 *
 * A Player publishes both itself (`meta.playbackOwner` and `queue`). A scene's background music has no queue
 * owner, so it publishes `meta.sound` instead: { ownerInstanceId, playbackRevision, upcoming: QueueItem[] },
 * the current song first. The music of a surface that cannot be stopped from outside has no `sound` and cannot move.
 */
export function moveIdentity(snapshot) {
  return stillOpening(snapshot) ? null : holderOf(snapshot);
}

/**
 * Whether what is on is a title of a query whose part is not known yet (openedTitle.mjs). It cannot move until it is:
 * another device would be sent the title, and a phone plays the whole of a series.
 */
export function stillOpening(snapshot) {
  const { items, currentIndex } = snapshot?.queue ?? {};
  return snapshot?.currentItem?.unopened === true || items?.[currentIndex]?.unopened === true;
}

/** Why a session cannot be moved, or null when it can. */
export const moveRefusal = snapshot => (stillOpening(snapshot) ? 'still-opening' : holderOf(snapshot) ? null : 'no-owner-identity');

function holderOf(snapshot) {
  const holder = snapshot?.meta?.playbackOwner ?? snapshot?.meta?.sound;
  if (!holder || typeof holder.ownerInstanceId !== 'string' || !Number.isInteger(holder.playbackRevision)) return null;
  return { sourceOwnerId: holder.ownerInstanceId, sourceRevision: holder.playbackRevision };
}

/** Whether background music has another song to step to. It has no queue, and goes round its songs. */
export function hasOtherSongs(snapshot) {
  const { sound, playbackOwner } = snapshot?.meta ?? {};
  return !playbackOwner && sound?.upcoming?.length > 1;
}

/** The session as its destination plays it: background music becomes an ordinary queue that starts at this song. */
export function movedSession(snapshot) {
  const { sound, background, ...meta } = snapshot?.meta ?? {};
  if (!sound || meta.playbackOwner) return snapshot;
  const items = (sound.upcoming ?? []).map(item => ({ ...item }));
  if (!items.length || items[0].contentId !== snapshot.currentItem?.contentId) return snapshot;
  return {
    ...snapshot, meta,
    currentItem: { ...snapshot.currentItem, queueItemId: items[0].queueItemId },
    queue: { items, currentIndex: 0, upNextCount: 0 },
    // The songs are already in the order they were going to play.
    config: { ...snapshot.config, shuffle: false },
  };
}
