/**
 * One item, one shape: whichever row the adapter answers it in (search, a list,
 * its own page, the day's picks), the shape of its picture is the same.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';
import { describeMedia } from '../../../domain/media/describeMedia.mjs';
import { withArt } from '../../../domain/media/mediaArt.mjs';

const SECTIONS = [{ key: '6', type: 'movie', title: 'Sample Films' }, { key: '8', type: 'show', title: 'Sample Shows' }, { key: '5', type: 'artist', title: 'Sample Music' }];
const thumb = '/library/metadata/1/thumb/1';
const addedAt = 1_790_000_000;
const film = { ratingKey: '1', type: 'movie', title: 'Sample', guid: 'plex://movie/1', thumb, librarySectionID: 6, addedAt };
const collection = (section, subtype) => ({ ratingKey: '1', type: 'collection', title: 'Sample', thumb, librarySectionID: section, ...(subtype ? { subtype } : {}) });

// kind → [the raw Plex row, the shape everywhere, whether the picks can offer it]
const KINDS = {
  'a film': [film, 'tall', true],
  'a film whose picture is a frame of it': [{ ...film, guid: 'com.plexapp.agents.none://1?lang=xn' }, 'landscape', true],
  'a show': [{ ...film, type: 'show', librarySectionID: 8 }, 'tall', true],
  'an album': [{ ...film, type: 'album', librarySectionID: 5 }, 'square', true],
  'an artist': [{ ...film, type: 'artist', librarySectionID: 5 }, 'square', true],
  'a season': [{ ...film, type: 'season', librarySectionID: 8, parentTitle: 'Show' }, 'tall', false],
  'an episode': [{ ...film, type: 'episode', librarySectionID: 8 }, 'landscape', false],
  'an episode with only its show\'s picture': [{ ...film, type: 'episode', librarySectionID: 8, thumb: undefined, grandparentThumb: thumb }, 'tall', false],
  'a track': [{ ...film, type: 'track', librarySectionID: 5 }, 'square', false],
  'a collection of films': [collection(6, 'movie'), 'tall', false],
  'a collection of films, by its library alone': [collection(6), 'tall', false],
  'a collection of shows': [collection(8, 'show'), 'tall', false],
  'a collection of episodes': [collection(8, 'episode'), 'tall', false],
  'a collection of albums': [collection(5, 'album'), 'square', false],
  'a playlist': [{ ratingKey: '1', type: 'playlist', title: 'Sample', composite: '/playlists/1/composite/1', playlistType: 'audio' }, 'square', false],
};

async function plexWith(raw) {
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const plex = new PlexAdapter({ host: 'http://plex.test:32400', token: 't', logger }, { httpClient: { get: vi.fn() }, logger });
  const answer = (rows) => ({ MediaContainer: { size: rows.length, totalSize: rows.length, Metadata: rows } });
  const isPlaylist = raw.type === 'playlist';
  plex.client.getMetadata = vi.fn(async () => answer([raw]));
  plex.client.getContainer = vi.fn(async (path) => {
    if (path === '/library/sections') return { MediaContainer: { Directory: SECTIONS } };
    if (path.endsWith('/collections')) return answer(raw.type === 'collection' && path.includes(`/${raw.librarySectionID}/`) ? [raw] : []);
    return answer(path.startsWith('/playlists') === isPlaylist ? [raw] : []);
  });
  plex.client.getLibrarySections = vi.fn(async () => ({ MediaContainer: { Directory: SECTIONS } }));
  // The real client maps the hub's rows: a fact it drops is a fact search never has.
  plex.client.request = vi.fn(async (path) => {
    if (path.startsWith('/hubs/search')) return { MediaContainer: { Hub: isPlaylist ? [] : [{ type: raw.type, Metadata: [raw] }] } };
    return path.startsWith('/library/recentlyAdded') ? answer([raw]) : answer([]);
  });
  // The library list is kept after its first read.
  await plex.search({ text: 'sample', tier: 1 });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  return plex;
}

const searched = async (plex, tier) => (await plex.search({ text: 'sample', tier })).items.filter((item) => item.id === 'plex:1');
const shapesOf = (rows) => rows.map((row) => withArt(row).art.shape);

describe('one item has one shape', () => {
  it.each(Object.entries(KINDS))('%s', async (_name, [raw, shape, picked]) => {
    const plex = await plexWith(raw);
    const quick = await searched(plex, 1);
    const full = await searched(plex, 2);
    expect(quick.length).toBeGreaterThan(0);
    expect(full.length).toBeGreaterThan(0);
    const listed = await plex.getList(raw.type === 'playlist' ? 'playlists' : `library/sections/${raw.librarySectionID}/all`);
    const own = await plex.getItem('plex:1');
    expect(listed).toHaveLength(1);
    expect({
      quick: shapesOf(quick), full: shapesOf(full), list: describeMedia(listed[0]).art.shape, info: describeMedia(own).art.shape,
    }).toEqual({ quick: quick.map(() => shape), full: full.map(() => shape), list: shape, info: shape });
    if (!picked) return;
    expect(shapesOf(await plex.getRecentlyAdded({ since: '2000-01-01T00:00:00Z' }))).toEqual([shape]);
    if (raw.type !== 'movie' && raw.type !== 'show') return;
    const { items } = await plex.getUnwatched({ libraryIds: [raw.librarySectionID] });
    expect(shapesOf(items)).toEqual([shape]);
  });

  it('an added episode is offered as its show, in the show\'s shape', async () => {
    const plex = await plexWith({ ...film, type: 'episode', grandparentRatingKey: '2', grandparentTitle: 'Show', grandparentThumb: thumb });
    const [row] = await plex.getRecentlyAdded({ since: '2000-01-01T00:00:00Z' });
    expect(row).toMatchObject({ id: 'plex:2', type: 'show', art: { url: row.thumbnail, shape: 'tall' } });
  });

  it('the adapter makes no row by hand: each goes through plexRows, which says the shape', () => {
    const source = readFileSync(new URL('./PlexAdapter.mjs', import.meta.url), 'utf8');
    expect(source).not.toMatch(/new (?:Listable|Playable)Item\(/);
    const made = [...source.matchAll(/^(.*)\{\n\s*id: `plex:.*\n(?:.*\n){0,8}?\s*thumbnail(?!: null)/gm)].map(([, before]) => before);
    expect(made.length).toBeGreaterThan(8);
    expect(made.filter((before) => !/this\._rows\.(?:listable|playable|plain)\(/.test(before))).toEqual([]);
  });
});
