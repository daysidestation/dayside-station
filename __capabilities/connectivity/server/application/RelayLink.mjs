/**
 * The household's outbound connection to its own relay. It proves the installation key
 * afresh each time, trusts only the relay key it was paired with, and reconnects with jitter.
 *
 * open(handlers) returns { send(text), close() } for a new WebSocket to the relay.
 */
import { setTimeout, clearTimeout } from 'node:timers';
import { LIMITS, VERSION, frame, proveSecret, randomId, read, reconnectDelay, secretKey, signed, verify } from '../../portable/relay-v1/protocol.mjs';

const FROM_GUEST = new Set(['request', 'subscribe', 'credit', 'unsubscribe', 'cancel']);
const realTimers = { set: (fn, ms) => { const id = setTimeout(fn, ms); id.unref?.(); return id; }, clear: id => clearTimeout(id) };

export class RelayLink {
  #state = 'offline'; #attempt = 0; #link = null; #retry = null; #beat = null; #heard = 0; #stopped = true; #rotation = null;

  constructor({ open, installation, signer, relay, relayKey, pairingCode = null, receive, onState = () => {}, logger = null,
    now = Date.now, random = Math.random, timers = realTimers }) {
    Object.assign(this, { open, installation, signer, relay, relayKey, pairingCode, receive, onState, logger, now, random, timers });
  }
  get state() { return this.#state; }

  start() { if (this.#stopped) { this.#stopped = false; this.#connect(); } }
  stop() {
    this.#stopped = true;
    this.timers.clear(this.#retry);
    this.#lost(this.#link);
  }
  /** False when there is no current connection. Nothing is queued: stale messages must not arrive later. */
  send(message) {
    if (this.#state !== 'online') return false;
    try { this.#link.socket.send(frame(message)); return true; } catch (error) {
      if (error.code === 'too_large') throw error;
      return false;
    }
  }
  /** Resolves once the relay accepts the new key. The caller stores `next` before calling. */
  async rotate(next) {
    const link = this.#link, facts = signed.rotate({ relay: this.relay, installation: this.installation, epoch: link?.epoch, key: next.key });
    const done = new Promise((resolve, reject) => { this.#rotation = { next, resolve, reject }; });
    if (!this.send({ type: 'rotate', key: next.key, oldSig: await this.signer.sign(facts), newSig: await next.sign(facts) })) {
      this.#rotation = null;
      throw Object.assign(new Error('offline'), { code: 'offline' });
    }
    return done;
  }
  unpair() { this.#stopped = true; return this.send({ type: 'unpair' }); }

  #set(state) { if (state !== this.#state) { this.#state = state; this.onState(state); } }
  #connect() {
    const link = { nonce: randomId(), queue: Promise.resolve(), epoch: null };
    this.#link = link;
    this.#set('connecting');
    link.socket = this.open({
      opened: () => { if (this.#link === link) link.socket.send(frame({ type: 'hello', versions: [VERSION], installation: this.installation, key: this.signer.key, nonce: link.nonce, features: [] })); },
      message: text => { link.queue = link.queue.then(() => this.#link === link && this.#read(link, text)).catch(error => this.#fail(link, error)); },
      closed: () => this.#lost(link),
    });
    this.#watch(link, LIMITS.proveMs * 2);
  }
  #fail(link, error) {
    this.logger?.warn?.('connectivity.relay.refused', { code: error.code ?? 'internal' });
    this.#lost(link);
  }
  #lost(link) {
    if (!link || this.#link !== link) return;
    this.#link = null;
    this.timers.clear(this.#beat);
    this.#rotation?.reject(Object.assign(new Error('offline'), { code: 'offline' }));
    this.#rotation = null;
    try { link.socket?.close(); } catch { /* already closed */ }
    this.#set('offline');
    if (this.#stopped) return;
    const wait = link.waitMs ?? reconnectDelay(this.#attempt++, this.random);
    this.#retry = this.timers.set(() => { if (!this.#stopped) this.#connect(); }, wait);
  }
  // One timer covers the handshake and, once online, the heartbeat.
  #watch(link, ms) {
    this.timers.clear(this.#beat);
    this.#beat = this.timers.set(() => {
      if (this.#link !== link) return;
      if (this.#state !== 'online' || this.now() - this.#heard > ms * 2) return this.#lost(link);
      this.#attempt = 0;
      this.send({ type: 'ping', t: this.now() });
      this.#watch(link, ms);
    }, ms);
  }
  async #read(link, text) {
    const { message: m, code } = read(text);
    this.#heard = this.now();
    if (code) throw Object.assign(new Error(code), { code });
    if (m.type === 'goaway') { link.waitMs = Math.min(m.waitMs, 60_000) + Math.round(this.random() * 1000); return; }
    if (m.type === 'error') {
      // A refused key or code will not get better by trying again quickly.
      if (['not_paired', 'pairing_invalid', 'proof_invalid', 'unsupported_version'].includes(m.code)) this.#attempt = 6;
      return this.logger?.warn?.('connectivity.relay.error', { code: m.code });
    }
    if (m.type === 'challenge') {
      const seen = { relay: this.relay, installation: this.installation, theirs: link.nonce, nonce: m.nonce };
      if (m.version !== VERSION || m.relay !== this.relay || link.proved || !await verify(this.relayKey, signed.challenge(seen), m.sig)) {
        throw Object.assign(new Error('proof_invalid'), { code: 'proof_invalid' });
      }
      link.proved = true;
      const facts = { ...seen, key: this.signer.key };
      link.socket.send(frame({ type: 'prove', sig: await this.signer.sign(signed.prove(facts)),
        ...(this.pairingCode && { pairing: await proveSecret(await secretKey(this.pairingCode), signed.pairing(facts)) }) }));
      return;
    }
    if (m.type === 'ready' && link.proved && this.#state !== 'online') {
      link.epoch = m.epoch;
      this.pairingCode = null;
      this.#set('online');
      return this.#watch(link, m.heartbeatMs);
    }
    if (this.#state !== 'online') return;
    if (m.type === 'rotated' && this.#rotation) {
      const { next, resolve } = this.#rotation;
      this.#rotation = null;
      this.signer = next;
      return resolve();
    }
    if (FROM_GUEST.has(m.type) || m.type === 'gone') return void this.receive(m);
  }
}
