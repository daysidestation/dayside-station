import { describe, it, expect, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const DAY = 86400;
const seen = (daysAgo) => ({ viewCount: 1, lastViewedAt: NOW / 1000 - daysAgo * DAY });

function adapter(answer) {
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const plex = new PlexAdapter({ host: 'http://plex.test:32400', token: 't', logger }, { httpClient: { get: vi.fn() }, logger, clock: () => NOW });
  plex.client.getContainer = vi.fn(async (path) => {
    if (path === '/library/sections') return { MediaContainer: { Directory: [] } };
    if (answer instanceof Error) throw answer;
    return { MediaContainer: { librarySectionID: 6, totalSize: answer.length, Metadata: answer } };
  });
  const asked = () => new URL(plex.client.getContainer.mock.calls.map(([path]) => path).find((path) => path.includes('/all')), 'http://plex.test');
  return { plex, logger, asked };
}
const film = (n, extra) => ({ ratingKey: String(n), type: 'movie', title: `Sample ${n}`, thumb: `/t/${n}`, contentRating: 'PG', ...extra });

describe('PlexAdapter.getFilms', () => {
  it('asks for films last played before then, with these ratings, longest ago first', async () => {
    const { plex, asked } = adapter([film(1, seen(900)), film(2, seen(400))]);
    const { items } = await plex.getFilms({ libraryId: 6, notPlayedFor: 365, ratings: ['G', 'PG', 'TV-Y7 & up'] });
    expect(items.map(({ id, title, thumbnail }) => [id, title, thumbnail])).toEqual([
      ['plex:1', 'Sample 1', '/api/v1/proxy/plex/t/1'], ['plex:2', 'Sample 2', '/api/v1/proxy/plex/t/2'],
    ]);
    expect(asked().pathname).toBe('/library/sections/6/all');
    expect(Object.fromEntries(asked().searchParams)).toMatchObject({
      type: '1', 'lastViewedAt<': String(NOW / 1000 - 365 * DAY), 'viewCount>': '1', contentRating: 'G,PG,TV-Y7 & up', sort: 'lastViewedAt:asc',
    });
  });

  it('drops what Plex answers beyond the rule: never played, played since, another rating', async () => {
    const { plex } = adapter([film(1, seen(900)), film(2), film(3, seen(10)), film(4, { ...seen(900), contentRating: 'R' }), film(5, { ...seen(900), contentRating: undefined })]);
    const { items } = await plex.getFilms({ libraryId: '6', notPlayedFor: 365, ratings: ['G', 'PG'] });
    expect(items.map(({ id }) => id)).toEqual(['plex:1']);
  });

  it('without a rule, every film of the library by title', async () => {
    const { plex, asked } = adapter([film(1), film(2, { contentRating: 'R' })]);
    expect((await plex.getFilms({ libraryId: 6 })).items).toHaveLength(2);
    expect([...asked().searchParams.keys()].some((key) => /lastViewedAt|contentRating|viewCount/.test(key))).toBe(false);
  });

  it('newest: that many of the last added, with the ratings', async () => {
    const { plex, asked, logger } = adapter([film(1), film(2)]);
    plex.client.getContainer.mockImplementation(async () => ({ MediaContainer: { totalSize: 900, Metadata: [film(1), film(2)] } }));
    expect((await plex.getFilms({ libraryId: 6, newest: 2, ratings: ['PG'] })).items).toHaveLength(2);
    expect(Object.fromEntries(asked().searchParams)).toMatchObject({ sort: 'addedAt:desc', contentRating: 'PG', 'X-Plex-Container-Size': '2' });
    expect(logger.warn).not.toHaveBeenCalled();
    await expect(plex.getFilms({ libraryId: 6, newest: 0 })).rejects.toThrow(/newest/);
    await expect(plex.getFilms({ libraryId: 6, newest: 2, notPlayedFor: 365 })).rejects.toThrow(/together/);
  });

  it('throws when Plex cannot be read, and for a library or a rule it cannot use', async () => {
    await expect(adapter(new Error('down')).plex.getFilms({ libraryId: 6 })).rejects.toThrow('down');
    await expect(adapter([]).plex.getFilms({ libraryId: '6/x' })).rejects.toThrow(/library/);
    await expect(adapter([]).plex.getFilms({ libraryId: 6, notPlayedFor: 'long' })).rejects.toThrow(/notPlayedFor/);
  });

  it('says so when the library holds more than it reads', async () => {
    const { plex, logger } = adapter([film(1), film(2)]);
    plex.client.getContainer = vi.fn(async () => ({ MediaContainer: { totalSize: 9, Metadata: [film(1), film(2)] } }));
    await plex.getFilms({ libraryId: 6, limit: 2 });
    expect(logger.warn).toHaveBeenCalledWith('plex.films.cut', { libraryId: '6', read: 2, total: 9 });
  });
});

describe('PlexAdapter.getFilmLibraries', () => {
  it('names the film libraries, each with the ratings its films have', async () => {
    const { plex } = adapter([]);
    plex.client.getContainer.mockImplementation(async (path) => {
      if (path === '/library/sections') return { MediaContainer: { Directory: [{ key: '6', type: 'movie', title: 'Films' }, { key: '8', type: 'show', title: 'Shows' }, { key: '9', type: 'movie', title: 'Clips' }] } };
      if (path === '/library/sections/9/contentRating?type=1') throw new Error('down');
      return { MediaContainer: { Directory: [{ key: '18%2B', title: '18+' }, { key: 'G', title: 'G' }, { key: 'None', title: 'None' }] } };
    });
    expect(await plex.getFilmLibraries()).toEqual([{ library: 6, name: 'Films', ratings: ['18+', 'G'] }, { library: 9, name: 'Clips', ratings: [] }]);
  });

  it('throws when Plex cannot be read', async () => {
    const { plex } = adapter([]);
    plex.client.getContainer.mockRejectedValue(new Error('down'));
    await expect(plex.getFilmLibraries()).rejects.toThrow('down');
  });
});
