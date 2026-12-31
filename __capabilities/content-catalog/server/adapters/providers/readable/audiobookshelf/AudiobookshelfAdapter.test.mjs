import { expect, it, vi } from 'vitest';
import { AudiobookshelfAdapter } from './AudiobookshelfAdapter.mjs';

it('reads expanded book markers through the track port in milliseconds', async () => {
  const get = vi.fn().mockResolvedValue({ data: { media: { duration: 934.995964, chapters: [
    { start: 0, end: 40.23898, title: '' },
    { start: 40.23898, end: 934.995964, title: 'Review' },
  ] } } });
  const adapter = new AudiobookshelfAdapter({ host: 'https://example.org', token: 'test' }, { httpClient: { get } });
  expect(await adapter.getTrackChapters('abs:book')).toEqual({
    track: { durationMs: 934996 },
    chapters: [{ startMs: 0, endMs: 40239, title: '' }, { startMs: 40239, endMs: 934996, title: 'Review' }],
  });
  expect(get.mock.calls[0][0]).toMatch(/items\/book\?expanded=1$/);
  get.mockRejectedValueOnce({ response: { status: 404 } });
  expect(await adapter.getTrackChapters('missing')).toBeNull();
  get.mockRejectedValueOnce(new Error('offline'));
  await expect(adapter.getTrackChapters('book')).rejects.toThrow('offline');
});

it.each([
  ['an ebook', { ebookFile: { ebookFormat: 'epub' } }],
  ['an audiobook', { audioFiles: [{ ino: '1' }] }],
])('the page of %s has its cover in sizes a sharp screen can use, and its summary without markup', async (_what, media) => {
  const get = vi.fn().mockResolvedValue({ data: { id: 'b1', media: { ...media, metadata: { title: 'A Novel', authorName: 'Ada Quill', publisher: 'Sample Press', publishedYear: '1965', description: '<p>One long <b>day</b>.</p>' } } } });
  const item = await new AudiobookshelfAdapter({ host: 'https://example.org', token: 'test' }, { httpClient: { get } }).getItem('abs:b1');
  expect(item.thumbnail).toBe('/api/v1/proxy/abs/items/b1/cover');
  expect(item.metadata.artSizes).toEqual([800, 1200].map((width) => ({ width, url: `/api/v1/proxy/abs/items/b1/cover?width=${width}` })));
  expect(item.metadata).toMatchObject({ summary: 'One long day.', publisher: 'Sample Press', releaseDate: '1965' });
});

it.each([
  [{ publishedDate: '1965-06', publishedYear: '1965' }, '1965-06'],
  [{ publishedDate: '1965-06-15', publishedYear: '1965' }, '1965-06-15'],
  [{ publishedDate: 'June 1965', publishedYear: '1965' }, '1965'],
  [{ publishedYear: 1965 }, '1965'],
  [{ publishedDate: 'June 1965' }, undefined],
])('a book came out on the date it states, else in its year: %j', async (published, releaseDate) => {
  const get = vi.fn().mockResolvedValue({ data: { id: 'b1', media: { ebookFile: { ebookFormat: 'epub' }, metadata: { title: 'A Novel', ...published } } } });
  const item = await new AudiobookshelfAdapter({ host: 'https://example.org', token: 'test' }, { httpClient: { get } }).getItem('abs:b1');
  expect(item.metadata.releaseDate).toBe(releaseDate);
});
