import { libraryPage, libraryWall } from '../../../../../shared/contracts/media/selfHosted.mjs';

/**
 * The addresses that can play on a household screen. Only these get a Screen tab and are looked up at all; any other
 * link is a note at once. The share page and Dispatch's popout both ask here, so neither waits for the station to know.
 *
 * To add a site for everybody, check that the station finds the video (`POST /api/v1/share/preview`), then add its line, here and in SITE_PATTERNS.
 * A household adds its own under Settings, Sites: a link that such a mapping read (MAPPED) always counts.
 */
const SITES = [
  /^(?:(?:www|m|music)\.)?youtube(?:-nocookie)?\.com\/(?:watch|playlist|shorts\/|live\/|embed\/|v\/|channel\/|c\/|user\/|@)/,
  /^youtu\.be\/[\w-]/,
  /^(?:www\.)?archive\.org\/(?:details|embed|download)\/[^/]/,
  /^(?:(?:www|m|web)\.)?facebook\.com\/(?:reel\/|watch\b|share\/[rv]\/|video\.php|(?:[^/]+\/)+videos\/)/,
  /^fb\.watch\/[\w-]/,
  /^(?:www\.)?instagram\.com\/(?:[^/]+\/)?(?:reels?|tv)\/[\w-]/,
  /^(?:(?:www|m)\.)?tiktok\.com\/(?:@[^/]+\/video\/\d|t\/)/,
  /^v[mt]\.tiktok\.com\/\w/,
  /^(?:www\.)?ted\.com\/talks\/\w/,
  // A media file by its own address.
  /^[^?#]+\.(?:mp4|m4v|webm|mov|mkv|m3u8|mp3|m4a|flac|ogg|opus|wav)(?:[?#]|$)/i,
];
/**
 * The same sites as Chrome's match patterns, for the right-click item: Chrome decides where it shows, and takes no expressions.
 * A self-hosted library is not here, as only the shape of its address gives it away.
 */
export const SITE_PATTERNS = [
  ...['youtube.com', 'youtube-nocookie.com'].flatMap(host => ['watch', 'playlist', 'shorts/', 'live/', 'embed/', 'v/', 'channel/', 'c/', 'user/', '@'].map(path => `*://*.${host}/${path}*`)),
  '*://youtu.be/*',
  ...['details', 'embed', 'download'].map(path => `*://*.archive.org/${path}/*`),
  ...['reel/*', 'watch*', 'share/r/*', 'share/v/*', 'video.php*', '*/videos/*'].map(path => `*://*.facebook.com/${path}`),
  '*://fb.watch/*',
  ...['reel/*', 'reels/*', 'tv/*', '*/reel/*', '*/reels/*', '*/tv/*'].map(path => `*://*.instagram.com/${path}`),
  ...['@*/video/*', 't/*'].map(path => `*://*.tiktok.com/${path}`), '*://vm.tiktok.com/*', '*://vt.tiktok.com/*',
  '*://*.ted.com/talks/*',
  ...['j', 'w', 's', 'wc', 'my'].map(path => `*://*.zoom.us/${path}/*`),
  ...['mp4', 'm4v', 'webm', 'mov', 'mkv', 'm3u8', 'mp3', 'm4a', 'flac', 'ogg', 'opus', 'wav'].flatMap(end => [`*://*/*.${end}`, `*://*/*.${end}?*`]),
];

// What a meeting invitation looks like (zoomLink.js reads it).
const MEETING = /^(?:[\w-]+\.)*zoom\.us\/(?:j|w|s|wc|my)\//;

/** What a site mapping sends besides the address. */
const MAPPED = ['play', 'name', 'cover', 'author', 'length', 'missed'];

const place = url => { try { const at = new URL(url); return /^https?:$/.test(at.protocol) ? at.host + at.pathname + at.search : ''; } catch { return ''; } };

/** A site of the list, or a page of a self-hosted library, wherever the household keeps it. `title` is the page's own. */
export const knownSite = (url, title = '') => SITES.some(site => site.test(place(url))) || libraryPage(url) !== null || libraryWall(url, title) !== null;

/** For the address of a share page: whether that page will have a Screen tab. */
export function hasScreens(share) {
  const shared = new URLSearchParams(new URL(share).hash.slice(1));
  const url = shared.get('url');
  return Boolean(url) && (knownSite(url, shared.get('title') ?? '') || MEETING.test(place(url)) || MAPPED.some(field => shared.get(field)));
}
