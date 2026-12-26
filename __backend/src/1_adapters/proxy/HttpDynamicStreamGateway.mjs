import { IDynamicStreamGateway } from "../../../../__capabilities/content-catalog/server/application/proxy/ports/IDynamicStreamGateway.mjs";
import { assertSafeStreamUrl, safeStreamFetch } from "#system/http/safeStreamFetch.mjs";

const HLS_CONTENT_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
]);

export function rewriteHlsPlaylist(text, baseUrl, profile) {
  const wrap = (value) => {
    const query = new URLSearchParams({ src: new URL(value, baseUrl).toString() });
    if (profile) query.set('profile', profile);
    return `/api/v1/proxy/stream?${query.toString()}`;
  };
  return text.split('\n').map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_, value) => `URI="${wrap(value)}"`);
    }
    return wrap(trimmed);
  }).join('\n');
}

/** Fetch-based dynamic stream gateway with redirect-by-redirect SSRF checks. */
export class HttpDynamicStreamGateway extends IDynamicStreamGateway {
  #fetch;
  #getProfiles;
  #connectMs;
  #checkUrl;

  /** @param {(url: string) => Promise<void>} [deps.checkUrl] - refuses (throws) an address the household must not be asked for */
  constructor({ fetchFn = globalThis.fetch, getProfiles = () => [], connectMs = 30000, checkUrl } = {}) {
    super();
    this.#checkUrl = checkUrl;
    this.#connectMs = connectMs;
    if (typeof fetchFn !== 'function') throw new Error('HttpDynamicStreamGateway requires fetch');
    if (typeof getProfiles !== 'function') throw new Error('HttpDynamicStreamGateway requires getProfiles');
    this.#fetch = fetchFn;
    this.#getProfiles = getProfiles;
  }

  async open({ sourceUrl, profileName, range }) {
    const target = assertSafeStreamUrl(sourceUrl);
    let headers = { 'User-Agent': 'Mozilla/5.0' };
    const profile = this.#getProfiles().find((candidate) => candidate?.name === profileName) || null;
    if (profile?.scrape?.headers && typeof profile.scrape.headers === 'object') {
      headers = { ...headers, ...profile.scrape.headers };
    }
    if (range) headers.Range = range;

    // The limit is for an answer, not for the body: a film plays for as long as it lasts.
    const connecting = new AbortController();
    const timer = setTimeout(() => connecting.abort(new DOMException('The stream did not answer in time', 'TimeoutError')), this.#connectMs);
    let upstream;
    try {
      upstream = await safeStreamFetch(target.toString(), {
        headers,
        signal: connecting.signal,
        fetchFn: this.#fetch,
        ...(this.#checkUrl && { checkUrl: this.#checkUrl }),
      });
    } catch (error) {
      if (!error.host) error.host = target.hostname;
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (!upstream.ok && upstream.status !== 206) {
      return { kind: 'upstream_error', host: target.hostname, status: upstream.status };
    }

    const contentType = upstream.headers.get('content-type') || '';
    const baseType = contentType.toLowerCase().split(';')[0].trim();
    const isHls = HLS_CONTENT_TYPES.has(baseType) || target.pathname.toLowerCase().endsWith('.m3u8');
    if (isHls) {
      return {
        kind: 'playlist',
        body: rewriteHlsPlaylist(await upstream.text(), target.toString(), profileName),
      };
    }
    return {
      kind: 'stream',
      host: target.hostname,
      status: upstream.status,
      contentType: contentType || 'application/octet-stream',
      acceptRanges: upstream.headers.get('accept-ranges') || 'bytes',
      contentRange: upstream.headers.get('content-range'),
      contentLength: upstream.headers.get('content-length'),
      body: upstream.body,
    };
  }
}

export default HttpDynamicStreamGateway;
