/**
 * Friendly addresses for guest links: {name}.{domain} redirects to the household's own address.
 * It holds a name, a key and an address, and never carries a household's traffic.
 * Reference: __docs/reference/sharing/names.md
 *
 * store: get, put, delete and an atomic update(key, fn), as for the relay.
 * readProof(origin) returns the JSON published at that origin, or null. It must not follow redirects.
 */
import { randomId, verify } from '../../portable/relay-v1/protocol.mjs';

const DAY = 86_400_000;
export const NAMES = Object.freeze({ challengeMs: 5 * 60_000, leaseMs: 90 * DAY, heldMs: 365 * DAY, awayMs: 7 * DAY, perHour: 20, bodyBytes: 4096 });
export const PROOF_PATH = '/.well-known/dayside-name.json';
const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'names', 'static', 'cdn', 'status', 'help', 'support', 'login', 'account', 'accounts', 'auth', 'security',
  'dayside', 'daysidestation', 'station', 'relay', 'guest', 'docs', 'blog', 'billing', 'abuse', 'postmaster', 'hostmaster', 'webmaster', 'autoconfig', 'autodiscover', 'localhost', 'test', 'demo', 'staging']);
const GUEST_PATH = /^\/(?:[a-z0-9-]{1,40}(?:\/[a-z0-9-]{1,40}){0,2}\/?)?$/;
const refuse = (status, code) => Object.assign(new Error(code), { status, code });

export function normalName(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  // No double hyphen, so no encoded international names that can look like another.
  return /^[a-z](?:-?[a-z0-9]){2,31}$/.test(name) && !RESERVED.has(name) ? name : null;
}
/** The exact address to redirect to: https, a public host name, no path and nothing hidden in it. */
export function publicOrigin(value, domain) {
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || url.port
    || !/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host)
    || /\.(?:local|localhost|internal|lan|home|arpa|test|invalid|example)$/.test(host) || host === domain || host.endsWith('.' + domain)) return null;
  return url.origin;
}
export const claimParts = ({ action, name, origin, key, nonce }, domain) => ['name', domain, action, name, origin ?? '', key, nonce];

export function createNameService({ domain, store, readProof, operatorDigest = null, digest = null, now = Date.now, originOf = publicOrigin, limits = {} }) {
  const limit = { ...NAMES, ...limits };
  const row = name => 'name:' + name;
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
  const closed = status => new Response('This link is not available.\nAsk the person who sent it for a new one.\n', { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });

  async function throttle(client) {
    const hour = Math.floor(now() / 3_600_000);
    const used = await store.update('rate:' + client, value => ({ hour, count: value?.hour === hour ? value.count + 1 : 1 }));
    if (used.count > limit.perHour) throw refuse(429, 'rate_limited');
  }
  async function proven(origin, name, key) {
    const proof = await readProof(origin).catch(() => null);
    return proof?.name === name && proof?.key === key;
  }
  const actions = {
    async register(claim, before) {
      const origin = originOf(claim.origin, domain);
      if (!origin) throw refuse(400, 'invalid_origin');
      // A name that was given up is held for a year. Only its last key can take it back.
      if (before && before.key !== claim.key && now() < before.heldUntil) throw refuse(409, 'name_taken');
      if (!await proven(origin, claim.name, claim.key)) throw refuse(403, 'origin_not_proven');
      return { key: claim.key, origin };
    },
    async renew(claim, before) {
      if (!await proven(before.origin, claim.name, before.key)) throw refuse(403, 'origin_not_proven');
      return {};
    },
    async move(claim, before) { return { origin: (await actions.register(claim, before)).origin }; },
    async rotate(claim, before) {
      if (!await verify(claim.newKey, claimParts(claim, domain), claim.newSig)) throw refuse(403, 'proof_invalid');
      return { key: claim.newKey, origin: before.origin };
    },
    async release() { return { state: 'released' }; },
  };

  async function claim(input) {
    const name = normalName(input?.name);
    if (!name || !Object.hasOwn(actions, input.action)) throw refuse(400, 'invalid_request');
    let fresh = false;
    await store.update('nonce:' + input.nonce, value => { fresh = value?.name === name && now() < value.expiresAt; return null; });
    if (!fresh || !await verify(input.key, claimParts({ ...input, name }, domain), input.sig)) throw refuse(403, 'proof_invalid');
    const before = await store.get(row(name));
    if (before?.state === 'suspended') throw refuse(403, 'suspended');
    if (input.action !== 'register' && (before?.key !== input.key || before.state !== 'active')) throw refuse(403, 'not_yours');
    const change = await actions[input.action]({ ...input, name }, before);
    const expiresAt = change.state === 'released' ? now() : now() + limit.leaseMs;
    const next = { ...before, state: 'active', away: null, ...change, expiresAt, heldUntil: expiresAt + limit.heldMs, revision: (before?.revision ?? 0) + 1 };
    let won = false;
    await store.update(row(name), value => { won = (value?.revision ?? 0) === (before?.revision ?? 0); return won ? next : value; });
    if (!won) throw refuse(409, 'changed_meanwhile');
    if (!before) await store.update('index', names => [...new Set([...names ?? [], name])]);
    return { name, address: `https://${name}.${domain}`, origin: next.origin, expiresAt };
  }

  async function manage(request, client) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST') throw refuse(405, 'invalid_request');
    await throttle(client);
    const text = await request.text();
    if (text.length > limit.bodyBytes) throw refuse(413, 'too_large');
    let input;
    try { input = JSON.parse(text); } catch { throw refuse(400, 'invalid_request'); }
    if (path === '/v1/challenge') {
      const name = normalName(input?.name), nonce = randomId();
      if (!name) throw refuse(400, 'invalid_name');
      await store.put('nonce:' + nonce, { name, expiresAt: now() + limit.challengeMs });
      return { nonce, proofPath: PROOF_PATH };
    }
    if (path === '/v1/claim') return claim(input);
    if (path === '/v1/operator') {
      const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
      if (!operatorDigest || await digest(token) !== operatorDigest) throw refuse(403, 'forbidden');
      const name = normalName(input?.name);
      if (!name || !['suspend', 'restore'].includes(input.action)) throw refuse(400, 'invalid_request');
      const saved = await store.update(row(name), value => value && { ...value, state: input.action === 'suspend' ? 'suspended' : 'active', revision: value.revision + 1 });
      if (!saved) throw refuse(404, 'unknown_name');
      return { name, state: saved.state };
    }
    throw refuse(404, 'invalid_request');
  }

  return {
    /** `client` is the caller's network address, used only to limit changes. */
    async handle(request, client = 'unknown') {
      const url = new URL(request.url), host = url.hostname;
      try {
        if (host === 'names.' + domain) return json(200, await manage(request, client));
        const name = host.endsWith('.' + domain) ? normalName(host.slice(0, -domain.length - 1)) : null;
        // A query could hold a secret, and nothing here reads one.
        if (!name || !['GET', 'HEAD'].includes(request.method) || url.search || !GUEST_PATH.test(url.pathname)) return closed(404);
        const record = await store.get(row(name));
        if (record?.state !== 'active' || now() >= record.expiresAt || record.away && now() - record.away > limit.awayMs) return closed(404);
        // The browser carries the part after # to the new address by itself. It never arrives here.
        return new Response(null, { status: 302, headers: { ...headers, Location: record.origin + url.pathname } });
      } catch (error) {
        return json(error.status ?? 500, { code: error.status ? error.code : 'internal' });
      }
    },
    /** Run daily. An address that stops proving itself for a week stops receiving guests. */
    async checkAll() {
      const gone = [];
      for (const name of await store.get('index') ?? []) {
        const record = await store.get(row(name));
        // Past its hold, a name is free again and nothing about it is kept.
        if (!record || record.state !== 'suspended' && now() > record.heldUntil) { await store.delete(row(name)); gone.push(name); } else await this.check(name);
      }
      if (gone.length) await store.update('index', names => (names ?? []).filter(name => !gone.includes(name)));
    },
    async check(name) {
      const record = await store.get(row(name));
      if (record?.state !== 'active') return;
      const ok = await proven(record.origin, name, record.key);
      await store.update(row(name), value => value?.revision === record.revision ? { ...value, away: ok ? null : value.away ?? now() } : value);
    },
  };
}
