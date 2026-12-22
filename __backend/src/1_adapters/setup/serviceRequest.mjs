import { isIP } from 'node:net';
import { invalid, SetupProblem } from '#shared-contracts/setupProblems.mjs';

const LIMIT_BYTES = 256 * 1024;

/**
 * The origin of a service address. A container name or private address may use
 * http; a public one needs https. Link-local and metadata addresses are refused.
 */
export function serviceOrigin(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\/[^/\s\\?#@]+\/?$/i.test(value)) invalid('url');
  let url;
  try { url = new URL(value); } catch { invalid('url'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = isIP(host);
  const local = kind === 4 ? /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
    : kind === 6 ? host === '::1' || /^f[cd][a-f0-9]{2}:/.test(host)
      : /^[a-z0-9][a-z0-9_-]*(?:\.(?:local|internal|lan))?$/.test(host);
  if (/^(?:0\.|169\.254\.|fe[89ab][0-9a-f]:|::ffff:|::$|metadata(?:\.|$))/.test(host)
    || (!local && url.protocol !== 'https:')) invalid('url');
  return url.origin;
}

export const rejected = (name, field) => new SetupProblem(400, 'verification_failed',
  `${name} did not accept this connection. Check the address and the key's permissions.`, field);
const unreachable = name => new SetupProblem(503, 'service_unavailable',
  `The station could not reach ${name}. Check the address and network, then try again.`, 'url');

/**
 * One bounded JSON read that follows no redirects. A failure says only what to
 * fix: the service's own response text never leaves this function.
 */
export async function readServiceJson(url, { name, headers, fetch, signal }) {
  try {
    const response = await fetch(url, { redirect: 'manual', signal, headers: { Accept: 'application/json', ...headers } });
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      if (response.status >= 500 || response.status === 429) throw unreachable(name);
      throw rejected(name, [401, 403].includes(response.status) ? 'credential' : 'url');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > LIMIT_BYTES) throw rejected(name, 'url');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw rejected(name, 'url'); }
  } catch (error) {
    if (error instanceof SetupProblem) throw error;
    throw unreachable(name);
  }
}
