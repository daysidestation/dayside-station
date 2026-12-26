import { describe, expect, it, vi } from 'vitest';
import { KomgaPageImageSource } from './KomgaPageImageSource.mjs';

const adapter = {
  isConfigured: () => true,
  getBaseUrl: () => 'http://komga.test',
  getAuthHeaders: () => ({ 'X-API-Key': 'fixture-key' }),
  getTimeout: () => 60000,
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const image = (bytes, type = 'image/jpeg') => new Response(bytes, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(bytes.length) } });

function sourceWith(fetchFn, options = {}) {
  const clock = { now: 1_000_000 };
  const source = new KomgaPageImageSource({ adapter, fetchFn, now: () => clock.now, ...options });
  return { source, clock };
}

describe('KomgaPageImageSource.pageCount', () => {
  it('reads media.pagesCount from the book, with the adapter credentials', async () => {
    const fetchFn = vi.fn(async () => json({ id: 'book-1', media: { pagesCount: 128 } }));
    const { source } = sourceWith(fetchFn);
    expect(await source.pageCount('book-1')).toEqual({ kind: 'found', pageCount: 128 });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('http://komga.test/api/v1/books/book-1');
    expect(init.headers).toMatchObject({ 'X-API-Key': 'fixture-key', Accept: 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the count in memory for a short time, then asks again', async () => {
    const fetchFn = vi.fn(async () => json({ media: { pagesCount: 128 } }));
    const { source, clock } = sourceWith(fetchFn, { pageCountTtlMs: 1000 });
    await source.pageCount('book-1');
    await source.pageCount('book-1');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await source.pageCount('book-2');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    clock.now += 1001;
    await source.pageCount('book-1');
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('asks once for requests that arrive together', async () => {
    const fetchFn = vi.fn(async () => json({ media: { pagesCount: 12 } }));
    const { source } = sourceWith(fetchFn);
    const answers = await Promise.all([source.pageCount('book-1'), source.pageCount('book-1'), source.pageCount('book-1')]);
    expect(answers).toEqual(Array(3).fill({ kind: 'found', pageCount: 12 }));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('holds a bounded number of books', async () => {
    const fetchFn = vi.fn(async () => json({ media: { pagesCount: 5 } }));
    const { source } = sourceWith(fetchFn, { maxBooks: 2 });
    await source.pageCount('a');
    await source.pageCount('b');
    await source.pageCount('c');
    await source.pageCount('a');
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('reports an unknown book, and does not remember failures', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(json({ error: 'Not Found' }, 404))
      .mockResolvedValueOnce(json({ error: 'boom' }, 500))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(json({ media: {} }))
      .mockResolvedValueOnce(json({ media: { pagesCount: 3 } }));
    const { source } = sourceWith(fetchFn);
    expect(await source.pageCount('book-1')).toEqual({ kind: 'not_found' });
    expect(await source.pageCount('book-1')).toEqual({ kind: 'failed', reason: 'HTTP 500' });
    expect(await source.pageCount('book-1')).toEqual({ kind: 'failed', reason: 'ECONNREFUSED' });
    expect(await source.pageCount('book-1')).toEqual({ kind: 'failed', reason: 'no page count' });
    expect(await source.pageCount('book-1')).toEqual({ kind: 'found', pageCount: 3 });
    expect(fetchFn).toHaveBeenCalledTimes(5);
  });

  it('reports an unconfigured adapter without a request', async () => {
    const fetchFn = vi.fn();
    for (const unconfigured of [null, { isConfigured: () => false }]) {
      const source = new KomgaPageImageSource({ adapter: unconfigured, fetchFn });
      expect(await source.pageCount('book-1')).toEqual({ kind: 'unconfigured' });
      expect(await source.openPage('book-1', 1)).toEqual({ kind: 'unconfigured' });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('KomgaPageImageSource.openPage', () => {
  it('opens the page with the adapter credentials; read() gives its bytes', async () => {
    const fetchFn = vi.fn(async () => image(Buffer.from('page bytes')));
    const { source } = sourceWith(fetchFn);
    const page = await source.openPage('book-1', 125);
    expect(page).toMatchObject({ kind: 'page', contentType: 'image/jpeg', contentLength: 10 });
    expect(await page.read()).toEqual(Buffer.from('page bytes'));
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('http://komga.test/api/v1/books/book-1/pages/125');
    expect(init.headers).toMatchObject({ 'X-API-Key': 'fixture-key', Accept: 'image/jpeg' });
  });

  it('open() streams the body', async () => {
    const { source } = sourceWith(async () => image(Buffer.from('streamed'), 'image/png'));
    const page = await source.openPage('book-1', 2);
    expect(page.contentType).toBe('image/png');
    const chunks = [];
    for await (const chunk of page.open()) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe('streamed');
  });

  it('has no content length when the upstream gives none', async () => {
    const { source } = sourceWith(async () => new Response(Buffer.from('x'), { headers: { 'Content-Type': 'image/webp' } }));
    expect((await source.openPage('book-1', 2)).contentLength).toBeNull();
  });

  it('reports a missing page and upstream failures', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(json({ error: 'Not Found' }, 404))
      .mockResolvedValueOnce(json({ error: 'boom' }, 502))
      .mockRejectedValueOnce(new Error('timeout'));
    const { source } = sourceWith(fetchFn);
    expect(await source.openPage('book-1', 9)).toEqual({ kind: 'not_found' });
    expect(await source.openPage('book-1', 9)).toEqual({ kind: 'failed', reason: 'HTTP 502' });
    expect(await source.openPage('book-1', 9)).toEqual({ kind: 'failed', reason: 'timeout' });
  });
});
