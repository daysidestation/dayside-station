/**
 * PlexProxyAdapter - Proxy adapter for Plex Media Server
 *
 * Implements IProxyAdapter for forwarding requests to Plex
 * with token-based authentication.
 *
 * Includes test infrastructure for simulating network stalls.
 *
 * @module adapters/proxy
 */

/**
 * @implements {import('../../0_system/proxy/IProxyAdapter.mjs').IProxyAdapter}
 */
export class PlexProxyAdapter {
  #host;
  #token;
  #logger;
  #fetch;
  #isReleasedSession;
  /** Rating key -> its type and ancestor thumb path, for a missing image's fallback (or null). */
  #ancestorThumbs = new Map();

  // ═══════════════════════════════════════════════════════════════
  // Test Infrastructure: Shutoff Valve (per-instance state)
  // When enabled, proxy requests will be delayed or blocked.
  // ═══════════════════════════════════════════════════════════════
  #shutoff;

  /**
   * @param {Object} config
   * @param {string} config.host - Plex server URL (e.g., 'http://localhost:32400')
   * @param {string} config.token - Plex authentication token
   * @param {Object} [config.shutoff] - Initial shutoff valve state (test injection)
   * @param {Object} [options]
   * @param {Object} [options.logger] - Logger instance
   * @param {Function} [options.fetch] - fetch, for the ancestor-thumb lookup (test injection)
   * @param {(key: string) => boolean} [options.isReleasedSession] - whether a stream session
   *   was released (spec S4); composition passes the released-sessions store's isReleased
   */
  constructor(config, options = {}) {
    this.#host = config.host;
    this.#token = config.token;
    this.#logger = options.logger || console;
    this.#fetch = options.fetch || ((...args) => globalThis.fetch(...args));
    this.#isReleasedSession = typeof options.isReleasedSession === 'function' ? options.isReleasedSession : () => false;
    this.#shutoff = {
      enabled: false,
      mode: 'block',  // 'block' | 'delay'
      delayMs: 30000, // Delay duration for 'delay' mode
      blockedRequests: 0,
      delayedRequests: 0,
      ...(config.shutoff || {})
    };
  }

  /**
   * Enable the Plex proxy shutoff valve (for testing network stalls)
   * @param {Object} options
   * @param {'block'|'delay'} [options.mode='block'] - Block requests entirely or delay them
   * @param {number} [options.delayMs=30000] - Delay duration in ms (for delay mode)
   */
  enableShutoff(options = {}) {
    this.#shutoff.enabled = true;
    this.#shutoff.mode = options.mode || 'block';
    this.#shutoff.delayMs = options.delayMs || 30000;
    this.#shutoff.blockedRequests = 0;
    this.#shutoff.delayedRequests = 0;
  }

  /**
   * Disable the Plex proxy shutoff valve
   */
  disableShutoff() {
    this.#shutoff.enabled = false;
  }

  /**
   * Get shutoff valve status
   * @returns {{ enabled: boolean, mode: string, delayMs: number, blockedRequests: number, delayedRequests: number }}
   */
  getShutoffStatus() {
    return { ...this.#shutoff };
  }

  /**
   * Check if request should be blocked/delayed
   * @returns {Promise<void>} - Resolves immediately if not blocked, delays or rejects if shutoff enabled
   */
  async checkShutoffValve() {
    if (!this.#shutoff.enabled) return;

    if (this.#shutoff.mode === 'block') {
      this.#shutoff.blockedRequests++;
      throw new Error('PLEX_SHUTOFF: Request blocked by test shutoff valve');
    }

    if (this.#shutoff.mode === 'delay') {
      this.#shutoff.delayedRequests++;
      await new Promise(resolve => setTimeout(resolve, this.#shutoff.delayMs));
    }
  }

  /**
   * Get service identifier
   * @returns {string}
   */
  getServiceName() {
    return 'plex';
  }

  /**
   * Get Plex server base URL
   * @returns {string}
   */
  getBaseUrl() {
    return this.#host;
  }

  /**
   * Check if adapter is configured
   * @returns {boolean}
   */
  isConfigured() {
    return Boolean(this.#host && this.#token);
  }

  /**
   * Get authentication query parameters
   * Plex uses X-Plex-Token as a query parameter
   * @returns {Object}
   */
  getAuthParams() {
    return {
      'X-Plex-Token': this.#token
    };
  }

  /**
   * No auth headers needed for Plex (uses query params)
   * @returns {null}
   */
  getAuthHeaders() {
    return null;
  }

  /**
   * Plex-specific retry configuration
   * More aggressive than default for media server
   * @returns {{ maxRetries: number, delayMs: number }}
   */
  getRetryConfig() {
    return {
      maxRetries: 20,
      delayMs: 500
    };
  }

  /**
   * Retry only on transient errors
   * Don't retry permanent failures like 403 (auth) or 404 (not found)
   * @param {number} statusCode
   * @param {number} attempt
   * @returns {boolean}
   */
  shouldRetry(statusCode, attempt, path = '') {
    // Retry on rate limiting
    if (statusCode === 429) return true;

    // A media file Plex cannot open answers 404 — but on 2026-09-28 that was
    // the NAS transiently zeroing modes, not a missing file, and the refusals
    // came and went. A short retry (3 × the 500ms delay) rides out the briefest
    // ones before the player ever sees an error.
    if (statusCode === 404 && isRefusableMediaPath(path)) return attempt < MEDIA_PART_404_RETRIES;
    
    // Retry on server errors (5xx) - these are typically transient
    if (statusCode >= 500 && statusCode < 600) return true;
    
    // Don't retry client errors (4xx) - these are permanent
    // 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, etc.
    return false;
  }

  /**
   * Inject caching headers for thumbnail responses.
   * Plex thumb URLs include a timestamp that changes when the image updates,
   * so they are safe to cache aggressively.
   * @param {string} path - Request path
   * @param {number} statusCode - Upstream status code
   * @returns {Object|null} Headers to merge into the response
   */
  getResponseHeaders(path, statusCode) {
    if (statusCode >= 200 && statusCode < 300 && /\/thumb\//.test(path)) {
      return { 'cache-control': 'public, max-age=31536000, immutable' };
    }
    return null;
  }

  /**
   * Where a missing thumb's image actually lives.
   *
   * Plex gives a playlist two art fields — `thumb` (a custom uploaded poster)
   * and `composite` (the auto-generated 2x2 mosaic) — stamped with the same
   * key. Content URLs prefer `thumb` so custom art is reachable at all, but a
   * few playlists advertise a thumb whose image file is gone upstream, and
   * Plex loses an episode's thumb now and then. One metadata read (remembered)
   * says which: see #thumbFallback.
   *
   * Only digits are carried across, so nothing from the request shapes the
   * fallback path beyond a rating key and a version key.
   *
   * @param {string} path - Upstream path that was requested
   * @param {number} statusCode - Upstream status code
   * @returns {string|null} Path to try instead, or null for none
   */
  getFallbackPath(path, statusCode) {
    if (statusCode !== 404) return null;
    const pathname = String(path || '').split('?')[0];
    const match = /\/library\/metadata\/(\d+)\/thumb\/(\d+)$/.exec(pathname);
    if (match) return this.#thumbFallback(match[1], match[2]);
    // A resized request (?w=&h=, rewritten by the router into Plex's photo
    // transcoder): fall back inside the wrapper and keep the resize.
    if (/\/photo\/:\/transcode$/.test(pathname)) {
      const query = new URLSearchParams(String(path).split('?')[1] || '');
      const inner = /^\/library\/metadata\/(\d+)\/thumb\/(\d+)$/.exec(query.get('url') || '');
      if (!inner) return null;
      return this.#thumbFallback(inner[1], inner[2]).then((to) => {
        if (!to) return null;
        query.set('url', to);
        return `${pathname}?${query.toString().replace(/\+/g, '%20')}`;
      });
    }
    return null;
  }

  /**
   * Where a missing thumb's image actually is, decided by the item's type
   * (2026-12-11). A playlist's lives in its auto composite. Anything else (an
   * episode whose thumb Plex lost: every Silly Symphony episode, 452896-452970)
   * shows its parent's or grandparent's. This used to try the composite first
   * for everything, and Plex answers /playlists/<an episode>/composite with
   * SOME OTHER playlist's mosaic, so episode rows showed strangers' posters.
   * A collection of four or more has a composite too; a smaller one shows the
   * first cover it holds, because Plex repeats its covers to fill four places.
   * @param {string} ratingKey - digits only
   * @param {string} version - digits only
   * @returns {Promise<string|null>}
   */
  async #thumbFallback(ratingKey, version) {
    const item = await this.#itemArt(ratingKey);
    if (!item) return null;
    if (item.type === 'playlist') return `/playlists/${ratingKey}/composite/${version}`;
    if (item.type === 'collection' && item.childCount >= COMPOSITE_COVERS) return `/library/collections/${ratingKey}/composite/${version}`;
    return item.ancestorThumb ?? item.childThumb;
  }

  /**
   * A rating key's type and the first of its parent's or grandparent's thumb
   * paths, from one metadata read, remembered per key. Only a path of the
   * form /library/metadata/<digits>/thumb/<digits> is ever returned.
   * A small collection's first cover comes from a second read, of its items.
   * @param {string} ratingKey - digits only
   * @returns {Promise<{type: string|null, ancestorThumb: string|null, childCount: number, childThumb: string|null}|null>}
   */
  async #itemArt(ratingKey) {
    if (this.#ancestorThumbs.has(ratingKey)) return this.#ancestorThumbs.get(ratingKey);
    let found = null;
    try {
      const item = (await this.#metadata(`/library/metadata/${ratingKey}`))?.[0];
      if (item) {
        const childCount = item.type === 'collection' ? Number(item.childCount) || 0 : 0;
        const small = childCount > 0 && childCount < COMPOSITE_COVERS;
        const children = small ? await this.#metadata(`/library/collections/${ratingKey}/children`) : [];
        if (!children) throw new Error('the items of the collection were refused');
        found = {
          type: typeof item.type === 'string' ? item.type : null,
          ancestorThumb: [item.parentThumb, item.grandparentThumb].find(isThumbPath) ?? null,
          childCount,
          childThumb: children.map((child) => child.thumb).find(isThumbPath) ?? null,
        };
      }
    } catch (error) {
      this.#logger.warn?.('plex.proxy.ancestor-thumb-failed', { ratingKey, error: error?.message });
      return null; // not remembered: a later request may succeed
    }
    if (this.#ancestorThumbs.size >= ANCESTOR_THUMB_CACHE_MAX) this.#ancestorThumbs.clear();
    this.#ancestorThumbs.set(ratingKey, found);
    return found;
  }

  /** The entries Plex answers a metadata read with; null when it refuses. */
  async #metadata(path) {
    const url = new URL(path, this.#host);
    url.searchParams.set('X-Plex-Token', this.#token);
    const res = await this.#fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    return res.ok ? (await res.json())?.MediaContainer?.Metadata ?? [{}] : null;
  }

  /**
   * A media file that still 404s after the retries answers 503 instead.
   *
   * Plex says 404 both for "no such part" and for "the part exists but I could
   * not open it" (`Permission denied (13)` in its log). The second is what the
   * NAS produces when it zeroes a file's mode, and it is temporary. 503 tells
   * the Player to ask /api/v1/media-source/check and wait rather than treat the
   * file as gone; that check is also what tells a genuinely missing file apart.
   * Every other 404 passes through untouched.
   *
   * @param {string} path - Upstream path that was requested
   * @param {number} statusCode - Upstream status code
   * @returns {{status: number, headers?: Object, body: Object}|null}
   */
  getErrorReplacement(path, statusCode) {
    if (statusCode !== 404 || !isRefusableMediaPath(path)) return null;
    return {
      status: 503,
      headers: { 'retry-after': '5', 'cache-control': 'no-store' },
      body: { error: 'Media file temporarily unreadable', reason: 'source-unreadable' },
    };
  }

  /**
   * A fetch for a released stream session (spec S4) answers 410 at once, with no
   * upstream request and no retries: the player left that stream, so Plex would only
   * 404 it (the transcode was stopped) and the retries would turn that into a 503 the
   * player waits out. Any other 404 keeps the retry-then-503 path (2026-09-28).
   * @param {string} path
   * @returns {{status: number, headers: Object, body: Object}|null}
   */
  answerWithoutUpstream(path) {
    const pathname = String(path || '').split('?')[0];
    const key = TRANSCODE_SESSION_PATH.exec(pathname)?.[1];
    if (!key) return null;
    let id;
    try { id = decodeURIComponent(key); } catch { id = key; }
    if (!this.#isReleasedSession(id)) return null;
    return {
      status: 410,
      headers: { 'cache-control': 'no-store' },
      body: { error: 'Stream session released', reason: 'stream-session-released' },
    };
  }

  /** Direct-play part files get delivery-rate telemetry (ProxyService#meterStream). */
  isMeteredStreamPath(path) {
    return isMediaPartFile(path);
  }

  /**
   * What delivery telemetry a path gets (ProxyService#meterStream):
   * `{ kind: 'stream' }` for a direct-play part, `{ kind: 'segment', ... }` for
   * a numbered transcode media segment, null for anything else. Init headers,
   * playlists and decisions are not media and are not counted.
   *
   * `mediaSeconds` is the segment length the HLS start URL REQUESTS
   * (`secondsPerSegment=3`, PlexAdapter._buildTranscodeUrl), hence
   * `mediaSecondsSource: 'requested'`; the playlist is not read. HLS segments
   * live under the `base` variant. DASH (numbered stream folders) requests no
   * length, so it carries none and its rows report no rate.
   * @param {string} path
   * @returns {{kind: 'stream'} | {kind: 'segment', sessionKey: string, track: string,
   *   index: number, mediaSeconds: number|null, mediaSecondsSource: string|null} | null}
   */
  classifyMeteredPath(path) {
    if (isMediaPartFile(path)) return { kind: 'stream' };
    const pathname = String(path || '').split('?')[0];
    const match = TRANSCODE_MEDIA_SEGMENT.exec(pathname);
    if (!match) return null;
    const [, sessionKey, track, index, ext] = match;
    const hls = track === 'base' && ext === 'ts';
    return {
      kind: 'segment',
      sessionKey,
      track,
      index: Number(index),
      mediaSeconds: hls ? HLS_REQUESTED_SECONDS_PER_SEGMENT : null,
      mediaSecondsSource: hls ? 'requested' : null,
    };
  }

  getTimeout() {
    return 60000; // 60 seconds
  }
}

const MEDIA_PART_404_RETRIES = 3;

/** The covers in a composite: with fewer items Plex repeats them. */
const COMPOSITE_COVERS = 4;

const isThumbPath = (path) => typeof path === 'string' && /^\/library\/metadata\/\d+\/thumb\/\d+$/.test(path);

/** Remembered ancestor-thumb lookups before the memory is cleared. */
const ANCESTOR_THUMB_CACHE_MAX = 500;

/** Must match `secondsPerSegment` in PlexAdapter._buildTranscodeUrl (HLS). */
const HLS_REQUESTED_SECONDS_PER_SEGMENT = 3;

/**
 * `session/<id>/<variant>/<n>.ts|.m4s` — a numbered media segment (not `header`, not `init.m4s`).
 * `<id>` is the transcode's `session=` name (verified 2026-12-10 from Plex's log, see
 * PlexAdapter's transcodeSessionParam): the stream session DS named when it named one,
 * else Plex's own GUID. `universal/stop?session=` takes the same id. Never the
 * X-Plex-Session-Identifier.
 */
const TRANSCODE_MEDIA_SEGMENT = /\/video\/:\/transcode\/universal\/session\/([^/]+)\/([^/]+)\/(\d+)\.(ts|m4s)$/;

/** Any file of a transcode session (segment, header, playlist), video or music: `<id>` is the session. */
const TRANSCODE_SESSION_PATH = /\/(?:video|music)\/:\/transcode\/universal\/session\/([^/]+)\//;

/** `/library/parts/{id}/{ts}/file.{ext}` — a direct-play media file, with or without the proxy prefix. */
function isMediaPartFile(path) {
  const pathname = String(path || '').split('?')[0];
  return /\/library\/parts\/\d+\/\d+\/file\.[A-Za-z0-9]+$/.test(pathname);
}

/**
 * A transcode SEGMENT of a started session. An HLS/DASH refusal is invisible at
 * the manifest (it answers 200): the transcoder fails opening its input and the
 * segments 404 afterwards (2026-10-07). Only segment FILES
 * (`session/<id>/<variant>/<n>.ts|.m4s|header`) — never playlists
 * (`index.m3u8`, `start.m3u8`) or `decision`, whose 404 means something else.
 */
function isTranscodeSegment(path) {
  const pathname = String(path || '').split('?')[0];
  return /\/video\/:\/transcode\/universal\/session\/[^/]+\/[^/]+\/(?:[^/]+\.(?:ts|m4s)|header)$/.test(pathname);
}

/** A direct-play part or a transcode segment: what a refused source looks like at the proxy. */
function isRefusableMediaPath(path) {
  return isMediaPartFile(path) || isTranscodeSegment(path);
}

export default PlexProxyAdapter;
