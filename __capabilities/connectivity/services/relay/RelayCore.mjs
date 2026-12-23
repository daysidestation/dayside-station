/**
 * The public side of the relay protocol. It keeps nothing in memory between messages:
 * every fact is in the shared store, so any worker can handle any message.
 *
 * store: get, put, delete, and update(key, fn), which must be atomic for one key.
 * send(connection, text) and drop(connection) reach a connection held by any worker.
 */
import { LIMITS, VERSION, checkSecret, frame, randomId, read, secretKey, signed, verify } from '../../portable/relay-v1/protocol.mjs';

const TO_INSTALLATION = new Set(['request', 'subscribe', 'credit', 'unsubscribe', 'cancel']);
const TO_GUEST = new Set(['response', 'event', 'close']);
const refuse = code => Object.assign(new Error(code), { code });

/** Lets one installation pair, once, within the time limit. Returns the code to show the owner. */
export async function allowPairing({ store, now = Date.now }) {
  const code = randomId(16);
  await store.put('pairing', { secret: await secretKey(code), expiresAt: now() + LIMITS.pairingMs });
  return code;
}

export function createRelayCore({ relay, signer, store, send, drop, now = Date.now, limits = {} }) {
  const limit = { ...LIMITS, ...limits };
  const conn = id => 'connection:' + id, home = id => 'installation:' + id, guests = id => 'guests:' + id;
  const tell = async (id, message) => { try { return await send(id, frame(message)) !== false; } catch { return false; } };
  const tellGuests = async (installation, online) => {
    const { ids = [] } = await store.get(guests(installation)) ?? {};
    await Promise.all(ids.map(id => tell(id, { type: 'status', online, time: now(), frameBytes: limit.frameBytes })));
  };
  const current = async (id, row) => (await store.get(home(row.installation)))?.connection === id;

  async function allow(id) {
    let ok = true;
    const row = await store.update(conn(id), value => {
      if (!value) return value;
      const tokens = Math.min(limit.burst, (value.tokens ?? limit.burst) + (now() - (value.at ?? now())) / 1000 * limit.perSecond);
      ok = tokens >= 1;
      return { ...value, tokens: ok ? tokens - 1 : tokens, at: now() };
    });
    if (!row) throw refuse('expired');
    if (!ok) throw refuse('rate_limited');
    return row;
  }

  const installation = {
    async hello(id, row, m) {
      if (row.state !== 'new') throw refuse('bad_message');
      if (!m.versions.includes(VERSION)) throw refuse('unsupported_version');
      const nonce = randomId();
      await store.update(conn(id), value => value && { ...value, state: 'proving', installation: m.installation, key: m.key, theirs: m.nonce, nonce, proveBy: now() + limit.proveMs });
      await tell(id, { type: 'challenge', version: VERSION, relay, nonce,
        sig: await signer.sign(signed.challenge({ relay, installation: m.installation, theirs: m.nonce, nonce })) });
    },
    async prove(id, row, m) {
      if (row.state !== 'proving' || now() > row.proveBy) throw refuse('proof_invalid');
      const facts = { relay, installation: row.installation, key: row.key, theirs: row.theirs, nonce: row.nonce };
      if (!await verify(row.key, signed.prove(facts), m.sig)) throw refuse('proof_invalid');
      if (m.pairing) {
        const offer = await store.get('pairing');
        if (!offer || now() > offer.expiresAt || !await checkSecret(offer.secret, signed.pairing(facts), m.pairing)) throw refuse('pairing_invalid');
        let mine = false;
        await store.update('pairing', value => { mine = value?.secret === offer.secret; return mine ? null : value; });
        if (!mine || await store.get(home(row.installation))) throw refuse('pairing_invalid');
        await store.put(home(row.installation), { key: row.key, epoch: 0, connection: null });
      }
      let earlier = null, known = false;
      const record = await store.update(home(row.installation), value => {
        known = value?.key === row.key;
        if (!known) return value;
        earlier = value.connection;
        return { ...value, epoch: value.epoch + 1, connection: id };
      });
      if (!known) throw refuse(record ? 'proof_invalid' : 'not_paired');
      await store.update(conn(id), value => value && { ...value, state: 'ready' });
      if (earlier && earlier !== id) { await tell(earlier, { type: 'goaway', reason: 'superseded', waitMs: 0 }); await drop(earlier); }
      await tell(id, { type: 'ready', epoch: record.epoch, time: now(), frameBytes: limit.frameBytes, heartbeatMs: limit.heartbeatMs, features: [] });
      await tellGuests(row.installation, true);
    },
    async rotate(id, row, m) {
      const record = await store.get(home(row.installation));
      const parts = signed.rotate({ relay, installation: row.installation, epoch: record.epoch, key: m.key });
      if (!await verify(record.key, parts, m.oldSig) || !await verify(m.key, parts, m.newSig)) throw refuse('proof_invalid');
      await store.update(home(row.installation), value => value?.connection === id ? { ...value, key: m.key } : value);
      await tell(id, { type: 'rotated' });
    },
    async unpair(id, row) {
      await store.delete(home(row.installation));
      await tellGuests(row.installation, false);
      await drop(id);
    },
  };

  async function fromInstallation(id, row, m) {
    if (['hello', 'prove'].includes(m.type)) return installation[m.type](id, row, m);
    if (row.state !== 'ready' || !await current(id, row)) throw refuse('superseded');
    if (installation[m.type]) return installation[m.type](id, row, m);
    if (!TO_GUEST.has(m.type) || !m.via) throw refuse('bad_message');
    const guest = await store.get(conn(m.via));
    if (guest?.role !== 'guest' || guest.installation !== row.installation) return;
    const { via: _via, ...answer } = m;
    await tell(m.via, answer);
  }

  async function fromGuest(id, row, m) {
    if (m.type === 'join') {
      if (row.state !== 'new') throw refuse('bad_message');
      if (!m.versions.includes(VERSION)) throw refuse('unsupported_version');
      const record = await store.get(home(m.installation));
      // The same answer for an unknown household and one that is away.
      await store.update(conn(id), value => value && { ...value, state: 'ready', installation: m.installation });
      await store.update(guests(m.installation), value => ({ ids: [...new Set([...(value?.ids ?? []), id])] }));
      return tell(id, { type: 'status', online: Boolean(record?.connection), time: now(), frameBytes: limit.frameBytes });
    }
    if (row.state !== 'ready' || !TO_INSTALLATION.has(m.type)) throw refuse('bad_message');
    const record = await store.get(home(row.installation));
    // `via` is always ours: a guest cannot speak for another connection.
    if (!record?.connection || !await tell(record.connection, { ...m, via: id })) throw refuse('offline');
  }

  return {
    open: (id, role) => store.put(conn(id), { role, state: 'new' }),
    async message(id, text) {
      let m;
      try {
        const row = await allow(id), parsed = read(text, row.role);
        if (parsed.code) { m = parsed.id && { id: parsed.id }; throw refuse(parsed.code); }
        m = parsed.message;
        if (m.type === 'pong') return;
        if (m.type === 'ping') return void await tell(id, { type: 'pong', t: m.t });
        await (row.role === 'guest' ? fromGuest : fromInstallation)(id, row, m);
      } catch (error) {
        await tell(id, { type: 'error', ...(m?.id && { id: m.id }), code: error.code ?? 'internal' });
        // A private connection that breaks a rule is closed. A guest keeps its connection unless the frame was unusable.
        const row = await store.get(conn(id));
        if (!row || row.role === 'installation' && error.code !== 'rate_limited' || ['too_large', 'unsupported_version'].includes(error.code)) await drop(id);
      }
    },
    async close(id) {
      const row = await store.get(conn(id));
      await store.delete(conn(id));
      if (!row?.installation) return;
      if (row.role === 'guest') {
        await store.update(guests(row.installation), value => ({ ids: (value?.ids ?? []).filter(other => other !== id) }));
        const record = await store.get(home(row.installation));
        if (record?.connection && row.state === 'ready') await tell(record.connection, { type: 'gone', via: id });
        return;
      }
      let was = false;
      await store.update(home(row.installation), value => {
        was = value?.connection === id;
        return was ? { ...value, connection: null } : value;
      });
      if (was) await tellGuests(row.installation, false);
    },
  };
}

/** Enough for one process. A provider adapter supplies its own. */
export function memoryStore(rows = new Map()) {
  const copy = value => value === undefined || value === null ? null : JSON.parse(JSON.stringify(value));
  return {
    get: async key => copy(rows.get(key)),
    put: async (key, value) => { rows.set(key, copy(value)); },
    delete: async key => { rows.delete(key); },
    async update(key, change) {
      const next = change(copy(rows.get(key)));
      if (next === null || next === undefined) rows.delete(key); else rows.set(key, copy(next));
      return copy(next);
    },
  };
}
