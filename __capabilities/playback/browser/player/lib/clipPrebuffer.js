import { disposeHandoffElement } from '../../player-support/mediaHandoff.js';

function key(item) {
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
      entry.pending = resolve({ contentId, maxVideoBitrate, maxResolution, transcode, adaptive,
        resume: false, prefetch: true, signal: controller.signal }).catch(() => null);
    }
    const entry = slot;
    const info = await entry.pending;
    if (slot !== entry || entry.video || remaining > 5 || remaining <= 0
        || info?.mediaType !== 'video' || !/\/proxy\/plex\/library\/parts\/\d+\/\d+\/file\.mp4(?:[?#]|$)/i.test(info.mediaUrl)) return;
    const video = entry.video = createVideo();
    entry.info = info;
    video.preload = 'auto';
    video.playsInline = true;
    video.src = info.mediaUrl;
    video.currentTime = item.segment.start;
  }
  function take(item) {
    if (!slot || slot.id !== key(item)) return null;
    const { video, info } = slot;
    if (!video || video.error || video.seeking || video.readyState < 3
        || Math.abs(video.currentTime - item.segment.start) > 0.1) {
      clear();
      return null;
    }
    slot = null;
    return { video, info };
  }
  return { update, take, clear };
}
