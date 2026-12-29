// @vitest-environment node
/**
 * What every relay must do, run against each one. To check a new provider adapter, add its
 * factory to `relays`. Reference: __docs/reference/sharing/relay-protocol-v1.md
 */
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, VERSION, createSigner, frame, randomId, read, secretKey, signed } from '../portable/relay-v1/protocol.mjs';
import { GuestClient } from '../portable/relay-v1/GuestClient.mjs';
import { RelayLink } from '../server/application/RelayLink.mjs';
import { GuestGateway } from '../server/application/GuestGateway.mjs';
import { createCallSignalGuard } from '../server/domain/callSignals.mjs';
import { cloudflareRelay } from './cloudflare.mjs';
import { referenceRelay, simulatedGateway } from './relays.mjs';

const relays = { 'the reference relay': referenceRelay, 'a gateway with stateless workers': simulatedGateway,
  ...(process.env.MINIFLARE && { 'Cloudflare, in its own runtime': cloudflareRelay }) };
// These albums only exercise the transport: `photos` is a number here. A guest page gets a list of { id, caption }.
const albums = { lake: { title: 'Lake', photos: 12, folder: '/private/lake' }, birthday: { title: 'Birthday', photos: 3, folder: '/private/b' } };
const until = (check, timeout = 5000) => vi.waitFor(check, { timeout, interval: 10 });
const code = promise => promise.then(() => 'accepted', error => error.code);
const open = [];
afterEach(async () => { for (const close of open.splice(0).reverse()) await close(); });

/** A household: one album invitation, one peer household, a calendar and a call. */
async function household(relay, { installation = 'home-one', signer = null, pairingCode = undefined, relayKey = relay.relayKey, now = Date.now, frames = [] } = {}) {
  signer ??= await createSigner();
  const sessions = new Map(), invitations = new Map(), grants = new Map(), notes = [], ended = [], logs = [];
  const log = (event, data) => logs.push({ event, ...data }), logger = { warn: log, error: log };
  const streams = { events: new Set(), signals: new Set() };
  const stream = (set, delivery) => ({ delivery, subscribe: async ({ session, publish }) => { const row = { session, publish }; set.add(row); return () => set.delete(row); } });
  let link;
  const gateway = new GuestGateway({ installation, signer, logger, now, onSessionEnd: id => ended.push(id),
    send: message => link.send(message),
    sessions: {
      async redeem({ invitation, key, prove }) {
        const row = invitations.get(invitation);
        if (!row || row.used || now() > row.expiresAt || !await prove(row.stored) || row.used) return null;
        row.used = true;
        const session = { id: randomId(), key, expiresAt: now() + row.lasts };
        sessions.set(session.id, session);
        grants.set(session.id, row.grants);
        return session;
      },
      find: async id => sessions.get(id) ?? null,
    },
    access: { decide: async ({ session, operation, resource }) => grants.get(session.id)?.find(grant => grant.operation === operation && grant.resource === resource) ?? null },
    operations: new Map(Object.entries({
      'albums.view': { run: async ({ resource }) => albums[resource] },
      'albums.note': { run: async ({ input, session }) => { notes.push({ by: session.id, text: input.text }); await new Promise(resolve => setTimeout(resolve, 20)); return { number: notes.length }; } },
      'albums.large': { run: async ({ resource }) => (resource === 'quotes' ? '"' : 'x').repeat(resource === 'quotes' ? LIMITS.bodyChars / 2 - 2 : LIMITS.bodyChars) },
      'calendar.upcoming': { run: async () => [{ title: 'Recital', at: '2030-01-02', notes: 'private' }] },
      'metrics.live': stream(streams.events, 'latest'),
      'calls.listen': stream(streams.signals, 'ordered'),
      'calls.signal': { run: async ({ input }) => { heard.push(input); return null; } },
    })) });
  const heard = [], drops = { count: 0 };
  link = new RelayLink({ installation, signer, relay: relay.relay, relayKey, logger, now, random: () => 0.01,
    pairingCode: pairingCode === undefined ? await relay.allowPairing() : pairingCode,
    receive: message => { frames.push(JSON.stringify(message)); return gateway.receive(message); },
    onState: state => { if (state === 'offline') { drops.count += 1; gateway.disconnected(); } }, open: relay.dial('installation') });
  open.push(() => link.stop());
  link.start();
  return { installation, signer, link, gateway, sessions, notes, ended, logs, streams, heard, grants, drops,
    async invite(list, { lasts = 60_000, expiresIn = 60_000 } = {}) {
      const id = randomId(), secret = randomId(24);
      invitations.set(id, { stored: await secretKey(secret), grants: list, lasts, expiresAt: now() + expiresIn });
      return { id, secret };
    } };
}
async function guest(relay, home, { signer = null, now = Date.now } = {}) {
  const client = new GuestClient({ open: relay.dial('guest'), installation: home.installation, installationKey: home.signer.key, signer: signer ?? await createSigner(), now });
  open.push(() => client.close());
  await client.connect();
  return client;
}
/** Every connection is lost, then the household comes back by itself. */
async function outage(relay, home) {
  const { count } = home.drops;
  relay.dropAll();
  await until(() => expect(home.drops.count).toBeGreaterThan(count));
  await online(home);
}
const online = home => until(() => expect(home.link.state).toBe('online'));
const see = (resource, ...fields) => ({ operation: 'albums.view', resource, project: value => Object.fromEntries(fields.map(field => [field, value[field]])) });

describe.each(Object.entries(relays))('%s', (_name, start) => {
  async function setup(options) {
    const relay = await start(options);
    open.push(() => relay.close());
    const frames = [], home = await household(relay, { frames });
    await online(home);
    return { relay, home, frames };
  }
  /** A bare connection, to send what our own client never would. */
  async function raw(relay, role) {
    const got = [];
    let closed = false;
    const socket = await new Promise(resolve => { const s = relay.dial(role)({ opened: () => resolve(s), message: text => got.push(JSON.parse(text)), closed: () => { closed = true; } }); });
    open.push(() => socket.close());
    return { got, send: message => socket.send(typeof message === 'string' ? message : JSON.stringify(message)), closed: () => closed,
      codes: () => got.filter(m => m.type === 'error').map(m => m.code) };
  }

  it('shows an invited guest one album, and only the permitted fields', async () => {
    const { relay, home, frames } = await setup();
    const { id, secret } = await home.invite([see('lake', 'title', 'photos')]);
    const grandma = await guest(relay, home);
    expect(await code(grandma.request('albums.view', 'lake'))).toBe('session_invalid');
    await grandma.redeem(id, secret);
    expect(await grandma.request('albums.view', 'lake')).toEqual({ title: 'Lake', photos: 12 });
    expect(await code(grandma.request('albums.view', 'birthday'))).toBe('forbidden');
    expect(await code(grandma.request('albums.note', 'lake', { text: 'hi' }))).toBe('forbidden');
    expect(await code((await guest(relay, home)).redeem(id, secret))).toBe('forbidden');
    expect(await code((await guest(relay, home)).redeem((await home.invite([])).id, 'a guess'))).toBe('forbidden');
    expect(await code((await guest(relay, home)).redeem(...Object.values(await home.invite([], { expiresIn: -1 }))))).toBe('forbidden');
    // The relay carried every one of these messages. The secret was in none of them.
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.join() + JSON.stringify(home.logs)).not.toContain(secret);
  });

  it('answers a peer household, and keeps one household’s sessions out of another', async () => {
    const { relay, home } = await setup();
    const peer = await createSigner();
    home.sessions.set('peer-two', { id: 'peer-two', key: peer.key, expiresAt: Date.now() + 60_000 });
    home.grants.set('peer-two', [{ operation: 'calendar.upcoming', resource: 'family', project: rows => rows.map(({ title, at }) => ({ title, at })) }]);
    const two = await guest(relay, home, { signer: peer });
    two.session = 'peer-two';
    expect(await two.request('calendar.upcoming', 'family')).toEqual([{ title: 'Recital', at: '2030-01-02' }]);
    const thief = await guest(relay, home);
    thief.session = 'peer-two';
    expect(await code(thief.request('calendar.upcoming', 'family'))).toBe('session_invalid');
  });

  it('writes once when the connection is lost before the answer', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([{ operation: 'albums.note', resource: 'lake' }]);
    const signer = await createSigner(), first = await guest(relay, home, { signer });
    await first.redeem(id, secret);
    const sent = await first.prepare('request', 'albums.note', 'lake', { text: 'Lovely' });
    const lost = code(first.request('', '', null, { sent }));
    await until(() => expect(home.notes).toHaveLength(1));
    await outage(relay, home);
    expect(await lost).toBe('offline');
    const again = async message => {
      const client = await guest(relay, home, { signer });
      client.session = first.session;
      return client.request('', '', null, { sent: message });
    };
    expect(await again(sent)).toEqual({ number: 1 });
    expect(await code(again({ ...sent, body: '{"text":"Changed"}' }))).toBe('session_invalid');
    const reused = { ...sent, body: '{"text":"Changed"}' };
    reused.sig = await signer.sign(signed.ask(home.installation, reused));
    expect(await code(again(reused))).toBe('replayed');
    expect(home.notes).toHaveLength(1);
  });

  it('carries call signals in order and drops stale ones after a reconnect', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([{ operation: 'calls.listen', resource: 'call-1' }, { operation: 'calls.signal', resource: 'call-1' }]);
    const phone = await guest(relay, home);
    await phone.redeem(id, secret);
    const heard = [], signal = (type, sequence, revision = 0) => ({ callId: 'call-1', attemptId: 'a1', role: 'tv', peerId: 'tv', revision, sequence, type, payload: {} });
    let ended = null;
    await phone.subscribe('calls.listen', 'call-1', null, { onEvent: value => heard.push(value.type), onEnd: reason => { ended = reason; } });
    const [tv] = home.streams.signals;
    for (const [index, type] of ['waiting', 'answer', 'candidate'].entries()) tv.publish(signal(type, index));
    await until(() => expect(heard).toEqual(['waiting', 'answer', 'candidate']));
    await phone.request('calls.signal', 'call-1', { ...signal('offer', 0), role: 'phone', peerId: 'phone' });
    expect(home.heard).toHaveLength(1);
    relay.dropAll();
    await until(() => expect(ended).toBe('offline'));
    await until(() => expect(home.streams.signals.size).toBe(0));
    tv.publish(signal('hangup', 3));
    await online(home);
    expect(heard).not.toContain('hangup');
    const current = createCallSignalGuard({ callId: 'call-1', attemptId: 'a1' });
    expect([signal('offer', 0, 1), signal('candidate', 4), signal('offer', 0, 1), signal('candidate', 1, 1), { ...signal('offer', 9, 2), attemptId: 'a0' }].map(current))
      .toEqual([true, false, false, true, false]);
  });

  it('ends streams and access at once when a session is revoked, and does not bring it back', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([{ operation: 'metrics.live', resource: 'workout' }]);
    const signer = await createSigner(), coach = await guest(relay, home, { signer });
    const { session } = await coach.redeem(id, secret);
    const seen = [];
    let ended = null;
    await coach.subscribe('metrics.live', 'workout', null, { onEvent: value => seen.push(value), onEnd: reason => { ended = reason; } });
    const [source] = home.streams.events;
    source.publish({ heartRate: 120 });
    await until(() => expect(seen).toEqual([{ heartRate: 120 }]));
    home.gateway.revoke(session);
    source.publish({ heartRate: 130 });
    await until(() => expect(ended).toBe('session_invalid'));
    expect(seen).toHaveLength(1);
    expect(home.ended).toEqual([session]);
    await outage(relay, home);
    const back = await guest(relay, home, { signer });
    back.session = session;
    expect(await code(back.request('albums.view', 'lake'))).toBe('session_invalid');
  });

  it('ends a lease on time while the relay is unreachable', async () => {
    let clock = Date.now();
    const relay = await start();
    open.push(() => relay.close());
    const home = await household(relay, { now: () => clock });
    await online(home);
    const { id, secret } = await home.invite([{ operation: 'metrics.live', resource: 'workout' }], { lasts: 1000 });
    const coach = await guest(relay, home);
    const { session } = await coach.redeem(id, secret);
    await coach.subscribe('metrics.live', 'workout', null, { onEvent() {} });
    clock += 2000;
    home.link.send = () => false;
    await home.gateway.sweep();
    expect(home.ended).toEqual([session]);
    expect(home.streams.events.size).toBe(0);
  });

  it('holds a slow guest to its credit', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([{ operation: 'metrics.live', resource: 'workout' }, { operation: 'calls.listen', resource: 'call-1' }]);
    const slow = await guest(relay, home), seen = [];
    await slow.redeem(id, secret);
    let ended = null;
    await slow.subscribe('metrics.live', 'workout', null, { credit: 0, onEvent: value => seen.push(value) });
    await slow.subscribe('calls.listen', 'call-1', null, { credit: 0, onEvent: value => seen.push(value), onEnd: reason => { ended = reason; } });
    for (let index = 0; index <= LIMITS.credit; index += 1) {
      for (const set of [home.streams.events, home.streams.signals]) for (const row of set) row.publish(index);
    }
    await until(() => expect(ended).toBe('slow_consumer'));
    expect(seen).toEqual([]);
    expect(home.streams.events.size).toBe(1);
  });

  it('pairs once, with the right code, in time', async () => {
    const relay = await start();
    open.push(() => relay.close());
    const pairing = await relay.allowPairing();
    const wrong = await household(relay, { pairingCode: 'not the code' }), none = await household(relay, { installation: 'home-two', pairingCode: null });
    await until(() => expect(wrong.logs.some(row => row.code === 'pairing_invalid') && none.logs.some(row => row.code === 'not_paired')).toBe(true));
    const right = await household(relay, { pairingCode: pairing });
    await online(right);
    const second = await household(relay, { installation: 'home-three', pairingCode: pairing });
    await until(() => expect(second.logs.some(row => row.code === 'pairing_invalid')).toBe(true));
    const late = await start({ now: () => Date.now() });
    open.push(() => late.close());
    await late.store.put('pairing', { secret: await secretKey('old'), expiresAt: Date.now() - 1 });
    const expired = await household(late, { pairingCode: 'old' });
    await until(() => expect(expired.logs.some(row => row.code === 'pairing_invalid')).toBe(true));
    expect(JSON.stringify([wrong.logs, second.logs])).not.toContain(pairing);
  });

  it('refuses a forged household, an old proof and a relay with another key', async () => {
    const { relay, home } = await setup();
    const forged = await household(relay, { pairingCode: null });
    await until(() => expect(forged.logs.some(row => row.code === 'proof_invalid')).toBe(true));
    const fooled = await household(relay, { installation: 'home-two', relayKey: (await createSigner()).key });
    await until(() => expect(fooled.logs.some(row => row.event === 'connectivity.relay.refused' && row.code === 'proof_invalid')).toBe(true));
    // A proof made for one connection is worth nothing on the next.
    const hello = nonce => ({ type: 'hello', versions: [VERSION], installation: home.installation, key: home.signer.key, nonce, features: [] });
    const nonce = randomId(), first = await raw(relay, 'installation'), next = await raw(relay, 'installation');
    first.send(hello(nonce));
    await until(() => expect(first.got).toHaveLength(1));
    const prove = { type: 'prove', sig: await home.signer.sign(signed.prove({ relay: relay.relay, installation: home.installation, key: home.signer.key, theirs: nonce, nonce: first.got[0].nonce })) };
    next.send(hello(nonce));
    await until(() => expect(next.got).toHaveLength(1));
    next.send(prove);
    await until(() => expect(next.codes()).toEqual(['proof_invalid']));
    expect(home.link.state).toBe('online');
  });

  it('lets only the newest connection speak for a household', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([see('lake', 'title')]);
    const newer = await household(relay, { signer: home.signer, pairingCode: null });
    await online(newer);
    await until(() => expect(home.link.state).not.toBe('online'));
    home.link.stop();
    await online(newer);
    const client = await guest(relay, newer);
    expect(await code(client.redeem(id, secret))).toBe('forbidden');
    expect(await code(client.redeem(...Object.values(await newer.invite([see('lake', 'title')]))))).toBe('accepted');
  });

  it('tells a guest when the household is away', async () => {
    const { relay, home } = await setup();
    const client = await guest(relay, home);
    home.link.stop();
    await until(async () => expect(await code(client.request('albums.view', 'lake'))).toBe('offline'));
    const early = new GuestClient({ open: relay.dial('guest'), installation: 'never-heard-of', installationKey: home.signer.key, signer: await createSigner() });
    open.push(() => early.close());
    expect(await early.connect()).toBe(false);
  });

  it('has no way to name a URL, a path or an unregistered operation', async () => {
    const { relay, home } = await setup();
    const { id, secret } = await home.invite([{ operation: 'http.get', resource: 'http://192.0.2.1/' }]);
    const client = await guest(relay, home);
    await client.redeem(id, secret);
    expect(await code(client.request('http.get', 'http://192.0.2.1/'))).toBe('unknown_operation');
    expect(await code(client.request('http://192.0.2.1/', ''))).toBe('bad_message');
    const other = await raw(relay, 'guest');
    other.send({ type: 'join', versions: [VERSION], installation: home.installation });
    await until(() => expect(other.got).toHaveLength(1));
    other.send({ ...await client.prepare('request', 'albums.view', 'lake'), url: 'http://192.0.2.1/' });
    other.send({ type: 'response', id: 'x', ok: true, sig: 'A'.repeat(86) });
    await until(() => expect(other.codes().length).toBeGreaterThanOrEqual(2));
    expect(new Set(other.codes())).toEqual(new Set(['bad_message']));
  });

  it('refuses an unsupported version and a message over the limit', async () => {
    const { relay, home } = await setup();
    const future = await raw(relay, 'guest');
    future.send({ type: 'join', versions: [99], installation: home.installation });
    await until(() => expect(future.codes()).toEqual(['unsupported_version']));
    await until(() => expect(future.closed()).toBe(true));
    const big = await raw(relay, 'guest');
    big.send('x'.repeat(LIMITS.frameBytes + 1));
    await until(() => expect(big.closed()).toBe(true));
    const { id, secret } = await home.invite(['lake', 'quotes'].map(resource => ({ operation: 'albums.large', resource })));
    const client = await guest(relay, home);
    await client.redeem(id, secret);
    for (const resource of ['lake', 'quotes']) expect(await code(client.request('albums.large', resource))).toBe('too_large');
    expect(home.link.state).toBe('online');
  });

  it('limits how fast one guest can send', async () => {
    const { relay, home } = await setup();
    const flood = await raw(relay, 'guest');
    flood.send({ type: 'join', versions: [VERSION], installation: home.installation });
    await until(() => expect(flood.got).toHaveLength(1));
    for (let index = 0; index < LIMITS.burst * 3; index += 1) flood.send({ type: 'ping', t: index });
    await until(() => expect(flood.codes()).toContain('rate_limited'));
    expect(home.link.state).toBe('online');
  });

  it('changes the household key without a gap, and forgets it on unpairing', async () => {
    const { relay, home } = await setup();
    const next = await createSigner();
    await home.link.rotate(next);
    await outage(relay, home);
    const old = await household(relay, { signer: home.signer, pairingCode: null });
    await until(() => expect(old.logs.some(row => row.code === 'proof_invalid')).toBe(true));
    home.link.unpair();
    await until(async () => expect(await relay.store.get('installation:' + home.installation)).toBeNull());
  });
});

it('keeps working across a gateway that ends every connection after a short time', async () => {
  const relay = await simulatedGateway({ lifetimeMs: 250 });
  open.push(() => relay.close());
  const home = await household(relay), signer = await createSigner();
  await online(home);
  const { id, secret } = await home.invite([{ operation: 'albums.note', resource: 'lake' }]);
  let session = null, sent = null, written = 0;
  for (const stop = Date.now() + 15_000; written < 5 && Date.now() < stop;) {
    const client = new GuestClient({ open: relay.dial('guest'), installation: home.installation, installationKey: home.signer.key, signer });
    try {
      if (!await client.connect()) { client.close(); continue; }
      if (!session) session = (await client.redeem(id, secret)).session;
      client.session = session;
      sent ??= await client.prepare('request', 'albums.note', 'lake', { text: 'note ' + written });
      expect(await client.request('', '', null, { sent })).toEqual({ number: written + 1 });
      written += 1;
      sent = null;
    } catch (error) { if (!['offline', 'expired'].includes(error.code)) throw error; }
    client.close();
  }
  expect(home.notes.map(note => note.text)).toEqual(['note 0', 'note 1', 'note 2', 'note 3', 'note 4']);
}, 20_000);

it('publishes a schema that says what the code checks', () => {
  const schema = JSON.parse(readFileSync(new URL('../portable/relay-v1/messages.schema.json', import.meta.url), 'utf8'));
  const accepts = new Ajv2020({ strict: false }).compile(schema);
  const transcript = JSON.parse(readFileSync(new URL('./transcript.json', import.meta.url), 'utf8'));
  expect(new Set(transcript.map(row => row.message.type))).toEqual(new Set(Object.keys(schema.$defs)));
  for (const { from, message } of transcript) {
    expect(accepts(message), JSON.stringify([message, accepts.errors])).toBe(true);
    expect(read(frame(message), from === 'any' ? undefined : from).message).toEqual(message);
    for (const broken of [{ ...message, extra: 1 }, { ...message, type: 'other' }, ...Object.keys(message).slice(1).map(name => ({ ...message, [name]: { no: 1 } }))]) {
      expect(accepts(broken)).toBe(false);
      expect(read(JSON.stringify(broken)).code).toBe('bad_message');
    }
  }
});

it('stops an owner that was still setting up when its session ended', async () => {
  const signer = await createSigner(), caller = await createSigner(), sent = [];
  let ready, stopped = 0;
  const gateway = new GuestGateway({ installation: 'home', signer, send: message => sent.push(message),
    sessions: { find: async id => ({ id, key: caller.key, expiresAt: Date.now() + 60_000 }) }, access: { decide: async () => ({}) },
    operations: new Map([['metrics.live', { delivery: 'latest', subscribe: () => new Promise(resolve => { ready = () => resolve(() => { stopped += 1; }); }) }]]) });
  const ask = { type: 'subscribe', id: randomId(), session: 'one', operation: 'metrics.live', resource: 'x', deadline: Date.now() + 10_000, body: 'null', credit: 4 };
  const asked = gateway.receive({ ...ask, sig: await caller.sign(signed.ask('home', ask)), via: 'c1' });
  await until(() => expect(ready).toBeTypeOf('function'));
  gateway.revoke('one');
  ready();
  await asked;
  expect(stopped).toBe(1);
  expect(sent.find(message => message.type === 'response')).toMatchObject({ ok: false });
});
