import imageSize from 'image-size';
import { openPublicUrl } from '#system/http/publicUrl.mjs';

const TIMEOUT_MS = 8000;
// A size sits in a picture's first bytes; a photo's colour profile and preview can come before it.
const MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;

/**
 * The station's own picture routes. The address on a favourite or a queue row was sent
 * by a caller, and the station trusts a request from itself, so nothing but a route that
 * only reads a picture may be asked.
 */
const OWN_PICTURES = [
  /^\/api\/v1\/proxy\/plex\/(?:library\/(?:metadata|collections)|playlists)\/\d+\/(?:thumb|art|composite)(?:\/\d+)?$/,
  /^\/api\/v1\/proxy\/[\w-]+\/(?:assets|people)\/[\w-]+\/thumbnail$/,
  /^\/api\/v1\/proxy\/[\w-]+\/items\/[\w-]+\/cover$/,
  /^\/api\/v1\/proxy\/komga\/api\/v1\/(?:books|series)\/[\w-]+\/thumbnail$/,
  /^\/api\/v1\/proxy\/retroarch\/thumbnail\/.+$/,
  /^\/api\/v1\/(?:proxy\/media|proxy\/local-content|local|local-content)\/stream\/.+\.(?:jpe?g|png|webp|gif|svg|avif)$/i,
  /^\/api\/v1\/local\/thumbnail\/.+$/,
  /^\/api\/v1\/local-content\/(?:cover|collection-cover|collection-icon)\/.+$/,
  /^\/api\/v1\/display\/.+$/,
  /^\/api\/v1\/static\/(?:img|users)\/.+$/,
  /^\/media\/img\/.+$/,
];

/** Whether a path is one of the station's own pictures, written plainly (no way out of its route). */
export function isOwnPicture(path) {
  if (typeof path !== 'string' || !/^\/(?!\/)/.test(path)) return false;
  let decoded;
  try { decoded = decodeURIComponent(path.split('?')[0]); } catch { return false; }
  if (decoded.includes('\\') || decoded.split('/').includes('..')) return false;
  const { pathname } = new URL(path, 'http://station.invalid');
  return pathname === path.split(/[?#]/)[0] && OWN_PICTURES.some((route) => route.test(pathname));
}

/**
 * A picture's size from its first bytes. One of the station's own is asked of the station;
 * one at an outside address goes through the guard for outside addresses (publicUrl.mjs),
 * which refuses any address inside the house that the household has not named.
 */
export class ImageSizeProbe {
  #ownBaseUrl;
  #fetchOwn;
  #openOutside;
  #allowHosts;

  /**
   * @param {Object} deps
   * @param {string|null} deps.ownBaseUrl - where this server answers; absent: its own pictures are not measured
   * @param {() => string[]} [deps.allowHosts] - names the household lets an address lead to on its own network
   */
  constructor({ ownBaseUrl = null, allowHosts = () => [], fetchOwn = (...args) => globalThis.fetch(...args), openOutside = openPublicUrl }) {
    this.#ownBaseUrl = ownBaseUrl;
    this.#allowHosts = allowHosts;
    this.#fetchOwn = fetchOwn;
    this.#openOutside = openOutside;
  }

  /** @returns {Promise<{width: number, height: number}|null>} null: not a picture, or not one that may be asked */
  async measure(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.#open(url, controller.signal);
      // The proxy's stand-in for a picture that failed is a picture too, of the wrong size.
      if (!response?.ok || response.headers.get('x-proxy-fallback')) return null;
      return sizeOf(await firstBytes(response));
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async #open(url, signal) {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (/^https?:\/\//i.test(current ?? '')) {
        return (await this.#openOutside(current, { signal, allowHosts: this.#allowHosts() })).response;
      }
      if (!this.#ownBaseUrl || !isOwnPicture(current)) return null;
      const response = await this.#fetchOwn(`${this.#ownBaseUrl}${current}`, { redirect: 'manual', signal });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!location) return response;
      current = location;
    }
    return null;
  }
}

async function firstBytes(response) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    total += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks, total);
}

function sizeOf(bytes) {
  let size;
  try { size = imageSize(bytes); } catch { return null; }
  if (!(size?.width > 0) || !(size?.height > 0)) return null;
  // A photo stored on its side is shown upright.
  return size.orientation >= 5 ? { width: size.height, height: size.width } : { width: size.width, height: size.height };
}

export default ImageSizeProbe;
