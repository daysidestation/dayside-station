import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { load as loadYaml } from 'js-yaml';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { GoogleGmailClientFactory } from '../../../__backend/src/1_adapters/google/GoogleGmailClientFactory.mjs';
import { TodoistHarvester } from '../../../__backend/src/1_adapters/harvester/productivity/TodoistHarvester.mjs';
import { GmailMailbox } from '../../../__app_modules/personal/triage/server/adapters/GmailMailbox.mjs';
import { TodoistWorkClient } from '../../../__app_modules/personal/work/server/adapters/TodoistWorkClient.mjs';
import { getWorkItem, normalizeItem } from '../../../__app_modules/personal/work/server/adapters/workObservationProjection.mjs';
import { resolveWorkPolicy } from '../../../__app_modules/personal/work/server/adapters/WorkConfig.mjs';
import { createMailAndTodos } from '../../../tools/config/demo-mail-and-todos.mjs';
import { PEOPLE, seedPersonal } from '../../../tools/config/demo/personal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ZONE = 'America/New_York';
const NOW = Date.parse('2026-12-22T22:00:00Z');
const WHO = PEOPLE.organizer;
let work; let dataDir; let server; let mailbox; let todoist; let address;
const yaml = (file) => loadYaml(fs.readFileSync(path.join(dataDir, file), 'utf8'));
const seed = () => seedPersonal({ dataDir, mediaDir: path.join(work, 'media'), today: '2026-12-22', now: NOW, seed: 'test', timeZone: ZONE, users: Object.values(PEOPLE).map((id) => ({ id, name: id })) });
const cards = (kind) => yaml(`users/${WHO}/apps/triage/queue.yml`).cards.filter((card) => card.kind === kind);
const listed = (ref) => getWorkItem({
  ref, provider: 'todoist', accountId: ref.accountId, username: WHO, asOf: NOW, loadCurrent: async () => yaml(`users/${WHO}/current/todoist.yml`), loadHistory: async () => ({}),
  resolvePolicy: (username) => resolveWorkPolicy({ configuration: yaml('household/work/config.yml'), username, timezone: ZONE }),
});

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-mail-'));
  dataDir = path.join(work, 'data');
  fs.writeFileSync(path.join(work, 'values'), `HOUSEHOLD_NAME=Demo\nTIMEZONE=${ZONE}\nPUBLIC_HOST=dayside.example.com\nLAN_HOST=192.0.2.20:3111\n`);
  spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), dataDir, path.join(work, 'values')]);
  await seed();
  server = createMailAndTodos({ dataDir, now: () => NOW });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${server.address().port}`;
  const configService = { getSystemAuth: (service, key) => yaml(`system/auth/${service}.yml`)[key], getUserAuth: (service, username) => yaml(`users/${username}/auth/${service}.yml`), resolveServiceUrl: () => address };
  class CredentialScope { constructor(options) { Object.assign(this, options); } credentialFor({ service, ownerId, key }) { return this.readUser(service, ownerId, key); } }
  mailbox = new GmailMailbox({ createClient: new GoogleGmailClientFactory({ configService, CredentialScope }).create });
  const requestRaw = async (method, url, { headers, body, data } = {}) => {
    const res = await axios({ method, url, headers, data: body ?? data, validateStatus: () => true });
    return { status: res.status, ok: res.status < 300, data: res.data, headers: res.headers };
  };
  todoist = new TodoistWorkClient({ httpClient: { requestRaw }, getUserAuth: configService.getUserAuth, clock: () => NOW, address });
}, 60000);
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((done) => server.close(done));
  fs.rmSync(work, { recursive: true, force: true });
});

it('finds the mail behind every card, at the version the card was made from', async () => {
  expect(cards('email')).toHaveLength(3);
  for (const card of cards('email')) {
    expect(await mailbox.getMessage(WHO, card.ref.id)).toMatchObject({ version: card.itemVersion, subject: card.display.title });
  }
  expect(await mailbox.getMessage(WHO, 'no-such-mail')).toBeNull();
});

it('finds the to-do behind every card, in the list and at the provider', async () => {
  expect(cards('todo')).toHaveLength(3);
  for (const { ref, itemVersion, display } of cards('todo')) {
    expect(await listed(ref)).toMatchObject({ version: itemVersion, title: display.title });
    const { data } = await todoist.request({ username: WHO, operation: 'read', ref, payload: {} });
    expect(normalizeItem({ row: data, provider: 'todoist', accountId: ref.accountId, observedAt: 0, timezone: ZONE }).version).toBe(itemVersion);
  }
});

it('keeps an archived mail and a finished to-do that way when the generator runs again', async () => {
  const [{ ref: mail }] = cards('email');
  const [{ ref: todo }] = cards('todo');
  const client = await new GoogleGmailClientFactory({
    configService: { getSystemAuth: () => 'demo', resolveServiceUrl: () => address }, CredentialScope: class { credentialFor() { return `demo-${WHO}`; } },
  }).create(WHO);
  await client.users.messages.modify({ userId: 'me', id: mail.id, requestBody: { removeLabelIds: ['INBOX'] } });
  await todoist.request({ username: WHO, operation: 'complete', ref: todo, payload: {} });
  await seed();
  expect((await client.users.messages.get({ userId: 'me', id: mail.id })).data.labelIds).toEqual([]);
  expect(await listed(todo)).toBeNull();
});

it("answers the app's own to-do collector", async () => {
  const saved = {};
  const store = { load: async () => null, save: async (_user, key, value) => { saved[key] = value; } };
  const result = await new TodoistHarvester({
    httpClient: { get: (url, options) => axios.get(url, options) }, lifelogStore: { ...store, save: async () => {} }, currentStore: store, address, timezone: ZONE, clock: () => NOW,
    getUserAuth: () => ({ api_key: `demo-${WHO}` }), logger: { info() {}, warn() {}, error() {}, debug() {} },
  }).harvest(WHO);
  expect(result.status).toBe('success');
  expect(saved.todoist.tasks.length).toBeGreaterThan(3);
});

it('knows nobody without a sign-in', async () => {
  expect((await axios.get(`${address}/api/v1/tasks`, { validateStatus: () => true })).status).toBe(401);
});
