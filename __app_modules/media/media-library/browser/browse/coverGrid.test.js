import { describe, expect, it } from 'vitest';
import { coverFrameOf, coverLine, expectedFrame } from './coverGrid.js';

const rows = (type, shape, n = 8, more = {}) => Array.from({ length: n }, (_, i) => ({ id: `${type}${i}`, type, thumbnail: `/${i}.jpg`, art: { shape }, ...more }));

describe('coverFrameOf', () => {
  it.each([['movie', 'tall'], ['show', 'tall'], ['issue', 'tall'], ['audiobook', 'square'], ['album', 'square'], ['collection', 'tall'], ['movie', 'landscape']])('%s: a grid, %s', (type, shape) => {
    expect(coverFrameOf(rows(type, shape))).toBe(shape);
  });
  it.each(['playlist', 'artist', 'track', 'program', 'genre', 'season', 'episode', 'folder'])('%s: a list', (type) => {
    expect(coverFrameOf(rows(type, 'square'))).toBeNull();
  });
  it('without covers there is nothing to know them by', () => {
    expect(coverFrameOf(rows('collection', undefined, 6, { thumbnail: null, art: null }))).toBeNull();
    expect(coverFrameOf([])).toBeNull();
  });
  it('one frame: the commonest shape, decided by the first page', () => {
    const first = [...rows('movie', 'tall', 45), ...rows('show', 'landscape', 5)];
    expect(coverFrameOf(first)).toBe('tall');
    expect(coverFrameOf([...first, ...rows('playlist', 'square', 400)])).toBe('tall');
  });
  it('a few of another kind do not make it a list; many do', () => {
    expect(coverFrameOf([...rows('movie', 'tall', 9), ...rows('playlist', 'square', 1)])).toBe('tall');
    expect(coverFrameOf([...rows('movie', 'tall', 5), ...rows('folder', 'square', 5)])).toBeNull();
  });
});

describe('coverLine', () => {
  it.each([
    [{ type: 'movie', year: 1962 }, 'Film · 1 hr 35 min', 'Film', '1962 · 1 hr 35 min'],
    [{ type: 'album', artist: 'The Kites', year: 1981 }, 'Album', 'Album', 'The Kites · 1981'],
    [{ type: 'ebook', metadata: { author: 'A. Writer' } }, 'Book · A. Writer · 200 pages', 'Book', 'A. Writer · 200 pages'],
    [{ type: 'show' }, 'TV Show · 3 seasons', 'TV Show', '3 seasons'],
    [{ type: 'collection' }, 'Collection', 'Collection', null],
  ])('%o', (row, subtitle, kind, line) => { expect(coverLine(row, subtitle, kind)).toBe(line); });
});

describe('expectedFrame', () => {
  it('goes by the shelf and its panel', () => {
    const films = { kind: 'film', from: ['plex:1'] };
    expect(expectedFrame(films)).toBe('tall');
    expect(expectedFrame(films, 'genres')).toBeNull();
    expect(expectedFrame({ kind: 'music', from: ['plex:2'] }, 'all')).toBeNull();
    expect(expectedFrame({ kind: 'music', from: ['plex:2'] }, 'collections')).toBe('tall');
    expect(expectedFrame({ kind: 'book', from: ['abs:1'] })).toBe('square');
    expect(expectedFrame({ kind: 'read', from: ['komga:a', 'komga:b'] })).toBe('tall');
    expect(expectedFrame(null)).toBeNull();
  });
});
