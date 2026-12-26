/**
 * What a web page says it holds: its media, and the title, covers, author and length that go with it.
 *
 * Pages differ and change, so each value is read on its own and lists every place it was found, best
 * first; a missing one never spoils the others. Read in one pass with no backtracking: the markup is
 * a stranger's. Nothing here fetches.
 */
const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'h1']);
const TAG = /<(\/?[a-z][a-z0-9-]*)/iy;
const ATTRIBUTE = /[\s/]*([^\s=>"'/]{1,100})(?:\s{0,20}=\s{0,20}(?:"([^"]{0,8192})"|'([^']{0,8192})'|([^\s"'>]{1,8192})))?/y;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** No real page has more of one thing than this. */
const MANY = 50;

const VIDEO = /\.(mp4|m4v|webm|mov|ogv|mkv)$/i;
const AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i;
const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;

/** How the player would play this: 'video' | 'hls_video' | 'audio' | 'image', or null when it is no media. */
export function mediaFormat(url, type = '') {
  const mime = String(type ?? '').toLowerCase().split(';')[0].trim();
  if (/mpegurl/.test(mime)) return 'hls_video';
  if (/^(video|audio|image)\//.test(mime)) return mime.startsWith('image/svg') ? null : mime.split('/')[0];
  // Some servers send every file as a plain download: its name is then the only sign.
  if (mime && !['application/octet-stream', 'binary/octet-stream', 'application/mp4', 'application/ogg'].includes(mime)) return null;
  let path;
  try { path = new URL(url).pathname; } catch { return null; }
  if (/\.m3u8$/i.test(path)) return 'hls_video';
  return VIDEO.test(path) ? 'video' : AUDIO.test(path) ? 'audio' : IMAGE.test(path) ? 'image' : null;
}

export function decodeText(text) {
  return String(text ?? '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (whole, dec, hex, name) => {
      const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
      if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : '';
      return ENTITIES[name?.toLowerCase()] ?? whole;
    })
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 300) || null;
}

/** Every opening and closing tag: { name, attributes, text } (text: the inside of title, h1 and script). */
function* tags(html) {
  const lower = html.toLowerCase();
  // A closing tag that is not there is looked for once, and only the first heading is read: either,
  // repeated, would read the rest of the page again for every tag.
  const unclosed = new Set();
  let at = 0;
  while ((at = html.indexOf('<', at)) !== -1) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      if (end === -1) return;
      at = end + 3;
      continue;
    }
    TAG.lastIndex = at;
    const name = TAG.exec(html)?.[1].toLowerCase();
    if (!name) { at += 1; continue; }
    at = TAG.lastIndex;
    const attributes = {};
    for (let n = 0; n < 60; n += 1) {
      ATTRIBUTE.lastIndex = at;
      const found = ATTRIBUTE.exec(html);
      if (!found) break;
      at = ATTRIBUTE.lastIndex;
      const key = found[1].toLowerCase();
      if (!Object.hasOwn(attributes, key)) attributes[key] = found[2] ?? found[3] ?? found[4] ?? '';
    }
    const close = html.indexOf('>', at);
    if (close === -1) return;
    at = close + 1;
    let text = null;
    if (RAW.has(name) && !unclosed.has(name)) {
      const end = lower.indexOf('</' + name, at);
      if (end !== -1 && name !== 'h1') { text = html.slice(at, end); at = end; } else {
        if (end !== -1) text = html.slice(at, Math.min(end, at + 2000));
        else if (name === 'script' || name === 'style') return;
        unclosed.add(name);
      }
    }
    yield { name, attributes, text };
  }
}

/** "PT1H2M3S", "1:02:03" or seconds, as seconds; null for anything else. */
export function readLength(value) {
  const text = String(value ?? '').trim();
  const iso = /^P(?:(\d{1,3})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:(\d{1,7})(?:\.\d+)?S)?)?$/i.exec(text);
  const parts = /^\d{1,3}(?::\d{1,2}){1,2}$/.test(text) ? text.split(':').map(Number) : null;
  const seconds = iso ? (iso[1] ?? 0) * 86400 + (iso[2] ?? 0) * 3600 + (iso[3] ?? 0) * 60 + Number(iso[4] ?? 0)
    : parts ? parts.reduce((sum, part) => sum * 60 + part, 0)
      : /^\d{1,7}(\.\d+)?$/.test(text) ? Number(text) : 0;
  return seconds > 0 ? Math.round(seconds) : null;
}

const list = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const named = (value) => list(value).map((v) => (typeof v === 'string' ? v : v?.name)).find((v) => typeof v === 'string' && v) ?? null;

/** The recordings a page describes to search engines (schema.org). */
function described(json, found = [], depth = 0) {
  if (!json || typeof json !== 'object' || depth > 8 || found.length > 20) return found;
  if (Array.isArray(json)) { for (const part of json.slice(0, 200)) described(part, found, depth + 1); return found; }
  if (list(json['@type']).some((type) => ['VideoObject', 'AudioObject'].includes(type))) {
    found.push({
      title: json.name ?? json.headline, urls: list(json.contentUrl), author: named(json.author) ?? named(json.creator),
      covers: list(json.thumbnailUrl ?? json.thumbnail).map((c) => (typeof c === 'string' ? c : c?.contentUrl ?? c?.url)), length: readLength(json.duration),
    });
    return found;
  }
  for (const part of Object.values(json)) described(part, found, depth + 1);
  return found;
}

/**
 * @param {string} html
 * @param {string} pageUrl - where the page was found, for its relative addresses
 * @returns {{ title: string|null, covers: string[], author: string|null, durationSec: number|null,
 *   icons: string[], siteName: string|null, declared: string[], recordings: Array<{ title: string|null, covers: string[], urls: string[] }>, hasPlayer: boolean }}
 *   declared: the one recording the page names as its own; recordings: each player in the page, or
 *   each it describes; hasPlayer: it seems to play something this could not read
 */
export function readPage(html, pageUrl) {
  let base = pageUrl;
  const absolute = (value) => {
    try {
      const url = new URL(String(value).replace(/&amp;/gi, '&').trim(), base);
      return /^https?:$/.test(url.protocol) && url.href.length <= 4096 ? url.href : null;
    } catch { return null; }
  };
  const absolutes = (values) => [...new Set(values.map(absolute).filter(Boolean))];
  const meta = new Map();
  const icons = [];
  const players = [];
  const schema = [];
  let title = null;
  let heading = null;
  let open = null;
  let hasPlayer = /\.m3u8\b/i.test(html);

  for (const { name, attributes: a, text } of tags(html)) {
    if (name === 'meta') {
      const key = (a.property ?? a.name ?? '').toLowerCase();
      const values = meta.get(key) ?? [];
      if (key && a.content && values.length < MANY) meta.set(key, [...values, a.content]);
    } else if (name === 'base' && a.href) base = absolute(a.href) ?? base;
    else if (name === 'title') title ??= text;
    else if (name === 'h1') heading ??= text?.replace(/<[^>]{0,200}>/g, ' ');
    else if (name === 'link' && /\bicon\b/i.test(a.rel ?? '') && a.href) {
      // The largest first. The icon for a phone's home screen is large, and seldom says so.
      const size = /\bany\b/i.test(a.sizes ?? '') ? 512 : Number(/(\d+)x/i.exec(a.sizes ?? '')?.[1]) || (/apple-touch/i.test(a.rel) ? 180 : 0);
      icons.push({ href: a.href, size });
    }
    else if (name === 'script' && /ld\+json/i.test(a.type ?? '')) {
      try { described(JSON.parse(text), schema); } catch { /* a broken block: the rest of the page still counts */ }
    } else if (name === 'video' || name === 'audio') {
      const on = (key) => Object.hasOwn(a, key);
      // A muted loop is a moving background, not something to watch.
      open = on('muted') && (on('loop') || on('autoplay')) && !on('controls') ? { urls: [] }
        : { title: a.title ?? a['aria-label'] ?? null, covers: [a.poster], urls: [a.src], length: null };
      if (open.covers && players.length < MANY) players.push(open);
    } else if (name === '/video' || name === '/audio') open = null;
    else if (name === 'source' && open && open.urls.length < MANY) open.urls.push(a.src);
    else if (name === 'iframe' && /player|embed|video/i.test(a.src ?? '')) hasPlayer = true;
  }

  const said = (...keys) => keys.flatMap((key) => meta.get(key) ?? []);
  const playable = (values) => absolutes(values.filter(Boolean)).filter((url) => ['video', 'hls_video', 'audio'].includes(mediaFormat(url)));
  // An embed's address is a web page: it says there is a player, not where the recording is.
  const ownType = said('og:video:type', 'og:audio:type').some((type) => /^(video|audio)\/|mpegurl/i.test(type));
  const own = said('og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player:stream', 'og:audio:secure_url', 'og:audio:url', 'og:audio');
  const declared = ownType ? absolutes(own) : playable(own);
  if (own.length || said('twitter:player').length) hasPlayer = true;

  // The same file written twice is one recording.
  const recordings = [];
  for (const one of [...schema, ...players]) {
    const urls = one.urls.some(Boolean) ? playable(one.urls).concat(absolutes(one.urls.filter(Boolean))).filter((u, i, all) => all.indexOf(u) === i) : [];
    if (!urls.length) { if (one.covers) hasPlayer = true; continue; }
    const same = recordings.find((r) => r.urls.some((u) => urls.includes(u)));
    const covers = absolutes((one.covers ?? []).filter(Boolean));
    if (same) { same.covers.push(...covers); same.title ??= decodeText(one.title); } else recordings.push({ title: decodeText(one.title), covers, urls, author: one.author ?? null, length: one.length ?? null });
  }
  const only = recordings.length === 1 ? recordings[0] : null;
  const first = (values) => values.map(decodeText).find(Boolean) ?? null;
  return {
    title: first([...said('og:title', 'twitter:title'), only?.title, schema.length === 1 ? schema[0].title : null, title, heading]),
    covers: absolutes([...said('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'),
      ...(only?.covers ?? []), ...(schema.length === 1 ? schema[0].covers : [])].filter(Boolean)),
    icons: absolutes(icons.sort((a, b) => b.size - a.size).map(({ href }) => href)),
    siteName: first(said('og:site_name')),
    author: first([only?.author, schema.length === 1 ? schema[0].author : null, ...said('author', 'og:article:author', 'article:author').filter((v) => !/^https?:/i.test(v)), ...said('og:site_name')]),
    durationSec: only?.length ?? (schema.length === 1 ? schema[0].length : null) ?? readLength(said('og:video:duration', 'video:duration')[0]),
    declared, recordings: recordings.map(({ title: name, covers, urls }) => ({ title: name, covers, urls })), hasPlayer,
  };
}
