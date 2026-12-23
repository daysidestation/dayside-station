/**
 * Runs the Cloudflare relay in Cloudflare's own runtime on this machine. Set MINIFLARE to a folder
 * with `miniflare` and `esbuild` installed. Nothing here contacts Cloudflare.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { randomId, secretKey } from '../portable/relay-v1/protocol.mjs';

const entry = `
import worker, { Relay as Base } from './worker.mjs';
/** The suite also looks inside the store. A deployed relay has no such route. */
export class Relay extends Base {
  async fetch(request) {
    if (new URL(request.url).pathname !== '/suite') return super.fetch(request);
    const [name, ...args] = await request.json();
    if (name === 'dropAll') { for (const socket of this.state.getWebSockets()) socket.close(1012); return Response.json(null); }
    return Response.json(await this.store[name](...args) ?? null);
  }
}
export default worker;`;
let bundle = null;

export async function cloudflareRelay({ folder = process.env.MINIFLARE, guestOrigin = '' } = {}) {
  const need = createRequire(folder + '/'), { Miniflare, convertV4MiniflareOptions: options = value => value } = need('miniflare');
  bundle ??= need('esbuild').build({ stdin: { contents: entry, resolveDir: fileURLToPath(new URL('../services/relay/cloudflare/', import.meta.url)), sourcefile: 'suite.mjs' },
    bundle: true, write: false, format: 'esm', target: 'es2022' }).then(built => built.outputFiles[0].text);
  const relay = 'cloudflare.example', token = randomId(32);
  const server = new Miniflare(options({ modules: true, script: await bundle, compatibilityDate: '2026-12-01', host: '127.0.0.1', port: 0,
    durableObjects: { RELAY: { className: 'Relay', useSQLite: true } }, bindings: { RELAY_NAME: relay, SETUP_DIGEST: await secretKey(token), GUEST_ORIGIN: guestOrigin } }));
  const url = await server.ready;
  const inside = async (...call) => (await fetch(new URL('/suite', url), { method: 'POST', body: JSON.stringify(call) })).json();
  const pair = async (authorization = 'Bearer ' + token) => fetch(new URL('/pairing', url), { method: 'POST', headers: { authorization } });
  const { relayKey } = await (await pair()).json();
  return {
    relay, relayKey, url, pair, allowPairing: async () => (await (await pair()).json()).code,
    store: { get: key => inside('get', key), put: (key, value) => inside('put', key, value) },
    dial: role => handlers => {
      const socket = new WebSocket(new URL('/' + role, url));
      socket.on('open', handlers.opened).on('message', data => handlers.message(data.toString())).on('close', handlers.closed).on('error', () => {});
      return { send: text => socket.send(text), close: () => socket.close() };
    },
    dropAll: () => inside('dropAll'),
    close: () => server.dispose(),
  };
}
