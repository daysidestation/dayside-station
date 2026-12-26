import { describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { PageRenditionService, PAGE_WIDTH_LADDER, snapPageWidth } from './PageRenditionService.mjs';

const ORIGINAL = Buffer.from('original page bytes');

function pageOf(bytes = ORIGINAL, contentType = 'image/jpeg') {
  return {
    kind: 'page',
    contentType,
    contentLength: bytes.length,
    read: async () => bytes,
    open: () => Readable.from([bytes]),
  };
}

function harness({ pageCount = 128, page = pageOf(), configured = true } = {}) {
  const files = new Map();
  const cache = {
    findPageRendition: vi.fn(async ({ bookId, page: n, width }) => files.get(`${bookId}/${n}/${width}`) ?? null),
    storePageRendition: vi.fn(async ({ bookId, page: n, width }, artifact) => {
      files.set(`${bookId}/${n}/${width}`, { size: artifact.length, mimeType: 'image/jpeg', artifact });
    }),
  };
  const source = {
    pageCount: vi.fn(async () => (configured ? { kind: 'found', pageCount } : { kind: 'unconfigured' })),
    openPage: vi.fn(async () => page),
  };
  const render = vi.fn(async (_buffer, width) => Buffer.from(`jpeg@${width}`));
  const logger = { warn: vi.fn() };
  const service = new PageRenditionService({ cache, source, render, logger });
  return { service, cache, source, render, files, logger };
}

describe('snapPageWidth', () => {
  it('snaps a requested width up to the ladder, and past the top rung to the original', () => {
    expect(PAGE_WIDTH_LADDER).toEqual([300, 800, 1200, 1800, 2600]);
    expect(snapPageWidth(1)).toBe(300);
    expect(snapPageWidth(301)).toBe(800);
    expect(snapPageWidth(800)).toBe(800);
    expect(snapPageWidth(900)).toBe(1200);
    expect(snapPageWidth(1200)).toBe(1200);
    expect(snapPageWidth(1201)).toBe(1800);
    expect(snapPageWidth(2600)).toBe(2600);
    expect(snapPageWidth(2601)).toBeNull();
    expect(snapPageWidth(5000)).toBeNull();
  });
});

describe('PageRenditionService', () => {
  it('asks the source for its own small pictures, two at a time, and goes on after one fails', async () => {
    const { service, source } = harness();
    const answers = [];
    source.openPage.mockImplementation(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
    const asked = ['1', '2', '3', '4'].map((page) => service.get({ id: 'book-1', page, width: '300' }));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(source.openPage).toHaveBeenCalledWith('book-1', 1, { thumbnail: true });
    answers[0].reject(new Error('busy'));
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    answers[1].resolve(pageOf());
    await vi.waitFor(() => expect(answers).toHaveLength(4));
    answers[2].resolve(pageOf());
    answers[3].resolve(pageOf());
    expect((await Promise.all(asked)).map((result) => result.kind)).toEqual(['upstream_failed', 'miss', 'miss', 'miss']);
  });

  it('w=900 renders at 1200', async () => {
    const { service, render, cache } = harness();
    const result = await service.get({ id: 'book-1', page: '125', width: '900' });
    expect(result).toEqual({ kind: 'miss', width: 1200, artifact: Buffer.from('jpeg@1200') });
    expect(render).toHaveBeenCalledWith(ORIGINAL, 1200);
    expect(cache.storePageRendition).toHaveBeenCalledWith({ bookId: 'book-1', page: 125, width: 1200 }, Buffer.from('jpeg@1200'));
  });

  it('w=1200 renders at 1200', async () => {
    const { service, render } = harness();
    const result = await service.get({ id: 'book-1', page: '125', width: '1200' });
    expect(result.kind).toBe('miss');
    expect(result.width).toBe(1200);
    expect(render).toHaveBeenCalledWith(ORIGINAL, 1200);
  });

  it('w=5000 gives the original: streamed, never rendered or cached', async () => {
    const { service, render, cache } = harness();
    const result = await service.get({ id: 'book-1', page: '125', width: '5000' });
    expect(result.kind).toBe('original');
    expect(result.contentType).toBe('image/jpeg');
    expect(result.contentLength).toBe(ORIGINAL.length);
    const chunks = [];
    for await (const chunk of result.open()) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(ORIGINAL);
    expect(render).not.toHaveBeenCalled();
    expect(cache.findPageRendition).not.toHaveBeenCalled();
    expect(cache.storePageRendition).not.toHaveBeenCalled();
  });

  it('an absent width gives the original', async () => {
    const { service, render } = harness();
    expect((await service.get({ id: 'book-1', page: '125' })).kind).toBe('original');
    expect(render).not.toHaveBeenCalled();
  });

  it('a second request for the same rendition does not call the source', async () => {
    const { service, source, render } = harness();
    await service.get({ id: 'book-1', page: '125', width: '900' });
    const calls = { count: source.pageCount.mock.calls.length, open: source.openPage.mock.calls.length };
    const again = await service.get({ id: 'book-1', page: '125', width: '1100' });
    expect(again.kind).toBe('hit');
    expect(again.width).toBe(1200);
    expect(again.resource.mimeType).toBe('image/jpeg');
    expect(source.pageCount).toHaveBeenCalledTimes(calls.count);
    expect(source.openPage).toHaveBeenCalledTimes(calls.open);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('a failed fetch is not cached and reports an upstream failure', async () => {
    const { service, cache, render, source } = harness({ page: { kind: 'failed', reason: 'HTTP 500' } });
    const result = await service.get({ id: 'book-1', page: '125', width: '1200' });
    expect(result).toEqual({ kind: 'upstream_failed' });
    expect(render).not.toHaveBeenCalled();
    expect(cache.storePageRendition).not.toHaveBeenCalled();
    // Nothing was stored, so the next request asks the source again.
    await service.get({ id: 'book-1', page: '125', width: '1200' });
    expect(source.openPage).toHaveBeenCalledTimes(2);
  });

  it('a failed fetch of the original also reports an upstream failure', async () => {
    const { service } = harness({ page: { kind: 'failed', reason: 'timeout' } });
    expect(await service.get({ id: 'book-1', page: '125' })).toEqual({ kind: 'upstream_failed' });
  });

  it('a source that throws, or a page read that throws, is an upstream failure', async () => {
    const thrown = harness();
    thrown.source.openPage.mockRejectedValue(new Error('socket hang up'));
    expect(await thrown.service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });

    const broken = harness({ page: { ...pageOf(), read: async () => { throw new Error('aborted'); } } });
    expect(await broken.service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });
    expect(broken.cache.storePageRendition).not.toHaveBeenCalled();
  });

  it('a page that is not an image (an error body, an SVG placeholder) is an upstream failure', async () => {
    for (const contentType of ['image/svg+xml', 'application/json', '']) {
      const { service, cache, render } = harness({ page: pageOf(Buffer.from('<svg/>'), contentType) });
      expect(await service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });
      expect(await service.get({ id: 'book-1', page: '1' })).toEqual({ kind: 'upstream_failed' });
      expect(render).not.toHaveBeenCalled();
      expect(cache.storePageRendition).not.toHaveBeenCalled();
    }
  });

  it('a render that fails is an upstream failure and is not cached', async () => {
    const { service, render, cache } = harness();
    render.mockRejectedValue(new Error('Unsupported image type'));
    expect(await service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });
    expect(cache.storePageRendition).not.toHaveBeenCalled();
  });

  it('page 129 of a 128-page book is not found, and the page is never fetched', async () => {
    const { service, source } = harness({ pageCount: 128 });
    expect(await service.get({ id: 'book-1', page: '129', width: '1200' })).toEqual({ kind: 'not_found' });
    expect(await service.get({ id: 'book-1', page: '129' })).toEqual({ kind: 'not_found' });
    expect(source.openPage).not.toHaveBeenCalled();
    expect((await service.get({ id: 'book-1', page: '128', width: '1200' })).kind).toBe('miss');
  });

  it('a book the source does not know, or a page it answers 404 for, is not found', async () => {
    const unknown = harness();
    unknown.source.pageCount.mockResolvedValue({ kind: 'not_found' });
    expect(await unknown.service.get({ id: 'nope', page: '1' })).toEqual({ kind: 'not_found' });

    const missing = harness({ page: { kind: 'not_found' } });
    expect(await missing.service.get({ id: 'book-1', page: '3', width: '800' })).toEqual({ kind: 'not_found' });
  });

  it('a page count that cannot be read is an upstream failure', async () => {
    const { service, source } = harness();
    source.pageCount.mockResolvedValue({ kind: 'failed', reason: 'HTTP 503' });
    expect(await service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });
    source.pageCount.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'upstream_failed' });
    expect(source.openPage).not.toHaveBeenCalled();
  });

  it('reports an unconfigured source', async () => {
    const { service } = harness({ configured: false });
    expect(await service.get({ id: 'book-1', page: '1', width: '800' })).toEqual({ kind: 'unconfigured' });
  });

  it('refuses a malformed book id, page or width before touching cache or source', async () => {
    const { service, cache, source } = harness();
    for (const input of [
      { id: '', page: '1' }, { id: '../etc', page: '1' }, { id: 'book-1', page: '0' },
      { id: 'book-1', page: 'x' }, { id: 'book-1', page: '1.5' }, { id: 'book-1', page: '1', width: 'big' },
      { id: 'book-1', page: '1', width: '0' }, { id: 'book-1', page: '1', width: '-5' },
      { id: 'book-1', page: '1', width: ['800', '1200'] },
    ]) {
      expect(await service.get(input)).toEqual({ kind: 'invalid' });
    }
    expect(cache.findPageRendition).not.toHaveBeenCalled();
    expect(source.pageCount).not.toHaveBeenCalled();
  });

  it('still serves the rendition when the cache write fails', async () => {
    const { service, cache, logger } = harness();
    cache.storePageRendition.mockRejectedValue(new Error('ENOSPC'));
    const result = await service.get({ id: 'book-1', page: '1', width: '800' });
    expect(result.kind).toBe('miss');
    expect(logger.warn).toHaveBeenCalledWith('proxy.page-rendition.cacheWrite', expect.objectContaining({ bookId: 'book-1', page: 1, width: 800 }));
  });

  it('requires its collaborators', () => {
    expect(() => new PageRenditionService({})).toThrow(/cache/);
    expect(() => new PageRenditionService({ cache: { findPageRendition() {}, storePageRendition() {} } })).toThrow(/source/);
    expect(() => new PageRenditionService({
      cache: { findPageRendition() {}, storePageRendition() {} }, source: { pageCount() {}, openPage() {} },
    })).toThrow(/render/);
  });
});

describe('PageRenditionService: several requests at once', () => {
  it('draws a page once for two screens, and one page at a time', async () => {
    const { service, render } = harness();
    let drawing = 0; let most = 0;
    render.mockImplementation(async (_buffer, width) => {
      drawing += 1; most = Math.max(most, drawing);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      drawing -= 1;
      return Buffer.from(`jpeg@${width}`);
    });
    const results = await Promise.all([5, 5, 6].map((page) => service.get({ id: 'book', page, width: 900 })));
    expect(results.map((result) => result.kind)).toEqual(['miss', 'miss', 'miss']);
    expect(render).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('goes on after a page that could not be drawn', async () => {
    const { service, render } = harness();
    render.mockRejectedValueOnce(new Error('bad image'));
    expect((await service.get({ id: 'book', page: 5, width: 900 })).kind).toBe('upstream_failed');
    expect((await service.get({ id: 'book', page: 5, width: 900 })).kind).toBe('miss');
  });
});
