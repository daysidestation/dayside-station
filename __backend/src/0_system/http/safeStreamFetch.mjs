/**
 * Fetching a stream URL that came from outside (a provider's answer, a redirect)
 * without letting it reach the household network: http/https only, never a
 * loopback, link-local or private address, redirects followed by hand and each
 * hop checked the same way. Shared by every adapter that pulls a remote stream
 * (the dynamic stream proxy, the YouTube yt-dlp lookup), so it lives here rather
 * than inside one of them.
 */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_STREAM_REDIRECTS = 5;

export function isBlockedStreamHost(host) {
  if (!host) return true;
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized === 'localhost' || normalized === '::1' || normalized.endsWith('.local')) return true;
  const match = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const [first, second] = [Number(match[1]), Number(match[2])];
  return first === 127
    || first === 10
    || (first === 192 && second === 168)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31);
}

export function assertSafeStreamUrl(rawUrl, via) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const error = new Error('Invalid src URL');
    error.code = 'STREAM_INVALID_URL';
    error.via = via;
    throw error;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const error = new Error('Only http/https URLs allowed');
    error.code = 'STREAM_INVALID_URL';
    error.host = parsed.hostname;
    error.via = via;
    throw error;
  }
  if (isBlockedStreamHost(parsed.hostname)) {
    const error = new Error('Blocked host');
    error.code = 'STREAM_BLOCKED_HOST';
    error.host = parsed.hostname;
    error.via = via;
    throw error;
  }
  return parsed;
}

export async function safeStreamFetch(startUrl, options = {}) {
  const {
    headers,
    signal,
    fetchFn = globalThis.fetch,
    maxRedirects = MAX_STREAM_REDIRECTS,
    checkUrl = async () => {},
  } = options;
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    // A public name may point inside the house: the caller that can look names up refuses it here, on every hop.
    await checkUrl(currentUrl);
    const response = await fetchFn(currentUrl, { headers, redirect: 'manual', signal });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    currentUrl = assertSafeStreamUrl(new URL(location, currentUrl).toString(), 'redirect').toString();
  }
  const error = new Error('Too many redirects');
  error.code = 'STREAM_TOO_MANY_REDIRECTS';
  error.host = new URL(startUrl).hostname;
  throw error;
}
