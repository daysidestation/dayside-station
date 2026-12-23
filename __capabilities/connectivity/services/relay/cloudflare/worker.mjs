/**
 * The relay on Cloudflare. One Durable Object holds every socket of one household's relay and sleeps
 * between messages. Facts about a socket stay with the socket. Pairing and keys are in the object's storage.
 */
import { createRelayCore } from '../RelayCore.mjs';
import { admit, answerSetup, relaySigner } from '../hosting.mjs';

const SOCKET = 'connection:', GUESTS = 'guests:';

export class Relay {
  #awake = new Map(); #queues = new Map(); #ready = null;
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.store = this.#createStore();
  }
  #socket(id) { return this.#awake.get(id) ?? this.state.getWebSockets(id)[0] ?? null; }
  #open(id) { const socket = this.#socket(id); return socket?.readyState === 1 ? socket : null; }
  /** Reads and writes here never wait, so `update` cannot be interrupted. */
  #createStore() {
    const kv = this.state.storage.kv;
    const get = key => {
      if (key.startsWith(SOCKET)) return this.#socket(key.slice(SOCKET.length))?.deserializeAttachment()?.row ?? null;
      const value = kv.get(key) ?? null;
      // An object that was moved or updated loses its sockets without being told.
      return value && key.startsWith(GUESTS) ? { ids: value.ids.filter(id => this.#open(id)) } : value;
    };
    const put = (key, value) => {
      if (key.startsWith(SOCKET)) { const id = key.slice(SOCKET.length); this.#socket(id)?.serializeAttachment({ id, row: value }); } else if (value === null) kv.delete(key); else kv.put(key, value);
    };
    return { get: async key => get(key), put: async (key, value) => put(key, value), delete: async key => put(key, null),
      update: async (key, change) => { const next = change(get(key)) ?? null; put(key, next); return next; } };
  }
  #start() {
    this.#ready ??= relaySigner(this.store).then(signer => ({ signer, core: createRelayCore({ relay: this.env.RELAY_NAME, signer, store: this.store,
      send: (id, text) => { const socket = this.#open(id); if (!socket) return false; socket.send(text); return true; },
      drop: id => { this.#open(id)?.close(1000); void this.#inOrder(id, core => core.close(id)); } }) }));
    return this.#ready;
  }
  /** Messages of one connection are handled in order. */
  #inOrder(id, act) {
    const next = (this.#queues.get(id) ?? Promise.resolve()).then(async () => act((await this.#start()).core)).catch(() => {});
    this.#queues.set(id, next);
    return next.finally(() => { if (this.#queues.get(id) === next) { this.#queues.delete(id); this.#awake.delete(id); } });
  }
  #handle(socket, act) {
    const { id } = socket.deserializeAttachment();
    this.#awake.set(id, socket);
    return this.#inOrder(id, core => act(core, id));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      const { signer } = await this.#start();
      const { status, body } = await answerSetup({ method: request.method, path: url.pathname, authorization: request.headers.get('Authorization'),
        setupDigest: this.env.SETUP_DIGEST, relay: this.env.RELAY_NAME, signer, store: this.store });
      return new Response(body && JSON.stringify(body), { status, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } });
    }
    const role = admit({ path: url.pathname, origin: request.headers.get('Origin'), guestOrigin: this.env.GUEST_ORIGIN, guests: this.state.getWebSockets('guest').length });
    if (!role) return new Response(null, { status: 403 });
    const { 0: client, 1: server } = new WebSocketPair(), id = crypto.randomUUID();
    this.state.acceptWebSocket(server, [id, role]);
    server.serializeAttachment({ id, row: null });
    await this.#handle(server, core => core.open(id, role));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(socket, data) { return this.#handle(socket, (core, id) => core.message(id, typeof data === 'string' ? data : null)); }
  webSocketClose(socket) { return this.#handle(socket, (core, id) => core.close(id)); }
  webSocketError(socket) { return this.webSocketClose(socket); }
}

export default {
  fetch: (request, env) => env.RELAY.get(env.RELAY.idFromName('relay')).fetch(request),
};
