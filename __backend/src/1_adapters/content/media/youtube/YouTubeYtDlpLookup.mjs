// __backend/src/1_adapters/content/media/youtube/YouTubeYtDlpLookup.mjs
import { isBlockedStreamHost, safeStreamFetch } from '#system/http/safeStreamFetch.mjs';
import { hasIndexRanges, mp4IndexRanges, youtubeLadder, ytDlpStreams } from './youtubeFormats.mjs';

const CACHE_TTL_MS = 30 * 60 * 1000; // the same 30 minutes as the Piped lookup
const CACHE_MAX = 100;
const RANGES_MAX = 400;
/** The head read for a stream's byte ranges: ftyp + moov (~1 KB on YouTube) and the sidx header. */
const HEAD_BYTES = 16 * 1024;
const HEAD_TIMEOUT_MS = 5000;

/**
 * One yt-dlp run per video, kept: the playable answer that resolves a `youtube:<id>` on the
 * yt-dlp path and its full format list (the quality ladder) come from the same
 * `yt-dlp -J`, cached 30 minutes like the Piped lookup. Concurrent asks for one video share
 * the run. yt-dlp reports no byte ranges, so a stream a rung plays has them read from its
 * head (`indexRanges`, one small range request per stream, cached by URL).
 */
export class YouTubeYtDlpLookup {
  #probe; #fetch; #logger;
  #cache = new Map();
  #inflight = new Map();
  #ranges = new Map();

  /**
   * @param {object} deps
   * @param {(url: string) => Promise<{ url, protocol, title, duration, thumbnail, formats, isLive }>} deps.probe -
   *   `YtDlpAdapter.probe(url, { includeFormats: true })`
   * @param {Function} [deps.fetchFn] - fetch, for the stream heads
   */
  constructor({ probe, fetchFn = globalThis.fetch, logger = console } = {}) {
    if (typeof probe !== 'function') throw new Error('YouTubeYtDlpLookup requires probe');
    this.#probe = probe;
    this.#fetch = fetchFn;
    this.#logger = logger;
  }

  /** The probe answer for a video (cached), or null when yt-dlp cannot answer. */
  async lookup(videoId) {
    if (!videoId) return null;
    const cached = this.peek(videoId);
    if (cached) return cached;
    if (this.#inflight.has(videoId)) return this.#inflight.get(videoId);
    const run = (async () => {
      try {
        const info = await this.#probe(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
        // No single playable url still keeps a run whose formats can play as DASH.
        if (!info?.url && !(Array.isArray(info?.formats) && info.formats.length)) return null;
        this.#cache.set(videoId, { info, at: Date.now() });
        while (this.#cache.size > CACHE_MAX) this.#cache.delete(this.#cache.keys().next().value);
        return info;
      } catch (error) {
        this.#logger.warn?.('youtube.ytdlp.probe-failed', { videoId, error: error?.message });
        return null;
      } finally {
        this.#inflight.delete(videoId);
      }
    })();
    this.#inflight.set(videoId, run);
    return run;
  }

  /** The cached probe answer, or null: never a yt-dlp run. */
  peek(videoId) {
    const entry = this.#cache.get(videoId);
    if (!entry) return null;
    if (Date.now() - entry.at > CACHE_TTL_MS) {
      this.#cache.delete(videoId);
      return null;
    }
    return entry.info;
  }

  /** The video's quality ladder from its (cached) yt-dlp run, or null. Live streams have none. */
  async getLadder(videoId) {
    const info = await this.lookup(videoId);
    return info && info.isLive !== true ? youtubeLadder(ytDlpStreams(info)) : null;
  }

  /** The ladder from the cache alone, or null. */
  peekLadder(videoId) {
    const info = this.peek(videoId);
    return info && info.isLive !== true ? youtubeLadder(ytDlpStreams(info)) : null;
  }

  /**
   * The stream with its init and index byte ranges, read from its head when it has none;
   * null when they cannot be read (the stream cannot be addressed in a manifest).
   */
  async indexRanges(stream) {
    if (!stream?.url) return null;
    if (hasIndexRanges(stream)) return stream;
    const known = this.#ranges.get(stream.url);
    if (known) return { ...stream, ...known };
    let host = null;
    try { const parsed = new URL(stream.url); host = parsed.protocol === 'https:' ? parsed.hostname : null; } catch { host = null; }
    if (!host || isBlockedStreamHost(host)) return null;
    let ranges = null;
    try {
      const response = await safeStreamFetch(stream.url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Range: `bytes=0-${HEAD_BYTES - 1}` },
        signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
        fetchFn: this.#fetch,
      });
      if (response.ok || response.status === 206) ranges = mp4IndexRanges(new Uint8Array(await response.arrayBuffer()));
      else this.#logger.warn?.('youtube.ytdlp.head-refused', { itag: stream.itag ?? null, status: response.status });
    } catch (error) {
      this.#logger.warn?.('youtube.ytdlp.head-failed', { itag: stream.itag ?? null, error: error?.message, code: error?.code ?? null });
      return null;
    }
    if (!ranges) {
      this.#logger.warn?.('youtube.ytdlp.no-index', { itag: stream.itag ?? null });
      return null;
    }
    this.#ranges.set(stream.url, ranges);
    while (this.#ranges.size > RANGES_MAX) this.#ranges.delete(this.#ranges.keys().next().value);
    return { ...stream, ...ranges };
  }
}

export default YouTubeYtDlpLookup;
