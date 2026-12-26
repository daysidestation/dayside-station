import { itemKind } from '../../../media/browser/embedded.mjs';

export function youtubeVideoId(item) {
  return item.meta?.youtubeId || (item.contentType === 'youtube' && item.meta?.videoId);
}

// Syndicated videos have an article id as well as a media id. Only the
// latter is portable to /play and to a receiver on another device.
export function feedMedia(item, contentId = item.id) {
  const videoId = youtubeVideoId(item);
  return {
    contentId: videoId ? `youtube:${videoId}` : contentId,
    title: item.title,
    thumbnail: item.image || item.thumbnail,
    duration: item.meta?.duration,
    format: videoId ? 'video' : itemKind(item.meta) ?? itemKind(item),
    type: item.meta?.type ?? item.type,
  };
}
