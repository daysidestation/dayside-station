/** The guest's side, for a browser or for another household's server. Checks every household signature. */
import { LIMITS, VERSION, frame, proveSecret, randomId, read, secretKey, signed, verify } from './protocol.mjs';

const GAP_MS = 5000;
const failure = (code, by) => Object.assign(new Error(code), { code, by });

export class GuestClient {
  #socket = null; #waiting = new Map(); #streams = new Map(); #status = null; #offset = 0; session = 'none';

  /** open(handlers) as in RelayLink. `installationKey` comes from the invitation link or the peer record. */
  constructor({ open, installation, installationKey, signer, now = Date.now, onStatus = () => {} }) {
    Object.assign(this, { open, installation, installationKey, signer, now, onStatus });
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.#status = { resolve, reject };
      this.#socket = this.open({
        opened: () => this.#send({ type: 'join', versions: [VERSION], installation: this.installation }),
        message: text => void this.#read(text),
        closed: () => { this.#lost(); reject(failure('offline', 'relay')); },
      });
    });
  }
  close() { this.#socket?.close(); }

  async redeem(invitation, secret) {
    const proof = await proveSecret(await secretKey(secret), signed.redeem({ installation: this.installation, invitation, key: this.signer.key }));
    const opened = await this.request('session.open', '', { invitation, key: this.signer.key, proof });
    this.session = opened.session;
    return opened;
  }
  /** `sent` lets a caller repeat exactly the same request after a lost connection. */
  async request(operation, resource, input = null, { sent = null, timeoutMs = 10_000 } = {}) {
    const message = sent ?? await this.prepare('request', operation, resource, input);
    return this.#ask(message, timeoutMs);
  }
  async prepare(type, operation, resource, input = null, extra = {}) {
    const message = { type, id: randomId(), session: this.session, operation, resource,
      deadline: this.now() + this.#offset + LIMITS.deadlineMs / 2, body: JSON.stringify(input), ...extra };
    return { ...message, sig: await this.signer.sign(signed.ask(this.installation, message)) };
  }
  async subscribe(operation, resource, input, { credit = 16, onEvent, onEnd = () => {} }) {
    const message = await this.prepare('subscribe', operation, resource, input, { credit });
    const stream = { onEvent, onEnd, seq: 0, owed: 0, credit, held: new Map(), gap: null };
    this.#streams.set(message.id, stream);
    try { await this.#ask(message, 10_000); } catch (error) { this.#streams.delete(message.id); throw error; }
    return { id: message.id, stop: () => { this.#streams.delete(message.id); this.#send({ type: 'unsubscribe', id: message.id }); } };
  }

  #send(message) { this.#socket.send(frame(message)); }
  #ask(message, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#waiting.delete(message.id); reject(failure('expired', 'relay')); }, timeoutMs);
      this.#waiting.set(message.id, { resolve, reject, timer });
      try { this.#send(message); } catch (error) { this.#settle(message.id, () => reject(failure(error.code ?? 'offline', 'relay'))); }
    });
  }
  #settle(id, act) {
    const row = this.#waiting.get(id);
    if (!row) return;
    this.#waiting.delete(id);
    clearTimeout(row.timer);
    act(row);
  }
  #lost(code = 'offline') {
    for (const id of [...this.#waiting.keys()]) this.#settle(id, row => row.reject(failure(code, 'relay')));
    for (const [id, stream] of this.#streams) { this.#streams.delete(id); stream.onEnd(code); }
  }
  async #read(text) {
    const { message: m } = read(text);
    if (!m) return;
    if (m.type === 'status') {
      this.#offset = m.time - this.now();
      if (!m.online) this.#lost();
      this.#status?.resolve(m.online);
      return this.onStatus(m.online);
    }
    if (m.type === 'error') {
      if (m.id) return this.#settle(m.id, row => row.reject(failure(m.code, 'relay')));
      return this.#status?.reject(failure(m.code, 'relay'));
    }
    if (!['response', 'event', 'close'].includes(m.type)
      || !await verify(this.installationKey, signed[m.type](this.installation, m), m.sig)) return;
    if (m.type === 'response') return this.#settle(m.id, row => m.ok ? row.resolve(JSON.parse(m.body)) : row.reject(failure(m.code, 'household')));
    const stream = this.#streams.get(m.id);
    if (!stream) return;
    if (m.type === 'close') { this.#streams.delete(m.id); return stream.onEnd(m.code); }
    if (m.seq <= stream.seq) return;
    stream.held.set(m.seq, m.body);
    for (let body; (body = stream.held.get(stream.seq + 1)) !== undefined;) {
      stream.held.delete(++stream.seq);
      stream.owed += 1;
      stream.onEvent(JSON.parse(body), stream.seq);
    }
    if (stream.owed >= stream.credit / 2) { this.#send({ type: 'credit', id: m.id, add: stream.owed }); stream.owed = 0; }
    clearTimeout(stream.gap);
    if (stream.held.size) stream.gap = setTimeout(() => { if (this.#streams.delete(m.id)) stream.onEnd('offline'); }, GAP_MS);
  }
}
