import { itemKind } from '../../../media-library/browser/embedded.mjs';

export function youtubeVideoId(item) {
  return item.meta?.youtubeId || (item.contentType === 'youtube' && item.meta?.videoId);
}

// Syndicated videos have an article id as well as a media id. Only the
// latter is portable to /play and to a receiver on another device.
export function feedMedia(item, contentId = item.id) {
  const videoId = youtubeVideoId(item);
  const type = item.meta?.type ?? item.type;
  // The session carries terms through queue changes even when it drops the feed item type.
  const terms = item.meta?.terms ?? item.terms ?? (['music', 'track', 'song', 'album'].includes(type) ? { kind: 'music' } : null);
  return {
    contentId: videoId ? `youtube:${videoId}` : contentId,
    title: item.title,
    thumbnail: item.image || item.thumbnail,
    duration: item.meta?.duration,
    format: videoId ? 'video' : itemKind(item.meta) ?? itemKind(item),
    type,
    ...(terms ? { terms } : {}),
  };
}
