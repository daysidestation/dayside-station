import { describe, it, expect } from 'vitest';
import { describeMedia, positionOf } from './describeMedia.mjs';
import { splitMakerNames, makersWithOwner, credit, isCompilationOwner, launchSource } from './mediaRelations.mjs';
import { MEDIA_KINDS } from './mediaKinds.mjs';
import { SHAPES, shapeFromSize, artOf, withArt } from './mediaArt.mjs';

describe('position', () => {
  it('uses the item\'s own index and count', () => {
    expect(positionOf({ metadata: { itemIndex: 3, itemCount: 12, parentIndex: 1 } })).toMatchObject({ index: 3, count: 12, parentIndex: 1 });
  });
  it('uses the list context only when the item has no index of its own', () => {
    expect(positionOf({ metadata: {} }, { index: 70, count: 74 })).toMatchObject({ index: 70, count: 74 });
    // A track listed in a 40-item playlist keeps its album's place.
    expect(positionOf({ metadata: { itemIndex: 3 } }, { index: 17, count: 40 })).toMatchObject({ index: 3, count: null });
  });
  it('reads an episode\'s series block', () => {
    expect(positionOf({ metadata: { series: { season: { number: 2 }, episode: { number: 5, of: 10 } } } }))
      .toMatchObject({ index: 5, count: 10, parentIndex: 2 });
  });
});

describe('describeMedia', () => {
  it('resolves the kind with the config and renders terms, relations and art', () => {
    const item = {
      id: 'plex:1', thumbnail: '/t.jpg',
      metadata: { librarySectionTitle: 'Lectures', itemIndex: 2, itemCount: 31, relations: { tree: [{ role: 'parent', kind: 'season', id: '9', title: 'Season 1' }], credits: [] } },
    };
    const out = describeMedia(item, { libraryKinds: { Lectures: 'course' } });
    expect(out.terms).toMatchObject({ kind: 'course', ordinal: 'Lesson 2 of 31', inOrder: true });
    expect(out.relations.tree[0]).toMatchObject({ role: 'parent', title: 'Season 1' });
    expect(out.art).toEqual({ url: '/t.jpg', shape: 'landscape' });
  });
  it('a manifest kind and terms: a hymn reads "Hymn 12" in "this hymnbook"', () => {
    const out = describeMedia({ metadata: { mediaKind: 'hymns', number: 12 } });
    expect(out.terms).toMatchObject({ kind: 'hymns', ordinal: 'Hymn 12', collection: 'hymnbook' });
  });
  it('a source with no kind gets the default row', () => {
    const out = describeMedia({ metadata: {} }, { context: { index: 3, count: 12 } });
    expect(out.terms).toMatchObject({ kind: 'unknown', ordinal: 'Track 3 of 12', collection: 'collection' });
  });
  it('echoes the launch source', () => {
    const source = launchSource({ id: 'plex:440630', kind: 'playlist', title: 'Sunday Piano', ordinal: 3, count: 40 });
    expect(describeMedia({ metadata: {} }, { source }).relations.source)
      .toEqual({ kind: 'playlist', id: 'plex:440630', title: 'Sunday Piano', ordinal: 3, count: 40 });
  });
});

describe('relations rules', () => {
  it('splits a maker line into separate names', () => {
    expect(splitMakerNames('Ada Quill feat. Bo Lantern & Cy Ember; Dee Harrow')).toEqual(['Ada Quill', 'Bo Lantern', 'Cy Ember', 'Dee Harrow']);
  });
  it.each([
    ['Simon & Garfunkel', 'Simon & Garfunkel', ['*Simon & Garfunkel']],
    ['Simon & Garfunkel feat. Ada Quill', 'Simon & Garfunkel', ['*Simon & Garfunkel', 'Ada Quill']],
    ['Mara Fenwick & Simon & Garfunkel; Ada Quill', 'Simon & Garfunkel', ['Mara Fenwick', '*Simon & Garfunkel', 'Ada Quill']],
    ['Earth, Wind & Fire', 'Earth, Wind & Fire', ['*Earth, Wind & Fire']],
    ['Earth, Wind & Fire', 'Wind & Fire', ['Earth, Wind', 'Fire']],
    ['Ada Quill & Mara Fenwick', 'Ada Quill', ['*Ada Quill', 'Mara Fenwick']],
    ['Adam & Eve', 'Ada', ['Adam', 'Eve']],
    ['Ada Quill & Eve', 'Ada', ['Ada Quill', 'Eve']],
    ['simon  &  GARFUNKEL ft. Ada Quill', 'Simon & Garfunkel', ['*Simon & Garfunkel', 'Ada Quill']],
    ['Simon & Garfunkel & simon & garfunkel', 'Simon & Garfunkel', ['*Simon & Garfunkel']],
    ['Ada (Live) + Co. & Eve', 'Ada (Live) + Co.', ['*Ada (Live) + Co.', 'Eve']],
    ['Various Artists; Ada Quill', 'Various Artists', ['Ada Quill']],
    ['Various Artists', 'Various Artists', []],
    ['Ada Quill & Eve', null, ['Ada Quill', 'Eve']],
    [null, 'Ada Quill', []],
  ])('the makers of "%s", owner %s', (line, owner, expected) => {
    expect(makersWithOwner(line, owner).map((m) => (m.isOwner ? `*${m.name}` : m.name))).toEqual(expected);
  });
  it('Various Artists is never a person', () => {
    expect(isCompilationOwner('Various Artists')).toBe(true);
    expect(splitMakerNames('Various Artists')).toEqual([]);
    expect(credit('maker', 'Artist', 'Various Artists')).toBe(null);
  });
  it('a narrator is a credit of its own', () => {
    expect(credit('narrator', 'Narrator', 'Mara Fenwick')).toEqual({ role: 'narrator', label: 'Narrator', name: 'Mara Fenwick' });
  });
});

describe('art shapes', () => {
  it('reads shape from size', () => {
    expect(shapeFromSize(1920, 1080)).toBe('landscape');
    expect(shapeFromSize(600, 600)).toBe('square');
    expect(shapeFromSize(600, 900)).toBe('tall');
    expect(shapeFromSize(1080, 1920)).toBe('vertical');
  });
  it.each([
    ['tall', ['film', 'movie', 'show', 'series', 'season', 'book', 'ebook', 'audiobook', 'issue', 'magazine', 'comic']],
    ['landscape', ['episode', 'video', 'clip', 'short', 'recording', 'course', 'sessions', 'collection', 'image', 'photo', 'slideshow']],
    ['square', ['music', 'artist', 'album', 'track', 'song', 'playlist', 'program', 'query', 'game', 'console', 'talks', 'poems', 'scripture', 'hymns', 'songs', 'author', 'person', 'unknown']],
  ])('the table: %s', (shape, words) => {
    expect(Object.keys(SHAPES).filter((word) => SHAPES[word] === shape).sort()).toEqual([...words].sort());
    for (const type of words) expect(artOf({ thumbnail: '/a', metadata: { type } }).shape, type).toBe(shape);
  });
  it('every media kind has an entry, and what nothing names is square', () => {
    for (const kind of MEDIA_KINDS) expect(SHAPES, kind).toHaveProperty(kind);
    for (const item of [null, {}, { thumbnail: '/a', type: 'constructor' }, { metadata: { artShape: 'round' } }]) expect(artOf(item).shape).toBe('square');
    expect(artOf({ mediaType: 'hls_video' }).shape).toBe('landscape');
  });
  it('the type goes before the kind, but a set is shaped by what it holds', () => {
    expect(artOf({ metadata: { type: 'playlist' } }, 'show').shape).toBe('square');
    expect(artOf({ metadata: { type: 'collection' } }, 'film').shape).toBe('tall');
    expect(artOf({ metadata: { type: 'series', mediaKind: 'talks' } }).shape).toBe('square');
  });
  it('a row keeps the shape it has for its own picture, and else gets one', () => {
    expect(withArt({ thumbnail: '/a', type: 'movie', art: { url: '/a', shape: 'landscape' } }).art).toEqual({ url: '/a', shape: 'landscape' });
    expect(withArt({ thumbnail: '/a', type: 'movie', art: { url: '/b', shape: 'landscape' } }).art).toEqual({ url: '/a', shape: 'tall' });
    expect(withArt({ thumbnail: null, art: null }).art).toEqual({ url: null, shape: 'square' });
  });
  it('size, then the source\'s stated shape, then the kind default', () => {
    expect(artOf({ thumbnail: '/a', metadata: { width: 1080, height: 1920, artShape: 'square' } }, 'clip').shape).toBe('vertical');
    expect(artOf({ thumbnail: '/a', metadata: { artShape: 'tall' } }, 'music').shape).toBe('tall');
    expect(artOf({ thumbnail: '/a', metadata: {} }, 'music').shape).toBe('square');
    expect(artOf({ metadata: {} }, 'film')).toEqual({ url: null, shape: 'tall' });
  });
});

describe('a count from where it was started, and a container\'s own words', () => {
  const track = {
    itemType: 'leaf',
    metadata: { mediaKind: 'music', itemIndex: 3, relations: { tree: [{ role: 'parent', kind: 'album', id: 'plex:100', title: 'An Album' }], credits: [] } },
  };
  it('a track started from its own album counts in it', () => {
    expect(describeMedia(track, { source: { kind: 'album', id: 'plex:100', ordinal: 3, count: 12 } }).terms.ordinal).toBe('Track 3 of 12');
  });
  it('a playlist\'s count is never the album\'s', () => {
    expect(describeMedia(track, { source: { kind: 'playlist', id: 'plex:9', ordinal: 1, count: 40 } }).terms.ordinal).toBe('Track 3');
  });
  it('a container has no ordinal of its own', () => {
    const season = { itemType: 'container', metadata: { type: 'season', defaultKind: 'show', itemIndex: 2 } };
    expect(describeMedia(season).terms).toMatchObject({ collection: 'season', ordinal: null });
  });
  it('a playlist its source marks as a leaf is still a container', () => {
    const playlist = { itemType: 'leaf', type: 'playlist', metadata: { mediaKind: 'music' } };
    expect(describeMedia(playlist, { context: { index: 2, count: 9 } }).terms).toMatchObject({ collection: 'playlist', ordinal: null });
  });
});

describe('what a container\'s source says it stands for', () => {
  const section = (type, mediaKind) => ({ itemType: 'container', metadata: { type, sourceType: 'librarySection', mediaKind } });
  it.each([
    ['artist', 'music', 'album', 'tracks'],
    ['artist', 'book', 'book', 'chapters'],
    ['show', 'course', 'course', 'lessons'],
  ])('a library section of type %s keeps its kind\'s own words (%s)', (type, kind, collection, units) => {
    expect(describeMedia(section(type, kind)).terms).toMatchObject({ kind, collection, units, ordinal: null });
  });
  it.each([
    ['playlist', 'music', 'playlist'],
    ['season', 'show', 'season'],
    ['season', 'course', 'course'],
  ])('a %s shown as a show (%s) says %s', (sourceType, mediaKind, collection) => {
    expect(describeMedia({ itemType: 'container', metadata: { type: 'show', sourceType, mediaKind } }).terms)
      .toMatchObject({ collection, ordinal: null });
  });
  it('a Plex collection of films is a collection of films', () => {
    const collection = { itemType: 'container', metadata: { type: 'collection', mediaKind: 'film', year: 1999 } };
    expect(describeMedia(collection).terms).toMatchObject({ kind: 'film', collection: 'collection', collections: 'collections', unit: 'film', units: 'films', ordinal: null });
  });
  it('a collection its source marks as a leaf has no ordinal either', () => {
    const collection = { itemType: 'leaf', metadata: { type: 'collection', mediaKind: 'show' } };
    expect(describeMedia(collection, { context: { index: 2, count: 9 } }).terms).toMatchObject({ collection: 'collection', ordinal: null });
  });
  it('a browse level named collection (a top-level type) keeps its kind\'s word', () => {
    const level = (mediaKind) => describeMedia({ itemType: 'container', type: 'collection', metadata: { mediaKind } }).terms.collection;
    expect(level('poems')).toBe('poem collection');
    expect(level('hymns')).toBe('hymnbook');
  });
  it('any other sourceType leaves the type to name the level', () => {
    expect(describeMedia({ itemType: 'container', metadata: { type: 'season', sourceType: 'plexFilter', mediaKind: 'show' } }).terms.collection).toBe('season');
  });
});

describe('a person is named by the kind\'s own word', () => {
  const people = (mediaKind, extra = {}) => describeMedia({
    metadata: {
      mediaKind, ...extra,
      relations: { credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill', id: 'plex:1' }, { role: 'composer', label: 'Composer', name: 'Bo Reed' }] },
    },
  }).relations.credits;
  it.each([
    ['music', 'Artist'],
    ['book', 'Author'],
    ['talks', 'Speaker'],
    ['course', 'Presenter'],
    ['clip', 'Artist'], // a kind with no word for its maker keeps the source's
  ])('%s: %s', (kind, label) => {
    expect(people(kind)).toEqual([
      { role: 'maker', label, name: 'Ada Quill', id: 'plex:1' },
      { role: 'composer', label: 'Composer', name: 'Bo Reed' },
    ]);
  });
  it('a source\'s own role word wins', () => {
    expect(people('book', { mediaTerms: { roles: { maker: 'Storyteller' } } })[0].label).toBe('Storyteller');
  });
});

describe('the shape of a collection\'s picture', () => {
  it('is that of what it holds: films and shows tall, music square; unknown, landscape', () => {
    const shapeOf = (librarySectionType, more = {}) => describeMedia({ metadata: { type: 'collection', librarySectionType, ...more } }).art.shape;
    expect(['movie', 'show', 'artist', 'photo', undefined].map((type) => shapeOf(type))).toEqual(['tall', 'tall', 'square', 'landscape', 'landscape']);
    // The word for it does not change its picture.
    expect(shapeOf('movie', { mediaKind: 'clip' })).toBe('tall');
  });
});
