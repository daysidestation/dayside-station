import { describe, it, expect, vi } from 'vitest';
import { LibraryService, songbookOf, opensOf } from './LibraryService.mjs';

// A made-up household: two Plex sections on shelves, one hidden, one nobody named;
// a sing-along source with two sets; an Immich-like gallery; a story server that is down.
const section = (key, title, extra = {}) => ({
  id: `plex:library/sections/${key}/all`, title, itemType: 'container',
  metadata: { sectionId: String(key), librarySectionTitle: title, ...extra },
});
const leaf = (id, title, thumb = `/thumb/${id}`) => ({ id, title, thumbnail: thumb, itemType: 'container', metadata: {} });

function fakeCatalog({ down = new Set(), slow = new Set() } = {}) {
  const roots = {
    plex: [section(3, 'Picture Shows', { defaultKind: 'film' }), section(4, 'Serials'), section(7, 'Workouts'), section(12, 'Radio Plays', { defaultKind: 'music' })],
    singalong: [leaf('singalong:carols', 'Carols'), leaf('singalong:rounds', 'Rounds')],
    stories: [leaf('stories:lib:s1', 'Story Shelf')],
  };
  const lists = {
    'plex:library/sections/3/all?sort=addedAt:desc': { items: [leaf('plex:31', 'Newest'), leaf('plex:32', 'Newer')], total: 2 },
    'plex:library/sections/4/all?sort=addedAt:desc': { items: [leaf('plex:41', 'Serial One')], total: 1 },
    'plex:library/sections/12/all?sort=addedAt:desc': { items: [leaf('plex:121', 'Play')], total: 1 },
    'singalong:carols': [leaf('singalong:carols/1', 'Joyful Bells'), leaf('singalong:carols/2', 'Winter Lantern')],
    'singalong:rounds': [leaf('singalong:rounds/1', 'Row the Skiff')],
    'harbor:': [leaf('harbor:album-1', 'Lake Day'), leaf('harbor:album-2', 'Snow Fort')],
    'talk:ldsgc': [{ ...leaf('talk:ldsgc/c1', 'April Conference'), itemType: 'container', thumbnail: '/covers/conference.jpg' }],
  };
  const calls = [];
  return {
    calls,
    hasSource: (s) => ['plex', 'singalong', 'harbor', 'stories'].includes(s),
    // As the catalog: an exact source, or a prefix it knows as another source's (talk: is the local talks).
    resolveSource: (source, localId) => (['plex', 'singalong', 'harbor', 'stories'].includes(source) ? { source, localId }
      : source === 'talk' ? { source: 'local-content', localId: `talk:${localId}` } : null),
    sourcesByCategory: (c) => (c === 'gallery' ? ['harbor'] : []),
    async getListPage(_res, ref, page) {
      calls.push(['page', ref, page]);
      if ([...down].some((d) => ref.startsWith(d))) throw new Error('connection refused');
      if ([...slow].some((d) => ref.startsWith(d))) return new Promise(() => {});
      return lists[ref] ?? null;
    },
    async getList(res, ref) {
      calls.push(['list', ref]);
      if ([...down].some((d) => ref.startsWith(d))) throw new Error('connection refused');
      if ([...slow].some((d) => ref.startsWith(d))) return new Promise(() => {});
      if (!res.localId) return roots[res.source] ?? [];
      return lists[ref] ?? [];
    },
  };
}

const media = (library, libraryKinds = {}) => ({ play_on_demand: { library_kinds: libraryKinds }, library });
const libraryConfig = {
  groups: [
    { title: 'Watch', shelves: [
      { key: 'films', title: 'Films', word: 'Pictures', kind: 'film', art: 'library/shelves/films.png', from: ['plex:3'] },
      { key: 'serials', title: 'Serials', word: 'Episodes', kind: 'show', art: 'library/shelves/missing.png', from: ['plex:4'] },
    ] },
    { title: 'Sing', shelves: [
      { key: 'songbook', title: 'Songbook', word: 'Sing', kind: 'songs', from: ['singalong:carols', 'singalong:rounds'] },
      { key: 'tales', title: 'Tales', word: 'Stories', kind: 'book', from: ['stories:lib:s1'] },
    ] },
  ],
  hidden: ['plex:7'],
};

const deadline = { run: (work, { timeoutMs, message }) => Promise.race([work, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), timeoutMs))]) };
const logger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

function service({ catalog = fakeCatalog(), config = media(libraryConfig), listBrowse = { browse: vi.fn() }, now = { t: 0 }, log = logger() } = {}) {
  return {
    catalog, listBrowse, now, log,
    svc: new LibraryService({
      contentCatalog: catalog, listBrowse, readMediaConfig: () => config,
      artLocator: { exists: (p) => p === 'library/shelves/films.png' },
      deadline, clock: () => now.t, logger: log, timeouts: { sourceMs: 30, shelfMs: 30 },
    }),
  };
}

describe('songbookOf', () => {
  it('a shelf of one songbook opens it; several songbooks, a song or any other source does not', () => {
    expect(songbookOf({ from: ['singalong:hymn'] })).toBe('singalong:hymn');
    expect(songbookOf({ from: ['singalong:carols', 'singalong:rounds'] })).toBeNull();
    expect(songbookOf({ from: ['singalong:hymn/5'] })).toBeNull();
    expect(songbookOf({ from: ['plex:3'] })).toBeNull();
    expect(songbookOf({})).toBeNull();
  });
});

describe('opensOf', () => {
  it('opens the actual poem collection, never a poem or one source of a mixed shelf', () => {
    expect(opensOf({ from: ['readalong:poetry/verse'] })).toBe('text:poem/verse');
    expect(opensOf({ from: ['text:poem/verse'] })).toBe('text:poem/verse');
    expect(opensOf({ from: ['readalong:poetry/verse/01'] })).toBeNull();
    expect(opensOf({ from: ['readalong:poetry/verse', 'plex:3'] })).toBeNull();
  });

  it('a shelf of one text collection opens it, as one songbook does; a text unit or several sources do not', () => {
    expect(opensOf({ from: ['text:scripture'] })).toBe('text:scripture');
    expect(opensOf({ from: ['singalong:hymn'] })).toBe('singalong:hymn');
    expect(opensOf({ from: ['text:scripture/bom'] })).toBeNull();
    expect(opensOf({ from: ['text:scripture', 'plex:3'] })).toBeNull();
    expect(opensOf({})).toBeNull();
  });
});

describe('LibraryService.overview', () => {
  it('opens a sole poetry book directly, several as a directory, and preserves loose files', async () => {
    const shelf = { key: 'verse', title: 'Poetry', from: ['readalong:poetry'] };
    const config = media({ groups: [{ title: 'Read', shelves: [shelf] }] });
    const tile = async items => {
      const catalog = { hasSource: s => s === 'readalong', getList: async (_, ref) => ref === 'readalong:poetry' ? items : [] };
      return (await service({ config, catalog }).svc.overview()).groups[0].shelves[0];
    };
    const book = { id: 'readalong:poetry/verse', itemType: 'container' };
    expect(await tile([book])).toMatchObject({ opens: 'text:poem/verse' });
    expect(await tile([book, { ...book, id: 'readalong:poetry/other' }])).toMatchObject({ opens: 'text:poem' });
    expect(await tile([book, { id: 'readalong:poetry/solo', itemType: 'leaf' }])).not.toHaveProperty('opens');
    expect(await tile([])).not.toHaveProperty('opens');
  });

  it('keeps the groups and shelves in their configured order, Other last, and answers no lists', async () => {
    const { svc } = service();
    const answer = await svc.overview({ surface: 'phone' });
    expect(answer.groups.map((g) => g.title)).toEqual(['Watch', 'Sing', 'Other']);
    expect(answer.groups[0].shelves.map((s) => s.key)).toEqual(['films', 'serials']);
    expect(answer.groups[1].shelves.map((s) => s.key)).toEqual(['songbook', 'tales']);
    expect(answer).not.toHaveProperty('lists');
  });

  it('Other holds the unnamed libraries with their own titles, never a hidden one', async () => {
    const { svc } = service();
    const other = (await svc.overview()).groups.at(-1).shelves;
    expect(other.map((s) => s.key)).toEqual(['plex:12', 'harbor:']);
    expect(other[0]).toMatchObject({ title: 'Radio Plays', word: null, art: null, kind: 'music', covers: ['/thumb/plex:121'], count: 1 });
    expect(other.map((s) => s.key)).not.toContain('plex:7');
  });

  it('a library no shelf names cannot be read while its source is down: that is never "no such shelf"', async () => {
    const { svc } = service({ catalog: fakeCatalog({ down: new Set(['plex:']) }) });
    expect(await svc.shelf('plex:12')).toEqual({ mode: 'unreachable', source: 'plex' });
    expect(await svc.shelf('nothing-here')).toBeNull();
    const { svc: up } = service();
    expect(await up.shelf('plex:999')).toBeNull();
  });

  it('with settings that cannot be read no shelf is said to be missing', async () => {
    const svc = new LibraryService({
      contentCatalog: fakeCatalog(), listBrowse: { browse: vi.fn() }, readMediaConfig: () => { throw new Error('disk'); },
      artLocator: { exists: () => false }, deadline, clock: () => 0, logger: logger(), timeouts: { sourceMs: 30, shelfMs: 30 },
    });
    expect(await svc.shelf('films')).toEqual({ mode: 'unreachable', source: null });
  });

  it('art that exists is a static image url with no covers; art that does not falls back to covers', async () => {
    const { svc } = service();
    const [films, serials] = (await svc.overview()).groups[0].shelves;
    expect(films).toEqual({ key: 'films', title: 'Films', word: 'Pictures', kind: 'film', art: '/api/v1/static/img/library/shelves/films.png', covers: [], count: 2, from: ['plex:3'] });
    expect(serials).toMatchObject({ art: null, covers: ['/thumb/plex:41'], count: 1 });
  });

  it('a shelf with several sources draws its covers from each in turn', async () => {
    const { svc } = service();
    const songbook = (await svc.overview()).groups[1].shelves[0];
    expect(songbook.covers).toEqual(['/thumb/singalong:carols/1', '/thumb/singalong:rounds/1', '/thumb/singalong:carols/2']);
    expect(songbook.count).toBe(3);
  });

  it('a source that is down leaves its shelf on the page without covers, and is logged', async () => {
    const { svc, log } = service({ catalog: fakeCatalog({ down: new Set(['stories:']) }) });
    const tales = (await svc.overview()).groups[1].shelves[1];
    expect(tales).toEqual({ key: 'tales', title: 'Tales', word: 'Stories', kind: 'book', art: null, covers: [], from: ['stories:lib:s1'] });
    expect(log.warn).toHaveBeenCalledWith('library.source_failed', expect.objectContaining({ shelf: 'tales', id: 'stories:lib:s1' }));
  });

  it('a source that hangs is cut off at its deadline and the page still answers', async () => {
    const { svc, log } = service({ catalog: fakeCatalog({ slow: new Set(['plex:library/sections/4']) }) });
    const serials = (await svc.overview()).groups[0].shelves[1];
    expect(serials).toMatchObject({ key: 'serials', art: null, covers: [] });
    expect(log.warn).toHaveBeenCalledWith('library.source_failed', expect.objectContaining({ id: 'plex:4', error: expect.stringMatching(/timeout/) }));
  });

  it('keeps covers about ten minutes and a failure about thirty seconds', async () => {
    const catalog = fakeCatalog({ down: new Set(['stories:']) });
    const { svc, now } = service({ catalog });
    await svc.overview();
    const reads = () => catalog.calls.filter(([, ref]) => ref === 'plex:library/sections/3/all?sort=addedAt:desc').length;
    const storyReads = () => catalog.calls.filter(([, ref]) => ref === 'stories:lib:s1').length;
    now.t = 60_000;
    await svc.overview();
    expect(reads()).toBe(1);
    expect(storyReads()).toBe(2);
    now.t = 11 * 60_000;
    await svc.overview();
    expect(reads()).toBe(2);
  });

  it('a library config that is missing gives an empty page with every library under Other', async () => {
    const { svc } = service({ config: {} });
    const answer = await svc.overview();
    expect(answer.groups.map((g) => g.title)).toEqual(['Other']);
    expect(answer.groups[0].shelves.map((s) => s.key)).toEqual(['plex:3', 'plex:4', 'plex:7', 'plex:12', 'singalong:carols', 'singalong:rounds', 'harbor:']);
  });
});

describe('LibraryService.shelf', () => {
  const found = (items) => ({ kind: 'found', items, containerInfo: null, info: null, sourceResult: null });

  it('a one-source shelf is browsed as the list route browses it, with the page window', async () => {
    const panelPath = /\/(collections|genre|decade)$/;
    const listBrowse = { browse: vi.fn(async ({ localId }) => found(panelPath.test(localId) ? [] : [leaf('plex:31', 'Newest')])) };
    const { svc } = service({ listBrowse });
    const answer = await svc.shelf('films', { query: { page: '2', take: '10' } });
    expect(answer.mode).toBe('single');
    expect(listBrowse.browse).toHaveBeenCalledWith(expect.objectContaining({
      source: 'plex', localId: 'library/sections/3/all', page: { skip: 10, take: 10 },
    }));
  });

  it('a shelf with several sources is one list by title, paged', async () => {
    const lists = {
      carols: [leaf('singalong:carols/2', 'Winter Lantern'), leaf('singalong:carols/1', 'The Joyful Bells')],
      rounds: [leaf('singalong:rounds/1', 'Row the Skiff'), leaf('singalong:rounds/2', 'Apple Tree')],
    };
    const listBrowse = { browse: vi.fn(async ({ localId }) => found(lists[localId])) };
    const { svc } = service({ listBrowse });
    const first = await svc.shelf('songbook', { query: { take: '3' } });
    expect(first).toMatchObject({ mode: 'merged', total: 4, unavailable: [], page: { page: 1, take: 3, skip: 0 } });
    expect(first.items.map((i) => i.title)).toEqual(['Apple Tree', 'The Joyful Bells', 'Row the Skiff']);
    const second = await svc.shelf('songbook', { query: { take: '3', page: '2' } });
    expect(second.items.map((i) => i.id)).toEqual(['singalong:carols/2']);
    expect(listBrowse.browse).toHaveBeenCalledTimes(2);
  });

  it('a source that fails is named in unavailable and the rest still answer', async () => {
    const listBrowse = { browse: vi.fn(async ({ localId }) => {
      if (localId === 'rounds') throw new Error('gone');
      return found([leaf('singalong:carols/1', 'Joyful Bells')]);
    }) };
    const { svc, log } = service({ listBrowse });
    const answer = await svc.shelf('songbook');
    expect(answer.items.map((i) => i.id)).toEqual(['singalong:carols/1']);
    expect(answer.unavailable).toEqual(['singalong:rounds']);
    expect(log.warn).toHaveBeenCalledWith('library.shelf_source_failed', expect.objectContaining({ id: 'singalong:rounds' }));
  });

  const song = (book, n, title, bookTitle) => ({
    id: `singalong:${book}/${n}`, title, itemType: 'leaf', thumbnail: `/icon/${book}`,
    metadata: { number: n, itemIndex: n, relations: { tree: [{ role: 'parent', kind: 'collection', id: `singalong:${book}`, title: bookTitle }] } },
  });

  it('a shelf whose sources hold only songs shows each source as an album, in from order', async () => {
    const lists = {
      carols: [song('carols', 1, 'Joyful Bells', 'Carol Book'), song('carols', 4, 'Winter Lantern', 'Carol Book')],
      rounds: [{ ...song('rounds', 1, 'Row the Skiff', null), thumbnail: undefined, metadata: {} }],
    };
    const listBrowse = { browse: vi.fn(async ({ localId }) => found(lists[localId])) };
    const { svc } = service({ listBrowse });
    const answer = await svc.shelf('songbook');
    expect(answer).toMatchObject({ mode: 'merged', total: 2, unavailable: [] });
    expect(answer.items).toEqual([
      { id: 'singalong:carols', localId: 'carols', title: 'Carol Book', itemType: 'container', thumbnail: '/icon/carols', childCount: 2, metadata: { itemCount: 2 } },
      { id: 'singalong:rounds', localId: 'rounds', title: 'Rounds', itemType: 'container', thumbnail: null, childCount: 1, metadata: { itemCount: 1 } },
    ]);
  });

  it('a shelf of book libraries lists the books, not each library as an album named by its id', async () => {
    const shelves = { groups: [{ title: 'Read', shelves: [
      { key: 'books', title: 'Books', kind: 'book', from: ['stories:lib:s1', 'stories:lib:s2'] },
    ] }] };
    const book = (id, title) => ({ ...leaf(id, title), itemType: 'leaf' });
    const books = { 'lib:s1': [book('stories:b2', 'Walden')], 'lib:s2': [book('stories:b1', 'Middlemarch')] };
    const listBrowse = { browse: vi.fn(async ({ localId }) => found(books[localId])) };
    const { svc } = service({ listBrowse, config: media(shelves) });
    const answer = await svc.shelf('books');
    expect(answer.items.map((i) => i.title)).toEqual(['Middlemarch', 'Walden']);
  });

  it('a songbook that fails is named in unavailable; the other books are still albums', async () => {
    const listBrowse = { browse: vi.fn(async ({ localId }) => {
      if (localId === 'carols') throw new Error('gone');
      return found([song('rounds', 2, 'Apple Tree', 'Rounds Book')]);
    }) };
    const { svc } = service({ listBrowse });
    const answer = await svc.shelf('songbook');
    expect(answer.items.map((i) => [i.id, i.title, i.itemType])).toEqual([['singalong:rounds', 'Rounds Book', 'container']]);
    expect(answer.unavailable).toEqual(['singalong:carols']);
  });

  it('a shelf mixing songs and browsable items stays one merged list by title', async () => {
    const lists = {
      carols: [song('carols', 1, 'Joyful Bells', 'Carol Book')],
      rounds: [leaf('singalong:rounds/sub', 'Apple Rounds')],
    };
    const listBrowse = { browse: vi.fn(async ({ localId }) => found(lists[localId])) };
    const { svc } = service({ listBrowse });
    const answer = await svc.shelf('songbook');
    expect(answer.items.map((i) => i.id)).toEqual(['singalong:rounds/sub', 'singalong:carols/1']);
  });

  it('a shelf from a source the catalog knows by its prefix (talk:) still has its covers', async () => {
    const config = media({ groups: [{ title: 'Gospel', shelves: [
      { key: 'general-conference', title: 'General Conference', kind: 'talks', from: ['talk:ldsgc'] },
    ] }] });
    const { svc } = service({ config });
    const [gospel] = (await svc.overview()).groups;
    expect(gospel.shelves[0].covers).toEqual(['/covers/conference.jpg']);
  });

  it('a household list is a shelf: it browses as its list does, and its tile has no covers when the list has none', async () => {
    const config = media({ groups: [{ title: 'Your lists', shelves: [
      { key: 'playlists', title: 'Playlists', word: 'Yours', from: ['plex:playlists'] },
      { key: 'programs', title: 'Programs', word: 'Daily', from: ['program:'] },
    ] }] });
    const listBrowse = { browse: vi.fn(async () => found([leaf('program:cartoons', 'Cartoons')])) };
    const { svc } = service({ config, listBrowse });
    const answer = await svc.shelf('programs');
    expect(answer).toMatchObject({ mode: 'single', source: 'program', localId: '' });
    await svc.shelf('playlists');
    expect(listBrowse.browse).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'plex', localId: 'playlists' }));
    const [lists] = (await svc.overview()).groups;
    expect(lists.title).toBe('Your lists');
    expect(lists.shelves).toEqual([
      { key: 'playlists', title: 'Playlists', word: 'Yours', kind: null, art: null, covers: [], count: 0, from: ['plex:playlists'] },
      { key: 'programs', title: 'Programs', word: 'Daily', kind: null, art: null, covers: [], from: ['program:'] },
    ]);
  });

  describe('a Plex-section shelf answers panels', () => {
    const collection = (n) => ({ id: `plex:90${n}`, title: `Collection ${n}`, itemType: 'container', thumbnail: `/thumb/plex:90${n}`, metadata: { type: 'collection' } });
    const genre = (section, key, title) => ({ id: `plex:library/sections/${section}/all?genre=${key}`, title, itemType: 'container', metadata: { type: 'genre' } });
    const decade = (section, year) => ({ id: `plex:library/sections/${section}/all?decade=${year}&sort=year`, title: `${year}s`, itemType: 'container', metadata: {} });
    const film = (n) => ({ id: `plex:3${n}`, title: `Film ${n}`, itemType: 'leaf', metadata: {} });
    const films = [1, 2, 3, 4, 5].map(film);
    const sectionThree = {
      // Five: enough to lead the shelf (LEADING_COLLECTIONS_MIN).
      'library/sections/3/collections': [collection(2), collection(1), collection(3), collection(4), collection(5)],
      'library/sections/3/genre': [genre(3, 11, 'Action'), genre(3, 12, 'Drama')],
      'library/sections/3/decade': [decade(3, 1990), decade(3, 1980)],
    };
    const browseOf = (lists) => vi.fn(async ({ localId, page }) => {
      if (localId in lists) return { ...found(lists[localId]), containerInfo: { title: lists.titles?.[localId] ?? null } };
      if (localId === 'library/sections/3/all') return { ...found(films.slice(page.skip, page.skip + page.take)), paged: true, total: films.length };
      return found([]);
    });

    it('collections, all, genres, decades with counts; the first is answered by default', async () => {
      const listBrowse = { browse: browseOf(sectionThree) };
      const { svc } = service({ listBrowse });
      const answer = await svc.shelf('films', { query: { take: '2' } });
      expect(answer.panels).toEqual([
        { key: 'collections', title: 'Collections', count: 5 },
        { key: 'all', title: 'Films', count: 2 },
        { key: 'genres', title: 'Genres', count: 2 },
        { key: 'decades', title: 'Decades', count: 2 },
      ]);
      expect(answer).toMatchObject({ mode: 'merged', panel: 'collections', total: 5 });
      expect(answer.items.map((i) => i.id)).toEqual(['plex:902', 'plex:901']);
      // No interleaving: the collections never sit ahead of the section's items.
      expect(listBrowse.browse).not.toHaveBeenCalledWith(expect.objectContaining({ localId: 'library/sections/3/all' }));
    });

    it('each panel pages on its own; total is that panel\'s count; all answers as the section does', async () => {
      const listBrowse = { browse: browseOf(sectionThree) };
      const { svc } = service({ listBrowse });
      const page2 = await svc.shelf('films', { query: { panel: 'collections', take: '2', page: '2' } });
      expect(page2.items.map((i) => i.id)).toEqual(['plex:903', 'plex:904']);
      const genres = await svc.shelf('films', { query: { panel: 'genres' } });
      expect(genres).toMatchObject({ panel: 'genres', total: 2 });
      expect(genres.items.map((i) => [i.id, i.itemType])).toEqual([
        ['plex:library/sections/3/all?genre=11', 'container'], ['plex:library/sections/3/all?genre=12', 'container'],
      ]);
      const decades = await svc.shelf('films', { query: { panel: 'decades', skip: '1', take: '1' } });
      expect(decades.items.map((i) => i.title)).toEqual(['1980s']);
      const all = await svc.shelf('films', { query: { panel: 'all', take: '2', page: '2' } });
      expect(all).toMatchObject({ mode: 'single', panel: 'all' });
      expect(all.browseResult).toMatchObject({ total: 5 });
      expect(all.browseResult.items.map((i) => i.id)).toEqual(['plex:33', 'plex:34']);
      // Panel lists are read once and kept.
      expect(listBrowse.browse.mock.calls.filter(([a]) => a.localId === 'library/sections/3/genre')).toHaveLength(1);
    });

    it('empty panels are left out; an unknown panel answers the first', async () => {
      const listBrowse = { browse: browseOf({ 'library/sections/3/genre': [genre(3, 11, 'Action')] }) };
      const { svc } = service({ listBrowse });
      const answer = await svc.shelf('films', { query: { panel: 'nope', take: '2' } });
      expect(answer.panels.map((p) => p.key)).toEqual(['all', 'genres']);
      expect(answer).toMatchObject({ mode: 'single', panel: 'all' });
      expect(answer.browseResult.items.map((i) => i.id)).toEqual(['plex:31', 'plex:32']);
    });

    it('a panel list that fails is logged and left out; the shelf still answers', async () => {
      const listBrowse = { browse: vi.fn(async (args) => {
        if (args.localId.endsWith('/collections')) throw new Error('plex down');
        return browseOf(sectionThree)(args);
      }) };
      const { svc, log } = service({ listBrowse });
      const answer = await svc.shelf('films');
      expect(answer.panels.map((p) => p.key)).toEqual(['all', 'genres', 'decades']);
      expect(answer.panel).toBe('all');
      expect(log.warn).toHaveBeenCalledWith('library.panel_failed', expect.objectContaining({ shelf: 'films', panel: 'collections' }));
    });

    it('several sections combine per panel: collections in from order, a shared genre told apart by its section', async () => {
      const config = media({ groups: [{ title: 'Watch', shelves: [{ key: 'docs', title: 'Docs', from: ['plex:3', 'plex:4'] }] }] });
      const lists = {
        ...sectionThree,
        'library/sections/4/collections': [collection(7)],
        'library/sections/4/genre': [genre(4, 11, 'Action'), genre(4, 13, 'Biography')],
        'library/sections/4/decade': [decade(4, 2000)],
        titles: { 'library/sections/3/genre': 'Films', 'library/sections/4/genre': 'Serials' },
        'library/sections/4/all': [],
      };
      const { svc } = service({ config, listBrowse: { browse: browseOf(lists) } });
      const answer = await svc.shelf('docs', { query: { panel: 'collections' } });
      expect(answer.items.map((i) => i.id)).toEqual(['plex:902', 'plex:901', 'plex:903', 'plex:904', 'plex:905', 'plex:907']);
      const genres = await svc.shelf('docs', { query: { panel: 'genres' } });
      expect(genres.items.map((i) => [i.title, i.id])).toEqual([
        ['Action (Films)', 'plex:library/sections/3/all?genre=11'],
        ['Action (Serials)', 'plex:library/sections/4/all?genre=11'],
        ['Biography', 'plex:library/sections/4/all?genre=13'],
        ['Drama', 'plex:library/sections/3/all?genre=12'],
      ]);
      const decades = await svc.shelf('docs', { query: { panel: 'decades' } });
      expect(decades.items.map((i) => i.title)).toEqual(['2000s', '1990s', '1980s']);
    });

    it('a shelf with no Plex section has no panels', async () => {
      const listBrowse = { browse: vi.fn(async () => found([leaf('singalong:carols/1', 'Bells')])) };
      const { svc } = service({ listBrowse });
      const answer = await svc.shelf('songbook');
      expect(answer).not.toHaveProperty('panels');
      expect(answer).not.toHaveProperty('panel');
    });
  });

  it('an Other library answers by its content id; an unknown key is null', async () => {
    const listBrowse = { browse: vi.fn(async () => found([])) };
    const { svc } = service({ listBrowse });
    expect((await svc.shelf('plex:12')).shelf).toMatchObject({ title: 'Radio Plays', from: ['plex:12'] });
    expect(await svc.shelf('plex:7')).toBeNull();
    expect(await svc.shelf('nope')).toBeNull();
  });

  it('the shelf kind applies to items that do not declare their own', () => {
    const { svc } = service();
    const shelf = { kind: 'songs' };
    expect(svc.itemKind({ metadata: {} }, shelf)).toBe('songs');
    expect(svc.itemKind({ metadata: { mediaKind: 'hymns' } }, shelf)).toBe('hymns');
    // A Plex item in a shelf's section takes the shelf's kind through library_kinds too.
    expect(svc.itemKind({ metadata: { librarySectionID: '4' } }, null)).toBe('show');
  });
});

describe('a shelf of pages', () => {
  const config = media({ groups: [{ title: 'Read', shelves: [
    { key: 'magazines', title: 'Magazines', word: 'Issues', from: ['komga:lib:m'] },
    { key: 'books', title: 'Books', word: 'Pages', from: ['stories:lib:s1', 'komga:lib:b'] },
  ] }] });
  const shelves = async (opts) => (await service({ config }).svc.overview(opts)).groups.filter((g) => g.title === 'Read').flatMap((g) => g.shelves.map((s) => s.key));

  it('is on every surface but the phone, which cannot open one', async () => {
    expect(await shelves()).toEqual(['magazines', 'books']);
    expect(await shelves({ surface: 'phone' })).toEqual(['books']);
  });
  it('shows its size from its first page, never the whole library', async () => {
    const catalog = fakeCatalog();
    await service({ config: media({ groups: [{ title: 'Read', shelves: [{ key: 'tales', title: 'Tales', word: 'Stories', from: ['stories:lib:big'] }] }] }), catalog }).svc.overview();
    expect(catalog.calls).toContainEqual(['page', 'stories:lib:big', { skip: 0, take: expect.any(Number) }]);
  });
});
