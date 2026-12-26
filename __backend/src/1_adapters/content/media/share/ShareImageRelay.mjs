/**
 * ShareImageRelay — fetch one image for the share thumbnail relay.
 *
 * Reference: __docs/reference/core/share.md
 */
import { isPrivateHost } from '#system/utils/privateHost.mjs';
import { assertPublicHttpUrl } from '#system/http/publicUrl.mjs';

const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 3000;
/**
 * Hosts are the caller's: each shared-video source names its own (`imageHosts`) and composition adds any proxy it
 * configured. A source whose pictures can be anywhere names ANY_PUBLIC_HOST; the name is then looked up, and an
 * address inside the house refused. This relay knows no service; with no hosts it fetches nothing.
 */
export const ANY_PUBLIC_HOST = '*';
const hostAllowed = (hostname, hosts) => hosts.includes(ANY_PUBLIC_HOST) || hosts.some((h) => { const x = String(h).toLowerCase(); return hostname === x || hostname.endsWith(`.${x}`); });

/**
 * One image from an allow-listed public https host, for the thumbnail relay: no
 * redirects (a redirect could lead inside the house), an image content type, and
 * a size cap enforced while reading (a body with no Content-Length is cut off at
 * the cap, never buffered whole). null for anything else. Only ever called with a
 * job's own stored URL.
 * @param {string} url
 * @param {{ allowHosts?: string[] }} [options] - the only hosts it may fetch from
 * @returns {Promise<{ contentType: string, body: Buffer }|null>}
 */
export async function fetchShareImage(url, { allowHosts = [] } = {}) {
  // A still the station made itself.
  const own = /^data:(image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(url ?? ''));
  if (own) return { contentType: own[1], body: Buffer.from(own[2], 'base64') };
  let parsed;
  try { parsed = new URL(String(url ?? '')); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || isPrivateHost(host) || !hostAllowed(host, allowHosts)) return null;
  let reader = null;
  try {
    if (allowHosts.includes(ANY_PUBLIC_HOST)) await assertPublicHttpUrl(parsed.href);
    const res = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS), headers: { Accept: 'image/*' } });
    if (!res?.ok || !res.body?.getReader) return null;
    const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(jpeg|png|webp|gif)$/.test(contentType)) return null;
    if (Number(res.headers.get('content-length')) > IMAGE_MAX_BYTES) return null;
    reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > IMAGE_MAX_BYTES) { await reader.cancel?.().catch(() => {}); return null; }
      chunks.push(Buffer.from(value));
    }
    return total === 0 ? null : { contentType, body: Buffer.concat(chunks) };
  } catch {
    try { await reader?.cancel?.(); } catch { /* already closed */ }
    return null;
  }
}

/**
 * Whether a still exists (HEAD, 1 s): a source may name a size its service did not make (a missing
 * one answers 404). true: it exists; false: a definite 404/410; null: could not tell (a timeout, a
 * network error, another status). Only the given hosts over https; anything else is false.
 * @param {string} url
 * @param {{ signal?: AbortSignal, allowHosts?: string[] }} [options]
 * @returns {Promise<boolean|null>}
 */
export async function probeShareImage(url, { signal, allowHosts = [] } = {}) {
  let parsed;
  try { parsed = new URL(String(url ?? '')); } catch { return false; }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || isPrivateHost(host) || !hostAllowed(host, allowHosts)) return false;
  try {
    if (allowHosts.includes(ANY_PUBLIC_HOST)) await assertPublicHttpUrl(parsed.href);
    const timeout = AbortSignal.timeout(1000);
    const res = await fetch(parsed, { method: 'HEAD', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (res?.ok) return /^image\//i.test(String(res.headers.get('content-type') || ''));
    return res?.status === 404 || res?.status === 410 ? false : null;
  } catch { return null; }
}
