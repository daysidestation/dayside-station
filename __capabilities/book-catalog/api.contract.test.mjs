import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createBooksRouter } from './server/api/books.mjs';
import { ResolveBook } from './server/application/ResolveBook.mjs';
import { ResolveBookCover } from './server/application/ResolveBookCover.mjs';
import { createBookRecord } from './server/domain/BookRecord.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const isbn = '9780064400558', resolve = '/api/v1/books/resolve', cover = '/api/v1/books/{isbn13}/cover';
const coverAt = '/api/v1/books/' + isbn + '/cover';

// Real use cases over spied catalogs, an in-memory record store and an in-memory cover store.
const mounted = async ({ art = true, resolveBookCover } = {}) => {
  const books = new Map(), covers = new Map(), misses = new Map();
  const byIsbn = vi.fn(async () => createBookRecord({ source: 'example', isbn13: isbn, title: 'Example Book', authors: ['A. Writer'], pageCount: 120 }));
  const fetchArt = vi.fn(async () => art ? { usable: true, reason: null, bytes: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg', width: 300, height: 400, format: 'jpeg' } : { usable: false, reason: 'http-404' });
  const repository = { findByIsbn: async id => books.get(id) ?? null, save: vi.fn(async record => { books.set(record.isbn13, record); }) };
  const store = { read: id => covers.get(id) ?? null, has: id => covers.has(id), readMeta: id => covers.has(id) ? { ...covers.get(id), file: 'cover.jpg' } : misses.get(id) ?? null,
    save: vi.fn((id, detail) => { covers.set(id, detail); }), saveMiss: vi.fn((id, detail) => { misses.set(id, detail); }) };
  const fixture = await routerFixture({ owner: '__capabilities/book-catalog', count: 4, owned: row => row.surfaceId === 'http.books',
    mount: app => app.use('/api/v1/books', createBooksRouter({ logger, resolveBook: new ResolveBook({ gateways: [{ id: 'example', byIsbn }], repository, logger }),
      resolveBookCover: resolveBookCover ?? new ResolveBookCover({ coverArt: { fetch: fetchArt, canSearch: false }, store, repository, logger }) })) });
  return { ...fixture, byIsbn, fetchArt, repository, store };
};

it('looks a book up, and asks outside catalogs, only for a caller holding the read grant', async () => {
  const { as, grant, valid, state, byIsbn, repository, fetchArt } = await mounted();
  const member = as('member');
  await as(null).get(resolve).query({ id: isbn }).expect(401);
  expect((await member.get(resolve).query({ id: isbn }).expect(403)).body).not.toHaveProperty('book');
  expect(byIsbn).not.toHaveBeenCalled();
  expect(fetchArt).not.toHaveBeenCalled();
  grant('books.read');
  expect(valid('get', resolve, await member.get(resolve).query({ id: isbn }).expect(200)).book.coverUrl).toBe(coverAt);
  // The declared effects include a write: a first lookup saves the record.
  expect(repository.save).toHaveBeenCalledTimes(1);
  expect(valid('get', resolve, await member.get(resolve).query({ id: isbn }).expect(200)).fromCache).toBe(true);
  await member.head(resolve).query({ id: isbn }).expect(200);
  valid('get', resolve, await member.get(resolve).expect(400));
  byIsbn.mockRejectedValue(new Error('timed out'));
  expect(valid('get', resolve, await member.get(resolve).query({ id: isbn, refresh: '1' }).expect(200)).refreshFailed).toBe(true);
  valid('get', resolve, await member.get(resolve).query({ id: '9780140328721' }).expect(503));
  byIsbn.mockResolvedValue(null);
  valid('get', resolve, await member.get(resolve).query({ id: '9780140328721' }).expect(404));
  state.current = false;
  byIsbn.mockClear();
  await member.get(resolve).query({ id: isbn, refresh: '1' }).expect(403);
  expect(byIsbn).not.toHaveBeenCalled();
});

it('serves, and first fetches, a cover only for a caller holding the read grant', async () => {
  const { as, grant, valid, compiled, state, store, fetchArt } = await mounted();
  const member = as('member'), declared = compiled.openApi.paths[cover].get.responses[200].content;
  await as(null).get(coverAt).expect(401);
  await member.get(coverAt).expect(403);
  expect(fetchArt).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
  grant('books.read');
  const first = await member.get(coverAt).expect(200);
  expect(declared).toHaveProperty([first.headers['content-type']]);
  expect(store.save).toHaveBeenCalledTimes(1);
  await member.get(coverAt).set('If-None-Match', first.headers.etag).expect(304);
  await member.head(coverAt).expect(200);
  valid('get', cover, await member.get('/api/v1/books/123/cover').expect(400));
  state.current = false;
  await member.get(coverAt).expect(403);
});

it('draws a cover nobody has, and reports one it cannot make', async () => {
  const drawn = await mounted({ art: false });
  drawn.grant('books.read');
  const response = await drawn.as('member').get(coverAt).expect(200);
  expect(response.headers['content-type']).toMatch(/^image\/svg\+xml/);
  expect(drawn.compiled.openApi.paths[cover].get.responses[200].content).toHaveProperty(['image/svg+xml']);
  expect(drawn.store.saveMiss).toHaveBeenCalledTimes(1);
  const none = await mounted({ resolveBookCover: { execute: async () => ({ status: 'none' }), cover: async () => null } });
  none.grant('books.read');
  none.valid('get', cover, await none.as('member').get(coverAt).expect(404));
});
