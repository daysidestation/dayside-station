import { reportedPosition } from '../media/reported.mjs';
import { hasOtherSongs, moveIdentity, stillOpening } from '../media/soundMove.mjs';

/** These are played too, and take no time: a photo, a document, an app. */
const UNTIMED = new Set(['image', 'readable_paged', 'readable_flow', 'app', 'game']);

/**
 * How far playback is, as the one progress of its activity: seconds, like every other progress. The session keeps
 * its own `position` for resuming and moving; what a viewer shows is read here. A live item has no end.
 */
export function playbackProgress(session = {}, sampledAt) {
  const { state, currentItem, config } = session;
  const position = reportedPosition(session);
  if (!currentItem || UNTIMED.has(currentItem.format) || position === null || position < 0) return null;
  const { duration, isLive } = currentItem;
  const speed = config?.playbackRate;
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const total = !isLive && Number.isFinite(duration) && duration > 0 ? duration : null;
  return { key: 'playback', kind: 'elapsed', unit: 'seconds', direction: 'up',
    current: total === null ? position : Math.min(position, total), ...(total !== null && { total }),
    rate, advancing: state === 'playing', ...(Number.isSafeInteger(sampledAt) && sampledAt >= 0 && { sampledAt }) };
}

const STEPS = { playing: 'pause', buffering: 'pause', stalled: 'pause', paused: 'play' };

/** What may be done to playback now, by the names of the commands, as a player's session shows it. */
export function playbackActions(session = {}) {
  const { state, currentItem, queue, upNext } = session;
  // Nothing is said of an item that loads, and a remote then offers everything. Of a title that is still being opened it
  // is said, so that nobody moves it.
  const step = STEPS[state] ?? (stillOpening(session) && state === 'loading' ? 'pause' : null);
  if (!currentItem || !step) return [];
  const timed = !UNTIMED.has(currentItem.format);
  const others = hasOtherSongs(session);
  return [
    ...(timed ? [step] : []),
    ...(others || upNext || queue?.upNextCount > 0 || queue?.items?.length > (queue?.currentIndex ?? -1) + 1 ? ['skipNext'] : []),
    ...(others || timed || queue?.currentIndex > 0 ? ['skipPrev'] : []),
    ...(moveIdentity(session) ? ['move'] : []),
  ];
}
