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
