import { describe, it, expect } from 'vitest';
import {
  canonicalLibraryId, sourceAddress, recentAddress, panelAddresses, combinePanelEntries, shelfPanels, pickPanel, readLibraryConfig, withShelfKinds, librariesFromRoot,
  otherShelves, pickCovers, sortShelfItems, holdsOnlyLeaves, sourceAlbum, shelfPage, shelfItemKind, playOnDemandWithShelfKinds, mediaLibraryKinds,
  readPanels, readLevels, pluralWord,
} from './library.mjs';
import { libraryKindsMap } from '../media/mediaKinds.mjs';

const config = {
  groups: [
    { title: 'Watch', shelves: [
      { key: 'films', title: 'Films', word: 'Pictures', kind: 'film', art: 'library/shelves/films.png', from: ['plex:3'] },
      { key: 'serials', title: 'Serials', word: 'Episodes', kind: 'show', from: ['plex:library/sections/4/all', 'plex:9'] },
    ] },
    { title: 'Listen', shelves: [
      { key: 'tunes', title: 'Tunes', kind: 'music', from: ['plex:5'] },
      { key: 'songbook', title: 'Songbook', kind: 'songs', from: ['singalong:carols', 'singalong:rounds'] },
    ] },
  ],
  hidden: ['plex:7'],
};

describe('library ids', () => {
  it('spells a Plex section one way and gives a bare source its colon', () => {
    expect(canonicalLibraryId('plex:library/sections/6/all')).toBe('plex:6');
    expect(canonicalLibraryId(' plex:6 ')).toBe('plex:6');
    expect(canonicalLibraryId('immich')).toBe('immich:');
    expect(canonicalLibraryId('abs:lib:aa-11')).toBe('abs:lib:aa-11');
    expect(canonicalLibraryId('plex:item:704714')).toBe('plex:item:704714');
    expect(sourceAddress('plex:item:704714')).toEqual({ source: 'plex', localId: '704714' });
    expect(recentAddress('plex:item:704714')).toBeNull();
    expect(canonicalLibraryId('')).toBeNull();
  });
  it('lists a Plex section at its section path, never as a rating key', () => {
    expect(sourceAddress('plex:6')).toEqual({ source: 'plex', localId: 'library/sections/6/all' });
    expect(sourceAddress('abs:lib:aa-11')).toEqual({ source: 'abs', localId: 'lib:aa-11' });
    expect(sourceAddress('immich:')).toEqual({ source: 'immich', localId: '' });
    expect(recentAddress('plex:6').localId).toBe('library/sections/6/all?sort=addedAt:desc');
    expect(recentAddress('immich:')).toBeNull();
  });
});

describe('readLibraryConfig', () => {
  it('keeps groups and shelves in the order they are written', () => {
    const library = readLibraryConfig(config);
    expect(library.groups.map((g) => g.title)).toEqual(['Watch', 'Listen']);
    expect(library.groups[0].shelves.map((s) => s.key)).toEqual(['films', 'serials']);
    expect(library.groups[0].shelves[1].from).toEqual(['plex:4', 'plex:9']);
    expect(library.groups[1].shelves[0]).toMatchObject({ word: null, art: null, kind: 'music' });
  });
  it('drops a repeated key, a bad kind, art outside the folder and a hidden source, and says so', () => {
    const library = readLibraryConfig({
      groups: [{ title: 'G', shelves: [
        { key: 'a', title: 'A', kind: 'pictures', art: '../secret.png', from: ['plex:1', 'plex:7'] },
        { key: 'a', title: 'Again', from: [] },
        { key: 'bad key', title: 'B' },
      ] }],
      hidden: ['plex:7'],
    });
    expect(library.groups[0].shelves).toHaveLength(1);
    expect(library.groups[0].shelves[0]).toMatchObject({ kind: null, art: null, from: ['plex:1'] });
    expect(library.problems.join('\n')).toMatch(/pictures.*not a media kind/);
    expect(library.problems.join('\n')).toMatch(/used twice/);
    expect(library.problems.join('\n')).toMatch(/hidden/);
  });
  it('reads a missing config as an empty library', () => {
    expect(readLibraryConfig(null)).toEqual({ groups: [], hidden: [], problems: [] });
  });
  it('takes the household\'s lists as shelf sources, and names a leftover lists block', () => {
    const library = readLibraryConfig({
      groups: [{ title: 'Your lists', shelves: [
        { key: 'playlists', title: 'Playlists', word: 'Yours', from: ['plex:playlists'] },
        { key: 'programs', title: 'Programs', word: 'Daily', from: ['program:'] },
        { key: 'watchlists', title: 'Watchlists', from: ['watchlist'] },
        { key: 'custom-lists', title: 'Custom lists', from: ['menu:'] },
      ] }],
      lists: [{ id: 'program:', title: 'Programs' }],
    });
    expect(library.groups[0].shelves.map((s) => s.from)).toEqual([['plex:playlists'], ['program:'], ['watchlist:'], ['menu:']]);
    expect(library).not.toHaveProperty('lists');
    expect(library.problems).toEqual([expect.stringMatching(/lists is not read/)]);
    expect(sourceAddress('plex:playlists')).toEqual({ source: 'plex', localId: 'playlists' });
    expect(sourceAddress('program:')).toEqual({ source: 'program', localId: '' });
    expect(recentAddress('plex:playlists')).toBeNull();
  });
});

describe('shelf kinds over library_kinds', () => {
  it('a shelf kind wins for its sections; library_kinds answers for the rest', () => {
    const merged = withShelfKinds({ 4: 'film', 'Old Reels': 'clip', 11: 'course' }, config);
    expect(merged).toEqual({ 'Old Reels': 'clip', 11: 'course', 3: 'film', 4: 'show', 9: 'show', 5: 'music' });
  });
  it('leaves library_kinds as it was when no shelf has a kind', () => {
    const kinds = { 4: 'film' };
    expect(withShelfKinds(kinds, { groups: [] })).toBe(kinds);
  });
  it('play_on_demand comes back the same object for the same config', () => {
    const media = { play_on_demand: { library_kinds: { 11: 'course' }, default_terms: { x: 1 } }, library: config };
    const first = playOnDemandWithShelfKinds(media);
    expect(first).toBe(playOnDemandWithShelfKinds(media));
    expect(first.default_terms).toEqual({ x: 1 });
    expect(mediaLibraryKinds(media)).toMatchObject({ 11: 'course', 4: 'show' });
    const plain = { play_on_demand: { library_kinds: { 11: 'course' } } };
    expect(playOnDemandWithShelfKinds(plain)).toBe(plain.play_on_demand);
  });
  it('an item keeps its own label or declared kind; otherwise the shelf decides', () => {
    const kinds = libraryKindsMap({});
    expect(shelfItemKind({ metadata: { labels: ['kind:course'] } }, kinds, 'film')).toBe('course');
    expect(shelfItemKind({ metadata: { mediaKind: 'hymns' } }, kinds, 'songs')).toBe('hymns');
    expect(shelfItemKind({ metadata: { defaultKind: 'show' } }, kinds, 'film')).toBe('film');
    expect(shelfItemKind({ metadata: { defaultKind: 'show' } }, kinds, null)).toBe('show');
  });
});

describe('Other', () => {
  const roots = [
    ...librariesFromRoot('plex', [
      { id: 'plex:library/sections/3/all', title: 'Films', itemType: 'container', metadata: { sectionId: '3', defaultKind: 'film' } },
      { id: 'plex:library/sections/7/all', title: 'Workouts', itemType: 'container', metadata: { sectionId: '7' } },
      { id: 'plex:library/sections/12/all', title: 'Radio Plays', itemType: 'container', metadata: { sectionId: '12', librarySectionTitle: 'Radio Plays', defaultKind: 'music' } },
    ]),
    { id: 'harbor:', title: 'harbor', item: null },
  ];
  it('holds every library no shelf names and hidden does not list, with its own title', () => {
    const other = otherShelves(roots, readLibraryConfig(config), { 'Radio Plays': 'book' });
    expect(other).toEqual([
      { key: 'plex:12', title: 'Radio Plays', word: null, kind: 'book', art: null, from: ['plex:12'] },
      { key: 'harbor:', title: 'harbor', word: null, kind: null, art: null, from: ['harbor:'] },
    ]);
  });
});

describe('covers, sort and paging', () => {
  it('takes covers in turn from each source, four at most', () => {
    expect(pickCovers([['a1', 'a2', 'a3'], ['b1'], []])).toEqual(['a1', 'b1', 'a2', 'a3']);
    expect(pickCovers([['a', 'b', 'c', 'd', 'e']])).toHaveLength(4);
  });
  it('sorts by sort title, then title without a leading article', () => {
    const sorted = sortShelfItems([
      { id: 'x:1', title: 'The Zephyr' },
      { id: 'x:2', title: 'apple orchard' },
      { id: 'x:3', title: 'Mill Road', metadata: { titleSort: 'Ahead' } },
      { id: 'x:4', title: 'Volume 10' },
      { id: 'x:5', title: 'Volume 9' },
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['x:3', 'x:2', 'x:5', 'x:4', 'x:1']);
  });
  it('reads each sort title once and breaks equivalent titles by ordinary id order', () => {
    let reads = 0;
    const item = (id, title) => ({
      id,
      get title() {
        reads += 1;
        return title;
      },
    });
    const items = [item('x:2', 'The Café'), item('x:10', 'cafe'), item('x:3', 'An Atlas'), item('x:1', 'Éclair')];
    const sorted = sortShelfItems(items);
    expect(sorted.map((item) => item.id)).toEqual(['x:3', 'x:10', 'x:2', 'x:1']);
    expect(reads).toBe(items.length);
    expect(items.map((item) => item.id)).toEqual(['x:2', 'x:10', 'x:3', 'x:1']);
  });
  it('keeps equal entries in source order and missing entries last', () => {
    const first = { id: 'same', title: 'The Road' };
    const second = { id: 'same', title: 'Road' };
    expect(sortShelfItems([undefined, first, second])).toEqual([first, second, undefined]);
  });
  it('reads page from 1, or skip, and holds take to 200', () => {
    expect(shelfPage({})).toEqual({ skip: 0, take: 60, page: 1 });
    expect(shelfPage({ page: '3', take: '10' })).toEqual({ skip: 20, take: 10, page: 3 });
    expect(shelfPage({ skip: '20', take: '10' })).toEqual({ skip: 20, take: 10, page: 3 });
    expect(shelfPage({ take: '5000', page: 'x' })).toEqual({ skip: 0, take: 200, page: 1 });
  });
});

describe('songbook albums', () => {
  const song = (id, extra = {}) => ({ id, title: id, itemType: 'leaf', ...extra });
  it('holds only leaves when every answering source has songs and no container', () => {
    expect(holdsOnlyLeaves([[song('s:a/1')], [song('s:b/1')]])).toBe(true);
    expect(holdsOnlyLeaves([[song('s:a/1')], [{ id: 's:b/x', itemType: 'container' }]])).toBe(false);
    expect(holdsOnlyLeaves([[song('s:a/1')], [{ id: 's:b/x' }]])).toBe(false);
    expect(holdsOnlyLeaves([[], []])).toBe(false);
  });
  it('a source as an album: the title its songs give it, their cover, its count', () => {
    const tree = { tree: [{ role: 'parent', kind: 'collection', id: 'singalong:primary', title: 'Primary Songs' }] };
    expect(sourceAlbum('singalong:primary', [
      song('singalong:primary/2', { thumbnail: '/icon/primary', metadata: { relations: tree } }),
      song('singalong:primary/3'),
    ])).toEqual({
      id: 'singalong:primary', localId: 'primary', title: 'Primary Songs', itemType: 'container',
      thumbnail: '/icon/primary', childCount: 2, metadata: { itemCount: 2 },
    });
    expect(sourceAlbum('singalong:sacred', [song('singalong:sacred/1')])).toMatchObject({ title: 'Sacred', thumbnail: null, childCount: 1 });
  });
});

describe('shelf panels', () => {
  it('only a Plex section has panel lists', () => {
    expect(panelAddresses('plex:6')).toEqual({
      source: 'plex', collections: 'library/sections/6/collections', genres: 'library/sections/6/genre', decades: 'library/sections/6/decade',
    });
    expect(panelAddresses('plex:playlists')).toBeNull();
    expect(panelAddresses('abs:lib:x')).toBeNull();
  });
  it('panels in order with counts, empty ones left out, all always there', () => {
    const five = [{}, {}, {}, {}, {}];
    expect(shelfPanels({ title: 'Movies', allCount: 412, collections: five, genres: [{}, {}], decades: [] })).toEqual([
      { key: 'collections', title: 'Collections', count: 5 },
      { key: 'all', title: 'Movies', count: 412 },
      { key: 'genres', title: 'Genres', count: 2 },
    ]);
    // A shelf with a handful of collections (Talks has one) opens on all its items; the few come after.
    expect(shelfPanels({ title: 'Talks', allCount: 20, collections: [{}], genres: [{}], decades: [] }).map((p) => p.key))
      .toEqual(['all', 'collections', 'genres']);
    expect(shelfPanels({ title: 'Movies', allCount: null })).toEqual([{ key: 'all', title: 'Movies', count: null }]);
  });
  it('a shelf that names its panels offers only those', () => {
    expect(shelfPanels({ title: 'Scripture', allCount: 25, collections: [], genres: [{}, {}], decades: [{}], only: ['all'] }).map((p) => p.key))
      .toEqual(['all']);
    const read = readLibraryConfig({ groups: [{ title: 'G', shelves: [
      { key: 'scripture', title: 'Scripture', panels: ['all', 'moods'], from: ['plex:19'] },
      { key: 'movies', title: 'Movies', from: ['plex:1'] },
    ] }] });
    expect(read.groups[0].shelves[0].panels).toEqual(['all']);
    expect(read.groups[0].shelves[1].panels).toBeUndefined();
    expect(read.problems.some((p) => p.includes('"moods"'))).toBe(true);
  });
  it('picks the asked panel when there, else the first', () => {
    const panels = [{ key: 'collections' }, { key: 'all' }];
    expect(pickPanel(panels, 'all')).toBe('all');
    expect(pickPanel(panels, 'genres')).toBe('collections');
    expect(pickPanel(panels, undefined)).toBe('collections');
  });
  it('one source keeps its own order; several merge by title, a shared title told apart', () => {
    const one = [{ title: 'Zed' }, { title: 'Alpha' }];
    expect(combinePanelEntries([{ sourceTitle: 'A', items: one }])).toEqual(one);
    expect(combinePanelEntries([
      { sourceTitle: 'Films', items: [{ id: 'a', title: '1990s' }] },
      { sourceTitle: 'Serials', items: [{ id: 'b', title: '2000s' }, { id: 'c', title: '1990s' }] },
    ], 'desc').map((i) => [i.id, i.title])).toEqual([['b', '2000s'], ['a', '1990s (Films)'], ['c', '1990s (Serials)']]);
  });
});

describe('a shelf names its own levels and tabs (owner, 2026-12-16)', () => {
  it('panels as a map: renamed tabs, tabs set off left out, the rest keep their names', () => {
    const problems = [];
    expect(readPanels({ collections: 'Curations', genres: 'off', decades: false }, problems)).toEqual({
      panels: ['collections', 'all'], panelTitles: { collections: 'Curations' },
    });
    expect(readPanels({ moods: 'x', all: '' }, problems).panels).toBeNull();
    expect(problems).toEqual([
      'shelf: panels "moods" not one of collections, all, genres, decades',
      'shelf: panels.all must be a title or off',
    ]);
  });
  it('levels: a word each, plurals made, {one, many} for the odd ones', () => {
    expect(readLevels(['series', 'album', { one: 'story', many: 'tales' }, 'song'])).toEqual([
      { one: 'series', many: 'series' }, { one: 'album', many: 'albums' }, { one: 'story', many: 'tales' }, { one: 'song', many: 'songs' },
    ]);
    expect(pluralWord('story')).toBe('stories');
    expect(pluralWord('day')).toBe('days');
    expect(pluralWord('speech')).toBe('speeches');
    expect(pluralWord('series')).toBe('series');
    const problems = [];
    expect(readLevels('series', problems)).toBeNull();
    expect(readLevels([''], problems)).toBeNull();
    expect(problems).toHaveLength(2);
  });
  it('the all tab says what the first level holds: "32 Series", not "32 Children\'s Music"', () => {
    const levels = [{ one: 'series', many: 'series' }];
    const tabs = shelfPanels({
      title: "Children's Music", allCount: 32, collections: [{}, {}], genres: [{}], decades: [{}],
      only: ['collections', 'all'], titles: { collections: 'Curations' }, levels,
    });
    expect(tabs).toEqual([
      { key: 'all', title: 'Series', count: 32 },
      { key: 'collections', title: 'Curations', count: 2 },
    ]);
    // The shelf's own name for the tab wins over the level's word; with neither, the shelf's title.
    expect(shelfPanels({ title: 'Ambient', allCount: 20, titles: { all: 'Moods' }, levels })[0].title).toBe('Moods');
    expect(shelfPanels({ title: 'Ambient', allCount: 20 })[0].title).toBe('Ambient');
  });
  it('the config keeps a shelf\'s levels and tab names', () => {
    const read = readLibraryConfig({ groups: [{ title: 'Listen', shelves: [
      { key: 'kids', title: 'Kids', panels: { collections: 'Curations', decades: 'off' }, levels: ['series', 'album', 'song'], from: ['plex:10'] },
    ] }] });
    expect(read.problems).toEqual([]);
    expect(read.groups[0].shelves[0]).toMatchObject({
      panels: ['collections', 'all', 'genres'], panelTitles: { collections: 'Curations' },
      levels: [{ one: 'series', many: 'series' }, { one: 'album', many: 'albums' }, { one: 'song', many: 'songs' }],
    });
  });
});
