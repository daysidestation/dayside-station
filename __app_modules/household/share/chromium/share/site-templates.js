// Starting points for a mapping. Each asks only for what differs. None of them names anyone's own address.

const at = text => {
  try { return new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : 'https://' + text.trim()); } catch { return null; }
};
/** The address as a mapping writes it: https is understood. */
const site = url => (url.protocol === 'http:' ? 'http://' : '') + url.host;

/** A page inside some other site is not a server's address, and would make a mapping that never plays. */
const within = (url, paths) => (url && paths.test(url.pathname) ? url : null);

export const templates = [{
  id: 'immich', label: 'Immich', ask: 'Your Immich address', example: 'photos.example.net',
  help: 'Photos and videos in the Immich your station is connected to.',
  make: text => {
    const url = within(at(text), /^\/?$|^\/(photos|albums|search|people|explore|library|favorites|archive|sharing|places|map|memory|folders|tags|auth)\b/);
    return url && `site: ${site(url)}/*photos/{id}\nplay: immich:{id}`;
  },
}, {
  id: 'plex', label: 'Plex', ask: 'A Plex page', example: 'https://app.plex.tv/desktop/#!/server/…',
  help: 'Open any film or show in Plex and copy its address. It names your server, so nothing on someone else’s Plex is mistaken for yours.',
  make: text => {
    const url = at(text);
    const server = /^#!\/server\/([\w-]+)\//.exec(url?.hash ?? '')?.[1];
    return server ? `site: ${site(url)}${url.pathname}#!/server/${server}/details?key=%2Flibrary%2Fmetadata%2F{id}*\nplay: plex:{id}` : null;
  },
}, {
  id: 'jellyfin', label: 'Jellyfin', ask: 'Your Jellyfin address', example: 'jellyfin.example.net',
  help: 'Plays the file from your Jellyfin server, so the station must be able to open that address without signing in.',
  make: text => {
    const url = within(at(text), /^\/?$|^\/web\b/);
    return url && `site: ${site(url)}/web/*#/details?id={id}*\nplay: url:${url.origin}/Videos/{id}/stream?static=true\ncover: ${url.origin}/Items/{id}/Images/Primary`;
  },
}, {
  id: 'video', label: 'A page with a video', ask: 'One such page', example: 'videos.example.org/watch/first-steps',
  help: 'Reads the video, title and cover from the page.', check: true,
  make: text => {
    const url = at(text);
    return url && `site: ${site(url)}${url.pathname.replace(/[^/]*$/, '')}*
read:
  file:
    - video @src
    - video source @src
    - audio @src
  name:
    - meta[property="og:title"] @content
    - h1
  cover:
    - meta[property="og:image"] @content
    - video @poster
play: url:{file}
title: "{name}"
cover: "{cover}"`;
  },
}];
