/**
 * StreamHub: the Server-Sent Events fan-out to paired Home Assistant
 * instances, scoped by household.
 *
 * Message ids are `<epoch>.<n>`: the epoch is fixed for one hub (one boot),
 * `n` counts up per household. Each household keeps a ring of its last 200
 * messages, so a client that reconnects with `Last-Event-ID` gets what it
 * missed. An id from another boot, one that is behind the ring or ahead of the
 * household, or one that cannot be read gets `event: resync`, and the client
 * re-reads `/state`. Without the epoch, a restart would reset the count and an
 * old id could look current.
 *
 * `hello` and `resync` carry an `id:` line so the client's Last-Event-ID
 * moves with them: the current cursor, or on a replay the cursor the client
 * resumes from (so a replay cut short is asked for again).
 *
 * A `: ping` comment every 25 s keeps proxies from closing an idle stream; the
 * timer (from the injected scheduler's `every`) runs only while a client is
 * attached.
 * A client whose unsent buffer passes 1 MB, or whose write throws, is dropped.
 *
 * In memory, one per process.
 *
 * @module home-assistant-bridge/application/StreamHub
 */
const HEADERS = Object.freeze({
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
});
const MAX_BUFFERED_BYTES = 1024 * 1024;
const LINE_BREAK = /[\r\n]/;

function requireHid(hid, where) {
  if (typeof hid !== 'string' || !hid) throw new TypeError(`StreamHub.${where} requires a household id`);
  return hid;
}
function eventType(type) {
  if (typeof type !== 'string' || !type || LINE_BREAK.test(type)) throw new TypeError('StreamHub message type must be one line of text');
  return type;
}

export class StreamHub {
  #epoch;
  #households = new Map();
  #clients = new Set();
  #scheduler;
  #cancelPing = null;
  #bufferSize;
  #pingMs;

  /**
   * @param {object} deps
   * @param {{every(ms: number, task: Function): Function}} deps.scheduler - IApplicationScheduler
   * @param {string} [deps.epoch] - fixed for this hub; a fresh random one by default
   */
  constructor({ scheduler, epoch, bufferSize = 200, pingMs = 25_000 } = {}) {
    if (typeof scheduler?.every !== 'function') throw new TypeError('StreamHub requires scheduler.every');
    this.#scheduler = scheduler;
    this.#epoch = epoch ?? Math.random().toString(36).slice(2, 10);
    this.#bufferSize = bufferSize;
    this.#pingMs = pingMs;
  }

  /** @returns {() => void} detach; also runs when the response closes */
  attach(res, { hid, pairingId, lastEventId } = {}) {
    const household = this.#household(requireHid(hid, 'attach'));
    const client = { res, hid, pairingId, onClose: null };
    client.onClose = () => this.#drop(client);
    res.writeHead(200, { ...HEADERS });
    res.flushHeaders?.();
    this.#clients.add(client);
    res.on?.('close', client.onClose);

    const current = this.#cursor(household.seq);
    const replay = lastEventId == null || lastEventId === '' ? [] : this.#replayAfter(household, String(lastEventId));
    const resumeFrom = replay?.length ? String(lastEventId) : current;
    this.#write(client, `id: ${resumeFrom}\nevent: hello\ndata: ${JSON.stringify({ cursor: current })}\n\n`);
    if (replay === null) this.#write(client, `id: ${current}\nevent: resync\ndata: {}\n\n`);
    else for (const entry of replay) this.#write(client, entry.frame);
    this.#startPing();
    return client.onClose;
  }

  /** @returns {string} the id given to the message */
  send(message, { hid } = {}) {
    const household = this.#household(requireHid(hid, 'send'));
    const type = eventType(message?.type);
    const id = this.#cursor(++household.seq);
    const entry = { n: household.seq, frame: `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(message)}\n\n` };
    household.ring.push(entry);
    if (household.ring.length > this.#bufferSize) household.ring.shift();
    for (const client of [...this.#clients]) if (client.hid === hid) this.#write(client, entry.frame);
    return id;
  }

  /** Ends and drops every stream of one pairing (on revoke). @returns {number} streams closed */
  disconnect(pairingId) {
    let closed = 0;
    for (const client of [...this.#clients]) {
      if (client.pairingId !== pairingId) continue;
      this.#end(client);
      closed += 1;
    }
    return closed;
  }

  isConnected(pairingId) {
    for (const client of this.#clients) if (client.pairingId === pairingId) return true;
    return false;
  }

  /** Whether any stream of this household is attached. */
  hasClients(hid) {
    for (const client of this.#clients) if (client.hid === hid) return true;
    return false;
  }

  close() {
    for (const client of [...this.#clients]) this.#end(client);
    this.#stopPing();
  }

  #household(hid) {
    let household = this.#households.get(hid);
    if (!household) this.#households.set(hid, household = { seq: 0, ring: [] });
    return household;
  }

  #cursor(n) { return `${this.#epoch}.${n}`; }

  /** The entries after `lastEventId`, or null when the client must resync. */
  #replayAfter(household, lastEventId) {
    const dot = lastEventId.lastIndexOf('.');
    if (dot < 0 || lastEventId.slice(0, dot) !== this.#epoch) return null;
    const digits = lastEventId.slice(dot + 1);
    if (!/^\d+$/.test(digits)) return null;
    const last = Number(digits);
    if (last > household.seq) return null;
    if (last === household.seq) return [];
    if (!household.ring.length || household.ring[0].n > last + 1) return null;
    return household.ring.filter(entry => entry.n > last);
  }

  #write(client, text) {
    // A dropped client's response may have ended: writing to it emits an
    // 'error' nothing handles, which takes the process down.
    if (!this.#clients.has(client)) return;
    try {
      client.res.write(text);
    } catch {
      this.#drop(client);
      return;
    }
    if ((client.res.writableLength ?? 0) > MAX_BUFFERED_BYTES) this.#end(client);
  }

  #end(client) {
    this.#drop(client);
    try { client.res.end(); } catch { /* already gone */ }
  }

  #drop(client) {
    if (!this.#clients.delete(client)) return;
    client.res.off?.('close', client.onClose);
    if (!this.#clients.size) this.#stopPing();
  }

  #startPing() {
    if (this.#cancelPing || !this.#clients.size) return;
    this.#cancelPing = this.#scheduler.every(this.#pingMs, () => {
      for (const client of [...this.#clients]) this.#write(client, ': ping\n\n');
    });
  }

  #stopPing() {
    this.#cancelPing?.();
    this.#cancelPing = null;
  }
}
export default StreamHub;
