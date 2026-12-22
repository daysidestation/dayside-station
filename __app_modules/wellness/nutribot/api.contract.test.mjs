import express from 'express';
import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createBotWebhookHandler } from '#adapters/telegram/createBotWebhookHandler.mjs';
import { QuickInputEndpoint, QuickInputIntake, QuickInputLedger } from '../../../__capabilities/quick-input/server/public.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createNutribotRouter } from './server/api/routers/nutribot.mjs';
import { NutribotDirectInput } from './server/application/services/NutribotDirectInput.mjs';
import { DailyReportImage } from './server/application/DailyReportImage.mjs';
import { GetReportAsJSON } from './server/application/usecases/GetReportAsJSON.mjs';

const owner = '__app_modules/wellness/nutribot';
const base = '/api/v1/nutribot';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const SECRET = 'fixture-webhook', DEVICE = 'fixture-device';
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

// Every bot, food service and store behind the routes is a spy. Nothing leaves the process.
async function setup({ limits } = {}) {
  const files = new Map();
  const ledger = new QuickInputLedger({ limits, store: { read: user => structuredClone(files.get(user) ?? null), write: (user, data) => { files.set(user, structuredClone(data)); return true; } } });
  const process = vi.fn(async () => ({ acknowledgement: { note: 'taken' } }));
  const endpoint = kind => new QuickInputEndpoint({ resolveConversationId: user => 'conversation-' + user, deviceUsers: () => ['member'],
    intake: new QuickInputIntake({ bot: 'nutribot', kind, ledger, handler: { process } }) });
  const record = { upc: vi.fn(async () => ({ success: true })), image: vi.fn(async () => ({ success: true, itemCount: 1 })), text: vi.fn(async () => ({ success: true })) };
  const meals = { member: 'Apple', other: 'Soup' };
  const findByDate = vi.fn(async (user, date) => [{ id: 'meal-1', isAccepted: true, meal: { date, time: 'morning' }, createdAt: date, items: [{ id: 'item-1', label: meals[user], icon: 'food', grams: 100, unit: 'g', amount: 100, color: 'green' }] }]);
  const reports = new GetReportAsJSON({ foodLogStore: { findPending: async () => [], findByDate }, nutriListStore: {}, config: { getUserTimezone: () => 'UTC' }, logger });
  const route = vi.fn(async () => {}), seen = new Set();
  const nutribotApi = { userContext: () => { throw new Error('no default member may be used'); }, report: input => reports.execute(input), logUpc: record.upc, logImage: record.image, logText: record.text };
  const directInput = new NutribotDirectInput({ ledger, logger, operations: record, deviceConfig: key => key === 'kitchen' ? { quick_input: { nutribot: ['member'] } } : null,
    resolveIdentity: username => ({ username, conversationIdString: 'conversation-' + username }) });
  const mount = app => {
    app.use(base + '/webhook', express.json());
    app.use(base, createNutribotRouter(nutribotApi, { logger, secretToken: SECRET, directInput, dailyReportImage: new DailyReportImage({ reports }),
      quickInput: { voice: endpoint('voice'), text: endpoint('text'), photo: endpoint('photo') },
      idempotencyStore: { checkAndRemember: parts => { const key = parts.join(); const duplicate = seen.has(key); seen.add(key); return { duplicate, key, ageMs: 0 }; } },
      webhookHandler: createBotWebhookHandler({ botName: 'nutribot', botId: '9', logger, inputRouter: { route }, parser: { parse: update => update.message ? { type: 'text', text: update.message.text } : null } }) }));
  };
  const fixture = await routerFixture({ owner, count: 26, json: false, partial: true,
    owned: row => (row.sourceOwner ?? owner) === owner, mount });
  const kitchen = await deviceApp(mount);
  return { ...fixture, ...kitchen, process, record, findByDate, route };
}

// The same routers behind the same policy, reached by one enrolled kitchen device assigned to one member.
async function deviceApp(mount) {
  const members = ['member', 'other'].map(id => ({ householdId: 'home', personId: id, storageKey: id, accountId: id, ageClass: 'adult', active: true, roles: ['member'] }));
  const held = { live: true, granted: true };
  const allow = { id: 'kitchen', action: 'nutrition.intake.write', effect: 'allow', scope: 'resource', resource: { type: 'person', id: 'member' }, grantee: { kind: 'device', id: 'kitchen' } };
  const catalog = new ActionCatalog([]), directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true, policies: { read: () => ({ householdId: 'home', revision: 1, grants: held.granted ? [allow] : [] }) } }) };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
    const app = express();
    app.use((req, _res, next) => {
      req.householdId = 'home';
      req.verifyWorkload = async () => held.live && req.get('Authorization') === 'Bearer ' + DEVICE
        ? { kind: 'device', householdId: 'home', id: 'kitchen', credentialId: 'credential', version: 1, bindingRevision: 1, owner: members[0], grants: [allow] } : null;
      next();
    });
    mount(app);
    return app;
  } });
  return { held, device: (method, path, { credential = DEVICE, name = 'fleet:kitchen', user = 'member' } = {}) =>
    request(result)[method](base + path).query({ user }).set('X-Dayside-Device', name).set('Authorization', 'Bearer ' + credential) };
}
const nothingRecorded = f => { for (const spy of [f.process, f.route, ...Object.values(f.record)]) expect(spy).not.toHaveBeenCalled(); };
const direct = { upc: { upc: '012345678905' }, image: { img_url: 'https://images.example/lunch.jpg' }, text: { text: 'an apple' } };
const raw = [['/voice', 'audio/mp4', Buffer.from('sound')], ['/photo', 'image/jpeg', jpeg], ['/text', 'text/plain', 'an apple']];

it('shows a member only their own food, and the bot’s status only with its own grant', async () => {
  const f = await setup();
  const member = f.as('member');
  for (const path of ['/health', '/report', '/report.png']) for (const method of ['get', 'head']) {
    await f.as(null)[method](base + path).expect(401);
    await member[method](base + path).expect(403);
  }
  f.grant('nutrition.status.read');
  f.valid('get', base + '/health', await member.get(base + '/health').expect(200));
  await member.head(base + '/health').expect(200);
  await member.get(base + '/report').expect(403);
  f.grant('nutrition.report.read');
  for (const foreign of [{ user: 'other' }, { chatId: 'other' }, { userId: 'other' }, { personId: 'other' }, { household: 'another' }]) {
    for (const path of ['/report', '/report.png']) await member.get(base + path).query(foreign).expect(403);
  }
  // An administrator holding nothing for this person cannot name them either.
  f.grant('nutrition.report.read', 'admin');
  await f.as('admin').get(base + '/report').query({ user: 'member' }).expect(403);
  expect(f.findByDate).not.toHaveBeenCalled();
  expect(f.valid('get', base + '/report', await member.get(base + '/report').expect(200)).data.items.map(item => item.label)).toEqual(['Apple']);
  await member.head(base + '/report').expect(200);
  expect((await member.get(base + '/report.png').query({ date: '2026-01-02' }).expect(200)).headers['content-type']).toContain('image/png');
  await member.head(base + '/report.png').expect(200);
  expect(f.findByDate.mock.calls.every(([user]) => user === 'member')).toBe(true);
  // Reading never implies recording.
  await member.post(base + '/text').set('X-Dayside-Device', 'browser:one').send(direct.text).expect(403);
  const reads = f.findByDate.mock.calls.length;
  f.state.current = false;
  await member.get(base + '/report').expect(403);
  expect(f.findByDate).toHaveBeenCalledTimes(reads);
  nothingRecorded(f);
});

it('records a meal for the signed-in member only', async () => {
  const f = await setup();
  const member = f.as('member'), web = call => call.set('X-Dayside-Device', 'browser:one');
  for (const [kind, body] of Object.entries(direct)) {
    const path = base + '/' + kind;
    // Without a session the caller can only be a device, so an unknown one is 403 and not 401.
    await f.as(null).post(path).send(body).expect(403);
    await f.as(null).get(path).query(body).expect(403);
    await web(member.post(path)).send(body).expect(403);
    await web(member.get(path)).query(body).expect(403);
  }
  f.grant('nutrition.intake.write');
  for (const [kind, body] of Object.entries(direct)) {
    const path = base + '/' + kind;
    for (const foreign of [{ user: 'other' }, { member: 'other' }]) {
      await web(member.post(path)).send({ ...body, ...foreign }).expect(403);
      await web(member.get(path)).query({ ...body, ...foreign }).expect(403);
    }
    // A signed-in browser must also name itself.
    f.valid('post', path, await member.post(path).send(body).expect(403));
  }
  nothingRecorded(f);
  for (const [kind, body] of Object.entries(direct)) {
    const path = base + '/' + kind;
    f.valid('post', path, await web(member.post(path)).send(body).expect(200));
    f.valid('get', path, await web(member.get(path)).query(body).expect(200));
    f.valid('post', path, await web(member.post(path)).send({}).expect(400));
    f.valid('get', path, await web(member.get(path)).expect(400));
    expect(f.record[kind].mock.calls.map(([command]) => command.userId)).toEqual(['member', 'member']);
    await member.head(path).query(body).expect(403);
  }
  f.valid('post', base + '/text', await web(member.post(base + '/text')).set('X-Dayside-Input-Id', 'input-1').send(direct.text).expect(200));
  expect(f.valid('post', base + '/text', await web(member.post(base + '/text')).set('X-Dayside-Input-Id', 'input-1').send(direct.text).expect(200)).duplicate).toBe(true);
  f.valid('post', base + '/text', await web(member.post(base + '/text')).send({ text: 'x'.repeat(70_000) }).expect(413));
  const recorded = f.record.text.mock.calls.length;
  f.state.current = false;
  await web(member.post(base + '/text')).send(direct.text).expect(403);
  expect(f.record.text).toHaveBeenCalledTimes(recorded);
});

it('takes recordings, photos and plain text only from the device assigned to the member', async () => {
  const f = await setup();
  f.grant('nutrition.intake.write');
  for (const [path, type, body] of raw) {
    const send = options => f.device('post', path, options).set('Content-Type', type).set('X-Dayside-Input-Id', 'input-1').send(body);
    await f.as(null).post(base + path).query({ user: 'member' }).set('X-Dayside-Device', 'fleet:kitchen').set('Content-Type', type).send(body).expect(403);
    await send({ credential: 'something-else' }).expect(403);
    await send({ name: 'fleet:hall' }).expect(403);
    await send({ user: 'other' }).expect(403);
    f.held.granted = false;
    await send().expect(403);
    f.held.granted = true;
    // The grant lets a signed-in person past the guard, and the route still refuses them.
    f.valid('post', base + path, await f.as('member').post(base + path).query({ user: 'member' }).set('X-Dayside-Device', 'browser:one').set('X-Dayside-Input-Id', 'input-1').set('Content-Type', type).send(body).expect(403));
  }
  nothingRecorded(f);
  for (const [path, type, body] of raw) {
    const send = () => f.device('post', path).set('Content-Type', type).set('X-Dayside-Input-Id', 'input-1');
    expect(f.valid('post', base + path, await send().send(body).expect(200)).duplicate).toBe(false);
    expect(f.valid('post', base + path, await send().send(body).expect(200)).duplicate).toBe(true);
    f.valid('post', base + path, await f.device('post', path).set('Content-Type', type).send(body).expect(400));
    if (path !== '/text') f.valid('post', base + path, await send().set('Content-Type', 'text/csv').send('x').expect(415));
  }
  expect(f.process.mock.calls.map(([input]) => input.username)).toEqual(['member', 'member', 'member']);
  f.valid('post', base + '/photo', await f.device('post', '/photo').set('Content-Type', 'image/jpeg').set('X-Dayside-Input-Id', 'input-2').send(Buffer.from('not a picture')).expect(422));
  f.process.mockRejectedValueOnce(new Error('service down'));
  f.valid('post', base + '/voice', await f.device('post', '/voice').set('Content-Type', 'audio/mp4').set('X-Dayside-Input-Id', 'input-3').send(Buffer.from('sound')).expect(500));
  f.valid('get', base + '/upc', await f.device('get', '/upc').query(direct.upc).expect(200));
  const taken = f.process.mock.calls.length;
  f.held.live = false;
  await f.device('post', '/voice').set('Content-Type', 'audio/mp4').set('X-Dayside-Input-Id', 'input-4').send(Buffer.from('sound')).expect(403);
  expect(f.process).toHaveBeenCalledTimes(taken);
});

it('acts on a Telegram message only when it carries the bot’s secret', async () => {
  const f = await setup();
  const path = base + '/webhook', update = { update_id: 1, message: { message_id: 1, chat: { id: 1, type: 'private' }, from: { id: 1 }, text: 'an apple' } };
  const send = (secret, body = update) => f.as(null).post(path).set('X-Telegram-Bot-Api-Secret-Token', secret).send(body);
  await f.as(null).post(path).send(update).expect(403);
  // A signed-in person is refused even with the secret.
  await f.as('admin').post(path).set('X-Telegram-Bot-Api-Secret-Token', SECRET).send(update).expect(403);
  expect(f.valid('post', path, await send('something-else').expect(200))).toEqual({ ok: true });
  nothingRecorded(f);
  expect((await send(SECRET).expect(200)).text).toBe('OK');
  expect(f.route).toHaveBeenCalledTimes(1);
  expect(f.valid('post', path, await send(SECRET).expect(200)).reason).toBe('duplicate');
  expect(f.valid('post', path, await send(SECRET, { update_id: 2 }).expect(200)).reason).toBe('invalid_structure');
  expect(f.route).toHaveBeenCalledTimes(1);
});

it('stops at the daily allowance', async () => {
  const f = await setup({ limits: { inputs: 1 } });
  f.grant('nutrition.intake.write');
  const send = () => f.as('member').post(base + '/text').set('X-Dayside-Device', 'browser:one').send(direct.text);
  await send().expect(200);
  f.valid('post', base + '/text', await send().expect(429));
  expect(f.record.text).toHaveBeenCalledTimes(1);
});

it('refuses preflights, headers-only requests and undeclared methods without recording a meal', async () => {
  const f = await setup();
  const refused = { image: ['head', 'put', 'delete'], text: ['head', 'put', 'delete'], upc: ['head', 'put', 'delete'] };
  for (const who of [null, 'member']) {
    for (const kind of ['image', 'photo', 'text', 'upc', 'voice']) {
      f.valid('options', base + '/' + kind, await f.as(who).options(base + '/' + kind).set('Origin', 'https://elsewhere.example').expect(403));
    }
    for (const [kind, methods] of Object.entries(refused)) for (const method of methods) await f.as(who)[method](base + '/' + kind).expect(403);
  }
  for (const spy of Object.values(f.record)) expect(spy).not.toHaveBeenCalled();
});
