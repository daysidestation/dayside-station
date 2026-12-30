import { DaysideMediaPath } from '@/lib/api.mjs';

const CONTAINER = /^immich:(person|album|tag):[\w-]+$/;
const ASSET = /^immich:[\w-]+$/;
const dateOf = photo => (photo.metadata?.localDateTime || photo.metadata?.capturedAt || '').slice(0, 10);
const video = item => (item.metadata?.type || item.mediaType) === 'video';

function media(item, full = false) {
  const id = item.id.slice('immich:'.length);
  if (CONTAINER.test(item.id)) {
    const path = item.thumbnail;
    if (!/^\/api\/v1\/proxy\/immich\/(?:api\/)?(?:people|assets)\/[\w-]+\/thumbnail(?:\?size=\w+)?$/.test(path)) return null;
    return DaysideMediaPath(path);
  }
  const suffix = !full ? 'thumbnail' : video(item) ? 'video/playback' : 'thumbnail?size=preview';
  return DaysideMediaPath('/api/v1/proxy/immich/assets/' + id + '/' + suffix);
}

function resourcePath(mode, container, terms, date) {
  if (mode === 'Selection') return null;
  if (container) return '/api/v1/list/immich/' + encodeURIComponent(container.id.slice('immich:'.length));
  if (mode === 'Albums') return '/api/v1/list/immich';
  if (mode === 'People' || mode === 'Tags') return '/api/v1/content/query/list?source=immich&from=' + mode.toLowerCase();
  const params = new URLSearchParams({ source: 'immich', withExif: '1', withPeople: '1' });
  if (mode === 'Favorites') params.set('favorites', 'true');
  if (mode === 'Videos') params.set('mediaType', 'video');
  if (date) params.set('time', date);
  if (terms) params.set('text', terms);
  else params.set('sort', 'date');
  return '/api/v1/content/query/search?' + params;
}

export { ASSET, CONTAINER, dateOf, media, resourcePath, video };
