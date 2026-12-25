/**
 * The Starter Library's download address. It is the only way into a private R2 bucket.
 *
 * The bucket holds each file once, under its own digest, and one index that names what
 * is public. Whoever replaces the index publishes a whole release in one step, and a
 * file that no index names cannot be asked for.
 *
 * Every request costs at most two reads of the bucket, so the plan's own daily limit on
 * requests is also a limit on what the bucket can cost.
 */
export const INDEX = 'index.json';
export const blobKey = sha256 => 'blobs/' + sha256;
const POINTER = 'current.json';
const INDEX_AGE_MS = 30_000;

const refuse = (status, headers = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export function createDownloads({ now = Date.now } = {}) {
  let known = null;
  const readIndex = async bucket => {
    const object = await bucket.get(INDEX);
    known = { files: {}, pointer: null, ...(object && await object.json()), at: now() };
    return known;
  };

  return async function answer(request, { BUCKET, LIMIT }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, { Allow: 'GET, HEAD' });
    const url = new URL(request.url);
    const key = url.pathname.slice(1);
    // Release keys are plain. A query or an encoded character is somebody trying things.
    if (url.search || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,300}$/.test(key) || key.includes('..')) return refuse(404);
    if (LIMIT) {
      const { success } = await LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
      if (!success) return refuse(429, { 'Retry-After': '60' });
    }

    // The pointer must be the latest one. Other files never change under their name.
    const fresh = known && key !== POINTER && now() - known.at < INDEX_AGE_MS;
    const index = fresh ? known : await readIndex(BUCKET);
    if (key === POINTER) {
      if (!index.pointer) return refuse(404);
      return send(request, index.pointer, { 'Content-Length': String(index.pointer.length), 'Cache-Control': 'no-store' });
    }
    const file = Object.hasOwn(index.files, key) ? index.files[key] : null;
    if (!file) return refuse(404);
    const headers = { 'Content-Length': String(file.bytes), ETag: '"' + file.sha256 + '"', 'Cache-Control': 'public, max-age=86400, no-transform' };
    if (request.method === 'HEAD') return send(request, null, headers);
    const object = await BUCKET.get(blobKey(file.sha256));
    return object ? send(request, object.body, headers) : refuse(503);
  };
}

const send = (request, body, headers) => new Response(request.method === 'HEAD' ? null : body, {
  headers: { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...headers },
});
