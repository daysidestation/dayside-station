import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import AdmZip from 'adm-zip';
import { createCanvas } from '@napi-rs/canvas';
import express from 'express';
import request from 'supertest';
import { YamlTocCacheDatastore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlTocCacheDatastore.mjs';
import { FileAdapter } from '../../../__backend/src/1_adapters/content/media/files/FileAdapter.mjs';
import { CbzPagedMediaAdapter } from '../../../__backend/src/1_adapters/content/media/files/CbzPagedMediaAdapter.mjs';
import { FilesystemProxyMediaRepository } from '../../../__backend/src/1_adapters/proxy/FilesystemProxyMediaRepository.mjs';
import { createProxyRouter } from '../../../__backend/src/4_api/v1/routers/proxy.mjs';
import { ProxyMediaService } from '../../../__capabilities/content-catalog/server/application/proxy/ProxyMediaService.mjs';
import { validatePageManifest } from '../../../shared/contracts/reading/pageManifest.mjs';

let root, files, api;
const key = 'Library/Issue #2.cbz';
const first = createCanvas(420, 520).toBuffer('image/png');
const second = createCanvas(80, 90).toBuffer('image/png');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cbz-'));
  await mkdir(join(root, 'Library'));
  const archive = new AdmZip();
  archive.addFile('art/page10.png', second);
  archive.addFile('art/page2.png', first);
  archive.addFile('__MACOSX/cover.png', second);
  archive.addFile('ComicInfo.xml', Buffer.from('<ComicInfo/>'));
  await writeFile(join(root, key), archive.toBuffer());
  files = new FileAdapter({ mediaBasePath: root });
  const repository = new FilesystemProxyMediaRepository({ registry: { get: () => files } });
  api = express().use('/api/v1/proxy', createProxyRouter({ proxyMediaService: new ProxyMediaService({ repository }) }));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('lists a readable issue and serves ordered pages and a small cover through the regular file proxy', async () => {
  const [item] = await files.getList('files:Library');
  expect(item).toMatchObject({ id: 'files:' + key, totalPages: 2, mediaType: 'document', format: 'cbz' });
  expect(item.manifestUrl).toBe('/api/v1/content/manifest/files/Library/Issue%20%232.cbz');
  const manifest = await files.getPageManifest(item.id);
  expect(validatePageManifest(manifest).errors).toEqual([]);
  expect(item.getPageUrl(0)).toBe(manifest.pages[0].url);
  expect((await request(api).get(manifest.pages[0].url).expect(200)).body).toEqual(first);
  expect((await request(api).get(manifest.pages[1].url).expect(200)).body).toEqual(second);
  await request(api).get(manifest.cover).expect('Content-Type', /image\/jpeg/).expect(200);
  for (const page of ['0', '3', '1.5']) await request(api).get(item.getPageUrl(0).replace('page=1','page=' + page)).expect(404);
});

it('rejects hidden files, traversal, links, malformed archives and disguised non-images', async () => {
  await symlink(join(root, key), join(root, 'link.cbz'));
  await writeFile(join(root, 'bad.cbz'), Buffer.from('bad'));
  for (const id of ['link.cbz','bad.cbz','../' + key,'.daylight-starter/a.cbz']) {
    await expect(files.getPageManifest(id)).rejects.toThrow();
  }
  const archive = new AdmZip();
  archive.addFile('a.jpg', Buffer.from('<script>alert(1)</script>'));
  await writeFile(join(root, 'invalid.cbz'), archive.toBuffer());
  await request(api).get('/api/v1/proxy/media/stream/invalid.cbz?page=1').expect(404);
});

it('restricts TOC access to configured series, preserves remote IDs and withdraws access', async () => {
  let series = ['files:Library'];
  const gateway = new CbzPagedMediaAdapter({ mediaDir: root, series: () => series, remote: { getPageImage: id => id } });
  await expect(gateway.getRecentBooks('files:other', 1)).rejects.toThrow();
  const [book] = await gateway.getRecentBooks('files:Library', 1);
  expect(book.pageCount).toBe(2);
  expect((await gateway.getPageImage(book.id, 2)).sizeBytes).toBe(second.length);
  expect((await gateway.getPageThumbnail(book.id, 1)).imageDataUri).toMatch(/^data:image\/jpeg/);
  expect(await gateway.getPageImage('remote', 1)).toBe('remote');
  series = [];
  await expect(gateway.getPageImage(book.id, 1)).rejects.toThrow();
});

it('leaves CBZ indexing disabled when the station has no content service', () => {
  expect(new YamlTocCacheDatastore({ dataService: {} }).localSeries()).toEqual([]);
});
