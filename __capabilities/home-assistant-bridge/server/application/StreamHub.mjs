/**
 * StreamHub: the Server-Sent Events fan-out to paired Home Assistant
 * instances. Every message gets a monotonic integer id and is kept in a ring
 * of the last 200, so a client that reconnects with `Last-Event-ID` gets what
 * it missed. A client that is behind the ring, ahead of the hub (the server
 * restarted and the sequence began again) or sends an id it cannot read gets
 * `event: resync` and re-reads `/state`. A `: ping` comment every 25 s keeps
 * proxies from closing an idle stream; the timer runs only while a client is
 * attached and never holds the process open.
 *
 * In memory, one per process: the sequence restarts with the server.
 *
 * @module home-assistant-bridge/application/StreamHub
 */

const HEADERS = Object.freeze({
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
});

const frame = ({ id, type, data }) => `id: ${id}\nevent: ${type}\ndata: ${data}\n\n`;

export class StreamHub {
  #seq = 0;
  #ring = [];
  #clients = new Set();
  #timer = null;
  #bufferSize;
  #pingMs;

  constructor({ bufferSize = 200, pingMs = 25_000 } = {}) {
    this.#bufferSize = bufferSize;
    this.#pingMs = pingMs;
  }

  /** @returns {() => void} detach; also runs when the response closes */
  attach(res, { pairingId, lastEventId } = {}) {
    const client = { res, pairingId };
    res.writeHead(200, { ...HEADERS });
    res.flushHeaders?.();
    this.#clients.add(client);
    const detach = () => this.#drop(client);
    res.on?.('close', detach);

    this.#write(client, `event: hello\ndata: ${JSON.stringify({ seq: this.#seq })}\n\n`);
    if (lastEventId != null && lastEventId !== '') {
      const replay = this.#replayAfter(lastEventId);
      if (replay === null) this.#write(client, 'event: resync\ndata: {}\n\n');
      else for (const entry of replay) this.#write(client, frame(entry));
    }
    this.#startPing();
    return detach;
  }

  /** @returns {number} the id given to the message */
  send(message) {
    const entry = { id: ++this.#seq, type: message.type, data: JSON.stringify(message) };
    this.#ring.push(entry);
    if (this.#ring.length > this.#bufferSize) this.#ring.shift();
    const text = frame(entry);
    for (const client of [...this.#clients]) this.#write(client, text);
    return entry.id;
  }

  close() {
    for (const client of [...this.#clients]) {
      this.#drop(client);
      try { client.res.end(); } catch { /* already gone */ }
    }
    this.#stopPing();
  }

  /** The entries after `lastEventId`, or null when the client must resync. */
  #replayAfter(lastEventId) {
    const last = Number(lastEventId);
    if (!Number.isInteger(last) || last < 0 || last > this.#seq) return null;
    if (last === this.#seq) return [];
    if (!this.#ring.length || this.#ring[0].id > last + 1) return null;
    return this.#ring.filter(entry => entry.id > last);
  }

  #write(client, text) {
    try {
      client.res.write(text);
    } catch {
      this.#drop(client);
    }
  }

  #drop(client) {
    this.#clients.delete(client);
    if (!this.#clients.size) this.#stopPing();
  }

  #startPing() {
    if (this.#timer || !this.#clients.size) return;
    this.#timer = setInterval(() => {
      for (const client of [...this.#clients]) this.#write(client, ': ping\n\n');
    }, this.#pingMs);
    this.#timer.unref?.();
  }

  #stopPing() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }
}
export default StreamHub;
