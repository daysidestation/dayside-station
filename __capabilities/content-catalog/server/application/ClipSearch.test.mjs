import { registerPrivateMediaIdentitySource } from '#system/utils/privateMediaPath.mjs';
import { runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { matchClips } from './ClipSearch.mjs';
import { it, expect } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createContentRouter } from '../api/content.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCatalogSources } from '../composition/installation.mjs';
import { RegistryContentCatalogGateway } from '../adapters/RegistryContentCatalogGateway.mjs';
import { ContentQueryService } from './ContentQueryService.mjs';

const boats = { contentId: 'files:video/clips/boats.mp4' };
const boat = { contentId: 'files:video/clips/boat.mp4' };

async function streamedItems(service, query) {
  const rows = [];
  for await (const event of service.searchStream(query)) {
    if (event.event === 'results') rows.push(...event.items);
  }
  return rows;
}

it('finds only permitted clips through station search and streaming, without a talks folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-search-'));
  try {
    const mediaBasePath = path.join(root, 'media');
    const dir = path.join(mediaBasePath, 'video/clips');
    fs.mkdirSync(path.join(dir, 'hidden'), { recursive: true });
    for (const name of ['boats.mp4', 'hidden/boat.mp4']) fs.writeFileSync(path.join(dir, name), '');
    const hiddenFile = path.join(root, 'reserved.mp4');
    fs.writeFileSync(hiddenFile, '');
    fs.linkSync(hiddenFile, path.join(dir, 'reserved.mp4'));
    const { registry } = createCatalogSources({
      dataPath: path.join(root, 'data'), mediaBasePath, mediaSearchExcludePaths: ['video/clips/hidden/'],
    });
    const contentCatalog = new RegistryContentCatalogGateway({ registry });
    const service = new ContentQueryService({ contentCatalog, logger: {} });
    const query = { text: 'video/boat.mp4', source: 'readalong,singalong,local,text' };
    const expected = [{ id: boats.contentId, mediaType: 'video', subtitle: expect.stringContaining('Suggestion') }];
    expect((await service.search(query)).items).toMatchObject(expected);
    const app = express();
    app.use('/api/v1/content', createContentRouter({ contentQueryService: service, logger: {} }));
    for (const text of [' boat ', ' boat.mp4 ', ' video/boat.mp4 ']) {
      const res = await request(app).get('/api/v1/content/query/search?' + new URLSearchParams({ ...query, text }));
      expect(res.status).toBe(200);
      expect(res.body.items).toMatchObject(expected);
      expect.soft(await streamedItems(service, { ...query, text })).toMatchObject(expected);
    }
    const streamed = [];
    for await (const event of service.searchStream(query)) {
      if (event.event === 'results') streamed.push(...event.items);
    }
    expect(streamed).toMatchObject(expected);
    expect((await service.search({ ...query, text: 'files:video/clips/boat.mp4' })).items).toMatchObject(expected);
    expect((await service.search({ ...query, text: 'files:video/clips/hidden/boat.mp4' })).items).toEqual([]);
    expect((await service.search({ ...query, text: 'files:video/clips/hidden/../boats.mp4' })).items).toEqual([]);
    const denied = { labels: [], decide: () => ({ effect: 'deny' }) };
    await runWithContentAccess(denied, async () => {
      expect((await service.search(query)).items).toEqual([]);
    });
    const identity = fs.statSync(hiddenFile, { bigint: true });
    const privateSource = { hasPrivateMediaIdentity: stat => stat.ino === identity.ino && stat.dev === identity.dev };
    registerPrivateMediaIdentitySource(root, mediaBasePath, privateSource);
    for (const read of [async (service, q) => (await service.search(q)).items, streamedItems]) {
      for (const prefix of ['files:./', 'media:', 'fs:', 'file:', 'files:/', 'files:video/../']) {
        const result = await read(service, { ...query, text: prefix + 'video/clips/hidden/boat.mp4' });
        expect.soft(result).toEqual([]);
      }
      expect.soft(await read(service, { ...query, text: 'reserved.mp4' })).toEqual([]);
      for (const sort of ['title', 'random', 'relevance']) {
        const result = await read(service, { source: 'local,files', text: 'boats', sort });
        expect.soft(result.map(row => row.id)).toEqual([boats.contentId]);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.each(['boat', 'boat.mp4', 'boats.mp4', 'video/boat.mp4', 'video/clips/boat.mp4', './CLIPS/BOAT.MP4'])(
  'matches the catalog name for %s', text => {
    const rows = matchClips(text, [boats], 5);
    expect(rows[0].contentId).toBe('files:video/clips/boats.mp4');
  },
);

it('ranks before limiting, deduplicating by ID and preserving distinct paths', () => {
  const other = { contentId: 'files:video/clips/archive/boat.mp4' };
  expect(matchClips('boat.mp4', [boats, boat, boat, other], 3)).toEqual([
    { ...boat, title: 'boat.mp4', match: 'exact' },
    { ...other, title: 'boat.mp4', match: 'exact' },
    { ...boats, title: 'boats.mp4', match: 'suggestion' },
  ]);
  expect(matchClips('boat', [boats, boat], 1)[0].match).toBe('stem');
});

it.each(['../boats.mp4', '/boats.mp4', 'video/../boats.mp4', 'x/boats.mp4', 'boat.mov', 'bo', 'airplane'])(
  'rejects unsafe or unrelated input %s', text => {
    const rows = matchClips(text, [boats], 5);
    expect(rows).toEqual([]);
  },
);

it('does not infer a file outside the permitted catalog', () => {
  const rows = matchClips('boats.mp4', [], 5);
  expect(rows).toEqual([]);
});
