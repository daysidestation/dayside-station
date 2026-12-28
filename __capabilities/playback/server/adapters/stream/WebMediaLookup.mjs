/**
 * WebMediaLookup — what a web address plays, and what it is called.
 *
 * Something to play comes first. In order: the address itself when it is a media file or a stream;
 * the recording the page names as its own; the one player in the page; yt-dlp, for a site it knows
 * and then for any page that seems to have a player. Each choice is asked whether it answers before
 * it is used, so a dead one gives way to the next. When a page has several recordings and nothing
 * tells them apart, the answer is all of them: a person picks, this never does.
 *
 * The title, cover, author and length are looked up on the side. None of them can fail or delay the rest.
 *
 * Reference: __docs/reference/content/stream-sources.md
 */
import { mediaFormat, readPage } from './webPage.mjs';

const PAGE_TIMEOUT_MS = 7000;
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const ANSWER_TIMEOUT_MS = 5000;
const COVER_TIMEOUT_MS = 2500;
const ICON_MAX_BYTES = 100 * 1024;
const PROBE_TIMEOUT_MS = 12_000;
/** A page that was read and shows no sign of a player waits this long, from the start, for yt-dlp to know its site. */
const PLAIN_PAGE_MS = 6000;
/** A media address is asked again after this long, since many expire. */
const RECHECK_MS = 60_000;
const KEEP_MS = 30 * 60_000;
const KEEP_NOTHING_MS = 60_000;
const KEEP_MAX = 100;
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', Accept: '*/*' };

/** Longest title a screen has room for. */
const TITLE_MAX = 90;
/**
 * A site's own title, or, where the site gives a post's counts and whole caption (`33K views · 1K reactions | caption |
 * author`), the caption's first sentence.
 */
export function shortTitle(title, author) {
  if (typeof title !== 'string') return null;
  const parts = title.split(' | ').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1 && /^[\d.,]+[KMB]? (?:views?|reactions?)\b/i.test(parts[0])) parts.shift();
  if (parts.length > 1 && author && parts.at(-1) === author) parts.pop();
  const text = parts.join(' | ');
  if (text.length <= TITLE_MAX) return text || null;
  const sentence = /^.{12,}?[.!?](?=\s)/s.exec(text)?.[0] ?? text;
  if (sentence.length <= TITLE_MAX) return sentence;
  return `${sentence.slice(0, TITLE_MAX).replace(/\s+\S*$/, '')}…`;
}

const site = (url) => { try { return new URL(url).hostname; } catch { return null; } };
const drop = (response) => { response?.body?.cancel?.().catch(() => {}); };

function fileTitle(url) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_+]+/g, ' ').trim();
    return name.slice(0, 200) || null;
  } catch { return null; }
}

/** The answer, or null after `ms`. */
function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((done) => { timer = setTimeout(done, Math.max(0, ms), null); })]).finally(() => clearTimeout(timer));
}

async function readBytes(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  // A page longer than the cap is read as far as the cap: its head and its players come early.
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    total += value.length;
  }
  if (total >= maxBytes) await reader.cancel().catch(() => {});
  return Buffer.concat(chunks);
}

const readText = async (response, maxBytes) => (await readBytes(response, maxBytes)).toString('utf8');

export class WebMediaLookup {
  #open; #probe; #frame; #logger; #clock;
  /** address -> { at, checkedAt, value: Promise } */
  #found = new Map();
  /** address -> { at, urls: Set }: media that answered and would not play on a screen. */
  #refused = new Map();
  /** web origin -> { at, value: Promise } */
  #sites = new Map();

  /**
   * @param {object} deps
   * @param {(url: string, options: { headers: object, signal: AbortSignal }) => Promise<{ response: Response, url: string }>} deps.open
   *   asks a public address; throws for a private one
   * @param {(url: string, options: { anySite: boolean, signal: AbortSignal }) => Promise<object>} deps.probe - yt-dlp
   * @param {(url: string) => Promise<string|null>} [deps.frame] - a still from a video, as a data address
   */
  constructor({ open, probe, frame = async () => null, logger = console, clock = Date.now }) {
    this.#open = open;
    this.#probe = probe;
    this.#frame = frame;
    this.#logger = logger;
    this.#clock = clock;
  }

  /**
   * @param {string} url
   * @returns {Promise<{ kind: 'media', format: string, mediaUrl: string, live: boolean, title: string|null, guess: string, author: string|null, durationSec: number|null }
   *   | { kind: 'several', title: string|null, choices: Array<{ url: string, title: string, cover: string|null }> } | null>}
   */
  async find(url) {
    const known = this.#found.get(url);
    if (known) {
      const value = await known.value.catch(() => undefined);
      const age = this.#clock() - known.at;
      if (value === null && age < KEEP_NOTHING_MS) return null;
      if (value && age < KEEP_MS) {
        if (value.kind === 'several' || this.#clock() - known.checkedAt < RECHECK_MS) return value;
        if (await this.#answers(value.mediaUrl)) { known.checkedAt = this.#clock(); return value; }
        this.#logger.info?.('web-media.expired', { site: site(url), via: value.via });
      }
      // Another caller may have started again while this one asked.
      if (this.#found.get(url) !== known) return this.find(url);
      this.#found.delete(url);
    }
    const now = this.#clock();
    const entry = { at: now, checkedAt: now, value: this.#look(url) };
    this.#found.set(url, entry);
    while (this.#found.size > KEEP_MAX) this.#found.delete(this.#found.keys().next().value);
    try { return await entry.value; } catch (error) {
      if (this.#found.get(url) === entry) this.#found.delete(url);
      this.#logger.warn?.('web-media.lookup-failed', { site: site(url), error: String(error.message).slice(0, 120) });
      return null;
    }
  }

  /** What `find` gave for this address would not play: the next `find` gives the next choice, or null. */
  async refuse(url) {
    const found = await this.find(url);
    if (found?.kind !== 'media') return;
    const urls = this.#refusedFor(url);
    urls.add(found.mediaUrl);
    this.#refused.delete(url);
    this.#refused.set(url, { at: this.#clock(), urls });
    while (this.#refused.size > KEEP_MAX) this.#refused.delete(this.#refused.keys().next().value);
    this.#found.delete(url);
    this.#logger.warn?.('web-media.would-not-play', { site: site(url), via: found.via });
  }

  /** Every choice is open again: a later play may be on a screen that can play them. */
  forgive(url) {
    if (this.#refused.delete(url)) this.#found.delete(url);
  }

  #refusedFor(url) {
    const known = this.#refused.get(url);
    return known && this.#clock() - known.at < KEEP_MS ? known.urls : new Set();
  }

  /**
   * The cover that loads, waiting no longer than `waitMs`: `{ cover, settled }`. Not settled: a later ask may have one.
   */
  async cover(url, { waitMs = 800 } = {}) {
    const found = await this.find(url);
    if (found?.kind !== 'media') return { cover: null, settled: true };
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, waitMs, { cover: null, settled: false }); });
    try { return await Promise.race([found.cover().then((cover) => ({ cover, settled: true })), late]); } finally { clearTimeout(timer); }
  }

  /**
   * The website a page belongs to, for the scene before a video from it: its name (else its host) and its icon as a
   * data address, or null. Never throws. The icon travels inside the answer, so a screen asks no other site for it.
   * @returns {Promise<{ name: string|null, icon: string|null }>}
   */
  site(url) {
    let origin;
    try { origin = new URL(url).origin; } catch { return Promise.resolve({ name: null, icon: null }); }
    const known = this.#sites.get(origin);
    if (known && this.#clock() - known.at < KEEP_MS) return known.value;
    const value = this.#readSite(url, origin);
    this.#sites.delete(origin);
    this.#sites.set(origin, { at: this.#clock(), value });
    while (this.#sites.size > KEEP_MAX) this.#sites.delete(this.#sites.keys().next().value);
    return value;
  }

  async #readSite(url, origin) {
    let page = null;
    let opened = null;
    try {
      opened = await this.#ask(url, { timeoutMs: PAGE_TIMEOUT_MS });
      if (opened.response.ok && /html/i.test(opened.response.headers.get('content-type') ?? '')) page = readPage(await readText(opened.response, PAGE_MAX_BYTES), opened.url);
      else drop(opened.response);
    } catch { drop(opened?.response); } finally { opened?.done(); }
    let icon = null;
    for (const address of new Set([...(page?.icons ?? []).slice(0, 3), `${origin}/favicon.ico`])) if ((icon = await this.#icon(address))) break;
    this.#logger.info?.('web-media.site', { site: site(url), named: Boolean(page?.siteName), icon: Boolean(icon) });
    return { name: page?.siteName?.slice(0, 60) || site(url).replace(/^www\./, ''), icon };
  }

  async #icon(address) {
    let opened = null;
    try {
      opened = await this.#ask(address, { timeoutMs: COVER_TIMEOUT_MS });
      const type = (opened.response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!opened.response.ok || !/^image\/[a-z0-9.+-]+$/.test(type)) { drop(opened.response); return null; }
      const bytes = await readBytes(opened.response, ICON_MAX_BYTES + 1);
      return bytes.length && bytes.length <= ICON_MAX_BYTES ? `data:${type};base64,${bytes.toString('base64')}` : null;
    } catch { return null; } finally { opened?.done(); }
  }

  async #ask(url, { timeoutMs, headers = {} }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return { ...await this.#open(url, { headers: { ...HEADERS, ...headers }, signal: ctrl.signal }), done: () => clearTimeout(timer) };
    } catch (error) {
      clearTimeout(timer);
      throw error;
    }
  }

  /** Whether an address gives media: its final address and format, or null. */
  async #answers(url) {
    try {
      const { response, url: at, done } = await this.#ask(url, { timeoutMs: ANSWER_TIMEOUT_MS, headers: { Range: 'bytes=0-1' } });
      done();
      drop(response);
      const format = response.ok ? mediaFormat(at, response.headers.get('content-type')) ?? mediaFormat(url, response.headers.get('content-type')) : null;
      return format && { url, at, format };
    } catch { return null; }
  }

  async #look(url) {
    const startedAt = this.#clock();
    const refused = this.#refusedFor(url);
    // A file says what it is by its name: yt-dlp has nothing to add, and takes seconds to start.
    const known = mediaFormat(url) ? Promise.resolve(null) : this.#ytdlp(url, false);
    let page = null;
    let opened = null;
    try {
      opened = await this.#ask(url, { timeoutMs: PAGE_TIMEOUT_MS });
      const type = opened.response.headers.get('content-type');
      const format = opened.response.ok ? mediaFormat(opened.url, type) : null;
      if (format) {
        drop(opened.response);
        if (refused.has(url)) return null;
        return this.#media(url, { via: 'file', format, mediaUrl: url, at: opened.url, covers: format === 'image' ? [url] : [] });
      }
      if (opened.response.ok && (!type || /html|xml/i.test(type))) page = readPage(await readText(opened.response, PAGE_MAX_BYTES), opened.url);
      else drop(opened.response);
    } catch (error) {
      drop(opened?.response);
      // A refused address is final. A site that will not answer a plain request may still answer yt-dlp.
      if (/^(Blocked|Invalid URL)/.test(error.message)) throw error;
      this.#logger.debug?.('web-media.page-failed', { site: site(url), error: String(error.message).slice(0, 80) });
    } finally { opened?.done(); }

    const several = !page?.declared.length && page?.recordings.length > 1;
    const choices = page ? [
      ...page.declared.map((mediaUrl) => ({ via: 'page', mediaUrl })),
      ...(page.recordings.length === 1 ? page.recordings[0].urls.map((mediaUrl) => ({ via: 'player', mediaUrl })) : []),
    ].filter((choice) => !refused.has(choice.mediaUrl)) : [];
    const details = { title: page?.title, author: page?.author, durationSec: page?.durationSec, covers: page?.covers ?? [], icons: page?.icons ?? [] };
    for (const choice of choices) {
      const answer = await this.#answers(choice.mediaUrl);
      if (answer && answer.format !== 'image') return this.#media(url, { ...details, ...choice, ...answer, mediaUrl: choice.mediaUrl });
      this.#logger.info?.('web-media.choice-failed', { site: site(url), via: choice.via });
    }
    const plain = page && !page.hasPlayer && !several;
    const found = await (plain ? within(known, startedAt + PLAIN_PAGE_MS - this.#clock()) : known) ?? (page?.hasPlayer && !several ? await this.#ytdlp(url, true) : null);
    if (found && !refused.has(found.mediaUrl)) return this.#media(url, { ...found, title: found.title ?? details.title, author: found.author ?? details.author,
      durationSec: found.durationSec ?? details.durationSec, covers: [...details.covers, ...found.covers], icons: details.icons });
    if (several) {
      this.#logger.info?.('web-media.several', { site: site(url), count: page.recordings.length });
      return { kind: 'several', title: page.title, choices: page.recordings.slice(0, 12).map((one, i) => ({
        url: one.urls[0], title: one.title ?? fileTitle(one.urls[0]) ?? `Video ${i + 1}`, cover: one.covers.find((c) => c.startsWith('https:')) ?? null,
      })) };
    }
    this.#logger.debug?.('web-media.nothing', { site: site(url), ms: this.#clock() - startedAt });
    return null;
  }

  /** @param {boolean} anySite - false: only a site yt-dlp has an entry for, which it knows without asking the network */
  async #ytdlp(url, anySite) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    try {
      const info = await this.#probe(url, { anySite, signal: ctrl.signal });
      if (!info?.url) return null;
      const hls = /m3u8/i.test(info.protocol ?? '') || mediaFormat(info.url) === 'hls_video';
      return { via: anySite ? 'yt-dlp-any' : 'yt-dlp', mediaUrl: info.url, format: hls ? 'hls_video' : info.audioOnly ? 'audio' : 'video', live: info.isLive === true,
        title: shortTitle(info.title, info.author), author: info.author, durationSec: info.duration, covers: info.thumbnail ? [info.thumbnail] : [] };
    } catch { return null; } finally { clearTimeout(timer); }
  }

  #media(url, { via, format, mediaUrl, at = mediaUrl, live = false, title, author, durationSec, covers = [], icons = [] }) {
    this.#logger.info?.('web-media.found', { site: site(url), via, format });
    let picked = null;
    return {
      kind: 'media', via, format, mediaUrl, live,
      title: title || null, guess: fileTitle(mediaUrl) || site(url), author: author ?? null, durationSec: durationSec ?? null,
      cover: () => (picked ??= this.#pickCover(url, { covers, icons, format, at })),
    };
  }

  /** The first cover that loads; then a frame of the video; then the site's icon. */
  async #pickCover(url, { covers, icons, format, at }) {
    const loads = async (address) => {
      const secure = address.replace(/^http:/, 'https:');
      try {
        const { response, done } = await this.#ask(secure, { timeoutMs: COVER_TIMEOUT_MS });
        done();
        drop(response);
        if (response.ok && /^image\//i.test(response.headers.get('content-type') ?? '')) return secure;
      } catch { /* the next choice */ }
      this.#logger.debug?.('web-media.cover-failed', { site: site(url) });
      return null;
    };
    for (const address of covers.slice(0, 4)) { const good = await loads(address); if (good) return good; }
    if (format === 'video' || format === 'hls_video') {
      const still = await this.#frame(at).catch(() => null);
      if (still) return still;
    }
    for (const address of icons.slice(0, 2)) { const good = await loads(address); if (good) return good; }
    return null;
  }
}

export default WebMediaLookup;
