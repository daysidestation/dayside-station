/**
 * A response the router has already marked `private, no-store` (a scoped grant,
 * a protected route) stays that way: `writeHead` headers would otherwise replace
 * it with the upstream's or adapter's public caching.
 *
 * @param {import('express').Response} res
 * @param {Object} headers - headers about to be written
 * @returns {Object} the headers to write
 */
export function keepPrivate(res, headers) {
  const set = String(res.getHeader?.('cache-control') || '');
  if (!/\bprivate\b/.test(set) || !/\bno-store\b/.test(set)) return headers;
  return Object.fromEntries(Object.entries(headers)
    .filter(([name]) => !['cache-control', 'expires'].includes(name.toLowerCase())));
}
