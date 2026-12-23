import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it } from 'vitest';
import { currentContentAccess } from '#system/runtime/contentAccess.mjs';
import { ContentSourceRegistry } from '../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { ImmichAdapter } from '../../../../__capabilities/content-catalog/server/adapters/providers/gallery/immich/ImmichAdapter.mjs';
import { contentAccessMiddleware } from './contentAccess.mjs';

const desk = '11111111-1111-4111-8111-111111111111', beach = '22222222-2222-4222-8222-222222222222';
const asset = id => ({ id, type: 'IMAGE', originalFileName: `${id}.jpg`, people: [] });
const member = id => ({ householdId: 'home', actor: { kind: 'account', id },
  membership: { accountId: id, personId: `${id}-p`, active: true, householdId: 'home', roles: ['member'], ageClass: 'adult' } });
const films = { 1: { rating: 'R', labels: [] }, 2: { rating: 'PG', labels: [] } };
let app, policy, tagsUp, contacted;

beforeEach(() => {
  tagsUp = true; contacted = [];
  policy = { householdId: 'home', revision: 1, grants: [], groups: [],
    roles: [{ id: 'no-work', name: 'No work photos', direct: [], parents: [], content: { unrestricted: true, blockLabels: ['work'] } }],
    assignments: [{ id: 'a', roleId: 'no-work', subject: { kind: 'account', id: 'ada' }, resource: null },
      { id: 'b', roleId: 'no-work', subject: { kind: 'device', id: 'den-tv' }, resource: null }] };
  const httpClient = {
    get: async url => {
      if (url.endsWith('/api/tags')) { if (!tagsUp) throw new Error('down'); return { data: [{ id: 't1', name: 'Office', value: 'Work/Office' }] }; }
      return { data: asset(url.split('/').at(-1)) };
    },
    post: async (_url, body) => ({ data: { assets: { items: body.tagIds ? [asset(desk)] : [asset(desk), asset(beach)], nextPage: null } } }),
  };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(new ImmichAdapter({ host: 'http://photos', apiKey: 'fixture' }, { httpClient }));
  app = express();
  app.use((req, _res, next) => {
    req.householdId = 'home';
    if (req.get('x-person')) req.authIdentity = member(req.get('x-person'));
    if (req.get('x-screen')) req.screen = { id: req.get('x-screen') };
    next();
  });
  app.use(contentAccessMiddleware({ readPolicy: () => { if (!policy) throw new Error('unreadable'); return policy; },
    enabledFor: () => true, catalog: { permissions: () => [] }, itemFor: (source, id) => registry.get(source)?.getItem(`${source}:${id}`),
    films: { permits: async (key, access) => access.decide(films[key] ?? {}).effect === 'allow', itemForPart: id => (id === '77' ? '2' : null) } }));
  app.get('/search', async (_req, res) => { const found = await registry.get('immich').search({ text: '', mediaType: 'image' }); res.json(found.items.map(row => row.id)); });
  app.get(/^\/proxy/i, (req, res) => { contacted.push(req.path); res.send('bytes'); });
});
const search = (header, id) => request(app).get('/search').set(header, id).then(res => res.body);

it('returns different photos from the same call to a person, a screen and everyone else', async () => {
  expect(await search('x-person', 'ada')).toEqual([`immich:${beach}`]);
  expect(await search('x-screen', 'den-tv')).toEqual([`immich:${beach}`]);
  expect(await search('x-person', 'pat')).toHaveLength(2);
  expect(await search('x-screen', 'office')).toHaveLength(2);
});

it('refuses the hidden photo\'s own link before contacting the photo server', async () => {
  const open = (person, id) => request(app).get(`/proxy/immich/assets/${id}/thumbnail`).set('x-person', person).then(res => res.status);
  expect(await open('ada', desk)).toBe(404);
  expect(contacted).toEqual([]);
  expect(await open('ada', beach)).toBe(200);
  expect(await open('pat', desk)).toBe(200);
});

it('hides photos when tags or the policy cannot be read', async () => {
  tagsUp = false;
  expect(await search('x-person', 'ada')).toEqual([]);
  tagsUp = true; policy = null;
  expect(await search('x-person', 'pat')).toEqual([]);
});

it('applies a removed limit on the next request', async () => {
  expect(await search('x-person', 'ada')).toHaveLength(1);
  policy = { ...policy, assignments: [] };
  expect(await search('x-person', 'ada')).toHaveLength(2);
});

it('checks a film link by the film it opens, in every form the players use', async () => {
  policy = { ...policy, roles: [{ id: 'no-work', name: 'Up to PG', direct: [], parents: [], content: { maxRating: 'PG' } }] };
  const open = (path, person = 'ada') => request(app).get(path).set('x-person', person).then(res => res.status);
  const start = '/proxy/plex/video/:/transcode/universal/start.m3u8?path=';
  for (const path of ['/proxy/plex/library/metadata/1/thumb/9', `${start}%2Flibrary%2Fmetadata%2F1`,
    '/proxy/plex/photo/:/transcode?url=%2Flibrary%2Fmetadata%2F1%2Fthumb%2F9', '/proxy/plex/library/parts/78/1/file.mp4',
    '/Proxy/Plex/library/metadata/1/thumb/9', '/proxy/plex/library/metadata/2/%2e%2e/1/thumb/9',
    `${start}%2Flibrary%2Fmetadata%2F2&url=%2Flibrary%2Fmetadata%2F1`, `${start}%2Flibrary%2Fmetadata%2F2%2F..%2F1`,
    '/proxy/plex/library/sections/1/all', '/proxy/plex/subtitles/1/5.vtt', '/proxy/plex-live/library/parts/4.m3u8']) {
    expect(await open(path), path).toBe(404);
    expect(await open(path, 'pat'), path).toBe(200);
  }
  contacted = [];
  for (const path of ['/proxy/plex/library/metadata/2/thumb/9', `${start}%2Flibrary%2Fmetadata%2F2`, '/proxy/plex/library/parts/77/1/file.mp4',
    '/proxy/plex/video/:/transcode/universal/session/abc/base/index.m3u8']) expect(await open(path), path).toBe(200);
  expect(contacted).toHaveLength(4);
});
