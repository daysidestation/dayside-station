// @vitest-environment node
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { chromium, devices } from 'playwright';
import { afterEach, expect, it } from 'vitest';
import { createSigner } from '../../portable/relay-v1/protocol.mjs';
import { memoryStore } from '../relay/RelayCore.mjs';
import { NAMES, PROOF_PATH, claimParts, createNameService, normalName, publicOrigin } from './NameService.mjs';
import { NameRecord, objectStore, readPublishedProof } from './worker.mjs';

const DOMAIN = 'names.test', digest = async text => createHash('sha256').update(text).digest('hex');
const closing = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

function setup(options = {}) {
  const published = new Map(), clock = { now: 1_900_000_000_000 };
  const service = createNameService({ domain: DOMAIN, store: memoryStore(), now: () => clock.now, digest, operatorDigest: createHash('sha256').update('operator').digest('hex'),
    readProof: async origin => published.get(origin) ?? null, limits: { perHour: 1000 }, ...options });
  const post = async (path, body, { token, client } = {}) => {
    const response = await service.handle(new Request(`https://names.${DOMAIN}${path}`, { method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: 'Bearer ' + token } : {} }), client);
    return { status: response.status, ...await response.json() };
  };
  const claim = async (signer, input, change = {}) => {
    const { nonce } = await post('/v1/challenge', { name: input.name });
    const message = { ...input, key: signer.key, nonce };
    return post('/v1/claim', { ...message, sig: await signer.sign(claimParts(message, DOMAIN)), ...await change.extra?.(message), ...change.after });
  };
  const visit = (name, path = '/coach', init) => service.handle(new Request(`https://${name}.${DOMAIN}${path}`, { redirect: 'manual', ...init }));
  const household = async (name, origin) => {
    const signer = await createSigner();
    published.set(origin, { name, key: signer.key });
    return { signer, origin, result: await claim(signer, { action: 'register', name, origin }) };
  };
  return { service, published, clock, post, claim, visit, household };
}

it('accepts plain names and public addresses only', () => {
  expect(['Smith', ' smith-home ', 'abc'].map(normalName)).toEqual(['smith', 'smith-home', 'abc']);
  for (const bad of ['ab', 'www', 'admin', 'xn--smth-1ra', 'a--b', '-abc', 'abc-', '123', 'smith.home', 'smíth', null]) expect(normalName(bad), String(bad)).toBeNull();
  expect(publicOrigin('https://guest.smith-family.net', DOMAIN)).toBe('https://guest.smith-family.net');
  for (const bad of ['http://smith.net', 'https://192.0.2.1', 'https://[::1]', 'https://127.1', 'https://localhost', 'https://nas.local', 'https://smith.net:8443', 'https://smith.net/path', 'https://smith.net?x', 'https://u:p@smith.net',
    `https://other.${DOMAIN}`, 'javascript:alert(1)', 'https://smith']) expect(publicOrigin(bad, DOMAIN), bad).toBeNull();
});

it('sends guests to the registered address and never to one named in the request', async () => {
  const { visit, household } = setup();
  expect((await household('smith', 'https://guest.smith.net')).result).toMatchObject({ status: 200, address: `https://smith.${DOMAIN}` });
  await household('jones', 'https://jones-guest.pages.dev');
  const response = await visit('smith', '/coach');
  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe('https://guest.smith.net/coach');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect((await visit('jones', '/album/lake')).headers.get('Location')).toBe('https://jones-guest.pages.dev/album/lake');
  for (const path of ['//evil.net', '/coach?to=https://evil.net', '/coach?secret=1', '/%2F%2Fevil.net', '/a/b/c/d', '/..%2f', '/@evil.net', '/\\evil.net']) {
    const answer = await visit('smith', path);
    expect(new URL(answer.headers.get('Location') ?? 'https://guest.smith.net').origin, path).toBe('https://guest.smith.net');
    if (path.includes('?') || path.includes('%')) expect(answer.status, path).toBe(404);
  }
  expect((await visit('smith', '/coach', { method: 'POST', body: 'x' })).status).toBe(404);
  expect((await visit('unknown')).status).toBe(404);
});

it('refuses forged, repeated and unproven claims', async () => {
  const { claim, post, published, household, visit } = setup();
  const smith = await household('smith', 'https://guest.smith.net'), thief = await createSigner();
  published.set('https://evil.net', { name: 'smith', key: thief.key });
  expect(await claim(thief, { action: 'register', name: 'smith', origin: 'https://evil.net' })).toMatchObject({ status: 409, code: 'name_taken' });
  expect(await claim(thief, { action: 'move', name: 'smith', origin: 'https://evil.net' })).toMatchObject({ status: 403, code: 'not_yours' });
  expect(await claim(smith.signer, { action: 'move', name: 'smith', origin: 'https://evil.net' })).toMatchObject({ code: 'origin_not_proven' });
  expect(await claim(smith.signer, { action: 'move', name: 'smith', origin: 'https://guest.smith.net' }, { after: { origin: 'https://evil.net' } })).toMatchObject({ code: 'proof_invalid' });
  const { nonce } = await post('/v1/challenge', { name: 'smith' });
  const release = { action: 'release', name: 'smith', key: smith.signer.key, nonce }, sig = await smith.signer.sign(claimParts(release, DOMAIN));
  const results = await Promise.all([post('/v1/claim', { ...release, sig }), post('/v1/claim', { ...release, sig })]);
  expect(results.map(row => row.status).sort()).toEqual([200, 403]);
  expect((await visit('smith')).status).toBe(404);
});

it('moves, changes keys, expires and holds a name that was given up', async () => {
  const { claim, clock, published, household, visit } = setup();
  const { signer } = await household('smith', 'https://old.smith.net'), next = await createSigner();
  published.set('https://new.smith.net', { name: 'smith', key: signer.key });
  expect((await claim(signer, { action: 'move', name: 'smith', origin: 'https://new.smith.net' })).status).toBe(200);
  expect((await visit('smith')).headers.get('Location')).toBe('https://new.smith.net/coach');
  expect((await claim(signer, { action: 'rotate', name: 'smith', newKey: next.key }, { extra: async message => ({ newSig: await next.sign(claimParts(message, DOMAIN)) }) })).status).toBe(200);
  expect((await claim(signer, { action: 'renew', name: 'smith' })).code).toBe('not_yours');
  published.set('https://new.smith.net', { name: 'smith', key: next.key });
  expect((await claim(next, { action: 'renew', name: 'smith' })).status).toBe(200);
  clock.now += NAMES.leaseMs + 1;
  expect((await visit('smith')).status).toBe(404);
  // An old invitation cannot reach a stranger: the name stays held long after every link has expired.
  const stranger = await createSigner();
  published.set('https://stranger.net', { name: 'smith', key: stranger.key });
  expect((await claim(stranger, { action: 'register', name: 'smith', origin: 'https://stranger.net' })).code).toBe('name_taken');
  expect((await claim(next, { action: 'register', name: 'smith', origin: 'https://new.smith.net' })).status).toBe(200);
  clock.now += NAMES.leaseMs + NAMES.heldMs + 1;
  expect((await claim(stranger, { action: 'register', name: 'smith', origin: 'https://stranger.net' })).status).toBe(200);
});

it('stops sending guests to an abandoned address, and on suspension', async () => {
  const { service, clock, published, household, claim, post, visit } = setup();
  const { signer } = await household('smith', 'https://guest.smith.net');
  published.set('https://guest.smith.net', { name: 'smith', key: 'someone else' });
  await service.checkAll();
  expect((await visit('smith')).status).toBe(302);
  clock.now += NAMES.awayMs + 1;
  await service.check('smith');
  expect((await visit('smith')).status).toBe(404);
  published.set('https://guest.smith.net', { name: 'smith', key: signer.key });
  await service.check('smith');
  expect((await visit('smith')).status).toBe(302);
  expect((await post('/v1/operator', { action: 'suspend', name: 'smith' }, { token: 'guess' })).status).toBe(403);
  expect((await post('/v1/operator', { action: 'suspend', name: 'smith' }, { token: 'operator' })).state).toBe('suspended');
  expect((await visit('smith')).status).toBe(404);
  expect((await claim(signer, { action: 'register', name: 'smith', origin: 'https://guest.smith.net' })).code).toBe('suspended');
  await post('/v1/operator', { action: 'restore', name: 'smith' }, { token: 'operator' });
  expect((await visit('smith')).status).toBe(302);
});

it('forgets a name completely once its hold has passed', async () => {
  const store = memoryStore(), { service, clock, household } = setup({ store });
  await household('smith', 'https://guest.smith.net');
  await household('jones', 'https://jones.net');
  expect(await store.get('index')).toEqual(['smith', 'jones']);
  clock.now += NAMES.leaseMs + NAMES.heldMs + 1;
  await service.checkAll();
  expect(await store.get('index')).toEqual([]);
  expect(await store.get('name:smith') ?? null).toBeNull();
});

it('limits how often one address can ask, and closes when the store fails', async () => {
  const { post } = setup({ limits: { perHour: 3 } });
  const answers = [];
  for (let index = 0; index < 4; index += 1) answers.push((await post('/v1/challenge', { name: 'smith' }, { client: '203.0.113.5' })).status);
  expect(answers).toEqual([200, 200, 200, 429]);
  expect((await post('/v1/challenge', { name: 'smith' }, { client: '203.0.113.6' })).status).toBe(200);
  const down = setup({ store: { get: async () => { throw new Error('down'); }, update: async () => { throw new Error('down'); } } });
  expect((await down.visit('smith')).status).toBe(500);
});

it('keeps names atomic in the Durable Object store', async () => {
  const objects = new Map();
  const make = () => { const rows = new Map(); return new NameRecord({ storage: { get: async key => rows.get(key), put: async (key, value) => { rows.set(key, value); }, deleteAll: async () => rows.clear(), setAlarm: async () => {} } }); };
  const store = objectStore({ idFromName: key => key, get: key => {
    if (!objects.has(key)) objects.set(key, { object: make(), queue: Promise.resolve() });
    const entry = objects.get(key);
    return { fetch: (url, init) => { const run = entry.queue.then(() => entry.object.fetch(new Request(url, init))); entry.queue = run.catch(() => {}); return run; } };
  } });
  await Promise.all(Array.from({ length: 5 }, () => store.update('name:x', value => ({ count: (value?.count ?? 0) + 1 }))));
  expect(await store.get('name:x')).toEqual({ count: 5 });
  await store.delete('name:x');
  expect(await store.get('name:x')).toBeNull();
});

it('reads a proof without following a redirect', async () => {
  const seen = [];
  const answer = response => readPublishedProof('https://guest.smith.net', async (url, init) => { seen.push([url, init.redirect]); return response; });
  expect(await answer(Response.json({ name: 'smith' }))).toEqual({ name: 'smith' });
  expect(await answer(new Response(null, { status: 302, headers: { Location: 'https://evil.net' } }))).toBeNull();
  expect(seen[0]).toEqual(['https://guest.smith.net' + PROOF_PATH, 'manual']);
});

it.each([['a desktop browser', {}], ['a phone', devices['Pixel 7']]])('takes %s to two separate households with the secret intact and unseen', async (_name, device) => {
  const seen = [], listen = async handler => {
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    closing.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    return server.address().port;
  };
  const { service, household } = setup({ originOf: value => value });
  const homes = {};
  for (const [name, path] of [['smith', '/coach'], ['jones', '/album']]) {
    const requests = [];
    const port = await listen((req, res) => { requests.push(req.url); res.setHeader('Content-Type', 'text/html'); res.end(`<title>${name}</title><script>window.secret = location.hash; history.replaceState(null, '', location.pathname); fetch('/data')</script>`); });
    homes[name] = { path, requests, origin: `http://127.0.0.1:${port}` };
    expect((await household(name, homes[name].origin)).result.status).toBe(200);
  }
  const port = await listen(async (req, res) => {
    seen.push(JSON.stringify([req.url, req.headers]));
    const answer = await service.handle(new Request(`http://${req.headers.host.split(':')[0]}${req.url}`, { method: req.method }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
  });
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP *.${DOMAIN} 127.0.0.1`] });
  closing.push(() => browser.close());
  const page = await (await browser.newContext({ ...device })).newPage();
  for (const [name, home] of Object.entries(homes)) {
    const before = seen.length;
    await page.goto(`http://${name}.${DOMAIN}:${port}${home.path}#i=the-secret`);
    await expect.poll(() => home.requests).toContain('/data');
    expect(await page.title()).toBe(name);
    expect(await page.evaluate(() => window.secret)).toBe('#i=the-secret');
    expect(page.url()).toBe(home.origin + home.path);
    // One request for the redirect, and none of the household's own traffic.
    expect(seen.slice(before).filter(row => !row.includes('favicon'))).toHaveLength(1);
    // The direct address works without the service.
    await page.goto('about:blank');
    await page.goto(home.origin + home.path + '#i=direct');
    expect(await page.evaluate(() => window.secret)).toBe('#i=direct');
  }
  expect(seen.join()).not.toContain('the-secret');
}, 60_000);
