/**
 * One command for a relay in your own Cloudflare account.
 *   node relay.mjs up TOKEN_FILE [GUEST_ORIGIN]   deploy, check, and print its address
 *   node relay.mjs down                           remove it, and check that it is gone
 *   node relay.mjs trial                          up, a real message each way, down, with times
 * WRANGLER names another wrangler program. Sign in first with `npx wrangler login`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { GuestClient, createSigner, randomId, secretKey } from '../../../portable/public.mjs';
import { Transports } from '../../../server/public.mjs';

// Its own name, so a trial cannot replace or remove a relay in use.
const TRIAL = 'dayside-relay-trial';
const folder = fileURLToPath(new URL('.', import.meta.url));
const wrangler = (...args) => {
  const [program, first] = process.env.WRANGLER ? [process.env.WRANGLER, []] : ['npx', ['--yes', 'wrangler']];
  return execFileSync(program, [...first, ...args], { cwd: folder, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const status = url => fetch(url + '/healthz', { cache: 'no-store' }).then(answer => answer.status, () => 0);
async function until(what, check, ms = 120_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) { const value = await check(); if (value) return value; }
  throw new Error(what);
}
const pair = async (url, token) => { const answer = await fetch(url + '/pairing', { method: 'POST', headers: { authorization: 'Bearer ' + token } }); return answer.status === 200 ? answer.json() : null; };

async function up(file, guestOrigin = '', worker = 'dayside-relay') {
  if (!existsSync(file)) writeFileSync(file, randomId(32) + '\n', { mode: 0o600, flag: 'wx' });
  const token = readFileSync(file, 'utf8').trim(), digest = await secretKey(token);
  const deploy = name => wrangler('deploy', '--name', worker, '--var', 'RELAY_NAME:' + name, '--var', 'SETUP_DIGEST:' + digest, '--var', 'GUEST_ORIGIN:' + guestOrigin);
  // Cloudflare chooses the address, so it is known only after the first deploy.
  const url = /https?:\/\/[\w.-]+(?::\d+)?/.exec(deploy('pending').split('\n').filter(line => /workers\.dev|127\.0\.0\.1/.test(line)).join('\n'))?.[0];
  if (!url) throw new Error('No address in the deploy output. Does the account have a workers.dev name?');
  const name = new URL(url).host;
  deploy(name);
  await until('The relay did not take its settings', async () => (await pair(url, token).catch(() => null))?.relay === name);
  return { url, token };
}
async function down(url, worker = 'dayside-relay') {
  wrangler('delete', worker, '--force');
  if (url) await until('The relay still answers after it was deleted', async () => await status(url) !== 200);
}
async function exchange({ url, token }) {
  const signer = await createSigner(), { relay, relayKey, code } = await pair(url, token);
  const open = role => handlers => {
    const socket = new WebSocket(url.replace(/^http/, 'ws') + '/' + role);
    socket.on('open', handlers.opened).on('message', data => handlers.message(data.toString())).on('close', handlers.closed).on('error', () => {});
    return { send: text => socket.send(text), close: () => socket.close() };
  };
  // A station with nothing to share. Its signed refusal still proves that messages pass both ways.
  const station = new Transports({ installation: 'relay-trial', signer, sessions: { find: async () => null }, access: {}, operations: new Map() });
  const guest = new GuestClient({ open: open('guest'), installation: 'relay-trial', installationKey: signer.key, signer: await createSigner() });
  try {
    const id = station.add({ relay, relayKey, pairingCode: code, open: open('installation') });
    await until('The station did not connect', () => station.states()[0].state === 'online', 30_000);
    if (!await guest.connect()) throw new Error('The guest saw the station as offline');
    const answer = await guest.request('trial.message', 'trial').catch(error => error);
    if (answer.by !== 'household') throw new Error('The station did not answer: ' + answer.code);
    station.remove(id, { unpair: true });
  } finally { guest.close(); station.stop(); }
}

const [command, file, origin] = process.argv.slice(2), began = Date.now(), seconds = () => Math.round((Date.now() - began) / 100) / 10;
if (command === 'up' && file) console.log((await up(file, origin)).url);
else if (command === 'down') await down();
else if (command === 'trial') {
  const temporary = mkdtempSync(join(tmpdir(), 'relay-trial-')), result = {};
  let place = null;
  try {
    place = await up(join(temporary, 'token'), '', TRIAL);
    result.secondsToReady = seconds();
    await exchange(place);
    result.messagesBothWays = true;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
    await down(place?.url, TRIAL);
    result.removed = true;
    result.secondsInTotal = seconds();
    console.log(JSON.stringify(result, null, 1));
  }
} else { console.error('Usage: node relay.mjs up TOKEN_FILE [GUEST_ORIGIN] | down | trial'); process.exitCode = 1; }
