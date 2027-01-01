import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { ActionCatalog, createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { createFeedRouter } from './server/api/feed.mjs';
import { FeedContentService } from './server/application/services/FeedContentService.mjs';
import { FeedPrincipalResolver } from './server/application/services/FeedPrincipalResolver.mjs';
import { FeedReaderService } from './server/application/services/FeedReaderService.mjs';
import { FeedReaderTimelineService } from './server/application/services/FeedReaderTimelineService.mjs';
import { FeedScrollSessionService } from './server/application/services/FeedScrollSessionService.mjs';
import { FeedStateService } from './server/application/services/FeedStateService.mjs';
import { HeadlineService } from './server/application/services/HeadlineService.mjs';

const root = '/api/v1/feed', now = Date.parse('2026-01-01T12:00:00Z'), iso = new Date(now).toISOString();
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const slug = id => Buffer.from(id).toString('base64url');
const story = id => ({ id, title: 'Garden opens ' + id, link: 'https://news.example/' + slug(id), source: 'sample', published: iso });

/**
 * The feed's routers behind the installed personal admission and route policy.
 * Personal routes bind only when the installed person actions are registered first.
 */
async function personalFixture(mount) {
  const members = ['member', 'other'].map(id => ({ householdId: 'home', personId: id, storageKey: id, accountId: id, ageClass: 'adult', active: true, roles: ['member'] }));
  const foundation = createFoundationActionCatalog(), catalog = new ActionCatalog(['feed.history', 'feed.write'].map(id => foundation.action(id)));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } }), state = { current: true }, grants = new Map();
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.current, now: () => 1 }, sessionStore: { resolve: () => state.current },
    resolveScope: ({ origin, actorId }) => ({ homeId: origin, actorId }), personData: { personalStore: scope => directory.member(scope.homeId, scope.actorId) },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true,
      policies: { read: householdId => ({ householdId, revision: 1, grants: [...grants.values()] }) } }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      req.householdId = 'home';
      const member = members.find(row => row.accountId === req.get('X-Fixture-Account'));
      if (member) Object.assign(req, { user: { sub: member.personId, hid: 'home' }, authIdentity: { householdId: 'home', actor: { kind: 'account', id: member.accountId }, membership: member,
        session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] } });
      next();
    });
    app.use('/api/v1', personalAccess({ appRoutes: {}, sessionCurrent: () => state.current, scopedAuth: runtime }));
    mount(app);
    return app;
  } });
  const owner = '__app_modules/media/feed', compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 54, owned: () => true }), http = request(capture.result);
  return { state, compiled,
    as: account => Object.fromEntries(['get', 'head', 'post', 'put', 'patch', 'delete'].map(method => [method, path => account ? http[method](path).set('X-Fixture-Account', account) : http[method](path)])),
    grant: (action, account = 'member') => grants.set(action + '.' + account, { id: action + '.' + account, action, effect: 'allow', scope: 'self', grantee: { kind: 'account', id: account } }),
    revoke: (action, account = 'member') => grants.delete(action + '.' + account),
    valid(method, route, response) {
      const { schema } = compiled.openApi.paths[route][method].responses[response.status].content['application/json'];
      expect(validateApiPayload(schema, response.body, compiled.openApi), method + ' ' + route).toEqual([]);
      expect(validateApiPayload(schema, false, compiled.openApi), method + ' ' + route + ' accepts anything').not.toEqual([]);
    } };
}

async function feed() {
  // Every source, store and web fetch is held in memory: nothing leaves the test.
  const data = {}, history = {};
  const store = { load: user => structuredClone(data[user] ?? {}), getMany: (user, keys) => new Map(keys.flatMap(key => data[user]?.items?.[key] ? [[key, data[user].items[key]]] : [])),
    update: vi.fn(async (user, change) => { data[user] = change(data[user] ?? {}); return data[user]; }) };
  const kept = user => Object.values(history[user] ??= {});
  const historyStore = { record: vi.fn((user, items) => items.forEach(item => { (history[user] ??= {})[item.id] = item; })), findById: (user, id) => history[user]?.[id] ?? null, setSaved: vi.fn(),
    getBackfillStatus: vi.fn(() => ({ status: 'complete', indexed: 1, completedAt: iso })), exportDocuments: kept,
    summarize: user => ({ unread: kept(user).length, readerUnread: 0, saved: 0, archived: 0 }), search: (user, { limit }) => ({ items: kept(user).slice(0, limit), total: kept(user).length, nextOffset: null }) };
  let number = 0;
  const createId = () => 'id-' + ++number;
  const state = new FeedStateService({ store, historyStore, clock: { now: () => now }, createId, scheduler: { after: () => () => {} }, logger });
  const gateway = { getCategories: vi.fn(async () => [{ id: 'user/-/label/Sample' }]), getFeeds: vi.fn(async () => [{ id: 'feed/1', title: 'Sample', url: 'https://news.example/rss' }]),
    getItems: vi.fn(async () => ({ items: [{ ...story('reader:1'), feedId: 'feed/1', categories: [] }], continuation: null })), markRead: vi.fn(async () => {}), markUnread: vi.fn(async () => {}) };
  const feedDailyReader = {
    getDaily: vi.fn(async () => ({ items: [], total: 0, nextCursor: null, daily: { date: '2026-01-01', limit: 12, leadId: null } })),
    remaining: vi.fn(() => 0),
  };
  const reader = new FeedReaderService({ readerGateway: gateway, sourceAdapters: [{ sourceType: 'reader', supportsMarkRead: true, markRead: gateway.markRead }], logger });
  const web = { resolveIcon: vi.fn(async url => url.includes('none') ? null : { contentType: 'image/png', data: Buffer.from('icon') }), resolveIconPath: () => null,
    proxyImage: vi.fn(async () => ({ contentType: 'image/jpeg', data: Buffer.from('picture') })),
    extractReadableContent: vi.fn(async url => { if (url.includes('none')) throw new Error('Page unavailable'); return { title: 'Garden opens', content: 'The garden opened.', wordCount: 3, ogImage: null }; }) };
  const content = new FeedContentService({ webContentGateway: web, logger });
  const detail = { sections: [{ type: 'article', data: { title: 'Garden opens' } }] };
  const assembly = { getNextBatch: vi.fn(async () => ({ items: [story('sample:1')], hasMore: false, colors: {}, feed_assembly: { tiers: {} } })), snapshotSession: () => ({}), restoreSession: () => false, hasSession: () => true,
    getSessionItems: () => [story('sample:1')], sessionHasMore: () => false, getSessionMetadata: () => ({ colors: {} }),
    getDetail: vi.fn(async id => id === 'none' ? null : detail), getItemWithDetail: vi.fn(async id => id === 'sample:1' ? { item: story(id), ...detail, ogImage: null, ogDescription: null } : null) };
  const headlines = {}, harvest = vi.fn(async source => ({ source: source.id, label: source.label, lastHarvest: iso, items: [{ ...story('headline:1'), timestamp: iso }] }));
  const headlineService = new HeadlineService({ logger, harvester: { harvest }, headlineStore: { loadSource: async (id, user) => headlines[user]?.[id] ?? null, saveSource: async (id, value, user) => { (headlines[user] ??= {})[id] = value; }, loadAllSources: async user => headlines[user] ?? {}, pruneOlderThan: async () => {} },
    configRepository: { getScrollConfig: () => ({}), getHeadlineConfig: user => user === 'member' ? { headline_pages: [{ id: 'sample', label: 'Sample', grid: { rows: [1], cols: [1] }, sources: [{ id: 'sample', label: 'Sample', url: 'https://news.example/rss', row: 0, col: 0 }] }] } : {} } });
  const spied = [feedDailyReader.getDaily, feedDailyReader.remaining, store.update, historyStore.record, historyStore.getBackfillStatus, historyStore.setSaved, harvest, ...[gateway, web, assembly].flatMap(port => Object.values(port).filter(one => one.mock))];
  const fixture = await personalFixture(app => {
    app.use(root, createFeedRouter({ feedDailyReader, feedReaderService: reader, headlineService, feedAssemblyService: assembly, feedContentService: content, feedStateService: state, feedPrincipalResolver: new FeedPrincipalResolver(),
      feedReaderTimelineService: new FeedReaderTimelineService({ reader, content, state }), feedScrollSessionService: new FeedScrollSessionService({ assembly, state, createId, clock: () => now }), logger }));
    app.use(errorHandlerMiddleware());
  });
  return { ...fixture, data, gateway, web, assembly, reached: () => spied.reduce((sum, spy) => sum + spy.mock.calls.length, 0) };
}

const template = path => path.replace(/:(\w+)/g, '{$1}').replace('*splat', '{splat}');
const send = (as, account, { op, url, body, set = {} }) => {
  const [method, path] = op.split(' ');
  const call = as(account)[method.toLowerCase()](url ?? path).set(set);
  return body === undefined ? call : call.send(body);
};
/** Send one allowed call and check what comes back against its declaration. */
async function answer({ as, valid, compiled }, call, account = 'member') {
  const [method, path] = call.op.split(' '), response = await send(as, account, call);
  expect(response.status, call.op + ' ' + JSON.stringify(response.body)).toBe(call.status ?? 200);
  const declared = compiled.openApi.paths[template(path)][method.toLowerCase()].responses[response.status];
  expect(declared, call.op + ' ' + response.status).toBeDefined();
  if (method === 'HEAD') expect(declared.content).toBeUndefined();
  else if (declared.content?.['application/json']) valid(method.toLowerCase(), template(path), response);
  else if (declared.content) expect(Object.keys(declared.content)).toContain(response.headers['content-type'].split(';')[0]);
  else expect(response.headers['content-type'] ?? '', call.op + ' has an undeclared body').not.toContain('json');
  return response;
}
/** Every operation refuses before it reaches a service, then answers as declared once its own action is granted. */
async function exercise(fixture, calls, reached, accountFor = () => 'member') {
  const { as, grant, revoke, state, compiled } = fixture;
  const all = calls.flatMap(call => call.op.startsWith('GET ') ? [call, { ...call, op: 'HEAD ' + call.op.slice(4) }] : [call]);
  expect(all.map(call => call.op).sort()).toEqual(compiled.operations.map(row => row.operation).sort());
  const operation = call => compiled.operations.find(row => row.operation === call.op);
  const action = call => operation(call).action;
  const observe = (call, scenario, response) => observeOutcome(operation(call).operationId, scenario, response);
  const actions = [...new Set(all.map(action))];
  for (const call of all) {
    expect(observe(call, 'invalid-context', await send(as, null, call)).status, 'signed out ' + call.op).toBe(401);
    expect(observe(call, 'denied', await send(as, accountFor(action(call)), call)).status, 'no grant ' + call.op).toBe(403);
  }
  for (const held of actions) {
    grant(held, accountFor(held));
    for (const call of all.filter(call => action(call) !== held)) expect((await send(as, accountFor(held), call)).status, held + ' ' + call.op).toBe(403);
    revoke(held, accountFor(held));
  }
  expect(reached()).toBe(0);
  for (const held of actions) grant(held, accountFor(held));
  for (const call of all) observe(call, 'positive', await answer(fixture, call, accountFor(action(call))));
  const before = reached();
  expect(before).toBeGreaterThan(0);
  state.current = false;
  for (const call of all) expect((await send(as, accountFor(action(call)), call)).status, 'ended ' + call.op).toBe(401);
  expect(reached()).toBe(before);
  state.current = true;
}

const member = user => user.as('member');

it('opens and changes a feed only for its own person holding the matching grant', async () => {
  const fixture = await feed(), { as, grant, revoke, reached } = fixture;
  const article = '?url=' + encodeURIComponent('https://news.example/story'), page = { itemIds: ['sample:1'] };
  // Reads a page first so the item and the session exist for the calls after it.
  await exercise(fixture, [
    { op: `POST ${root}/scroll/sessions`, body: { limit: 5 }, status: 201 },
    { op: `GET ${root}/scroll/sessions/:sessionId`, url: root + '/scroll/sessions/id-1' },
    { op: `GET ${root}/scroll` },
    { op: `GET ${root}/scroll/item/:slug`, url: `${root}/scroll/item/${slug('sample:1')}` },
    { op: `POST ${root}/annotations`, body: { itemId: 'sample:1', id: 'note-1', note: 'Read later' }, status: 201 },
    { op: `GET ${root}/annotations`, url: root + '/annotations?itemId=sample:1' },
    { op: `PATCH ${root}/annotations/:annotationId`, url: root + '/annotations/note-1', body: { color: 'blue' } },
    { op: `PATCH ${root}/items/state`, body: { ...page, action: 'save' } },
    { op: `GET ${root}/items/state/summary` },
    { op: `POST ${root}/items/state/retry` },
    { op: `GET ${root}/items/:slug`, url: `${root}/items/${slug('sample:1')}` },
    { op: `PATCH ${root}/workspace/preferences`, body: { theme: 'sepia' } },
    { op: `PUT ${root}/workspace/checkpoints/:mode`, url: root + '/workspace/checkpoints/reader', body: { itemId: 'sample:1', scrollOffset: 120 } },
    { op: `PUT ${root}/workspace/sources/:sourceKey`, url: root + '/workspace/sources/sample', body: { level: 'less' } },
    { op: `GET ${root}/workspace` },
    { op: `GET ${root}/data/export` },
    { op: `POST ${root}/data/import`, body: { format: 'dayside.feed-export/v1', items: [{ id: 'sample:9', stateKey: 'feed:nine', title: 'Imported' }] } },
    { op: `GET ${root}/search`, url: root + '/search?q=garden' },
    { op: `GET ${root}/reader/categories` },
    { op: `GET ${root}/reader/feeds` },
    { op: `GET ${root}/reader/items`, url: root + '/reader/items?feed=feed/1' },
    { op: `GET ${root}/reader/stream` },
    { op: `POST ${root}/reader/items/mark`, body: { itemIds: ['reader:1'], action: 'read' } },
    { op: `GET ${root}/headlines/pages` },
    { op: `POST ${root}/headlines/harvest` },
    { op: `POST ${root}/headlines/harvest/:source`, url: root + '/headlines/harvest/sample' },
    { op: `GET ${root}/headlines` },
    { op: `GET ${root}/headlines/:source`, url: root + '/headlines/sample' },
    { op: `GET ${root}/detail/:feedItemId`, url: root + '/detail/sample:1' },
    { op: `GET ${root}/icon`, url: root + '/icon' + article },
    { op: `GET ${root}/image`, url: root + '/image' + article },
    { op: `GET ${root}/readable`, url: root + '/readable' + article },
    { op: `POST ${root}/scroll/dismiss`, body: { itemIds: ['reader:1'] } },
    { op: `DELETE ${root}/annotations/:annotationId`, url: root + '/annotations/note-1' },
  ], reached);
  const daily = await answer(fixture, { op: `GET ${root}/search`, url: root + '/search?daily=1&mode=reader&state=unread' });
  expect(daily.body.daily).toEqual({ date: '2026-01-01', limit: 12, leadId: null });
  expect(Object.keys(fixture.data)).toEqual(['member']);

  // Export needs both grants, whichever one is missing.
  revoke('feed.history');
  await member(fixture).get(root + '/data/export').expect(403);
  grant('feed.history');
  revoke('feed.export');
  await member(fixture).get(root + '/data/export').expect(403);

  // Another person's grants open only their own feed.
  for (const action of ['feed.history', 'feed.write', 'feed.export']) grant(action, 'other');
  const theirs = await as('other').get(root + '/data/export').expect(200);
  expect(theirs.body).toMatchObject({ annotations: [], states: [], items: [] });
  await as('other').get(root + '/scroll/sessions/id-1').expect(404);
  await as('other').get(`${root}/items/${slug('sample:1')}`).expect(404);
  const before = reached();
  await as('other').get(root + '/workspace?username=member').expect(403);
  await as('other').get(root + '/workspace?personId=member').expect(403);
  await as('other').patch(root + '/workspace/preferences').send({ theme: 'light', user: 'member' }).expect(403);
  expect(reached()).toBe(before);
});

it('answers invalid and missing feed requests as declared', async () => {
  const fixture = await feed();
  for (const action of ['feed.history', 'feed.write', 'feed.export']) fixture.grant(action);
  await answer(fixture, { op: `GET ${root}/scroll`, url: root + '/scroll?debug=1' });
  await answer(fixture, { op: `POST ${root}/scroll/sessions`, body: {}, status: 201 });
  expect((await answer(fixture, { op: `GET ${root}/scroll/sessions/:sessionId`, url: root + '/scroll/sessions/id-1?resume=1' })).body.resumed).toBe(true);
  await answer(fixture, { op: `POST ${root}/annotations`, body: { itemId: 'sample:1', id: 'note-1', note: 'Read later' }, status: 201 });
  const get = (path, status, url = path) => ({ op: `GET ${root}${path}`, url: root + url, status }), change = (method, path, body, status, url = path) => ({ op: `${method} ${root}${path}`, url: root + url, body, status });
  const none = '?url=' + encodeURIComponent('https://none.example/');
  for (const call of [
    get('/reader/items', 400), change('POST', '/reader/items/mark', { itemIds: [] }, 400), change('POST', '/reader/items/mark', { itemIds: ['sample:1'], action: 'save' }, 400), change('POST', '/reader/items/mark', { itemIds: ['sample:1'], action: 'unread' }, 200),
    get('/headlines', 404, '/headlines?page=unknown'), get('/headlines/:source', 404, '/headlines/unknown'), change('POST', '/headlines/harvest/:source', undefined, 500, '/headlines/harvest/unknown'),
    change('PATCH', '/items/state', { itemIds: ['sample:1'], action: 'like' }, 400), get('/items/:slug', 404, '/items/' + slug('unknown')),
    change('PATCH', '/workspace/preferences', [], 400), change('PUT', '/workspace/checkpoints/:mode', {}, 400, '/workspace/checkpoints/unknown'), change('PUT', '/workspace/sources/:sourceKey', {}, 400, '/workspace/sources/sample'),
    get('/annotations', 400, '/annotations?itemId='), change('POST', '/annotations', {}, 400), change('POST', '/annotations', { itemId: 'sample:1' }, 400), change('POST', '/annotations', { itemId: 'unknown', note: 'Read later' }, 404),
    change('PATCH', '/annotations/:annotationId', { note: '' }, 400, '/annotations/note-1'), change('PATCH', '/annotations/:annotationId', {}, 404, '/annotations/unknown'),
    change('DELETE', '/annotations/:annotationId', undefined, 400, '/annotations/' + 'x'.repeat(129)), change('DELETE', '/annotations/:annotationId', undefined, 404, '/annotations/unknown'),
    change('POST', '/data/import', { format: 'other' }, 400), get('/scroll/sessions/:sessionId', 404, '/scroll/sessions/unknown'), get('/scroll/item/:slug', 404, '/scroll/item/' + slug('unknown')),
    change('POST', '/scroll/dismiss', {}, 400), change('POST', '/scroll/dismiss', { itemIds: ['reader:1', 'sample:1'] }, 207), change('POST', '/scroll/dismiss', { itemIds: ['sample:1'] }, 502),
    get('/detail/:feedItemId', 400, '/detail/' + 'x'.repeat(513)), get('/detail/:feedItemId', 404, '/detail/none'),
    get('/icon', 400), get('/icon', 404, '/icon' + none), get('/image', 400), get('/readable', 400), get('/readable', 502, '/readable' + none),
  ]) {
    const response = await answer(fixture, call);
    if (call.status === 502) {
      const route = fixture.compiled.operations.find(row => row.operation === call.op);
      observeOutcome(route.operationId, 'unavailable', response);
    }
  }
});
