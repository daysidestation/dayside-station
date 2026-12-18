import { createContext } from 'react';

export const NamedProfileFilterContext = createContext(null);

export function namedProfileSource(ratingKey, profileName, url, kind = 'video') {
  if (typeof url !== 'string' || !/^\d+$/.test(ratingKey) || !/^[a-z0-9_-]{1,80}$/i.test(profileName)) return null;
  if (!URL.canParse(url, window.location.origin)) return null;
  const value = new URL(url, window.location.origin);
  if (value.origin !== window.location.origin || value.username || value.password || value.hash) return null;
  const base = '/api/v1/proxy/';
  if (!value.pathname.startsWith(base)) return null;
  const path = value.pathname.slice(base.length);
  const accepted = kind === 'subtitle' ? path.match(/^plex\/subtitles\/(\d+)\/\d+\.vtt$/)?.[1] === ratingKey
    : /^plex\/library\/parts\/\d+\/\d+\/file\.(mp4|m4v|webm)$/i.test(path);
  return accepted ? base + 'preview/' + ratingKey + '/' + profileName + '/' + path + value.search : null;
}
