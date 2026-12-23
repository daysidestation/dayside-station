/** The portable relay: one process, one port, WebSockets at /installation and /guest. */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { LIMITS } from '../../portable/relay-v1/protocol.mjs';
import { createRelayCore, memoryStore } from './RelayCore.mjs';

export async function startReferenceRelay({ relay, signer, store = memoryStore(), port = 0, host = '127.0.0.1', limits, now }) {
  const sockets = new Map();
  const core = createRelayCore({ relay, signer, store, limits, now,
    send: (id, text) => { const socket = sockets.get(id); if (socket?.readyState !== 1) return false; socket.send(text); return true; },
    drop: id => sockets.get(id)?.close(1000) });
  const http = createServer((req, res) => { res.statusCode = req.url === '/healthz' ? 200 : 404; res.end(); });
  // One frame above the limit is still read, so the sender hears why it was refused.
  const server = new WebSocketServer({ server: http, maxPayload: (limits?.frameBytes ?? LIMITS.frameBytes) * 4 });
  server.on('connection', (socket, req) => {
    const role = { '/installation': 'installation', '/guest': 'guest' }[req.url];
    if (!role) return socket.close(1008);
    const id = randomUUID();
    sockets.set(id, socket);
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
