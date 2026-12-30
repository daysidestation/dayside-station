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
    if (key === 'movies') {
      const panels = [{ key: 'collections', title: 'Collections', count: 1 }, { key: 'all', title: 'Movies', count: 412 }, { key: 'genres', title: 'Genres', count: 1 }];
      const items = query.panel === 'genres'
        ? [{ id: 'plex:library/sections/6/all?genre=4493', localId: 'library/sections/6/all?genre=4493', title: 'Action', itemType: 'container', metadata: { type: 'genre' } }]
        : [{ id: 'plex:81074', localId: '81074', title: 'Disney Animation', itemType: 'container', thumbnail: '/thumb/81074', metadata: { type: 'collection' } }];
      return { mode: 'merged', shelf: { key, title: 'Movies', word: 'Films', kind: 'film', from: ['plex:6'] },
        items, total: 1, page: { skip: 0, take: 60, page: 1 }, unavailable: [], panels, panel: query.panel === 'genres' ? 'genres' : 'collections' };
    }
    if (key === 'songbook') {
      const all = [song('singalong:rounds/2', 'Apple Tree'), song('singalong:carols/1', 'Joyful Bells'), song('singalong:rounds/1', 'Row the Skiff')];
      const take = Number(query.take ?? 60);
      const page = Number(query.page ?? 1);
      return { mode: 'merged', shelf: { key, title: 'Songbook', word: 'Sing', kind: 'songs', from: ['singalong:carols', 'singalong:rounds', 'singalong:lullabies'] },
        items: all.slice((page - 1) * take, page * take), total: all.length, page: { skip: (page - 1) * take, take, page }, unavailable: ['singalong:lullabies'] };
    }
    if (key === 'plex:12') return { mode: 'unreachable', source: 'plex' };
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
  it('answers the groups the service gives, passing the surface, and no lists', async () => {
    const { status, body } = await get('/library?surface=phone');
    expect(status).toBe(200);
    expect(body).toEqual(overview);
    expect(body).not.toHaveProperty('lists');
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

  it('a Plex shelf answers its panels and the panel shown; a genre is an openable container', async () => {
    const { body } = await get('/library/shelf/movies');
    expect(body.panels.map((p) => p.key)).toEqual(['collections', 'all', 'genres']);
    expect(body).toMatchObject({ panel: 'collections', total: 1 });
    const genres = await get('/library/shelf/movies?panel=genres');
    expect(genres.body.panel).toBe('genres');
    expect(genres.body.items[0]).toMatchObject({
      id: 'plex:library/sections/6/all?genre=4493', title: 'Action', itemType: 'container',
      list: { contentId: 'plex:library/sections/6/all?genre=4493', plex: 'library/sections/6/all?genre=4493' },
    });
  });

  it('a shelf with no panels answers no panels key', async () => {
    const { body } = await get('/library/shelf/songbook');
    expect(body).not.toHaveProperty('panels');
    expect(body).not.toHaveProperty('panel');
  });

  it('a shelf whose source could not be read is a 503, never a 404', async () => {
    const { status, body } = await get('/library/shelf/plex:12');
    expect(status).toBe(503);
    expect(body).toMatchObject({ code: 'source_unreachable', source: 'plex' });
  });

  it('an unknown shelf is a 404', async () => {
    expect((await get('/library/shelf/nothing-here')).status).toBe(404);
  });
});
