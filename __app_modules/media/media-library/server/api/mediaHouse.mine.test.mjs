/**
 * Displays "Only for me" (__docs/reference/media/media-app-technical.md §2.9c) through the module that
 * wires them: the person's own file, the household's, its queries and content limits are the real ones.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createSenderOf } from '#api/v1/routers/launch.mjs';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../../../__capabilities/iam/server/public.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { YamlSavedQueryDatastore } from '../../../../../__capabilities/content-catalog/server/adapters/persistence/YamlSavedQueryDatastore.mjs';
import { SavedQueryService } from '../../../../../__capabilities/content-catalog/server/application/SavedQueryService.mjs';
import { createCallerContent } from '../../../../../__capabilities/content-catalog/server/caller-content.mjs';
import { createQueryTitles } from '../../../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { createMediaHouseModule } from '../composition/mediaHouse.mjs';

// films:1xx are for everyone, films:9xx are not. The source gives no answer for films:77x.
const film = (id) => ({ id, title: `Title ${id.split(':')[1]}`, metadata: { type: 'movie', contentRating: /:9/.test(id) ? 'R' : 'G' } });
const FILE = `tabs:
  - { id: main, name: Main, displays: [plain] }
  - { id: late, name: Late, displays: [grown] }
  - { id: off, name: Off, hidden: true, displays: [plain] }
displays:
  - { id: plain, name: Plain, query: display-plain }
  - { id: grown, name: Grown, query: display-grown }
`;
const LINES = [{ type: 'titles', ids: ['films:104', 'films:101'] }];
const NOBODY = null;
const adult = { person: 'adult-a' };
const child = { person: 'child-a', limited: true };
const other = { person: 'child-b' };

let root;
let app;
let logged;
let failing;
const households = () => join(root, 'household', 'media', 'displays.yml');
const own = (person, ...rest) => join(root, 'users', person, 'apps', 'media', ...rest);
const ownFile = (person) => parse(readFileSync(own(person, 'displays.yml'), 'utf8'));
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

function start({ mayArrange = async () => true, mayReadMine = async () => true } = {}) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({ source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [] }, { category: 'media' });
  const log = (event, data) => logged.push(JSON.stringify([event, data]));
  const logger = { info: log, warn: log, debug: log, error: log };
  const queries = new YamlSavedQueryDatastore({ dataPath: root });
  const savedQueryService = new SavedQueryService({ readQuery: queries.readQuery.bind(queries), items: queries.items });
  const contentCatalog = {
    resolveSource: (source, id) => (source === 'films' ? { source, localId: id.slice(6) } : null),
    readList: async () => null, getListPage: async () => null,
    findItem: async (_, id) => { if (/:77/.test(id)) throw new Error(`no answer for ${id}`); return { item: film(id), presence: 'found' }; },
  };
  const { router } = createMediaHouseModule({
    configService: {
      getHouseholdPath: (name) => join(root, 'household', name), getDefaultHouseholdId: () => 'home',
      householdExists: (id) => ['home', 'other'].includes(id), getAllHouseholdIds: () => ['home'],
      getUserDir: (name) => join(root, 'users', name), getAllUserProfiles: () => new Map(['adult-a', 'child-a', 'child-b'].map((id) => [id, {}])),
    },
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger, deadline: (work) => (failing ? Promise.reject(failing) : work) }),
    queryTitles: createQueryTitles({ registry, savedQueryService, contentCatalog, logger }),
    personOf: createSenderOf((device) => (device === 'phone-a' ? 'adult-a' : null)), mayArrange, mayReadMine,
    nowLocal: () => '2026-12-10 12:00:00', logger,
  });
  app = express();
  app.use(express.json());
  // A plain sign-in, as the house has it: no account session and no scopes.
  app.use((req, _res, next) => {
    req.householdId = 'home';
    if (req.get('X-Person')) req.user = { sub: req.get('X-Person'), hid: 'home', roles: [] };
    req.deviceId = req.get('X-Dayside-Device') ?? 'ua';
    req.deviceIdSource = req.get('X-Dayside-Device') ? 'header' : 'user-agent';
    return req.get('X-Limited')
      ? runWithContentAccess({ labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) }, next) : next();
  });
  app.use('/api/v1/media', router);
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mine-'));
  logged = [];
  failing = null;
  write(households(), FILE);
  write(join(root, 'content', 'lists', 'queries', 'display-plain.yml'), 'title: Plain\nitems:\n  - { type: titles, ids: ["films:101", "films:102"] }\n');
  write(join(root, 'content', 'lists', 'queries', 'display-grown.yml'), 'title: Grown\nitems:\n  - { type: titles, ids: ["films:901"] }\n');
  start();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function call(who, method, path, body) {
  const sent = request(app)[method](`/api/v1/media${path}`).set('X-Dayside-Device', who?.device ?? 'browser:one');
  if (who?.person) sent.set('X-Person', who.person);
  if (who?.limited) sent.set('X-Limited', '1');
  return body ? sent.send(body) : sent;
}
async function settled(who, path) {
  for (let i = 0; i < 50; i += 1) {
    const { status, body } = await call(who, 'get', path);
    if (status !== 200 || !body.pending) return body;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error('still pending');
}
const mine = (who) => settled(who, '/my-display-tabs');
const page = (who, tab = '') => settled(who, `/displays?tab=${encodeURIComponent(tab)}`);
const make = async (who, changes = {}) => call(who, 'post', '/my-displays', { revision: (await mine(who)).revision, name: 'To watch', lines: LINES, tabs: ['main'], ...changes });
const ids = (list) => list.map(({ id }) => id);

describe('a display for one person', () => {
  it('a plain signed-in member makes one and reads it, after the household\'s', async () => {
    const { status, body } = await make(adult);
    expect([status, body.name, body.tabs, ids(body.titles)]).toEqual([201, 'To watch', ['main'], ['films:104', 'films:101']]);
    const seen = await page(adult, 'main');
    expect(seen.displays.map(({ id, name, mine: is, total, titles }) => [id, name, is, total, ids(titles)])).toEqual([
      ['plain', 'Plain', undefined, 2, ['films:101', 'films:102']],
      // One of its two faces out above already.
      [body.id, 'To watch', true, 2, ['films:104']],
    ]);
    expect([seen.mayArrange, seen.mayArrangeMine]).toEqual([true, true]);
    expect((await settled(adult, `/displays/${encodeURIComponent(body.id)}`)).total).toBe(2);
  });

  it('nobody signed in gets exactly what they got before, and may not make one', async () => {
    const before = await page(NOBODY, 'main');
    await make(adult);
    const after = await call(NOBODY, 'get', '/displays?tab=main');
    expect(after.body).toEqual(before);
    expect(Object.keys(after.body)).toEqual(['date', 'pending', 'tab', 'tabs', 'displays', 'mayArrange']);
    for (const [method, path, body] of [['get', '/my-display-tabs'], ['put', '/my-display-tabs', { tabs: [] }], ['post', '/my-display-tabs/undo', {}],
      ['post', '/my-displays', { name: 'x', person: 'adult-a', userId: 'adult-a' }], ['get', '/my-displays/x/settings'], ['put', '/my-displays/x', {}], ['delete', '/my-displays/x']]) {
      const { status, body: said } = await call(NOBODY, method, path, body);
      expect([path, status, said.code]).toEqual([path, 409, 'NOBODY_SIGNED_IN']);
    }
  });

  it('is in the person\'s own file, under an id that tells nothing, and never in the household\'s', async () => {
    const { body } = await make(adult);
    expect(body.id).toMatch(/^~mine-[0-9a-f]{5}$/);
    expect(ownFile('adult-a')).toEqual({ tabs: [{ id: 'main', displays: [body.id] }], displays: [{ id: body.id, name: 'To watch', lines: LINES }] });
    expect(existsSync(own('adult-a', 'displays-front', `${body.id}.yml`))).toBe(true);
    expect(readFileSync(households(), 'utf8')).toBe(FILE);
    expect(readdirSync(join(root, 'household', 'media')).filter((name) => name !== 'displays-front')).toEqual(['displays.yml']);
    expect(readdirSync(join(root, 'content', 'lists', 'queries'))).toEqual(['display-grown.yml', 'display-plain.yml']);
  });

  it('the log says nothing of what is theirs, also when a source or a check gives no answer', async () => {
    const lines = [{ type: 'titles', ids: ['films:771', 'films:104'] }];
    const { id, revision } = (await make(adult, { lines, pins: ['films:772'] })).body;
    const at = `/my-displays/${encodeURIComponent(id)}`;
    await page(adult, 'main');
    await call(adult, 'get', `/displays/${encodeURIComponent(id)}`);
    await call(adult, 'get', `${at}/settings`);
    const { body } = await call(adult, 'put', at, { revision, name: 'Later on', lines: [...lines, { type: 'list', id: 'films:773' }], leaveOut: ['films:104'] });
    expect((await call(adult, 'put', at, { revision, name: 'Stale' })).status).toBe(409);
    const back = await call(adult, 'post', '/my-display-tabs/undo', { revision: body.revision });
    expect((await call(adult, 'delete', `${at}?revision=${back.body.revision}`)).status).toBe(200);
    await make(child, { lines });
    failing = new Error('cannot check films:104');
    await call(child, 'get', '/displays?tab=main');
    await call(child, 'get', '/my-display-tabs');
    expect(logged.filter((line) => /read_failed|incomplete|caller_check_failed/.test(line)).length).toBeGreaterThan(3);
    // The household's own displays may be named; what is in theirs is not.
    expect(logged.filter((line) => /read_failed/.test(line) && /~mine|"display"/.test(line))).toEqual([]);
    expect(logged.filter((line) => /To watch|Later on|Stale|adult-a|child-a|films:(77|104)/.test(line))).toEqual([]);
  });

  it('of the household\'s own the log says which display could not be read, also for a pin', async () => {
    write(households(), FILE.replace('query: display-plain }', 'query: display-plain, pins: ["films:771"] }'));
    start();
    await page(NOBODY, 'main');
    expect(logged.filter((line) => line.includes('read_failed'))).toContain(JSON.stringify(['content.query_titles.read_failed', { source: 'films', reason: 'unreachable', display: 'plain' }]));
  });

  it('another person sees nothing of it, nor does the household\'s Arrange', async () => {
    const { id } = (await make(adult)).body;
    const at = encodeURIComponent(id);
    const { mayArrangeMine, ...theirs } = await page(other, 'main');
    expect(theirs).toEqual(await page(NOBODY, 'main'));
    expect(JSON.stringify([await mine(other), await settled(adult, '/display-tabs')])).not.toMatch(/To watch|~mine/);
    const { revision } = await mine(other);
    const unknown = await call(other, 'get', '/displays/~mine-00000');
    const known = await call(other, 'get', `/displays/${at}`);
    expect([known.status, known.body]).toEqual([404, unknown.body]);
    for (const [method, path, body] of [['get', `/my-displays/${at}/settings`], ['put', `/my-displays/${at}`, { revision, name: 'Taken' }], ['delete', `/my-displays/${at}?revision=${revision}`], ['get', `/displays/${at}/settings`]]) {
      expect((await call(other, method, path, body)).status, path).toBe(404);
    }
    expect(ownFile('adult-a').displays[0].name).toBe('To watch');
  });

  it('is left out on a shared screen, and there is no arranging it there; a phone of their own has it', async () => {
    await make(adult);
    const shared = { ...adult, device: 'fleet:hall' };
    expect(await page(shared, 'main')).toEqual(await page(NOBODY, 'main'));
    expect((await call(shared, 'get', '/my-display-tabs')).status).toBe(409);
    expect((await page({ ...adult, device: 'fleet:phone-a' }, 'main')).displays).toHaveLength(2);
  });

  it('is of their own household only', async () => {
    await make(adult);
    expect((await call(adult, 'get', '/displays?tab=main&household=other')).body.mayArrangeMine).toBeUndefined();
    expect((await call(adult, 'get', '/my-display-tabs?household=other')).status).toBe(409);
  });

  it('keeps to the person\'s own content limits', async () => {
    const { body } = await make(child, { lines: [{ type: 'titles', ids: ['films:101', 'films:103'] }] });
    write(own('child-a', 'displays.yml'), readFileSync(own('child-a', 'displays.yml'), 'utf8').replace('films:101', 'films:902'));
    start();
    const seen = await page(child, 'main');
    expect(seen.displays.map(({ id, total, titles }) => [id, total, ids(titles)])).toEqual([['plain', 2, ['films:101', 'films:102']], [body.id, 1, ['films:103']]]);
    expect(seen.tabs).toEqual([{ id: 'main', name: 'Main' }]);
  });

  it('a household tab with nothing of the household for them is not told because of it', async () => {
    write(own('child-a', 'displays.yml'), 'tabs: [{ id: late, displays: ["~a"] }]\ndisplays: [{ id: "~a", name: A, lines: [{ type: titles, ids: ["films:101"] }] }]\n');
    expect((await page(child, 'late')).tabs).toEqual([{ id: 'main', name: 'Main' }]);
    const all = await mine(child);
    expect([ids(all.tabs), ids(all.displays)]).toEqual([['main'], ['~a']]);
  });

  it('may use a household query, and stays as it is when the household changes its own', async () => {
    write(own('adult-a', 'displays.yml'), 'tabs: [{ id: main, displays: ["~a"] }]\ndisplays: [{ id: "~a", name: A, query: display-grown }]\n');
    expect(ids((await page(adult, 'main')).displays[1].titles)).toEqual(['films:901']);
    const { revision } = await settled(adult, '/display-tabs');
    const { status } = await call(adult, 'put', '/displays/grown', { revision, lines: [{ type: 'titles', ids: ['films:905'] }] });
    expect(status).toBe(200);
    expect(parse(readFileSync(households(), 'utf8')).displays[1].query).toBe('display-grown-2');
    expect(ids((await page(adult, 'main')).displays[1].titles)).toEqual(['films:901']);
  });

  it('a file of theirs that nobody can read takes nothing from the household\'s page', async () => {
    write(own('adult-a', 'displays.yml'), 'displays: [ {');
    expect(ids((await page(adult, 'main')).displays)).toEqual(['plain']);
    expect((await call(adult, 'get', '/my-display-tabs')).body.code).toBe('DISPLAYS_UNREADABLE');
    // It says which part is lacking, to them alone.
    expect((await page(adult, 'main')).unread).toEqual(['mine']);
    expect(await page(NOBODY, 'main')).not.toHaveProperty('unread');
  });

  it('a household file nobody could read since the start takes nothing from their own', async () => {
    const { id } = (await make(adult)).body;
    const all = await mine(adult);
    const { body: { tabs } } = await call(adult, 'put', '/my-display-tabs', { revision: all.revision, tabs: [...all.tabs.map((tab) => ({ id: tab.id })), { name: 'Mine', displays: [id] }] });
    const own_ = tabs.at(-1).id;
    const kept = ownFile('adult-a').tabs;
    write(households(), 'tabs: [ {');
    start();
    const seen = await call(adult, 'get', '/displays');
    expect([seen.status, seen.body.tab, seen.body.tabs, ids(seen.body.displays), seen.body.unread]).toEqual([200, own_, [{ id: own_, name: 'Mine', mine: true }], [id], ['house']]);
    expect((await call(adult, 'get', `/displays/${encodeURIComponent(id)}`)).body.total).toBe(2);
    const theirs = await mine(adult);
    expect([ids(theirs.tabs), ids(theirs.displays), theirs.unread]).toEqual([[own_], [id], ['house']]);
    // Where it stands on the household's tabs is kept through a change made meanwhile.
    expect((await call(adult, 'put', `/my-displays/${encodeURIComponent(id)}`, { revision: theirs.revision, name: 'Later' })).status).toBe(200);
    expect((await call(adult, 'put', '/my-display-tabs', { revision: (await mine(adult)).revision, tabs: [{ id: own_, name: 'Ours' }] })).body.unread).toEqual(['house']);
    expect(ownFile('adult-a').tabs).toEqual(kept.map((tab) => (tab.id === own_ ? { ...tab, name: 'Ours' } : tab)));
    // For nobody, and for a display of the household's, it is as it was.
    expect([(await call(NOBODY, 'get', '/displays')).status, (await call(adult, 'get', '/displays/plain')).status]).toEqual([500, 500]);
  });

  it('who may not read their own gets the household\'s answer', async () => {
    const { id } = (await make(adult)).body;
    start({ mayReadMine: async () => false });
    const seen = await call(adult, 'get', '/displays?tab=main');
    expect(seen.body).toEqual(await page(NOBODY, 'main'));
    expect((await call(adult, 'get', `/displays/${encodeURIComponent(id)}`)).status).toBe(404);
  });

  it('one file that cannot be read costs the household at most one new query', async () => {
    write(own('child-b', 'displays.yml'), 'displays: [ {');
    const queries = () => readdirSync(join(root, 'content', 'lists', 'queries')).filter((name) => name.endsWith('.yml'));
    const change = async (n) => {
      const { revision } = await settled(adult, '/display-tabs');
      expect((await call(adult, 'put', '/displays/plain', { revision, lines: [{ type: 'titles', ids: [`films:${n}`] }] })).status).toBe(200);
    };
    for (const n of [103, 104]) await change(n);
    start();
    for (const n of [105, 106]) await change(n);
    expect(queries()).toEqual(['display-grown.yml', 'display-plain-2.yml', 'display-plain.yml']);
    expect(logged.filter((line) => line.includes('own_file_unreadable')).length).toBeGreaterThan(0);
    expect(logged.filter((line) => line.includes('child-b'))).toEqual([]);
  });

  it('a file that could be read before counts as it was then', async () => {
    write(own('child-b', 'displays.yml'), 'displays: [{ id: "~a", name: A, query: display-grown }]\n');
    await page(other, 'main');
    write(own('child-b', 'displays.yml'), 'displays: [ {');
    for (const [id, n] of [['plain', 103], ['grown', 905]]) {
      const { revision } = await settled(adult, '/display-tabs');
      await call(adult, 'put', `/displays/${id}`, { revision, lines: [{ type: 'titles', ids: [`films:${n}`] }] });
    }
    expect(parse(readFileSync(households(), 'utf8')).displays.map(({ query }) => query)).toEqual(['display-plain', 'display-grown-2']);
  });
});

describe('arranging them', () => {
  it('a tab of their own comes after the household\'s; hidden household tabs are not named', async () => {
    const { body } = await make(adult, { tabs: [] });
    const was = await mine(adult);
    expect(was.tabs.map(({ id, name, mine: is, displays }) => [id, name, is, displays])).toEqual([['main', 'Main', undefined, []], ['late', 'Late', undefined, []]]);
    const { status, body: now } = await call(adult, 'put', '/my-display-tabs', { revision: was.revision, tabs: [...was.tabs.map(({ id }) => ({ id })), { name: 'Mine', displays: [body.id] }] });
    expect(status).toBe(200);
    const tab = now.tabs[2];
    expect([tab.name, tab.mine, tab.displays, tab.id]).toEqual(['Mine', true, [body.id], expect.stringMatching(/^~mine-/)]);
    const seen = await page(adult, tab.id);
    expect(seen.tabs).toEqual([{ id: 'main', name: 'Main' }, { id: 'late', name: 'Late' }, { id: tab.id, name: 'Mine', mine: true }]);
    expect([seen.tab, ids(seen.displays)]).toEqual([tab.id, [body.id]]);
    expect((await page(other, tab.id)).tab).toBe('main');
  });

  it('a household tab can hold theirs, and is not theirs to change', async () => {
    const { revision, tabs } = await mine(adult);
    const { status, body } = await call(adult, 'put', '/my-display-tabs', { revision, tabs: [{ id: tabs[0].id, name: 'Other' }] });
    expect([status, body.code]).toEqual([400, 'INVALID_ARRANGEMENT']);
  });

  it('changes, undoes and removes; each file has a revision of its own', async () => {
    const { id } = (await make(adult)).body;
    const at = `/my-displays/${encodeURIComponent(id)}`;
    const households_ = (await settled(adult, '/display-tabs')).revision;
    const { revision } = await mine(adult);
    const changed = await call(adult, 'put', at, { revision, name: 'Later', lines: [{ type: 'titles', ids: ['films:105'] }], tabs: ['late'] });
    expect([changed.status, changed.body.name, ids(changed.body.titles), changed.body.tabs]).toEqual([200, 'Later', ['films:105'], ['late']]);
    expect((await call(adult, 'put', at, { revision, name: 'Stale' })).body.code).toBe('ARRANGEMENT_CHANGED');
    expect((await settled(adult, '/display-tabs')).revision).toBe(households_);
    expect((await call(other, 'post', '/my-display-tabs/undo', { revision: changed.body.revision })).status).toBe(404);
    // The revision of somebody else's says nothing of what they have.
    const refused = await call(other, 'put', '/my-display-tabs', { revision: changed.body.revision, tabs: [] });
    expect([refused.status, refused.body.code, refused.body.changed]).toEqual([409, 'ARRANGEMENT_CHANGED', null]);
    const back = await call(adult, 'post', '/my-display-tabs/undo', { revision: changed.body.revision });
    expect([back.status, back.body.displays[0].name]).toEqual([200, 'To watch']);
    expect((await call(adult, 'delete', `${at}?revision=${back.body.revision}`)).status).toBe(200);
    expect(ownFile('adult-a').displays).toEqual([]);
  });

  it('needs no right to change the household\'s', async () => {
    start({ mayArrange: async () => false });
    expect((await make(child, { lines: [] })).status).toBe(201);
    const seen = await page(child, 'main');
    expect([seen.mayArrange, seen.mayArrangeMine]).toEqual([false, true]);
  });

  it('one on a tab that is not up now is kept, and named to its owner', async () => {
    write(own('adult-a', 'displays.yml'), 'tabs: [{ id: off, displays: ["~a"] }]\ndisplays: [{ id: "~a", name: A, lines: [{ type: titles, ids: ["films:101"] }] }]\n');
    const all = await mine(adult);
    expect([all.tabs.flatMap(({ displays }) => displays), ids(all.displays)]).toEqual([[], ['~a']]);
    await call(adult, 'put', '/my-displays/~a', { revision: all.revision, tabs: ['main'] });
    expect(ownFile('adult-a').tabs).toEqual([{ id: 'off', displays: ['~a'] }, { id: 'main', displays: ['~a'] }]);
  });
});
