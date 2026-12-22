import { isPrivateHost } from '#system/utils/privateHost.mjs';

/** A fixed HTTPS URL chosen by station configuration. Reading is always explicit. */
export function createReviewUpdateSource({ url, maxBytes, fetch = globalThis.fetch }) {
  if (!url) return undefined;
  let target;
  try {
    target = new URL(url);
    if (target.protocol !== 'https:' || isPrivateHost(target.hostname)
      || target.username || target.password || target.search || target.hash) throw new Error();
  } catch {
    return async () => { throw new Error('Invalid Starter Library review source'); };
  }

  return async () => {
    const response = await fetch(target.href, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/octet-stream, application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error('Starter Library review source is unavailable');
    }

    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > maxBytes) throw new Error('Starter Library review bundle exceeds the size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  };
}
