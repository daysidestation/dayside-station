/** The Cloudflare entry. One Durable Object per key gives each name an atomic store. */
import { NAMES, PROOF_PATH, createNameService } from './NameService.mjs';

const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** Holds one value. A write names the value it replaces, so two workers cannot both win. */
export class NameRecord {
  constructor(state) { this.storage = state.storage; }
  async fetch(request) {
    const { value, tag = null } = await this.storage.get('value') ?? {};
    if (request.method === 'GET') return Response.json({ value: value ?? null, tag });
    const input = await request.json();
    if ('expect' in input && input.expect !== tag) return Response.json({ value: value ?? null, tag, lost: true });
    if (input.value === null) { await this.storage.deleteAll(); return Response.json({ tag: null }); }
    const next = crypto.randomUUID();
    await this.storage.put('value', { value: input.value, tag: next });
    // Challenges and rate counts clean themselves up. Names stay.
    if (input.forgetMs) await this.storage.setAlarm(Date.now() + input.forgetMs);
    return Response.json({ tag: next });
  }
  async alarm() { await this.storage.deleteAll(); }
}

export function objectStore(namespace) {
  const at = key => namespace.get(namespace.idFromName(key));
  const forget = key => key.startsWith('name:') || key === 'index' ? {} : { forgetMs: 2 * 3_600_000 };
  const write = async (key, input) => (await at(key).fetch('https://record/', { method: 'POST', body: JSON.stringify(input) })).json();
  const read = async key => (await at(key).fetch('https://record/')).json();
  return {
    get: async key => (await read(key)).value,
    put: (key, value) => write(key, { value, ...forget(key) }),
    delete: key => write(key, { value: null }),
    async update(key, change) {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const { value, tag } = await read(key), next = change(value) ?? null;
        if (!(await write(key, { value: next, expect: tag, ...forget(key) })).lost) return next;
      }
      throw new Error('store_busy');
    },
  };
}

export async function readPublishedProof(origin, fetcher = fetch) {
  const response = await fetcher(origin + PROOF_PATH, { redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
  if (response.status !== 200) return null;
  const text = await response.text();
  return text.length > NAMES.bodyBytes ? null : JSON.parse(text);
}

const service = env => createNameService({ domain: env.DOMAIN, store: objectStore(env.NAMES), readProof: readPublishedProof, digest, operatorDigest: env.OPERATOR_DIGEST ?? null });

export default {
  fetch: (request, env) => service(env).handle(request, request.headers.get('CF-Connecting-IP') ?? 'unknown'),
  scheduled: (_event, env) => service(env).checkAll(),
};
