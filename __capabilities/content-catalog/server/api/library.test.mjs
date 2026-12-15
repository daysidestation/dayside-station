// The Library routes over a real express app: both answers' shape, and a one-source
// shelf answering as the list route does.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import { createLibraryRouter } from './library.mjs';
import { createListRouter } from './list.mjs';
import { MediaDescriber } from '../media-describer.mjs';

const show = (id, title) => ({
  id, localId: id.split(':')[1], title, itemType: 'container', thumbnail: `/api/v1/display/${id}`,
  metadata: { type: 'show', librarySectionID: '4', librarySectionTitle: 'Serials', defaultKind: 'show' },
});
const song = (id, title) => ({ id, localId: id.split(':')[1], title, itemType: 'leaf', mediaUrl: `/stream/${id}`, metadata: {} });
const found = (items, containerInfo = null) => ({ kind: 'found', items, containerInfo, info: null, sourceResult: null });

const overview = {
  groups: [{ title: 'Watch', shelves: [{ key: 'serials', title: 'Serials', word: 'Episodes', kind: 'show', art: null, covers: ['/api/v1/display/plex:41'], count: 1 }] }],
  lists: [{ id: 'program:', title: 'Programs', icon: 'schedule' }],
};

const listBrowse = {
  browse: vi.fn(async () => found([show('plex:41', 'Lighthouse Keepers')], { title: 'Serials', thumbnail: '/api/v1/display/plex:4' })),
  capabilitiesFor: () => undefined,
};
const libraryService = {
  overview: vi.fn(async () => overview),
  itemKind: (item, shelf) => item.metadata?.mediaKind ?? shelf?.kind ?? null,
  async shelf(key, { query }) {
    if (key === 'serials') {
      const browseResult = await listBrowse.browse({ source: 'plex', localId: 'library/sections/4/all', page: { skip: 0, take: 60 } });
      return { mode: 'single', shelf: { key, title: 'Serials', word: 'Episodes', kind: 'show', from: ['plex:4'] }, source: 'plex', localId: 'library/sections/4/all', browseResult, page: { skip: 0, take: 60, page: 1 } };
    }
    if (key === 'songbook') {
      const all = [song('singalong:rounds/2', 'Apple Tree'), song('singalong:carols/1', 'Joyful Bells'), song('singalong:rounds/1', 'Row the Skiff')];
      const take = Number(query.take ?? 60);
      const page = Number(query.page ?? 1);
      return { mode: 'merged', shelf: { key, title: 'Songbook', word: 'Sing', kind: 'songs', from: ['singalong:carols', 'singalong:rounds', 'singalong:lullabies'] },
        items: all.slice((page - 1) * take, page * take), total: all.length, page: { skip: (page - 1) * take, take, page }, unavailable: ['singalong:lullabies'] };
    }
    return null;
  },
};

let server;
let base;
beforeAll(async () => {
  const app = express();
  const describer = new MediaDescriber({ readConfig: () => ({}) });
  app.use('/library', createLibraryRouter({ libraryService, listBrowse, mediaDescriber: describer, logger: { info() {}, warn() {} } }));
  app.use('/list', createListRouter({ listBrowse, mediaDescriber: describer, logger: { info() {}, warn() {}, debug() {} } }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const get = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json() };
};

describe('GET /library', () => {
  it('answers the groups and lists the service gives, passing the surface', async () => {
    const { status, body } = await get('/library?surface=phone');
    expect(status).toBe(200);
    expect(body).toEqual(overview);
    expect(libraryService.overview).toHaveBeenCalledWith({ surface: 'phone' });
  });
});

describe('GET /library/shelf/:key', () => {
  it('a one-source shelf answers as /list/<id> does, with the shelf and its kind added', async () => {
    const shelf = await get('/library/shelf/serials');
    const list = await get('/list/plex:library/sections/4/all?take=60');
    expect(shelf.status).toBe(200);
    const { shelf: facts, page, take, ...rest } = shelf.body;
    expect(facts).toEqual({ key: 'serials', title: 'Serials', word: 'Episodes', kind: 'show', from: ['plex:4'] });
    expect([page, take]).toEqual([1, 60]);
    expect(rest).toEqual(list.body);
    expect(rest.items[0]).toMatchObject({ id: 'plex:41', title: 'Lighthouse Keepers', itemType: 'container', list: { contentId: 'plex:41' } });
  });

  it('a merged shelf answers list items by title, with total, page and the sources that failed', async () => {
    const { status, body } = await get('/library/shelf/songbook?take=2');
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: 'library:songbook', title: 'Songbook', total: 3, page: 1, take: 2, unavailable: ['singalong:lullabies'] });
    expect(body.items.map((i) => i.id)).toEqual(['singalong:rounds/2', 'singalong:carols/1']);
    expect(body.items[0]).toMatchObject({ play: { contentId: 'singalong:rounds/2' }, terms: { kind: 'songs' } });
    expect(body.terms.kind).toBe('songs');
    const next = await get('/library/shelf/songbook?take=2&page=2');
    expect(next.body.items.map((i) => i.id)).toEqual(['singalong:rounds/1']);
  });

  it('an unknown shelf is a 404', async () => {
    expect((await get('/library/shelf/nothing-here')).status).toBe(404);
  });
});
