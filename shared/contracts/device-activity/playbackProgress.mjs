/** These are played too, and take no time: a photo, a document, an app. */
const UNTIMED = new Set(['image', 'readable_paged', 'readable_flow', 'app', 'game']);

/**
 * How far playback is, as the one progress of its activity: seconds, like every other progress. The session keeps
 * its own `position` for resuming and moving; what a viewer shows is read here. A live item has no end.
 */
export function playbackProgress({ state, position, currentItem, config } = {}, sampledAt) {
  if (!currentItem || UNTIMED.has(currentItem.format) || !Number.isFinite(position) || position < 0) return null;
  const { duration, isLive } = currentItem;
  const speed = config?.playbackRate;
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const total = !isLive && Number.isFinite(duration) && duration > 0 ? duration : null;
  return { key: 'playback', kind: 'elapsed', unit: 'seconds', direction: 'up',
    current: total === null ? position : Math.min(position, total), ...(total !== null && { total }),
    rate, advancing: state === 'playing', ...(Number.isSafeInteger(sampledAt) && sampledAt >= 0 && { sampledAt }) };
}
