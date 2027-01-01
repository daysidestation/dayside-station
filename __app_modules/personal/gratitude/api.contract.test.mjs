import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createGratitudeRouter } from './server/api/gratitude.mjs';
import { createGratitudeServices } from './server/composition/createGratitudeServices.mjs';
import { GratitudeHouseholdService } from './server/application/services/GratitudeHouseholdService.mjs';
import { GratitudeCardPrintService } from './server/application/services/GratitudeCardPrintService.mjs';
import { GratitudeEvents } from './server/application/events/GratitudeEvents.mjs';

const owner = '__app_modules/personal/gratitude';
const base = '/api/v1/gratitude';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

async function setup(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), 'gratitude-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const files = new Map();
  const write = vi.fn((path, data, household) => { files.set(household + '/' + path, structuredClone(data)); return true; });
  const read = vi.fn((path, household) => structuredClone(files.get(household + '/' + path) ?? null));
  const readStrictEntry = (path, household) => ({ found: files.has(household + '/' + path), value: read(path, household) });
  const { gratitudeService } = createGratitudeServices({ logger, dataService: { household: { read, readStrictEntry, write, writeAtomic: write, resolvePath: path => join(root, path) } } });
  const names = { member: 'Reader', other: 'Second reader' };
  const gratitudeHouseholdService = new GratitudeHouseholdService({ gratitudeService, householdDirectory: { timezone: () => 'UTC',
    defaultHouseholdId: () => 'home', userIds: () => Object.keys(names), userProfile: id => ({ display_name: names[id] }) } });
  const publish = vi.fn(), print = vi.fn(async () => true);
  const card = vi.fn(async () => ({ canvas: { toBuffer: () => Buffer.from('card') }, width: 1, height: 1, selectedIds: { gratitude: ['s-1'], hopes: [] } }));
  const cardPrintService = new GratitudeCardPrintService({ imagePrintGateway: { print },
    printerRegistry: { resolve: name => { if (name && name !== 'den') throw new Error('Unknown printer'); return { name: name ?? 'default' }; } } });
  const fixture = await routerFixture({ owner, count: 29, owned: row => row.sourceOwner === owner, mount: app => {
    app.use(base, createGratitudeRouter({ gratitudeService, gratitudeHouseholdService, cardPrintService, createGratitudeCardCanvas: card, logger,
      gratitudeEvents: new GratitudeEvents({ publish, timestamp: () => '2026-01-02 09:00:00' }) }));
    app.use(errorHandlerMiddleware());
  } });
  const put = (key, rows) => files.set(`home/gratitude/${key}.yml`, rows);
  const stored = key => files.get(`home/gratitude/${key}.yml`);
  return { ...fixture, put, stored, read, write, publish, print, card };
}
const row = (id, userId, text = 'Fresh bread') => ({ id, userId, item: { id: 'item-' + id, text }, datetime: '2026-01-02 09:00:00', printed: [] });
const untouched = f => { for (const spy of [f.read, f.write, f.publish, f.print, f.card]) expect(spy).not.toHaveBeenCalled(); };

// The two card-print URLs are two observations of the same optional selector.
function observe(fixture, method, route, scenario, response) {
  const path = route.startsWith('/card/print') ? '/card/print{/:location}' : route.replace(/\{(\w+)\}/g, ':$1');
  const operation = method.toUpperCase() + ' ' + base + path;
  return observeOutcome(fixture.compiled.operations.find(row => row.operation === operation).operationId, scenario, response);
}

const calls = [
  ['gratitude.board.read', 'get', '/bootstrap'], ['gratitude.board.read', 'get', '/users'], ['gratitude.board.read', 'get', '/options'],
  ['gratitude.board.read', 'get', '/options/hopes', '/options/{category}'], ['gratitude.board.read', 'get', '/selections/gratitude', '/selections/{category}'],
  ['gratitude.board.read', 'get', '/discarded/gratitude', '/discarded/{category}'], ['gratitude.board.read', 'get', '/card'],
  ['gratitude.board.write', 'post', '/options/hopes', '/options/{category}', { text: 'A long walk' }, 201],
  ['gratitude.board.write', 'post', '/discarded/hopes', '/discarded/{category}', { item: { id: 'item-9', text: 'Rain' } }, 201],
  ['gratitude.write', 'post', '/selections/hopes', '/selections/{category}', { userId: 'member', item: { id: 'item-8', text: 'Sun' } }, 201],
  ['gratitude.publish.write', 'get', '/new?text=Bread', '/new'],
  ['gratitude.print.write', 'get', '/card/print'], ['gratitude.print.write', 'get', '/card/print/den', '/card/print/{location}'],
  ['gratitude.manage.read', 'get', '/print'], ['gratitude.manage.read', 'get', '/snapshot/list'],
  ['gratitude.manage.write', 'post', '/print/mark', '/print/mark', { category: 'gratitude', selectionIds: ['s-1'] }],
  ['gratitude.manage.write', 'post', '/snapshot/save', '/snapshot/save', {}, 201], ['gratitude.manage.write', 'post', '/snapshot/restore', '/snapshot/restore', {}],
  ['gratitude.manage.write', 'delete', '/selections/gratitude/s-1', '/selections/{category}/{selectionId}'],
];
const send = (caller, method, path, body) => body ? caller[method](base + path).send(body) : caller[method](base + path);

it('refuses every board, print and administrator route without a session or a grant, and touches nothing', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  for (const [action, method, path, route = path, body] of calls) {
    observe(f, method, route, 'invalid-context', await send(f.as(null), method, path, body).expect(401));
    observe(f, method, route, 'denied', await send(f.as('member'), method, path, body).expect(403));
    if (method === 'get') observe(f, 'head', route, 'denied', await f.as('member').head(base + path).expect(403));
    if (action.startsWith('gratitude.manage')) {
      f.grant(action, 'member');
      await send(f.as('member'), method, path, body).expect(403);
      await send(f.as('admin'), method, path, body).expect(403);
      f.revoke(action, 'member');
    }
  }
  untouched(f);
});

it('answers every granted route as declared, and one grant never opens another', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  f.put('selections.gratitude', [row('s-1', 'member'), row('s-2', 'other')]);
  f.put('options.gratitude', [{ id: 'item-1', text: 'Fresh bread' }]);
  for (const [action, method, path, route = path, body, status = 200] of calls) {
    const caller = f.as(action.startsWith('gratitude.manage') ? 'admin' : 'member');
    const account = action.startsWith('gratitude.manage') ? 'admin' : 'member';
    await send(caller, method, path, body).expect(403);
    f.grant(action, account);
    const response = observe(f, method, route, 'positive', await send(caller, method, path, body).expect(status));
    if (path === '/card') expect(response.headers['content-type']).toContain('image/png');
    else f.valid(method, base + route, response);
    if (method === 'get') expect(observe(f, 'head', route, 'positive', await caller.head(base + path).expect(200)).text).toBeFalsy();
    f.revoke(action, account);
  }
  // The printer and the screens are reached only through their own grants.
  expect(f.print).toHaveBeenCalledTimes(4);
  expect(f.publish).toHaveBeenCalledTimes(2);
  expect(f.stored('selections.gratitude').map(entry => entry.id)).toEqual(['s-2']);
});

it('lets a member choose only for themself', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  f.grant('gratitude.write');
  const path = base + '/selections/gratitude', item = { id: 'item-1', text: 'Fresh bread' }, member = f.as('member');
  await member.post(path).send({ userId: 'other', item }).expect(403);
  await member.post(path).send({ userId: 'member', item, personId: 'other' }).expect(403);
  await member.post(path).query({ household: 'another' }).send({ userId: 'member', item }).expect(403);
  await f.as('other').post(path).send({ userId: 'other', item }).expect(403);
  untouched(f);
  const route = base + '/selections/{category}';
  expect(f.valid('post', route, await member.post(path).send({ userId: 'member', item }).expect(201)).selection.userId).toBe('member');
  f.valid('post', route, await member.post(path).send({ userId: 'member', item }).expect(409));
  f.valid('post', route, await member.post(path).send({ userId: 'member' }).expect(400));
  f.valid('post', route, await member.post(base + '/selections/unknown').send({ userId: 'member', item }).expect(400));
  expect(f.stored('selections.gratitude')).toHaveLength(1);
  f.state.current = false;
  await member.post(path).send({ userId: 'member', item: { id: 'item-2', text: 'Rain' } }).expect(403);
  expect(f.stored('selections.gratitude')).toHaveLength(1);
});

it('refills an empty list of options from the discarded items while reading it', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  f.put('discarded.hopes', [{ id: 'item-7', text: 'Snow' }]);
  f.grant('gratitude.board.read');
  const body = f.valid('get', base + '/options/{category}', await f.as('member').get(base + '/options/hopes').expect(200));
  expect(body.items).toEqual([{ id: 'item-7', text: 'Snow' }]);
  expect(f.stored('discarded.hopes')).toEqual([]);
  expect(f.stored('options.hopes')).toHaveLength(1);
});

it('declares the errors the routes return', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const member = f.as('member'), admin = f.as('admin');
  for (const action of ['gratitude.board.read', 'gratitude.board.write', 'gratitude.publish.write', 'gratitude.print.write']) f.grant(action);
  for (const action of ['gratitude.manage.read', 'gratitude.manage.write']) f.grant(action, 'admin');
  for (const kind of ['options', 'selections', 'discarded']) f.valid('get', `${base}/${kind}/{category}`, await member.get(`${base}/${kind}/unknown`).expect(400));
  f.valid('post', base + '/options/{category}', await member.post(base + '/options/hopes').send({}).expect(400));
  f.valid('post', base + '/discarded/{category}', await member.post(base + '/discarded/hopes').send({}).expect(400));
  f.valid('get', base + '/new', await member.get(base + '/new').expect(400));
  f.valid('get', base + '/card/print/{location}', await member.get(base + '/card/print/attic').expect(404));
  f.valid('post', base + '/print/mark', await admin.post(base + '/print/mark').send({}).expect(400));
  f.valid('delete', base + '/selections/{category}/{selectionId}', await admin.delete(base + '/selections/hopes/s-404').expect(404));
  f.valid('delete', base + '/selections/{category}/{selectionId}', await admin.delete(base + '/selections/unknown/s-1').expect(400));
  f.valid('post', base + '/snapshot/restore', await admin.post(base + '/snapshot/restore').send({}).expect(404));
  expect(f.print).not.toHaveBeenCalled();
  expect(f.publish).not.toHaveBeenCalled();
});
