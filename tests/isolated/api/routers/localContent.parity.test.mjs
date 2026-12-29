/**
 * L18.7: every legacy /local-content response beside what the Catalog answers
 * for the same thing. A difference is written down here, field by field, and in
 * __docs/reference/content/content-sources.md ("local-content"). A route may only be
 * deprecated once its differences are closed or its clients do not read them.
 * Real registry, real routers, synthetic files. No backend is started.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { createInfoRouter } from '../../../../__capabilities/content-catalog/server/api/info.mjs';
import { createDisplayRouter } from '../../../../__capabilities/content-catalog/server/api/display.mjs';
import { ContentAccessService } from '../../../../__capabilities/content-catalog/server/application/ContentAccessService.mjs';
import { ContentSourceRegistry } from '../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { ReadalongRuntimePaths } from '../../../../__capabilities/playback/server/adapters/ReadalongRuntimePaths.mjs';

const contract = JSON.parse(fs.readFileSync(path.resolve('scripts/access/api-contract-baseline/local-content.json'), 'utf8'));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const LEGACY = '/api/v1/local-content';
const STREAM = '/api/v1/proxy/local-content/stream';

/** A sound file of `seconds`. */
function wav(seconds) {
  const rate = 8000;
  const out = Buffer.alloc(44 + rate * seconds, 128);
  out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate, 28);
  out.writeUInt16LE(1, 32); out.writeUInt16LE(8, 34); out.write('data', 36); out.writeUInt32LE(rate * seconds, 40);
  return out;
}
/** A video file that says it lasts `seconds`, and holds nothing else. */
function mp4(seconds) {
  const box = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8, 0); head.write(type, 4);
    return Buffer.concat([head, body]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isom')), box('moov', box('mvhd', mvhd))]);
}

const FILES = {
  'data/content/singalong/hymn/0005-song-of-hills.yml': 'title: Song of Hills\nhymn_num: 5\nverses:\n  - - Line one\n    - Line two\n',
  'data/content/singalong/hymn/icon.svg': SVG,
  'media/audio/singalong/hymn/0005-song-of-hills.wav': wav(3),
  'data/content/singalong/primary/0007-song-of-rain.yml': 'title: Song of Rain\nsong_number: 7\nverses:\n  - - Drip\n',
  'media/audio/singalong/primary/0007-song-of-rain.wav': wav(2),
  'data/content/readalong/poetry/manifest.yml': 'contentType: paragraphs\n',
  'data/content/readalong/poetry/icon.svg': SVG,
  'data/content/readalong/poetry/calm/01.yaml':
    'title: A Small Poem\nauthor: Test Author\ncondition: sleep\nalso_suitable_for: [calm]\npoem_id: calm/01\nverses:\n  - - First line\n    - Second line\n',
  'media/audio/readalong/poetry/calm/01.wav': wav(2),
  'media/audio/readalong/poetry/calm/cover.png': PNG,
  'data/content/readalong/scripture/manifest.yml': 'resolver: scripture\ncontentType: verses\ndefaults:\n  bom: { text: sebom, audio: sebom }\n',
  'data/content/readalong/scripture/bom/sebom/31103.yaml': '- verse_id: 31103\n  chapter: 1\n  verse: 1\n  text: Verse one\n',
  'media/audio/readalong/scripture/bom/sebom/31103.wav': wav(4),
  'data/content/readalong/talks/manifest.yml': 'contentType: paragraphs\n',
  'data/content/readalong/talks/conf/conf202510/12.yaml':
    'title: A Talk\nspeaker: By Elder A • Of the Seventy\ndate: 2025-10-04\ndescription: About\ncontent:\n- One.\n',
  'media/video/readalong/talks/conf/conf202510/12.mp4': mp4(5),
  'media/audio/calm/01-rain.wav': wav(1),
};

let root;
let app;
function appOver(registry) {
  const configService = {
    getHouseholdPath: (rel) => path.join(root, 'data/household', rel || ''), getHouseholdAppConfig: () => ({}),
    getAppConfig: () => ({}), getDataDir: () => path.join(root, 'data'),
  };
  const logger = { debug() {}, info() {}, warn() {}, error() {}, sampled() {}, child() { return this; } };
  const { routers, services } = createApiRouters({
    registry, dataPath: path.join(root, 'data'), mediaBasePath: path.join(root, 'media'), configService, logger,
    mediaProgressMemory: null, menuMemoryRepository: { load: () => ({}), save() {} },
  });
  const contentAccessService = new ContentAccessService({ contentIdResolver: services.contentIdResolver, contentCatalog: services.contentCatalog });
  const made = express();
  made.use(LEGACY, routers.localContent);
  made.use('/api/v1/info', createInfoRouter({ contentAccessService, mediaDescriber: services.mediaDescriber, logger }));
  made.use('/api/v1/display', createDisplayRouter({ contentAccessService, logger }));
  made.use('/api/v1/list', routers.list);
  made.use('/api/v1/play', routers.play);
  return made;
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'local-content-parity-'));
  for (const [rel, body] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  const contentPath = path.join(root, 'data/content');
  const mediaPath = path.join(root, 'media');
  app = appOver(createContentRegistry({
    mediaBasePath: mediaPath, dataPath: contentPath, listDataPath: path.join(root, 'data'),
    singalong: { dataPath: path.join(contentPath, 'singalong'), mediaPath: path.join(mediaPath, 'audio/singalong') },
    readalong: new ReadalongRuntimePaths({ contentPath, mediaPath }).read(),
  }).registry);
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const get = (url) => request(app).get(url);
/** The fields whose two values differ, as `{field: [legacy, catalog]}` (an absent value reads null). */
function differences(legacy, catalog) {
  const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
  return Object.fromEntries([...new Set([...Object.keys(legacy), ...Object.keys(catalog)])]
    .map((field) => [field, [plain(legacy[field]), plain(catalog[field])]])
    .filter(([, [a, b]]) => JSON.stringify(a) !== JSON.stringify(b)));
}

// One row per legacy JSON answer: the Catalog route, how its body says each legacy field, and what still differs.
const song = (numberField) => ({ title, metadata, mediaUrl, duration, content }) => ({
  title, number: metadata.number, [numberField]: metadata[numberField], verses: content.data, mediaUrl, duration,
});
const ITEMS = [
  {
    name: 'hymn', legacy: 'hymn/5', catalog: 'info/singalong/hymn/5',
    says: (body) => ({ ...song('hymn_num')(body), assetId: body.id }),
    differs: { assetId: ['hymn:5', 'singalong:hymn/5'], mediaUrl: [`${STREAM}/hymn/5`, '/api/v1/stream/singalong/hymn/5'] },
  },
  {
    name: 'primary', legacy: 'primary/7', catalog: 'info/singalong/primary/7', says: song('song_number'),
    differs: { mediaUrl: [`${STREAM}/primary/7`, '/api/v1/stream/singalong/primary/7'] },
  },
  {
    name: 'poem', legacy: 'poem/calm/01', catalog: 'info/readalong/poetry/calm/01',
    says: ({ id, title, metadata, mediaUrl, duration, content }) => ({
      title, author: metadata.author, condition: metadata.condition, also_suitable_for: metadata.also_suitable_for,
      poem_id: metadata.poem_id, assetId: id, mediaUrl, duration, verses: content.data,
    }),
    differs: {
      assetId: ['poem:calm/01', 'readalong:poetry/calm/01'],
      mediaUrl: [`${STREAM}/poem/calm/01`, '/api/v1/stream/readalong/poetry/calm/01'],
      // Legacy reads only a length written in the poem's file. The Catalog reads the recording.
      duration: [0, 2],
    },
  },
  {
    name: 'scripture', legacy: 'scripture/bom/sebom/31103', catalog: 'info/readalong/scripture/bom/sebom/31103',
    says: ({ id, metadata, mediaUrl, duration, content }) => ({
      reference: metadata.reference, volume: metadata.resolved.volume, version: metadata.resolved.textVersion,
      verse_id: metadata.resolved.verseId, assetId: id, mediaUrl, duration, verses: content.data,
    }),
    differs: {
      // The Catalog never says back what was asked.
      input: ['bom/sebom/31103', null],
      // Asked by path, the Catalog gives the path as the reference; legacy names the chapter.
      reference: ['1 Nephi 1', 'bom/sebom/31103'],
      assetId: ['bom/sebom/31103', 'readalong:scripture/bom/sebom/31103'],
      mediaUrl: [`${STREAM}/scripture/bom/sebom/31103`, '/api/v1/stream/readalong/scripture/bom/sebom/31103'],
      duration: [0, 4],
      verses: [[{ verse_id: 31103, verse: 1, text: 'Verse one' }], [{ verse_id: 31103, chapter: 1, verse: 1, text: 'Verse one' }]],
    },
  },
  ...[['a talk', 'conf/conf202510/12'], ['a talk picked from its conference', 'conf/conf202510']].map(([name, id]) => ({
    name, legacy: `talk/${id}`, catalog: `info/talk/${id}`,
    says: ({ id: assetId, title, subtitle, metadata, mediaUrl, duration, content }) => ({
      title, speaker: subtitle, assetId, mediaUrl, duration, date: metadata.date, description: metadata.description, content,
    }),
    differs: {},
  })),
];

describe('legacy local-content answers beside the Catalog (L18.7)', () => {
  it.each(ITEMS)('$name: every field is there, or its difference is named', async ({ legacy, catalog, says, differs }) => {
    const old = await get(`${LEGACY}/${legacy}`).expect(200);
    const now = await get(`/api/v1/${catalog}`).expect(200);
    expect(differences(old.body, says(now.body))).toEqual(differs);
  });

  it.each([
    ['hymn', 'singalong/hymn', { id: ['hymn:5', 'singalong:hymn/5'], source: ['hymn', 'singalong'], localId: ['5', null], type: ['hymn', null],
      thumbnail: [`${LEGACY}/collection-icon/local-content/hymn`, `${LEGACY}/collection-icon/singalong/hymn`] }],
    ['primary', 'singalong/primary', { id: ['primary:7', 'singalong:primary/7'], source: ['primary', 'singalong'], localId: ['7', null], type: ['primary', null] }],
    ['poem', 'readalong/poetry', { id: ['poem:calm', 'readalong:poetry/calm'], source: ['poem', 'readalong'], localId: ['calm', null], type: ['container', null],
      thumbnail: [null, expect.stringMatching(/^\/api\/v1\/local-content\/collection-cover\/readalong\/poetry\/calm\?v=/)] }],
    ['scripture', 'readalong/scripture', { id: ['scripture:bom', 'readalong:scripture/bom'], source: ['scripture', 'readalong'], localId: ['bom', null], type: ['container', null], title: ['BOM', 'bom'] }],
    ['talk', 'talk:', { localId: ['conf', null], type: ['series', null] }],
  ])('collection/%s lists the same things as the Catalog list, under Catalog ids', async (name, list, differs) => {
    const old = await get(`${LEGACY}/collection/${name}`).expect(200);
    const now = await get(`/api/v1/list/${list}`).expect(200);
    expect(old.body.collection).toBe(name);
    expect(old.body.items).toHaveLength(1);
    expect(now.body.items).toHaveLength(1);
    const [item] = now.body.items;
    expect(differences(old.body.items[0], { id: item.id, source: now.body.source, title: item.title, thumbnail: item.thumbnail ?? null })).toEqual(differs);
  });

  // 503: scripture and talks cannot tell a missing item from one out of reach, so they never say "gone".
  it.each([
    ['hymn/99', 'singalong/hymn/99', 404, { error: 'Hymn not found', number: '99' }],
    ['primary/99', 'singalong/primary/99', 404, { error: 'Primary song not found', number: '99' }],
    ['poem/calm/99', 'readalong/poetry/calm/99', 404, { error: 'Poem not found', path: 'calm/99' }],
    ['scripture/bom/sebom/1', 'readalong/scripture/bom/sebom/1', 503, { error: 'Scripture not found', input: 'bom/sebom/1', resolved: 'bom/sebom/1' }],
    ['talk/conf/conf202510/99', 'talk/conf/conf202510/99', 503, { error: 'Talk not found', path: 'conf/conf202510/99' }],
  ])('a missing item, %s, is a 404 from legacy; the Catalog answers info/%s with %i', async (legacy, catalog, status, body) => {
    const old = await get(`${LEGACY}/${legacy}`);
    const now = await get(`/api/v1/info/${catalog}`);
    expect([old.status, old.body]).toEqual([404, body]);
    expect([now.status, now.body.code]).toEqual([status, status === 404 ? 'not_found' : 'source_unreachable']);
  });

  it('a chapter of a volume the house does not have is a 400 from legacy and a 503 from the Catalog', async () => {
    await get(`${LEGACY}/scripture/john-3`).expect(400);
    await get('/api/v1/info/readalong/scripture/john-3').expect(503);
  });

  it('a house without local content is a 500 from legacy and a 404 from the Catalog', async () => {
    const bare = appOver(new ContentSourceRegistry());
    await request(bare).get(`${LEGACY}/hymn/5`).expect(500);
    await request(bare).get('/api/v1/info/singalong/hymn/5').expect(404);
  });

  // The Catalog has no picture route of its own for these: its own thumbnails are these addresses.
  it('the picture routes have no equivalent: the Catalog sends its clients to them', async () => {
    const cover = `${LEGACY}/cover/${encodeURIComponent('audio/calm/01-rain.wav')}`;
    expect((await get('/api/v1/info/files/audio/calm/01-rain.wav').expect(200)).body.thumbnail).toBe(cover);
    expect((await get('/api/v1/display/files/audio/calm/01-rain.wav').expect(302)).headers.location).toBe(cover);
    expect((await get(cover).expect(200)).headers['content-type']).toBe('image/png');

    const icon = `${LEGACY}/collection-icon/singalong/hymn`;
    expect((await get('/api/v1/display/singalong/hymn').expect(302)).headers.location).toBe(icon);
    expect((await get(icon).expect(200)).body.toString()).toBe(SVG);

    const poem = (await get('/api/v1/info/readalong/poetry/calm/01').expect(200)).body.thumbnail;
    expect(poem).toMatch(new RegExp(`^${LEGACY}/collection-cover/readalong/poetry/calm`));
    expect(Buffer.compare((await get(poem).expect(200)).body, PNG)).toBe(0);
    // Asked for the folder itself, display answers a drawn placeholder.
    expect((await get('/api/v1/display/readalong/poetry/calm').expect(200)).headers['content-type']).toMatch(/^image\/svg/);
    await get(`${LEGACY}/collection-cover/readalong/poetry`).expect(404);
  });

  it('covers every registered operation, and HEAD answers as GET does', async () => {
    const REQUESTS = {
      'hymn/:number': 'hymn/5', 'primary/:number': 'primary/7', 'poem/*splat': 'poem/calm/01',
      'scripture/*splat': 'scripture/bom/sebom/31103', 'talk/*splat': 'talk/conf/conf202510/12', 'collection/:name': 'collection/hymn',
      'cover{/*splat}': 'cover/audio/calm/01-rain.wav', 'collection-icon/:adapter/:collection': 'collection-icon/singalong/hymn',
      'collection-cover/:adapter/:collection': 'collection-cover/readalong/poetry',
      'collection-cover/:adapter/:collection/*splat': 'collection-cover/readalong/poetry/calm',
    };
    const registered = contract.flatMap((entry) => entry.operations).map(({ operation }) => operation).sort();
    expect(registered).toHaveLength(20);
    expect(registered).toEqual(Object.keys(REQUESTS).flatMap((route) => [`GET ${LEGACY}/${route}`, `HEAD ${LEGACY}/${route}`]).sort());
    for (const url of Object.values(REQUESTS)) {
      const read = await get(`${LEGACY}/${url}`);
      const head = await request(app).head(`${LEGACY}/${url}`);
      expect([url, head.status, head.headers['content-type'], head.headers['content-length']])
        .toEqual([url, read.status, read.headers['content-type'], read.headers['content-length']]);
    }
  });
});
