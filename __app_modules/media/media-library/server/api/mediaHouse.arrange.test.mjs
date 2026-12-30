/**
 * Arranging what is on display (__docs/reference/media/media-app-technical.md §2.9c) through the
 * module that wires it: the household's file, its query files and content limits are the real ones.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../../../__capabilities/iam/server/public.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { YamlSavedQueryDatastore } from '../../../../../__capabilities/content-catalog/server/adapters/persistence/YamlSavedQueryDatastore.mjs';
import { SavedQueryService } from '../../../../../__capabilities/content-catalog/server/application/SavedQueryService.mjs';
import { createCallerContent } from '../../../../../__capabilities/content-catalog/server/caller-content.mjs';
import { createQueryTitles } from '../../../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { createMediaHouseModule } from '../composition/mediaHouse.mjs';
import { createMediaHouseRouter } from './mediaHouse.mjs';

const quiet = { info() {}, warn() {}, debug() {}, error() {} };
// films:1xx are for everyone, films:9xx are not; so are the lists.
const film = (id) => ({ id, title: `Title ${id.split(':')[1]}`, thumbnail: `/${id}.jpg`, metadata: { type: 'movie', contentRating: /:9|grown/.test(id) ? 'R' : 'G' } });
const LISTS = { 'films:shared': ['films:101', 'films:902', 'films:103'], 'films:grown': ['films:903', 'films:904'], 'films:empty': [] };

const FILE = `# Arranged by hand.
tabs:
  - { id: main, name: Main, displays: [mixed, grown, plain] }
  - { id: late, name: Late, displays: [grown] }
  - { id: june, name: June, up: { from: "06-01", to: "06-30" }, displays: [plain] }
  - { id: off, name: Off, hidden: true, displays: [plain] }

displays:
  - id: mixed
    name: Mixed   # what it is called
    query: display-mixed
    mine: kept
    pins:
      - "films:901"   # Nine-one
      - "films:101"   # One-one
    leaveOut: ["films:902", "films:103"]
  - { id: grown, name: Grown, query: display-grown }
  - { id: plain, name: Plain, query: shared-by-more }
`;
const MIXED = `title: "Mixed"
# Lists first
items:
  - { type: list, id: "films:shared" }   # Everything shared
  - { type: list, id: "films:grown" }   # Not for all
`;

let root;
let app;
let failing;
let logged;
const media = () => join(root, 'household', 'media');
const query = (name) => join(root, 'content', 'lists', 'queries', `${name}.yml`);
const text = () => readFileSync(join(media(), 'displays.yml'), 'utf8');
const file = () => parse(text());

function start(patch = {}) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({ source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [] }, { category: 'media' });
  const store = new YamlSavedQueryDatastore({ dataPath: root });
  const savedQueryService = new SavedQueryService({ readQuery: store.readQuery.bind(store), items: store.items });
  const contentCatalog = {
    resolveSource: (source, id) => (source === 'films' ? { source, localId: id.slice(6) } : null),
    readList: async (_, id) => { if (failing) throw new Error('down'); return LISTS[id]?.map(film) ?? null; },
    getListPage: async () => null,
    findItem: async (_, id) => (id === 'films:nothing' ? { item: null, presence: 'missing' } : { item: film(id), presence: 'found' }),
  };
  const { router } = createMediaHouseModule({
    configService: { getHouseholdPath: (name, id) => join(root, id === 'other' ? 'household-other' : 'household', name), getDefaultHouseholdId: () => 'home', householdExists: (id) => id === 'home', getAllHouseholdIds: () => ['home', 'other'] },
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger: quiet }),
    queryTitles: Object.assign(createQueryTitles({ registry, savedQueryService, contentCatalog, logger: quiet }), patch),
    nowLocal: () => '2026-12-10 12:00:00', logger: { ...quiet, error: (event, data) => logged.push([event, data]) },
  });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => (req.get('X-Child')
    ? runWithContentAccess({ labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) }, next) : next()));
  app.use('/api/v1/media', router);
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arrange-'));
  failing = false;
  logged = [];
  mkdirSync(media(), { recursive: true });
  mkdirSync(join(root, 'content', 'lists', 'queries'), { recursive: true });
  writeFileSync(join(media(), 'displays.yml'), FILE);
  writeFileSync(query('display-mixed'), MIXED);
  writeFileSync(query('display-grown'), 'title: Grown\nitems:\n  - { type: list, id: "films:grown" }\n');
  writeFileSync(query('shared-by-more'), 'title: More\nitems:\n  - { type: titles, ids: ["films:101", "films:104"] }\n');
  start();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const call = (method, path, body, child = false) => {
  const sent = request(app)[method](`/api/v1/media${path}`);
  if (child) sent.set('X-Child', '1');
  return body ? sent.send(body) : sent;
};
/** Asked again until everything is read, as the page does. */
async function arrangement(child = false) {
  for (let i = 0; i < 50; i += 1) {
    const { body } = await call('get', '/display-tabs', null, child);
    if (!body.pending) return body;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error('still pending');
}
const settings = async (id, child = false) => (await call('get', `/displays/${id}/settings`, null, child)).body;
const names = (list) => list.map(({ id }) => id);

describe('reading', () => {
  it('every tab and display, hidden and out of date too, with when it comes back', async () => {
    const all = await arrangement();
    expect(all.tabs).toEqual([
      { id: 'main', name: 'Main', up: null, hidden: false, now: true, until: null, from: null, displays: ['mixed', 'grown', 'plain'] },
      { id: 'late', name: 'Late', up: null, hidden: false, now: true, until: null, from: null, displays: ['grown'] },
      { id: 'june', name: 'June', up: { from: '06-01', to: '06-30' }, hidden: false, now: false, until: null, from: '2027-06-01', displays: ['plain'] },
      { id: 'off', name: 'Off', up: null, hidden: true, now: true, until: null, from: null, displays: ['plain'] },
    ]);
    expect(all.displays.map(({ id, total, titles }) => [id, total, names(titles)])).toEqual([
      ['mixed', 4, ['films:901', 'films:101', 'films:903']], ['grown', 2, ['films:903', 'films:904']], ['plain', 2, ['films:101', 'films:104']],
    ]);
    expect(Object.keys(all.displays[0].titles[0])).toEqual(['id', 'title', 'type', 'parentTitle', 'art']);
  });

  it('the page says whether the caller may arrange it', async () => {
    expect((await call('get', '/displays')).body.mayArrange).toBe(true);
    const displays = { page: async () => ({ tab: null }) };
    const says = async (config) => (await request(express().use(createMediaHouseRouter({ displays, ...config }))).get('/displays')).body.mayArrange;
    expect([await says({ arrangement: {}, mayArrange: async () => false }), await says({ arrangement: {} }), await says({})]).toEqual([false, true, false]);
  });

  it('one display: its settings, lines with their names, and titles', async () => {
    const mixed = await settings('mixed');
    expect(mixed).toMatchObject({
      pending: false, name: 'Mixed', note: null, up: null, now: true, turn: 'never', rows: 1, tabs: ['main'], pins: ['films:901', 'films:101'], total: 4,
      lines: [
        { line: { type: 'list', id: 'films:shared' }, lists: [{ title: 'Title shared', type: 'movie' }], count: 3 },
        { line: { type: 'list', id: 'films:grown' }, lists: [{ title: 'Title grown', type: 'movie' }], count: 2 },
      ],
    });
    expect(names(mixed.leaveOut)).toEqual(['films:902', 'films:103']);
    expect(mixed.revision).toBe((await arrangement()).revision);
    expect((await call('get', '/displays/mixed/settings?take=1')).body.titles).toHaveLength(1);
    for (const take of ['0', '1001', 'x']) expect((await call('get', `/displays/mixed/settings?take=${take}`)).body.code).toBe('INVALID_PAGE');
    expect((await call('get', '/displays/nothing/settings')).status).toBe(404);
  });
});

describe('which displays hold a title', () => {
  const holding = async (title, child) => (await call('get', `/display-tabs?title=${title}`, null, child)).body.displays.map(({ id, holds }) => [id, holds]);

  it('is said of every display when a title is named, and of none without', async () => {
    const all = await arrangement();
    expect(all.displays.some((display) => 'holds' in display)).toBe(false);
    for (const title of ['films:101', 'films:nowhere']) {
      const expected = await Promise.all(all.displays.map(async ({ id }) => [id, names((await settings(id)).titles).includes(title)]));
      expect(await holding(title)).toEqual(expected);
      expect(expected.some(([, holds]) => holds)).toBe(title === 'films:101');
    }
  });

  it('never tells a caller with limits of a title they may not see', async () => {
    await arrangement(true);
    expect((await holding('films:901', true)).some(([, holds]) => holds)).toBe(false);
    await arrangement();
    expect((await holding('films:901')).some(([, holds]) => holds)).toBe(true);
  });
});

describe('tabs', () => {
  it('a new order, name and tab; the comments and every other line of the file stay, and the file before is kept', async () => {
    const { revision, tabs } = await arrangement();
    const { status, body } = await call('put', '/display-tabs', { revision, tabs: [{ id: 'late' }, { id: 'main', name: 'Home' }, { name: 'New one' }, ...tabs.slice(2).map(({ id }) => ({ id }))] });
    expect([status, body.tabs.map(({ name }) => name)]).toEqual([200, ['Late', 'Home', 'New one', 'June', 'Off']]);
    expect(body.revision).not.toBe(revision);
    expect(body.revision).toBe((await arrangement()).revision);
    expect(text().slice(text().indexOf('displays:\n  - id: mixed'))).toBe(FILE.slice(FILE.indexOf('displays:\n  - id: mixed')));
    expect(text()).toContain('# Arranged by hand.');
    expect(readFileSync(join(media(), 'displays-versions', 'displays-0001.yml'), 'utf8')).toBe(FILE);
  });

  it('removed, its displays stay; the page follows at once', async () => {
    const { revision } = await arrangement();
    await call('put', '/display-tabs', { revision, tabs: [{ id: 'late' }] });
    expect([file().tabs.map(({ id }) => id), file().displays.length]).toEqual([['late'], 3]);
    expect((await call('get', '/displays')).body.tabs).toEqual([{ id: 'late', name: 'Late' }]);
  });
});

describe('a display', () => {
  it('settings, pins and tabs in one change; an id gets its title beside it, and one that is put back its old words', async () => {
    const { revision } = await arrangement();
    const { status, body } = await call('put', '/displays/mixed', {
      revision, turn: 'weekly', rows: 2, up: { from: '12-01', to: 'epiphany' }, pins: ['films:101', 'films:105'], leaveOut: ['films:901'], tabs: ['late', 'off'],
    });
    expect([status, body.turn, body.rows, body.until, body.tabs, body.pins, names(body.leaveOut), body.empty]).toEqual([200, 'weekly', 2, '2027-01-06', ['late', 'off'], ['films:101', 'films:105'], ['films:901'], []]);
    expect(names(body.titles).slice(0, 2)).toEqual(['films:101', 'films:105']);
    expect(text()).toMatch(/"films:101" +# One-one\n +- "films:105" +# Title 105\n/);
    expect(text()).toMatch(/name: Mixed   # what it is called\n[^]*mine: kept/);
    expect(file().tabs.map(({ displays }) => displays)).toEqual([['grown', 'plain'], ['grown', 'mixed'], ['plain'], ['plain', 'mixed']]);
    expect(readFileSync(query('display-mixed'), 'utf8')).toBe(MIXED);
  });

  it('lines go into its query, whose comments stay; one that answers nothing is said', async () => {
    const { revision, lines } = await settings('mixed');
    const { body } = await call('put', '/displays/mixed', { revision, lines: [{ type: 'list', id: 'films:empty' }, lines[0].line, { type: 'titles', ids: ['films:104', 'films:nothing'] }] });
    expect([body.empty, body.lines.map(({ count }) => count)]).toEqual([[0], [0, 3, 1]]);
    const now = readFileSync(query('display-mixed'), 'utf8');
    expect(now).toContain('# Lists first');
    expect(now).toContain('  - { type: list, id: "films:shared" }   # Everything shared');
    expect(now).toMatch(/"films:104" +# Title 104/);
    expect(parse(now).items.map(({ id, ids }) => id ?? ids)).toEqual(['films:empty', 'films:shared', ['films:104', 'films:nothing']]);
    expect(text()).toBe(FILE);
    expect(readFileSync(join(root, 'content', 'lists', 'queries', 'versions', 'display-mixed-0001.yml'), 'utf8')).toBe(MIXED);
  });

  it('a query other things may use is left alone: the display gets its own', async () => {
    const before = readFileSync(query('shared-by-more'), 'utf8');
    const { revision } = await settings('plain');
    const { body } = await call('put', '/displays/plain', { revision, lines: [{ type: 'titles', ids: ['films:105'] }] });
    expect(names(body.titles)).toEqual(['films:105']);
    expect([file().displays[2].query, readFileSync(query('shared-by-more'), 'utf8')]).toEqual(['display-plain', before]);
    expect(parse(readFileSync(query('display-plain'), 'utf8'))).toEqual({ title: 'Plain', items: [{ type: 'titles', ids: ['films:105'] }] });
  });

  it.each([
    ['another household displays it', () => { mkdirSync(join(root, 'household-other', 'media'), { recursive: true }); writeFileSync(join(root, 'household-other', 'media', 'displays.yml'), 'displays:\n  - { id: theirs, name: Theirs, query: display-mixed }\n'); }],
    ['nobody can read what another household displays', () => { mkdirSync(join(root, 'household-other', 'media'), { recursive: true }); writeFileSync(join(root, 'household-other', 'media', 'displays.yml'), 'displays: ['); }],
    ['a list plays it', () => { mkdirSync(join(root, 'content', 'lists', 'menus'), { recursive: true }); writeFileSync(join(root, 'content', 'lists', 'menus', 'evening.yml'), 'items:\n  - { label: Films, input: "query:display-mixed" }\n'); }],
    ['another query is made of it', () => writeFileSync(query('both'), 'items:\n  - query: display-mixed\n')],
  ])('nor is one of its own changed when %s', async (why, use) => {
    use();
    const { revision, lines } = await settings('mixed');
    const { status, body } = await call('put', '/displays/mixed', { revision, lines: [lines[0].line] });
    expect([status, body.lines.length, file().displays[0].query, readFileSync(query('display-mixed'), 'utf8')]).toEqual([200, 1, 'display-mixed-2', MIXED]);
    expect(parse(readFileSync(query('display-mixed-2'), 'utf8')).items).toEqual([{ type: 'list', id: 'films:shared' }]);
    if (why.startsWith('nobody')) return;
    // Its new one is its own.
    await call('put', '/displays/mixed', { revision: body.revision, lines: [] });
    expect([file().displays[0].query, parse(readFileSync(query('display-mixed-2'), 'utf8')).items]).toEqual(['display-mixed-2', []]);
  });

  it('a query file nobody can read is not taken for an empty one; what stood there stays up', async () => {
    const up = names((await call('get', '/displays?tab=main')).body.displays[0].titles);
    writeFileSync(query('display-mixed'), 'items: [');
    start();
    const { revision } = await settings('mixed');
    const { status, body } = await call('put', '/displays/mixed', { revision, name: 'Other', lines: [{ type: 'list', id: 'films:shared' }] });
    expect([status, body.code, body.error]).toEqual([409, 'DISPLAYS_UNREADABLE', 'What fills this display cannot be read, so it cannot be changed here']);
    expect([text(), readFileSync(query('display-mixed'), 'utf8'), existsSync(query('display-mixed-2'))]).toEqual([FILE, 'items: [', false]);
    expect(names((await call('get', '/displays?tab=main')).body.displays[0].titles)).toEqual(up);
    // What does not touch it can be changed.
    expect((await call('put', '/displays/mixed', { revision, name: 'Other' })).status).toBe(200);
  });

  it('a source that is down is not taken for an empty line', async () => {
    const { revision } = await settings('mixed');
    failing = true;
    const { body } = await call('put', '/displays/mixed', { revision, lines: [{ type: 'list', id: 'films:shared' }, { type: 'list', id: 'films:other' }] });
    expect([body.empty, body.lines.map(({ count }) => count)]).toEqual([[], [null, null]]);
  });

  it('a new one, on a tab; and one deleted, on none, its query file kept', async () => {
    const { revision } = await arrangement();
    const made = await call('post', '/displays', { revision, name: 'Rainy days', tabs: ['late'], lines: [{ type: 'list', id: 'films:shared' }] });
    expect([made.status, made.body.total, made.body.tabs]).toEqual([201, 3, ['late']]);
    const { id } = made.body;
    expect(id).toMatch(/^rainy-days-[0-9a-f]{5}$/);
    expect((await call('get', '/displays?tab=late')).body.displays.map((shelf) => shelf.name)).toEqual(['Grown', 'Rainy days']);
    const gone = await call('delete', `/displays/${id}?revision=${made.body.revision}`);
    expect([gone.status, names(gone.body.displays), text().includes(id)]).toEqual([200, ['mixed', 'grown', 'plain'], false]);
    expect(existsSync(query(`display-${id}`))).toBe(true);
    // Nothing in it yet: it can be filled later.
    const bare = await call('post', '/displays', { revision: gone.body.revision, name: 'Later' });
    expect([bare.status, bare.body.lines, bare.body.total]).toEqual([201, [], 0]);
  });

  it('a bad line, setting or missing revision is refused and writes nothing', async () => {
    const { revision } = await arrangement();
    const lines = [{ type: 'songs' }, { type: 'list' }, { type: 'list', id: 'nothing' }, { type: 'titles', ids: [] }, { type: 'films', library: 6, newest: 5, notPlayedFor: 9 }, { type: 'films', library: 6, newest: -1 }, { type: 'list', id: 'films:shared', extra: 1 }];
    for (const line of lines) {
      const { status, body } = await call('put', '/displays/mixed', { revision, name: 'Other', lines: [{ type: 'list', id: 'films:shared' }, line] });
      expect([status, body.code, body.line], JSON.stringify(line)).toEqual([400, 'INVALID_LINE', 1]);
    }
    const refused = [['put', '/displays/mixed', { revision, turn: 'x' }], ['put', '/displays/mixed', { revision, query: 'x' }], ['put', '/displays/mixed', { name: 'x' }], ['post', '/displays', { revision }],
      ['put', '/display-tabs', { revision }], ['delete', '/displays/mixed']];
    for (const [method, path, body] of refused) expect((await call(method, path, body)).body.code, path).toBe('INVALID_ARRANGEMENT');
    expect([text(), readdirSync(media()).includes('displays-versions')]).toEqual([FILE, false]);
  });
});

describe('a change of two files that stops halfway', () => {
  // The folder that keeps the file as it was cannot be written.
  const blocked = () => writeFileSync(join(media(), 'displays-versions'), 'in the way');
  const change = async (lines = [{ type: 'list', id: 'films:empty' }]) => {
    const { revision } = await settings('mixed');
    return call('put', '/displays/mixed', { revision, name: 'New', lines });
  };

  it('puts the query back, and can be made again', async () => {
    blocked();
    expect((await change()).status).toBe(500);
    expect([text(), readFileSync(query('display-mixed'), 'utf8'), logged]).toEqual([FILE, MIXED, []]);
    rmSync(join(media(), 'displays-versions'));
    expect((await change()).body).toMatchObject({ name: 'New', lines: [{ count: 0 }] });
  });

  it('leaves no file of a new query behind', async () => {
    blocked();
    const { revision } = await settings('plain');
    expect((await call('put', '/displays/plain', { revision, lines: [] })).status).toBe(500);
    expect([text(), existsSync(query('display-plain'))]).toEqual([FILE, false]);
  });

  it('says so when the query cannot be put back either', async () => {
    start({ putBack: () => { throw new Error('disk full'); } });
    blocked();
    const { status, body } = await change();
    expect([status, body.code, body.error]).toEqual([500, 'HALF_SAVED', 'What fills this display was changed, but nothing else of it, and it could not be put back']);
    expect(logged).toEqual([['media.displays.half_saved', expect.objectContaining({ query: 'display-mixed', stands: 'the new lines are in the query; displays.yml is as it was', error: 'disk full' })]]);
  });

  it('an undo too', async () => {
    const { body } = await change();
    const [file1, query1] = [text(), readFileSync(query('display-mixed'), 'utf8')];
    rmSync(join(media(), 'displays-versions'), { recursive: true });
    blocked();
    expect((await call('post', '/display-tabs/undo', { revision: body.revision })).status).toBe(500);
    expect([text(), readFileSync(query('display-mixed'), 'utf8')]).toEqual([file1, query1]);
    rmSync(join(media(), 'displays-versions'));
    expect((await call('post', '/display-tabs/undo', { revision: body.revision })).status).toBe(200);
    expect([text(), readFileSync(query('display-mixed'), 'utf8')]).toEqual([FILE, MIXED]);
  });
});

describe('two at once', () => {
  it('the second is refused with what changed, by whoever and however', async () => {
    const { revision } = await arrangement();
    const both = await Promise.all([call('put', '/displays/mixed', { revision, name: 'First' }), call('put', '/displays/mixed', { revision, name: 'Second' })]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { name } = both.find(({ status }) => status === 200).body;
    const { body } = both.find(({ status }) => status === 409);
    expect(body).toEqual({ error: expect.any(String), code: 'ARRANGEMENT_CHANGED', revision: (await arrangement()).revision, changed: [{ display: 'mixed', name, how: 'changed' }] });

    writeFileSync(join(media(), 'displays.yml'), text().replace('name: Late', 'name: Evening'));
    expect((await call('put', '/display-tabs', { revision: body.revision, tabs: [] })).body.changed).toEqual([{ tab: 'late', name: 'Evening', how: 'changed' }]);
    const now = await arrangement();
    writeFileSync(query('display-grown'), 'items:\n  - { type: list, id: "films:shared" }\n');
    expect((await call('delete', `/displays/grown?revision=${now.revision}`)).body.changed).toEqual([{ display: 'grown', name: 'Grown', how: 'changed' }]);
    expect((await call('put', '/displays/mixed', { revision: 'long-ago', name: 'x' })).body.changed).toBeNull();
  });

  it('a file nobody can read is not written over', async () => {
    const { revision } = await arrangement();
    writeFileSync(join(media(), 'displays.yml'), 'tabs: [');
    expect((await call('put', '/display-tabs', { revision, tabs: [] })).body.code).toBe('DISPLAYS_UNREADABLE');
    expect(text()).toBe('tabs: [');
  });
});

describe('undo', () => {
  it('puts the file and the query back as they were, once, and only while nothing has changed since', async () => {
    const { revision } = await settings('mixed');
    const changed = await call('put', '/displays/mixed', { revision, name: 'Other', lines: [] });
    const undone = await call('post', '/display-tabs/undo', { revision: changed.body.revision });
    expect([undone.status, undone.body.revision, text(), readFileSync(query('display-mixed'), 'utf8')]).toEqual([200, revision, FILE, MIXED]);
    expect((await call('post', '/display-tabs/undo', { revision: changed.body.revision })).body.code).toBe('NOTHING_TO_UNDO');

    const gone = await call('delete', `/displays/mixed?revision=${revision}`);
    writeFileSync(join(media(), 'displays.yml'), `${text()}# more\n`);
    expect((await call('post', '/display-tabs/undo', { revision: gone.body.revision })).body.code).toBe('ARRANGEMENT_CHANGED');
    expect(text()).toContain('# more');
  });

  it('step after step, also through an arrangement that was there more than once', async () => {
    const { revision, tabs } = await arrangement();
    const ids = tabs.map(({ id }) => ({ id }));
    const turned = [ids[1], ids[0], ...ids.slice(2)];
    const said = [revision];
    for (const next of [turned, ids, turned]) said.push((await call('put', '/display-tabs', { revision: said.at(-1), tabs: next })).body.revision);
    expect(said).toEqual([revision, said[1], revision, said[1]]);
    for (const after of [said[3], said[2], said[1]]) expect((await call('post', '/display-tabs/undo', { revision: after })).status).toBe(200);
    expect(text()).toBe(FILE);
    expect((await call('post', '/display-tabs/undo', { revision })).body.code).toBe('NOTHING_TO_UNDO');
  });
});

describe('whether titles are on a display already', () => {
  const asked = (id, ids, child) => call('get', `/displays/${id}/settings?take=1&has=${encodeURIComponent(JSON.stringify(ids))}`, null, child);

  it('is said of its whole order, not only of the titles listed', async () => {
    const { body } = await asked('mixed', ['films:903', 'films:902', 'films:105']);
    expect([body.titles.length, body.has]).toEqual([1, { 'films:903': true, 'films:902': false, 'films:105': false }]);
    expect((await settings('mixed'))).not.toHaveProperty('has');
  });

  it('a caller with limits is told of a hidden one as of one that is not there', async () => {
    await arrangement(true);
    expect((await asked('mixed', ['films:901', 'films:101', 'films:105'], true)).body.has).toEqual({ 'films:901': false, 'films:101': true, 'films:105': false });
  });

  it('refuses what is no list of ids, and too many', async () => {
    for (const bad of ['x', {}, [], [5], Array(61).fill('films:101')]) {
      const { status, body } = await asked('mixed', bad);
      expect([status, body.code]).toEqual([400, 'INVALID_PAGE']);
    }
  });
});

describe('trying lines before they are added', () => {
  const tried = (lines, child) => call('get', `/display-lines?lines=${encodeURIComponent(JSON.stringify(lines))}`, null, child);

  it('says of each line what it reads, how many titles it has, and the first few', async () => {
    const { status, body } = await tried([{ type: 'list', id: 'films:shared' }, { type: 'list', id: 'films:empty' }, { type: 'newest', ids: ['films:grown'] }, { type: 'titles', ids: ['films:104'] }]);
    expect(status).toBe(200);
    expect(body.lines.map(({ lists, count, titles }) => [lists.map(({ title }) => title), count, names(titles)])).toEqual([
      [['Title shared'], 3, ['films:101', 'films:902', 'films:103']], [['Title empty'], 0, []], [['Title grown'], 1, ['films:904']], [[], 1, ['films:104']],
    ]);
    expect(body.lines[0].line).toEqual({ type: 'list', id: 'films:shared' });
    expect(Object.keys(body.lines[0].titles[0])).toEqual(['id', 'title', 'type', 'parentTitle', 'art']);
  });

  it('counts for a caller with limits only what they may see, and names no hidden list', async () => {
    const { body } = await tried([{ type: 'list', id: 'films:shared' }, { type: 'list', id: 'films:grown' }], true);
    expect(body.lines.map(({ lists, count }) => [lists, count])).toEqual([[[{ title: 'Title shared', type: 'movie' }], 2], [[], 0]]);
    expect(JSON.stringify(body.lines.map(({ lists, titles }) => [lists, titles]))).not.toMatch(/films:9|grown/);
  });

  it('a source that did not answer is not an empty list', async () => {
    failing = true;
    expect((await tried([{ type: 'list', id: 'films:shared' }])).body.lines[0]).toMatchObject({ count: null, titles: [] });
  });

  it('refuses a line it cannot use, too many of them, and what is no list', async () => {
    const codes = async (path) => { const { status, body } = await call('get', path); return [status, body.code]; };
    expect([(await tried([{ type: 'list', id: 'films:shared' }, { type: 'list' }])).body]).toEqual([{ error: expect.any(String), code: 'INVALID_LINE', line: 1 }]);
    expect((await tried(Array(13).fill({ type: 'list', id: 'films:shared' }))).body.code).toBe('INVALID_LINE');
    for (const path of ['/display-lines', '/display-lines?lines=x', '/display-lines?lines=%7B%7D', '/display-lines?lines=%5B%5D']) expect(await codes(path)).toEqual([400, 'INVALID_LINE']);
  });

  it('the libraries films can be chosen from; for a caller with limits those with something for them, and its ratings', async () => {
    const held = { 1: ['films:101', 'films:902'], 2: ['films:903'] };
    const described = (ids) => ids.map((id) => ({ id, title: id, type: 'movie', parentTitle: null, art: { url: null, shape: null }, facts: { contentRating: /:9/.test(id) ? 'R' : 'G' } }));
    start({
      filmLibraries: async () => [{ library: 1, name: 'Films', ratings: ['G', 'R'] }, { library: 2, name: 'Late films', ratings: ['R'] }],
      titlesIn: async ([{ library }]) => ({ titles: described(held[library]), failed: [] }),
    });
    expect((await call('get', '/film-libraries')).body).toEqual({ libraries: [{ library: 1, name: 'Films', ratings: ['G', 'R'] }, { library: 2, name: 'Late films', ratings: ['R'] }] });
    expect((await call('get', '/film-libraries', null, true)).body).toEqual({ libraries: [{ library: 1, name: 'Films', ratings: ['G'] }] });
    // What could not be read, or not be checked, is not the same as nothing for them.
    for (const answer of [{ titles: described(['films:101']), failed: [{ type: 'films' }] }, { titles: [], failed: [{ type: 'films' }] }]) {
      start({ filmLibraries: async () => [{ library: 1, name: 'Films', ratings: ['G'] }], titlesIn: async () => answer });
      const { status, body } = await call('get', '/film-libraries', null, true);
      expect([status, body.code]).toEqual([503, 'CANNOT_CHECK']);
    }
    start({ filmLibraries: async () => { throw new Error('down'); } });
    expect((await call('get', '/film-libraries')).status).toBe(503);
  });
});

describe('a caller with content limits', () => {
  it('is told of no display, tab, pin, title left out, line or number that is not for them', async () => {
    const all = await arrangement(true);
    expect([names(all.tabs), all.tabs[0].displays, all.displays.map(({ id, total }) => [id, total])]).toEqual([['main', 'june', 'off'], ['mixed', 'plain'], [['mixed', 1], ['plain', 2]]]);
    const mixed = await settings('mixed', true);
    expect([mixed.pins, names(mixed.leaveOut), mixed.total, mixed.lines.map(({ line, count }) => [line.id, count])]).toEqual([['films:101'], ['films:103'], 1, [['films:shared', 2]]]);
    expect(JSON.stringify([all, mixed])).not.toMatch(/films:9|grown/i);
    const hidden = await call('get', '/displays/grown/settings', null, true);
    const nothing = await call('get', '/displays/nothing/settings', null, true);
    expect([hidden.status, hidden.body]).toEqual([404, nothing.body]);
    for (const [method, path, body] of [['put', '/displays/ID', { revision: all.revision, name: 'x' }], ['delete', `/displays/ID?revision=${all.revision}`]]) {
      const [one, other] = [await call(method, path.replace('ID', 'grown'), body, true), await call(method, path.replace('ID', 'nothing'), body, true)];
      expect([one.status, one.body]).toEqual([404, other.body]);
    }
  });

  it('keeps by a change what it was not shown, wherever that stands', async () => {
    const { revision, tabs } = await arrangement(true);
    const saved = await call('put', '/display-tabs', { revision, tabs: [{ id: 'june' }, { id: 'main', displays: ['plain'] }, { id: 'off' }] }, true);
    expect([saved.status, names(saved.body.tabs)]).toEqual([200, ['june', 'main', 'off']]);
    expect(tabs).toHaveLength(3);
    expect(file().tabs.map(({ id, displays }) => [id, displays])).toEqual([['june', ['plain']], ['main', ['grown', 'plain']], ['late', ['grown']], ['off', ['plain']]]);
    const mixed = await settings('mixed', true);
    const done = await call('put', '/displays/mixed', { revision: mixed.revision, pins: ['films:103'], leaveOut: [], lines: [{ type: 'titles', ids: ['films:105'] }] }, true);
    expect([done.status, JSON.stringify(done.body).match(/films:9|grown/i)]).toEqual([200, null]);
    const [entry] = file().displays;
    expect([entry.pins, entry.leaveOut]).toEqual([['films:901', 'films:103'], ['films:902']]);
    expect(parse(readFileSync(query('display-mixed'), 'utf8')).items).toEqual([{ type: 'list', id: 'films:grown' }, { type: 'titles', ids: ['films:105'] }]);
  });

  it('is not told apart: a line of hidden titles and an empty one, nor that something hidden was changed', async () => {
    const { revision } = await arrangement(true);
    const lines = ['films:grown', 'films:empty'].map((id) => ({ type: 'list', id }));
    const { body } = await call('put', '/displays/plain', { revision, lines: [...lines, { type: 'list', id: 'films:shared' }] }, true);
    expect([body.empty, body.lines.map(({ line }) => line.id), JSON.stringify(body).includes('Title grown')]).toEqual([[0, 1], ['films:shared'], false]);

    const mine = await arrangement(true);
    const whole = await arrangement();
    await call('put', '/displays/grown', { revision: whole.revision, name: 'Changed' });
    expect((await call('put', '/displays/mixed', { revision: mine.revision, note: 'Hello' }, true)).status).toBe(200);
    expect(file().displays.map(({ name, note }) => [name, note])).toEqual([['Mixed', 'Hello'], ['Changed', undefined], ['Plain', undefined]]);
  });

  it('is told nothing, and changes nothing, while a title cannot be checked', async () => {
    rmSync(join(media(), 'displays-front'), { recursive: true, force: true });
    const first = (await call('get', '/display-tabs', null, true)).body;
    expect(first).toEqual({ date: '2026-12-10', pending: true, revision: null, tabs: [], displays: [] });
  });
});

it('404 for an unknown household; 501 when not wired', async () => {
  expect((await call('get', '/display-tabs?household=other')).status).toBe(404);
  const bare = express();
  bare.use(createMediaHouseRouter({ logger: quiet }));
  for (const [method, path] of [['get', '/display-tabs'], ['get', '/display-lines'], ['get', '/film-libraries'], ['put', '/display-tabs'], ['post', '/display-tabs/undo'], ['get', '/displays/a/settings'], ['post', '/displays'], ['put', '/displays/a'], ['delete', '/displays/a']]) {
    expect((await request(bare)[method](path)).status).toBe(501);
  }
});
