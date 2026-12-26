import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FilesystemProxyAssetCache } from './FilesystemProxyAssetCache.mjs';

let mediaBasePath;
beforeEach(() => { mediaBasePath = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-asset-cache-')); });
afterEach(() => { fs.rmSync(mediaBasePath, { recursive: true, force: true }); });

async function bytesOf(resource) {
  const chunks = [];
  for await (const chunk of resource.open()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

describe('FilesystemProxyAssetCache page renditions', () => {
  it('keeps one file per book, page and width', async () => {
    const cache = new FilesystemProxyAssetCache({ mediaBasePath });
    const id = { bookId: 'book-1', page: 125, width: 1200 };
    expect(await cache.findPageRendition(id)).toBeNull();

    await cache.storePageRendition(id, Buffer.from('at 1200'));
    await cache.storePageRendition({ ...id, width: 800 }, Buffer.from('at 800'));

    const found = await cache.findPageRendition(id);
    expect(found.mimeType).toBe('image/jpeg');
    expect(found.size).toBe(7);
    expect((await bytesOf(found)).toString()).toBe('at 1200');
    expect((await bytesOf(await cache.findPageRendition({ ...id, width: 800 }))).toString()).toBe('at 800');
    expect(await cache.findPageRendition({ ...id, width: 1800 })).toBeNull();
    expect(await cache.findPageRendition({ ...id, page: 126 })).toBeNull();
    expect(await cache.findPageRendition({ ...id, bookId: 'book-2' })).toBeNull();
    expect(fs.existsSync(path.join(mediaBasePath, 'img', 'komga', 'pages', 'book-1', '125-1200.jpg'))).toBe(true);
  });

  it('leaves no staging file behind and keeps composites apart', async () => {
    const cache = new FilesystemProxyAssetCache({ mediaBasePath });
    await cache.storePageRendition({ bookId: 'book-1', page: 1, width: 800 }, Buffer.from('page'));
    expect(fs.readdirSync(path.join(mediaBasePath, 'img', 'komga', 'pages', 'book-1'))).toEqual(['1-800.jpg']);
    expect(await cache.findComposite({ bookId: 'book-1', page: 1 })).toBeNull();
  });

  it('caches nothing without a media path', async () => {
    const cache = new FilesystemProxyAssetCache();
    const id = { bookId: 'book-1', page: 1, width: 800 };
    await cache.storePageRendition(id, Buffer.from('page'));
    expect(await cache.findPageRendition(id)).toBeNull();
  });
});
