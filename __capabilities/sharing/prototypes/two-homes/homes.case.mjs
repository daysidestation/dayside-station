/** Starts households, relays and a guest page host for the tests here. Everything is synthetic and local. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { randomId, secretKey } from '../../../connectivity/portable/public.mjs';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const firstLine = child => new Promise((resolve, reject) => {
  let text = '';
  child.stdout.on('data', part => { text += part; if (text.includes('\n')) resolve(JSON.parse(text.split('\n')[0])); });
  child.once('exit', code => reject(new Error('stopped with ' + code)));
});
const run = async (file, env) => {
  const child = spawn(process.execPath, [here(file)], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const gone = new Promise(resolve => child.once('exit', resolve));
  return { ready: await firstLine(child), stop: async (signal = 'SIGTERM') => { child.kill(signal); await gone; } };
};

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length); body.copy(out, 4);
  out.writeUInt32BE((body.reduce((c, byte) => crcTable[(c ^ byte) & 255] ^ c >>> 8, 0xffffffff) ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
};
/** A small plain picture, so no real photograph is needed. */
export function picture([r, g, b], width = 48, height = 32) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

export async function startHome(folder, name, data = {}) {
  mkdirSync(folder, { recursive: true });
  for (const [file, value] of Object.entries(data)) writeFileSync(join(folder, file + '.json'), JSON.stringify(value));
  const child = await run('./station.mjs', { HOME_NAME: name, DATA_DIR: folder });
  const tell = async (...call) => {
    const answer = await fetch('http://127.0.0.1:' + child.ready.control, { method: 'POST', body: JSON.stringify(call) });
    const value = await answer.json();
    if (!answer.ok) throw new Error(value.error);
    return value;
  };
  return { folder, tell, stop: child.stop, log: () => readFileSync(join(folder, 'log'), 'utf8') };
}

/** The container's own program. The same folder and token bring the same relay back. */
export async function containerRelay({ folder, name = 'relay.example', token = randomId(32), port = 0, guestOrigin = '' }) {
  const child = await run('../../../connectivity/services/relay/container/serve.mjs',
    { RELAY_NAME: name, SETUP_DIGEST: await secretKey(token), GUEST_ORIGIN: guestOrigin, DATA_DIR: folder, PORT: String(port), HOST: '127.0.0.1' });
  const url = 'http://127.0.0.1:' + child.ready.port;
  return { url: url.replace('http', 'ws'), port: child.ready.port, stop: child.stop, token,
    pair: async (authorization = 'Bearer ' + token) => fetch(url + '/pairing', { method: 'POST', headers: { authorization } }) };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.json': 'application/json' };
const PAGE = new Map(['guest/album.html', 'guest/album.mjs'].map(path => ['/sharing/' + path, '../../' + path]));
for (const path of ['portable/public.mjs', 'portable/relay-v1/GuestClient.mjs', 'portable/relay-v1/protocol.mjs', 'portable/relay-v1/messages.schema.json']) PAGE.set('/connectivity/' + path, '../../../connectivity/' + path);
/** Serves only the guest page's own files, as a static host would. */
export async function guestPage() {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url + JSON.stringify(req.headers));
    const file = PAGE.get(req.url);
    if (!file) return res.writeHead(404).end();
    return res.writeHead(200, { 'Content-Type': TYPES[extname(file)] }).end(readFileSync(here(file)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, seen, link: value => origin + '/sharing/guest/album.html#' + encodeURIComponent(JSON.stringify(value)), stop: () => new Promise(resolve => server.close(resolve)) };
}
