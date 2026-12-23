/**
 * One synthetic household in its own process and folder: its keys, calendar, album and grants.
 * Only this machine can control it, on CONTROL_PORT. Never point it at real household data.
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { Transports } from '../../../connectivity/server/public.mjs';
import { GuestClient, randomId, secretKey } from '../../../connectivity/portable/public.mjs';
import { fileStore, relaySigner } from '../../../connectivity/services/relay/public.mjs';
import { Sharing } from '../../server/public.mjs';

const { HOME_NAME: installation, DATA_DIR: folder, CONTROL_PORT = '0' } = process.env;
mkdirSync(folder, { recursive: true });
const load = (name, other) => existsSync(join(folder, name)) ? JSON.parse(readFileSync(join(folder, name), 'utf8')) : other;
const save = (name, value) => { writeFileSync(join(folder, name + '.new'), JSON.stringify(value), { mode: 0o600 }); renameSync(join(folder, name + '.new'), join(folder, name)); };
const signer = await relaySigner(fileStore(join(folder, 'keys')));
const calendar = () => load('calendar.json', {}), albums = () => load('albums.json', {});
const log = (event, data) => appendFileSync(join(folder, 'log'), JSON.stringify({ event, ...data }) + '\n');

const sharing = new Sharing({ digest: secretKey, createId: () => randomId(), audit: async row => log('audit', row), onEnd: id => transports.gateway.revoke(id),
  store: { read: async () => load('sharing.json', {}), change: async act => save('sharing.json', act(load('sharing.json', {}))) } });
const transports = new Transports({ installation, signer, sessions: sharing.sessions, access: sharing.access, logger: { warn: log, error: log },
  operations: new Map(Object.entries({
    'calendar.upcoming': { run: async ({ resource }) => calendar()[resource] ?? [] },
    'albums.view': { run: async ({ resource }) => albums()[resource] ?? null },
    'albums.photo': { run: async ({ resource, input }) => {
      const photo = albums()[resource]?.photos.find(row => row.id === input?.id);
      if (!photo) throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
      return { png: photo.png };
    } },
  })) });
setInterval(() => void transports.gateway.sweep(), 250).unref();
const dial = url => handlers => {
  const socket = new WebSocket(url, { handshakeTimeout: 5000 });
  socket.on('open', handlers.opened).on('message', data => handlers.message(data.toString())).on('close', handlers.closed).on('error', () => {});
  return { send: text => socket.send(text), close: () => socket.close() };
};
const enter = ({ url, relay, relayKey, code = null }) => transports.add({ relay, relayKey, pairingCode: code, open: dial(url + '/installation'),
  onPaired: () => { const relays = load('relays.json', []); if (!relays.some(row => row.relay === relay)) save('relays.json', [...relays, { url, relay, relayKey }]); } });
for (const row of load('relays.json', [])) enter(row);

const commands = {
  who: () => ({ installation, key: signer.key }), relays: () => transports.states(),
  join: input => enter(input), leave: ({ id }) => {
    const { relay } = transports.states().find(row => row.id === id);
    save('relays.json', load('relays.json', []).filter(row => row.relay !== relay));
    return transports.remove(id, { unpair: true });
  },
  invite: input => sharing.invite({ ...input, by: 'owner' }), trust: input => sharing.trustPeer({ ...input, by: 'owner' }),
  revoke: ({ id }) => sharing.revoke(id, { by: 'owner' }), shares: () => sharing.list(),
  /** The home's own screens. No relay is involved. */
  local: () => calendar(),
  /** Asks another home, through whichever relay is named. */
  async ask({ url, home, operation, resource }) {
    const client = new GuestClient({ open: dial(url + '/guest'), installation: home.installation, installationKey: home.key, signer });
    try {
      if (!await client.connect()) return { code: 'offline' };
      client.session = 'peer-' + (await secretKey(signer.key)).slice(0, 22);
      return { answer: await client.request(operation, resource) };
    } catch (error) { return { code: error.code ?? 'offline' }; } finally { client.close(); }
  },
};
const control = createServer(async (req, res) => {
  let text = '';
  for await (const part of req) text += part;
  try {
    const [name, input = {}] = JSON.parse(text);
    if (!Object.hasOwn(commands, name)) return res.writeHead(404).end();
    res.end(JSON.stringify(await commands[name](input) ?? null));
  } catch (error) { res.writeHead(400).end(JSON.stringify({ error: error.message })); }
});
control.listen(Number(CONTROL_PORT), '127.0.0.1', () => console.log(JSON.stringify({ control: control.address().port })));
