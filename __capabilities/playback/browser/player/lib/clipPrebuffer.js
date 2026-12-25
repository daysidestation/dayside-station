import { disposeHandoffElement } from '../../player-support/mediaHandoff.js';

/** Where a queue item starts. The same order SinglePlayer uses for an item that brings its own file. */
const startOf = item => Number(item.seconds ?? item.segment?.start ?? item.resumePosition ?? 0);

/** A family video from the photo library: the queue item already names the file to play. */
export const isOwnFileVideo = item => Boolean(item?.mediaUrl) && item.format === 'video'
  && String(item.contentId ?? '').startsWith('immich:');

function key(item) {
  if (isOwnFileVideo(item)) {
    const start = startOf(item);
    return Number.isFinite(start) && start >= 0 ? JSON.stringify([item.contentId, item.mediaUrl, start]) : null;
  }
  const { contentId, segment, maxVideoBitrate, maxResolution, transcode, adaptive } = item ?? {};
  if (!/^plex:\d+#(?:seg)?\d+$/.test(contentId) || !Number.isFinite(segment?.start)
      || !(segment.end > segment.start) || item.mediaUrl || item.resume === true
      || (item.seconds != null && Number(item.seconds) !== segment.start)) return null;
  return JSON.stringify([contentId, segment.start, segment.end, maxVideoBitrate, maxResolution, transcode, adaptive]);
}

// One slot owned by the queue, surviving the keyed renderer remount. The
// detached element stays paused. It never joins the controller or audio graph.
export function createClipPrebuffer(resolve, createVideo = () => document.createElement('video')) {
  let slot;
  function clear() {
    if (!slot) return;
    slot.controller.abort();
    disposeHandoffElement(slot.video);
    slot = null;
  }
  async function update(item, remaining) {
    const id = key(item);
    if (!id || !Number.isFinite(remaining) || remaining > 15) return clear();
    if (slot?.id !== id) clear();
    if (!slot) {
      const controller = new AbortController();
      const entry = slot = { id, controller };
      const { contentId, maxVideoBitrate, maxResolution, transcode, adaptive } = item;
      entry.pending = isOwnFileVideo(item) ? Promise.resolve({ mediaType: 'video', mediaUrl: item.mediaUrl }) : resolve({ contentId, maxVideoBitrate, maxResolution, transcode, adaptive,
        resume: false, prefetch: true, signal: controller.signal }).catch(() => null);
    }
    const entry = slot;
    const info = await entry.pending;
    if (slot !== entry || entry.video || remaining > 5 || remaining <= 0
        || info?.mediaType !== 'video' || !isOwnFileVideo(item) && !/\/proxy\/plex\/library\/parts\/\d+\/\d+\/file\.mp4(?:[?#]|$)/i.test(info.mediaUrl)) return;
    const video = entry.video = createVideo();
    entry.info = info;
    video.preload = 'auto';
    video.playsInline = true;
    video.src = info.mediaUrl;
    video.currentTime = startOf(item);
  }
  function take(item) {
    if (!slot || slot.id !== key(item)) return null;
    const { video, info } = slot;
    if (!video || video.error || video.seeking || video.readyState < 3
        || Math.abs(video.currentTime - startOf(item)) > 0.1) {
      clear();
      return null;
    }
    slot = null;
    return { video, info };
  }
  return { update, take, clear };
}
