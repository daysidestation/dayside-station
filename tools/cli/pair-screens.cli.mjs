#!/usr/bin/env node
/**
 * Pairs screens this computer already reaches over ADB or SSH, or that are on it (a Mac app, Dispatch in a
 * browser). No code, and nobody at the screen. Each screen makes its own key, and only the public half travels.
 * __docs/reference/iam/shared-screens.md
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { parse } from 'yaml';

const usage = `Usage: pair-screens <fleet file> [screen...] [--again]
--again pairs a screen that already works, for example to change its areas.`;
const SAFE = { id: /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/, key: /^[A-Za-z0-9+/]{80,200}={0,2}$/, areas: /^[a-z-]+(:use)?(,[a-z-]+(:use)?)*$/, app: /^\/[^\0\n]+\.app$/,
  package: /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/, host: /^[A-Za-z0-9][A-Za-z0-9_.@:-]*$/ };
const check = (kind, value, what) => {
  if (typeof value !== 'string' || !SAFE[kind].test(value)) throw new Error(`${what} is missing or not valid`);
  return value;
};

// ADB and SSH both hand their arguments to a shell on the other side. Everything
// that reaches one is checked against SAFE first.
const overAdb = (run, { adb, package: name }) => {
  const serial = check('host', adb, 'adb address'), app = check('package', name, 'package');
  const send = async (action, extras = []) => {
    const { stdout } = await run('adb', ['-s', serial, 'shell', 'am', 'broadcast', '-n', `${app}/dev.daysidestation.dayside.shell.PairControl`,
      '-a', 'dayside.station.' + action, ...extras]);
    return /result=1, data="([^"]*)"/.exec(stdout)?.[1] ?? null;
  };
  return {
    works: async () => await send('CHECK') === 'paired',
    offer: () => send('OFFER'),
    accept: async ({ householdId, credentialId }) => await send('ACCEPT', ['--es', 'household', householdId, '--es', 'credential', credentialId]) === 'paired',
  };
};

const overSsh = (run, { ssh, socket = '/run/dayside-kiosk/control.sock' }) => {
  const host = check('host', ssh, 'ssh host');
  if (!/^\/[A-Za-z0-9_./-]+$/.test(socket)) throw new Error('socket is not valid');
  const send = async (action, body = {}) => {
    const { stdout } = await run('ssh', [host, `curl -sf --max-time 30 --unix-socket ${socket} -d '${JSON.stringify(body)}' http://terminal/station/${action}`]);
    return JSON.parse(stdout);
  };
  return {
    works: async () => (await send('check')).paired,
    offer: async () => (await send('offer')).publicKey,
    accept: async granted => (await send('accept', granted)).paired,
  };
};

/** The app on this Mac, run as a command. Its key is made in this Mac's Secure Enclave. */
const onThisMac = (run, { mac }, id) => {
  const app = check('app', mac, 'mac app');
  const send = async (...args) => JSON.parse((await run(app + '/Contents/MacOS/StationMenu', ['--station', ...args])).stdout);
  return {
    works: async () => (await send('check', id)).paired,
    offer: async () => (await send('offer')).publicKey,
    accept: async ({ householdId, credentialId }) => (await send('accept', id, householdId, credentialId)).paired,
  };
};

/**
 * Dispatch, unpacked in a folder on this computer. It starts talking to us when somebody next opens it: a page of our
 * own stands on this computer only, at an address nobody else knows, and that address waits beside its files.
 */
const inBrowser = async ({ chrome: folder }, id, { again, wait, log }) => {
  if (typeof folder !== 'string' || !folder.startsWith('/')) throw new Error('chrome is missing or not valid');
  if (JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')).name !== 'Dayside Dispatch') throw new Error('That folder does not hold Dayside Dispatch');
  const file = join(folder, 'pair.json'), path = '/' + randomUUID();
  const heard = [];
  let hear = null, reply = null;
  const next = () => (heard.length ? Promise.resolve(heard.shift()) : new Promise(done => { hear = done; }));
  const server = createServer((req, res) => {
    const origin = req.headers.origin ?? '';
    // A web page can reach this port too. It has another origin and does not know the path.
    if (req.url !== path || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return res.writeHead(404).end();
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type', 'Content-Type': 'application/json' };
    if (req.method !== 'POST') return res.writeHead(204, headers).end();
    let body = '';
    req.on('data', part => { body += part; if (body.length > 4096) req.destroy(); });
    return req.on('end', () => {
      let said;
      try { said = JSON.parse(body); } catch { return res.writeHead(400, headers).end(); }
      reply = answer => res.writeHead(200, headers).end(JSON.stringify(answer));
      if (hear) { hear(said); hear = null; } else heard.push(said);
    });
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const close = () => { server.closeAllConnections(); server.close(); try { unlinkSync(file); } catch { /* already gone */ } };
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(fail, wait, new Error('nobody opened Dispatch in time')); });
  const listen = () => Promise.race([next(), late]);
  writeFileSync(file, JSON.stringify({ installer: `http://127.0.0.1:${server.address().port}${path}` }));
  log(`${id}: press the Dispatch button in the browser`);
  let first = null;
  return {
    works: async () => { first = await listen(); if (!first.works) return false; reply({ again: false }); return true; },
    async offer() {
      first ??= await listen();
      if (first.works) { reply({ again: true }); first = await listen(); }
      return first.publicKey;
    },
    async accept(granted) { reply({ ...granted, id }); const { paired } = await listen(); reply({}); return paired === true; },
    async close() { clearTimeout(timer); late.catch(() => {}); await new Promise(done => { setTimeout(done, 100); }); close(); },
  };
};

export async function pairScreens({ fleet, only = [], again = false, run, log = () => {}, wait = 600_000 }) {
  const { server, screens = {} } = fleet ?? {};
  if (!Array.isArray(server) || !server.length || !server.every(part => typeof part === 'string')) throw new Error('The fleet file needs a server command');
  const unknown = only.filter(id => !Object.hasOwn(screens, id));
  if (unknown.length) throw new Error(`Not in the fleet file: ${unknown.join(', ')}`);
  const failed = [];
  for (const id of only.length ? only : Object.keys(screens)) {
    let screen = null;
    try {
      const row = screens[id] ?? {};
      check('id', id, 'name');
      const areas = row.areas === undefined ? [] : ['--areas', check('areas', row.areas, 'areas')];
      screen = row.chrome ? await inBrowser(row, id, { again, wait, log }) : row.mac ? onThisMac(run, row, id) : row.adb ? overAdb(run, row) : overSsh(run, row);
      if (!again && await screen.works()) { log(`${id}: already paired`); continue; }
      const key = check('key', await screen.offer(), 'The key from the screen');
      const { stdout } = await run(server[0], [...server.slice(1), 'node', 'tools/cli/screen-key.cli.mjs', 'pair', id, '--key', key, ...areas]);
      const { householdId, credentialId } = JSON.parse(stdout.trim().split('\n').at(-1));
      const granted = { householdId: check('id', householdId, 'household'), credentialId: check('id', credentialId, 'pairing') };
      if (!await screen.accept(granted)) throw new Error('the screen could not sign in with its new key');
      log(`${id}: paired`);
    } catch (error) {
      failed.push(id);
      log(`${id}: failed, ${(error.stderr || error.message).trim().split('\n')[0]}`);
    } finally { await screen?.close?.(); }
  }
  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { positionals: [file, ...only], values } = parseArgs({ allowPositionals: true, options: { again: { type: 'boolean', default: false } } });
    if (!file) throw new Error(usage);
    const execute = promisify(execFile);
    const failed = await pairScreens({ fleet: parse(readFileSync(file, 'utf8')), only, again: values.again,
      run: (command, args) => execute(command, args, { timeout: 60_000 }), log: console.log });
    if (failed.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
