/**
 * GET /api/v1/media/displays and /displays/:id (__docs/reference/media/media-app-technical.md §2.9c),
 * through the module that wires them: a household file, saved orders and content limits.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../../../__capabilities/iam/server/public.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { createCallerContent } from '../../../../../__capabilities/content-catalog/server/caller-content.mjs';
import { createMediaHouseModule } from '../composition/mediaHouse.mjs';
import { createMediaHouseRouter } from './mediaHouse.mjs';

const quiet = { info() {}, warn() {}, debug() {}, error() {} };
const film = (n, contentRating) => ({ id: `films:${n}`, title: `Film ${n}`, type: 'movie', parentTitle: null, art: { url: `/${n}.jpg`, shape: 'tall' }, facts: { contentRating } });
const QUERIES = {
  grown: Array.from({ length: 5 }, (_, i) => film(i, 'R')),
  mixed: Array.from({ length: 100 }, (_, i) => film(100 + i, i % 2 ? 'G' : 'R')),
};
const FILE = `tabs:
  - { id: late, name: Late, displays: [grown] }
  - { id: main, name: Main, displays: [grown, mixed] }
  - { id: over, name: Over, up: { from: "06-01", to: "06-30" }, displays: [mixed] }
displays:
  - { id: grown, name: Grown, query: grown }
  - { id: mixed, name: Mixed, query: mixed }
`;

let root;
let app;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'on-display-'));
  mkdirSync(join(root, 'media'));
  writeFileSync(join(root, 'media', 'displays.yml'), FILE);
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({ source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [] }, { category: 'media' });
  const { router } = createMediaHouseModule({
    configService: { getHouseholdPath: (name) => join(root, name), householdExists: (id) => id === 'home' },
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger: quiet }),
    queryTitles: {
      titlesOf: async (name) => ({ title: name, titles: QUERIES[name], lines: [{ type: 'list', count: QUERIES[name].length }], missing: [], failed: [] }),
      describe: async () => ({ titles: [], failed: [] }),
      fillOf: () => ({ lines: [], words: ['Everything in the chosen lists'] }),
    },
    nowLocal: () => '2026-12-10 12:00:00', logger: quiet,
  });
  app = express();
  // As the installed server does it: the caller's limits hold for the whole request.
  app.use((req, _res, next) => (req.get('X-Child')
    ? runWithContentAccess({ labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) }, next) : next()));
  app.use('/api/v1/media', router);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const get = (path, child = false) => {
  const call = request(app).get(`/api/v1/media/displays${path}`);
  return child ? call.set('X-Child', '1') : call;
};

describe('GET /media/displays', () => {
  it('no tab, an unknown tab and one whose dates are over all answer the first', async () => {
    for (const path of ['', '?tab=nothing', '?tab=over', '?tab=']) {
      const { status, body } = await get(path);
      expect([status, body.date, body.tab, body.tabs]).toEqual([200, '2026-12-10', 'late', [{ id: 'late', name: 'Late' }, { id: 'main', name: 'Main' }]]);
    }
    const { body } = await get('?tab=main');
    expect(body.displays.map(({ id, name, note, total, titles }) => [id, name, note, total, titles.length])).toEqual([['grown', 'Grown', null, 5, 5], ['mixed', 'Mixed', null, 100, 12]]);
    expect(Object.keys(body.displays[0].titles[0])).toEqual(['id', 'title', 'type', 'parentTitle', 'art']);
  });

  it('a limited caller is not told of a tab, shelf or number that is not for them', async () => {
    const { body } = await get('?tab=late', true);
    expect([body.tab, body.tabs, body.displays.map(({ id, total }) => [id, total])]).toEqual(['main', [{ id: 'main', name: 'Main' }], [['mixed', 50]]]);
    expect((await get('?tab=main')).body.displays[1].total).toBe(100);
  });
});

describe('GET /media/displays/:id', () => {
  it('pages under limits: the numbers and the pages are the caller\'s own', async () => {
    const first = (await get('/mixed', true)).body;
    expect([first.total, first.skip, first.take, first.titles.length, first.filledWith]).toEqual([50, 0, 60, 50, ['Everything in the chosen lists']]);
    const seen = [];
    for (const skip of [0, 20, 40]) seen.push(...(await get(`/mixed?skip=${skip}&take=20`, true)).body.titles.map(({ id }) => id));
    expect(seen).toEqual(QUERIES.mixed.filter(({ facts }) => facts.contentRating === 'G').map(({ id }) => id));
    const whole = (await get('/mixed?skip=60')).body;
    expect([whole.total, whole.titles.length]).toEqual([100, 40]);
  });

  it('404 in the same words for one that is not there and one with nothing for the caller', async () => {
    const gone = await get('/nothing', true);
    const hidden = await get('/grown', true);
    expect([gone.status, gone.body.code]).toEqual([404, 'DISPLAY_NOT_FOUND']);
    expect([hidden.status, hidden.body]).toEqual([404, gone.body]);
    expect((await get('/grown')).status).toBe(200);
  });

  it('409 for an order that is not kept, and the next page of one that is', async () => {
    const { body } = await get('/mixed?take=10');
    expect(body.pending).toBe(false);
    expect((await get(`/mixed?take=10&skip=10&order=${body.order}`)).body.order).toBe(body.order);
    const { status, body: refused } = await get('/mixed?order=gone');
    expect([status, refused.code]).toEqual([409, 'ORDER_CHANGED']);
    expect((await get('/grown?order=gone', true)).body.code).toBe('DISPLAY_NOT_FOUND');
  });

  it('400 on a page that is none', async () => {
    for (const bad of ['skip=-1', 'skip=x', 'take=0', 'take=201', 'take=1.5', 'skip=1&skip=2']) expect((await get(`/mixed?${bad}`)).body.code).toBe('INVALID_PAGE');
  });
});

it('404 for an unknown household; 501 when not wired', async () => {
  expect((await get('?household=other')).status).toBe(404);
  const bare = express();
  bare.use(createMediaHouseRouter({ logger: quiet }));
  for (const path of ['/displays', '/displays/a']) expect((await request(bare).get(path)).status).toBe(501);
});
