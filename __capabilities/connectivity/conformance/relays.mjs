/** The two relays the suite runs against: a real WebSocket process and a gateway with stateless workers. */
import WebSocket from 'ws';
import { LIMITS, createSigner } from '../portable/relay-v1/protocol.mjs';
import { allowPairing, createRelayCore, memoryStore } from '../services/relay/RelayCore.mjs';
import { startReferenceRelay } from '../services/relay/referenceRelay.mjs';

export async function referenceRelay({ now = Date.now } = {}) {
  const signer = await createSigner(), relay = 'relay.example', store = memoryStore();
  const server = await startReferenceRelay({ relay, signer, store, now });
  return {
    relay, relayKey: signer.key, store, allowPairing: () => allowPairing({ store, now }),
    dial: role => handlers => {
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}/${role}`);
      socket.on('open', handlers.opened).on('message', data => handlers.message(data.toString())).on('close', handlers.closed).on('error', () => {});
      return { send: text => socket.send(text), close: () => socket.close() };
    },
    dropAll() { for (const id of server.connections()) server.drop(id); },
    close: () => server.close(),
  };
}

const DATA = ['request', 'subscribe', 'response', 'event', 'credit', 'close'];
/**
 * Models a managed gateway: every message goes to a new worker that shares only the store, in no
 * promised order. Data messages can arrive twice, connections have a lifetime and frames a hard limit.
 */
export async function simulatedGateway({ now = Date.now, lifetimeMs = Infinity, duplicate = true } = {}) {
  const signer = await createSigner(), relay = 'gateway.example', rows = new Map(), sockets = new Map();
  const pause = () => new Promise(resolve => setTimeout(resolve, Math.random() * 6));
  const slow = memoryStore(rows);
  const store = Object.fromEntries(Object.entries(slow).map(([name, act]) => [name, async (...args) => { await pause(); return act(...args); }]));
  let next = 0, closed = false;
  const worker = () => createRelayCore({ relay, signer, store, now,
    send: async (id, text) => { await pause(); const socket = sockets.get(id); if (!socket) return false; socket.deliver(text); return true; },
    drop: async id => hangUp(id) });
  const twice = text => duplicate && DATA.includes(JSON.parse(text).type);
  function hangUp(id) {
    const socket = sockets.get(id);
    if (!socket) return;
    sockets.delete(id);
    clearTimeout(socket.lifetime);
    void worker().close(id).then(() => socket.handlers.closed());
  }
  return {
    relay, relayKey: signer.key, store, allowPairing: () => allowPairing({ store, now }),
    dial: role => handlers => {
      const id = 'c' + ++next;
      let opened;
      const ready = new Promise(resolve => { opened = resolve; });
      const socket = { handlers, deliver: text => { handlers.message(text); if (twice(text)) setTimeout(() => sockets.has(id) && handlers.message(text), 3); } };
      sockets.set(id, socket);
      if (lifetimeMs < Infinity) socket.lifetime = setTimeout(() => {
        socket.deliver(JSON.stringify({ type: 'goaway', reason: 'expired', waitMs: 0 }));
        hangUp(id);
      }, lifetimeMs);
      void worker().open(id, role).then(() => { opened(); if (!closed) handlers.opened(); });
      return {
        send(text) {
          if (!sockets.has(id)) throw new Error('closed');
          if (Buffer.byteLength(text) > LIMITS.frameBytes) return hangUp(id);
          const pass = () => ready.then(pause).then(() => sockets.has(id) && worker().message(id, text));
          void pass();
          if (Buffer.byteLength(text) < LIMITS.frameBytes && text.startsWith('{') && twice(text)) void pass();
        },
        close: () => hangUp(id),
      };
    },
    dropAll() { for (const id of [...sockets.keys()]) hangUp(id); },
    async close() { closed = true; for (const id of [...sockets.keys()]) hangUp(id); },
  };
}
