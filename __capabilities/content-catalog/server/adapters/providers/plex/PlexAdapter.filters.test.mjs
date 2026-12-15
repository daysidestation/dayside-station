import { describe, expect, it, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';

/**
 * A section's filter listings (/library/sections/<n>/genre, /decade) answer
 * Directory entries whose `key` is a tag index, not a rating key. Each is a
 * container listing the section filtered by it, with the filter's own title.
 */
function adapterWith(containers) {
  const plex = new PlexAdapter(
    { host: 'http://plex.test:32400', token: 't', logger: { error: vi.fn(), warn: vi.fn() } },
    { httpClient: { get: vi.fn(), post: vi.fn() }, logger: { error: vi.fn(), warn: vi.fn() } },
  );
  plex.client.getContainer = vi.fn(async (path) => {
    const hit = Object.entries(containers).find(([prefix]) => path.startsWith(prefix));
    if (!hit) throw new Error(`unexpected ${path}`);
    return { MediaContainer: hit[1] };
  });
  return plex;
}

const GENRES = { size: 2, title1: 'Films', Directory: [
  { fastKey: '/library/sections/6/all?genre=4493', key: '4493', title: 'Action', type: 'genre' },
  { fastKey: '/library/sections/6/all?genre=5202', key: '5202', title: 'Adventure', type: 'genre' },
] };
const DECADES = { size: 1, title1: 'Films', Directory: [{ fastKey: '/library/sections/6/all?decade=1990', key: '1990', title: '1990s' }] };

describe('Plex filter listings', () => {
  it('genres are containers whose id lists the section by that genre, never a rating key', async () => {
    const items = await adapterWith({ '/library/sections/6/genre': GENRES }).getList('plex:library/sections/6/genre');
    expect(items.map((i) => [i.id, i.title, i.itemType])).toEqual([
      ['plex:library/sections/6/all?genre=4493', 'Action', 'container'],
      ['plex:library/sections/6/all?genre=5202', 'Adventure', 'container'],
    ]);
    expect(items[0].localId).toBe('library/sections/6/all?genre=4493');
    expect(items[0].metadata).toMatchObject({ type: 'genre', sourceType: 'plexFilter', librarySectionID: '6' });
  });

  it('a decade lists its items in year order', async () => {
    const [decade] = await adapterWith({ '/library/sections/6/decade': DECADES }).getList('plex:library/sections/6/decade');
    expect(decade).toMatchObject({ id: 'plex:library/sections/6/all?decade=1990&sort=year', title: '1990s', itemType: 'container' });
  });

  it('a filtered path is titled by its filter: the genre name, the decade', async () => {
    const plex = adapterWith({
      '/library/sections/6/genre': GENRES,
      '/library/sections/6/all?': { size: 0, totalSize: 878, title1: 'Films' },
    });
    expect(await plex.getItem('plex:library/sections/6/all?genre=4493')).toMatchObject({ title: 'Action', childCount: 878 });
    expect(await plex.getItem('plex:library/sections/6/all?decade=1990&sort=year')).toMatchObject({ title: '1990s' });
    expect(await plex.getItem('plex:library/sections/6/all?genre=1')).toMatchObject({ title: 'Films' });
    // The genre names are read once and kept.
    await plex.getItem('plex:library/sections/6/all?genre=5202');
    expect(plex.client.getContainer.mock.calls.filter(([p]) => p === '/library/sections/6/genre')).toHaveLength(1);
  });
});
