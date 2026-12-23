/** The portable relay: one process, one port, WebSockets at /installation and /guest. */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { LIMITS } from '../../portable/relay-v1/protocol.mjs';
import { createRelayCore, memoryStore } from './RelayCore.mjs';
import { admit, answerSetup } from './hosting.mjs';

export async function startReferenceRelay({ relay, signer, store = memoryStore(), port = 0, host = '127.0.0.1', limits, now, setupDigest = null, guestOrigin = null }) {
  const sockets = new Map();
  let guests = 0;
  const core = createRelayCore({ relay, signer, store, limits, now,
    send: (id, text) => { const socket = sockets.get(id); if (socket?.readyState !== 1) return false; socket.send(text); return true; },
    drop: id => sockets.get(id)?.close(1000) });
  const http = createServer(async (req, res) => {
    const { status, body } = await answerSetup({ method: req.method, path: req.url, authorization: req.headers.authorization, setupDigest, relay, signer, store, now });
    res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }).end(body && JSON.stringify(body));
  });
  // One frame above the limit is still read, so the sender hears why it was refused.
  const server = new WebSocketServer({ server: http, maxPayload: (limits?.frameBytes ?? LIMITS.frameBytes) * 4 });
  server.on('connection', (socket, req) => {
    const role = admit({ path: req.url, origin: req.headers.origin, guestOrigin, guests });
    if (!role) return socket.close(1008);
    const id = randomUUID();
    sockets.set(id, socket);
    if (role === 'guest') { guests += 1; socket.once('close', () => { guests -= 1; }); }
    // Messages of one connection are handled in order.
    let queue = core.open(id, role);
    socket.on('message', (data, binary) => { queue = queue.then(() => core.message(id, binary ? null : data.toString())); });
    socket.on('close', () => { sockets.delete(id); queue = queue.then(() => core.close(id)); });
    socket.on('error', () => {});
  });
  await new Promise((resolve, reject) => { http.once('error', reject); http.listen(port, host, resolve); });
  return { port: http.address().port, store, connections: () => [...sockets.keys()], drop: id => sockets.get(id)?.terminate(),
    async close() { for (const socket of sockets.values()) socket.terminate(); await new Promise(resolve => server.close(() => http.close(resolve))); } };
}
