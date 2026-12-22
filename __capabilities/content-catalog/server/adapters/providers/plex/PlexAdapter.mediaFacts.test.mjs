import { describe, it, expect, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';
import { plexMediaFacts, plexTrackRelations, plexDefaultKind } from './plexMediaFacts.mjs';
import { describeMedia } from '../../../domain/media/describeMedia.mjs';

// Invented catalogue: no real compilation, label or household name.
const CHOPIN_ON_COMPILATION = {
  ratingKey: '9001', type: 'track', title: 'Nocturne in E-flat major',
  index: 3, parentIndex: 1,
  originalTitle: 'Frédéric Chopin',
  parentTitle: 'Quiet Evening Piano Collection', parentRatingKey: '9000',
  grandparentTitle: 'Various Artists', grandparentRatingKey: '8999',
  librarySectionID: 5, librarySectionTitle: 'Music',
  thumb: '/library/metadata/9000/thumb/1',
};

function adapter() {
  const httpClient = { get: vi.fn(), put: vi.fn(), post: vi.fn() };
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  return new PlexAdapter({ host: 'http://plex.test:32400', token: 't', logger }, { httpClient, logger });
}

describe('Plex track relations', () => {
  it('Chopin on a compilation: Chopin is the maker; the compilation owner is only in the tree', () => {
    const relations = plexTrackRelations(CHOPIN_ON_COMPILATION);
    expect(relations.credits).toEqual([{ role: 'maker', label: 'Artist', name: 'Frédéric Chopin' }]);
    expect(relations.tree).toEqual([
      { role: 'parent', kind: 'album', id: 'plex:9000', title: 'Quiet Evening Piano Collection' },
      { role: 'grandparent', kind: 'artist', id: 'plex:8999', title: 'Various Artists', compilation: true },
    ]);
  });
  it('a Various Artists track with no performer of its own has no person', () => {
    const relations = plexTrackRelations({ ...CHOPIN_ON_COMPILATION, originalTitle: null });
    expect(relations.credits).toEqual([]);
  });
  it('an album artist is the maker when the track names no performer, with its id', () => {
    const relations = plexTrackRelations({ ...CHOPIN_ON_COMPILATION, originalTitle: null, grandparentTitle: 'Ada Quill' });
    expect(relations.credits).toEqual([{ role: 'maker', label: 'Artist', name: 'Ada Quill', id: 'plex:8999' }]);
  });
  it('a band is one maker with its page, and a guest beside it is another', () => {
    const makers = (track) => adapter()._toPlayableItem({ ...CHOPIN_ON_COMPILATION, ...track })
      .metadata.relations.credits.map((c) => [c.name, c.id]);
    const band = { grandparentTitle: 'Simon & Garfunkel' };
    expect(makers({ ...band, originalTitle: null })).toEqual([['Simon & Garfunkel', 'plex:8999']]);
    expect(makers({ ...band, originalTitle: 'Simon & Garfunkel feat. Ada Quill' }))
      .toEqual([['Simon & Garfunkel', 'plex:8999'], ['Ada Quill', undefined]]);
    expect(makers({ grandparentTitle: 'Ada Quill', originalTitle: 'Ada Quill & Mara Fenwick' }))
      .toEqual([['Ada Quill', 'plex:8999'], ['Mara Fenwick', undefined]]);
    expect(makers({ grandparentTitle: 'Ada', originalTitle: 'Adam & Eve' })).toEqual([['Adam', undefined], ['Eve', undefined]]);
  });
  it('splits a performer line, and reads a composer tag', () => {
    const relations = plexTrackRelations({ ...CHOPIN_ON_COMPILATION, originalTitle: 'Ada Quill feat. Bo Lantern', Composer: [{ tag: 'Cy Ember' }] });
    expect(relations.credits.map((c) => [c.role, c.name])).toEqual([['maker', 'Ada Quill'], ['maker', 'Bo Lantern'], ['composer', 'Cy Ember']]);
  });
});

describe('Plex media facts', () => {
  it('fills a track\'s number, disc and album count, so a music ordinal renders', () => {
    const facts = plexMediaFacts(CHOPIN_ON_COMPILATION, { trackCount: 12 });
    expect(facts).toMatchObject({ defaultKind: 'music', artShape: 'square', itemIndex: 3, parentIndex: 1, itemCount: 12 });
    expect(describeMedia({ metadata: facts }).terms.ordinal).toBe('Track 3 of 12');
  });
  it('states its type defaults: show, film, music', () => {
    expect(['show', 'season', 'episode', 'movie', 'artist', 'album', 'track', 'clip', 'playlist'].map(plexDefaultKind))
      .toEqual(['show', 'show', 'show', 'film', 'music', 'music', 'music', null, null]);
  });
});

describe('PlexAdapter items carry the facts', () => {
  it('a track item: index, disc, count, relations, kind default', () => {
    const item = adapter()._toPlayableItem(CHOPIN_ON_COMPILATION, { trackCount: 12 });
    expect(item.metadata).toMatchObject({ itemIndex: 3, parentIndex: 1, itemCount: 12, defaultKind: 'music' });
    const out = describeMedia(item, { libraryKinds: {} });
    expect(out.terms).toMatchObject({ kind: 'music', ordinal: 'Track 3 of 12', unit: 'track' });
    expect(out.art.shape).toBe('square');
  });
  it('an episode: season and show in the tree; a kind:course label wins over the show default', () => {
    const episode = {
      ratingKey: '7002', type: 'episode', title: 'Lecture Two', index: 2, parentIndex: 1,
      parentTitle: 'Season 1', parentRatingKey: '7001', grandparentTitle: 'An Invented Lecture Series', grandparentRatingKey: '7000',
      librarySectionTitle: 'Lectures', thumb: '/t/7002',
    };
    const item = adapter()._toPlayableItem(episode, { showLabels: ['kind:course'], episodeCount: 31 });
    const out = describeMedia(item, { libraryKinds: {} });
    expect(out.terms).toMatchObject({ kind: 'course', ordinal: 'Lesson 2 of 31' });
    expect(out.relations.tree.map((n) => [n.role, n.kind, n.id])).toEqual([['parent', 'season', 'plex:7001'], ['grandparent', 'show', 'plex:7000']]);
    expect(out.art.shape).toBe('landscape');
  });
  it('an episode with no label is a show by Plex default: S1 E2', () => {
    const episode = { ratingKey: '7002', type: 'episode', title: 'E', index: 2, parentIndex: 1, librarySectionTitle: 'TV Shows' };
    expect(describeMedia(adapter()._toPlayableItem(episode, {})).terms.ordinal).toBe('S1 E2');
  });
  it('getItem reads the album count for a track', async () => {
    const plex = adapter();
    plex.client.getMetadata = vi.fn(async (key) => (key === '9001'
      ? { MediaContainer: { Metadata: [CHOPIN_ON_COMPILATION] } }
      : { MediaContainer: { Metadata: [{ ratingKey: '9000', type: 'album', leafCount: 14 }] } }));
    const item = await plex.getItem('plex:9001');
    expect(item.metadata.itemCount).toBe(14);
  });
  it('getList of a whole album gives each track its count and the disc count', async () => {
    const plex = adapter();
    const tracks = [1, 2, 3].map((n) => ({ ...CHOPIN_ON_COMPILATION, ratingKey: String(9000 + n), index: n, parentIndex: n === 3 ? 2 : 1 }));
    plex.client.getMetadata = vi.fn(async () => ({ MediaContainer: { Metadata: [{ ratingKey: '9000', type: 'album' }] } }));
    plex.client.getContainer = vi.fn(async () => ({ MediaContainer: { viewGroup: 'track', size: 3, totalSize: 3, Metadata: tracks } }));
    const items = await plex.getList('9000');
    expect(items.map((i) => [i.metadata.itemIndex, i.metadata.itemCount, i.metadata.discCount])).toEqual([[1, 3, 2], [2, 3, 2], [3, 3, 2]]);
    expect(describeMedia(items[2]).terms.ordinal).toBe('Disc 2 · Track 3');
  });
  it('a library section and an album container carry their default kind and labels', () => {
    const plex = adapter();
    expect(plex._toLibrarySectionItem({ key: '5', type: 'artist', title: 'Music' }).metadata.defaultKind).toBe('music');
    const album = plex._toListableItem({ ratingKey: '9000', type: 'album', title: 'A', parentTitle: 'Various Artists', Label: [{ tag: 'kind:songs' }] });
    expect(album.metadata).toMatchObject({ labels: ['kind:songs'], defaultKind: 'music' });
    expect(describeMedia(album).terms.kind).toBe('songs');
  });
});
