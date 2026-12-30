import { describe, it, expect, vi } from 'vitest';
import { ArchiveContentSource } from './ArchiveContentSource.mjs';
import { ArchiveSharedVideoSource } from './ArchiveSharedVideoSource.mjs';

const logger = { info() {}, warn() {}, debug() {} };
const film = { metadata: { title: 'An example film', creator: ['A studio', 'Another'] }, files: [
  { name: 'film.mpeg', source: 'original', length: '370.2' },
  { name: 'film, part one.mp4', source: 'derivative', original: 'film.mpeg', length: '370.2' },
  { name: 'extra.mp4', source: 'original', length: '1:02:03' },
] };
function setup(body = film, ok = true) {
  const fetchImpl = vi.fn(async () => ({ ok, status: ok ? 200 : 503, json: async () => body }));
  const videos = new ArchiveContentSource({ fetchImpl, logger });
  return { fetchImpl, videos, source: new ArchiveSharedVideoSource({ videos, logger }) };
}

describe('Internet Archive links', () => {
  it.each(['details', 'embed', 'download'])('takes an item from its /%s/ address', (page) => {
    expect(setup().source.recognize(`https://archive.org/${page}/an_example-film.1?x=1`)).toEqual({ provider: 'archive', sourceId: 'an_example-film.1' });
  });

  it.each([
    'https://archive.org/', 'https://archive.org/search?query=film', 'https://archive.org/details/', 'https://archive.org/details/a%2F..%2Fb',
    'https://archive.org/details/%E0%A4%A', 'https://archive.org.evil.example/details/film', 'https://web.archive.org/web/2020/https://example.com', 'not a link',
  ])('leaves %s alone', (url) => { expect(setup().source.recognize(url)).toBeNull(); });

  it('describes the film and streams its mp4 without downloading anything', async () => {
    const { source, videos, fetchImpl } = setup();
    expect(await source.preview('film')).toEqual({ title: 'An example film', channel: 'A studio', thumbnail: 'https://archive.org/services/img/film', durationSec: 370 });
    expect(await source.fetch('film')).toMatchObject({ kind: 'failed', reason: 'error' });
    expect(source.contentIdFor('film')).toBe('archive:film');
    const item = await videos.getItem('film');
    expect(item).toMatchObject({ id: 'archive:film', mediaType: 'video', duration: 370 });
    expect(item.mediaUrl).toEqual({ kind: 'stream-proxy', sourceUrl: 'https://archive.org/download/film/film%2C%20part%20one.mp4', profile: null });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('plays the file a link names, or the mp4 made from it', async () => {
    const { source, videos } = setup();
    const url = async (link) => (await videos.getItem(source.recognize(link).sourceId))?.mediaUrl.sourceUrl;
    expect(await url('https://archive.org/details/film/extra.mp4')).toBe('https://archive.org/download/film/extra.mp4');
    expect(await url('https://archive.org/details/film/film.mpeg')).toBe('https://archive.org/download/film/film%2C%20part%20one.mp4');
    expect(await url('https://archive.org/details/film/gone.mp4')).toBeUndefined();
  });

  it('plays the clip a television page shows, and nothing more of a recording that is not open', async () => {
    const recording = { metadata: { title: 'Evening news', collection: ['TV-X', 'tvarchive'] }, files: [{ name: 'news.mp4', private: 'true', length: '3662.5' }] };
    const { source, videos } = setup(recording);
    const url = async (link) => (await videos.getItem(source.recognize(link).sourceId)).mediaUrl.sourceUrl;
    expect(await url('https://archive.org/details/news/start/120/end/180?q=')).toBe('https://archive.org/download/news/news.mp4?t=120/180&ignore=x.mp4');
    expect(await url('https://archive.org/details/news')).toBe('https://archive.org/download/news/news.mp4?t=0/60&ignore=x.mp4');
    expect(await url('https://archive.org/details/news/start/0/end/3600')).toContain('?t=0/180&');
    expect(await source.preview('news~120-180')).toMatchObject({ title: 'Evening news', durationSec: 60 });
    expect(await source.holds('news')).toBe(true);
    // Any other item that is kept private stays that way.
    const lent = setup({ ...recording, metadata: { collection: 'inlibrary' } }).source;
    expect(await lent.preview('news')).toBeNull();
    expect(await lent.holds('news')).toBe(false);
    expect(await setup(film, false).source.holds('film')).toBe(true);
  });

  it('offers nothing for a concert, a book or an item that is gone', async () => {
    for (const body of [{ files: [{ name: 'song.mp3' }] }, { is_dark: true }, {}]) {
      const { source } = setup(body);
      expect(await source.preview('thing')).toBeNull();
      expect(await source.fetch('thing')).toMatchObject({ reason: 'unavailable' });
    }
  });

  it('asks again after archive.org fails to answer', async () => {
    const { source, fetchImpl } = setup({}, false);
    expect(await source.preview('film')).toBeNull();
    expect(await source.preview('film')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
