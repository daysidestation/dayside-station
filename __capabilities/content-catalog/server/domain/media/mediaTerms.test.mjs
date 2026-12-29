import { describe, it, expect } from 'vitest';
import { termsFor, renderOrdinal, termsRow, validateTermsOverride } from './mediaTerms.mjs';

const ordinal = (kind, position, opts = {}) => termsFor(kind, { position, ...opts }).ordinal;

describe('each kind renders its ordinal', () => {
  it.each([
    ['show', { index: 3, parentIndex: 1, count: 10 }, 'S1 E3'],
    ['course', { index: 2, count: 31 }, 'Lesson 2 of 31'],
    ['film', { year: 1999, duration: 8160 }, '1999 · 2h 16m'],
    ['clip', { date: '2024-07-04T10:00:00Z' }, 'Jul 4, 2024'],
    ['collection', { index: 3, count: 20 }, '3 of 20'],
    ['sessions', { index: 4, count: 12 }, 'Session 4 of 12'],
    ['music', { index: 3, count: 12 }, 'Track 3 of 12'],
    ['music', { index: 3, count: 24, parentIndex: 2 }, 'Disc 2 · Track 3'],
    ['book', { index: 4, count: 20 }, 'Chapter 4 of 20'],
    ['book', { index: 4, parentIndex: 2 }, 'Part 2 · Chapter 4'],
    ['talks', { index: 3, count: 8 }, 'Talk 3 of 8'],
    ['poems', { index: 70, count: 74 }, 'Poem 70 of 74'],
    ['scripture', { index: 4, count: 28 }, 'Chapter 4'],
    ['hymns', { index: 12, count: 341 }, 'Hymn 12'],
    ['songs', { index: 3, count: 40 }, 'Song 3 of 40'],
    ['unknown', { index: 3, count: 12 }, 'Track 3 of 12'],
  ])('%s %j → %s', (kind, position, expected) => {
    expect(ordinal(kind, position)).toBe(expected);
  });

  it('disc 1 of a one-disc album is not named', () => {
    expect(ordinal('music', { index: 3, count: 12, parentIndex: 1 })).toBe('Track 3 of 12');
    expect(ordinal('music', { index: 3, parentIndex: 1, groupCount: 2 })).toBe('Disc 1 · Track 3');
  });
  it('no count (or a count below the index) leaves "of" out', () => {
    expect(ordinal('course', { index: 2 })).toBe('Lesson 2');
    expect(ordinal('course', { index: 9, count: 3 })).toBe('Lesson 9');
  });
  it('no index: no ordinal', () => {
    expect(ordinal('music', { count: 12 })).toBe(null);
    expect(ordinal('film', {})).toBe(null);
  });
  it('a game has no number: it is one of a console\'s games, in no order', () => {
    expect(termsFor('game', { position: { index: 3, count: 40 } }))
      .toMatchObject({ kind: 'game', unit: 'game', units: 'games', collection: 'console', collections: 'consoles', ordinal: null, next: null, inOrder: false });
  });
  it('an episode with no season number reads E3', () => {
    expect(renderOrdinal(termsRow('show'), { index: 3 })).toBe('E3');
  });
});

describe('the terms object', () => {
  it('carries every word, the ordinal, next, inOrder and roles', () => {
    expect(termsFor('poems', { position: { index: 70, count: 74 } })).toEqual({
      kind: 'poems', collection: 'poem collection', collections: 'poem collections', unit: 'poem', units: 'poems',
      parent: 'poem collection', grandparent: 'anthology', ordinal: 'Poem 70 of 74', next: 'Next poem',
      inOrder: true, roles: { maker: 'Poet', owner: 'Editor' },
    });
  });
  it('an off-list kind takes the default row', () => {
    expect(termsFor('poemz').kind).toBe('unknown');
  });
});

describe('the default row', () => {
  it('ships as unit track, collection collection, "Track 3 of 12"', () => {
    const terms = termsFor('unknown', { position: { index: 3, count: 12 } });
    expect(terms).toMatchObject({ kind: 'unknown', unit: 'track', units: 'tracks', collection: 'collection', ordinal: 'Track 3 of 12', inOrder: false });
  });
  it('play_on_demand.default_terms overrides its words', () => {
    const terms = termsFor('unknown', { defaultTerms: { unit: 'item', units: 'items' }, position: { index: 3, count: 12 } });
    expect(terms).toMatchObject({ unit: 'item', units: 'items', ordinal: 'Item 3 of 12' });
  });
  it('default_terms never touches another kind', () => {
    expect(termsFor('music', { defaultTerms: { unit: 'item' } }).unit).toBe('track');
  });
});

describe('manifest override', () => {
  it('replaces single words and keeps the rest of the row', () => {
    const terms = termsFor('songs', { override: { unit: 'Primary song', collection: 'songbook' }, position: { index: 3, count: 40 } });
    expect(terms).toMatchObject({ kind: 'songs', unit: 'Primary song', units: 'songs', collection: 'songbook', ordinal: 'Primary song 3 of 40' });
  });
  it('overrides a role and keeps the others', () => {
    expect(termsFor('hymns', { override: { roles: { owner: 'Lyricist' } } }).roles).toEqual({ maker: 'Composer', owner: 'Lyricist' });
  });
  it('unknown keys are reported and ignored', () => {
    expect(validateTermsOverride({ unit: 'poem', colour: 'blue', roles: { maker: 3 } }))
      .toEqual({ terms: { unit: 'poem', roles: {} }, invalid: ['colour', 'roles.maker'] });
    expect(validateTermsOverride('poem').invalid).toEqual(['terms']);
    expect(termsFor('poems', { override: { colour: 'blue' } }).unit).toBe('poem');
  });
});

describe('the words of a container, by its level', () => {
  it.each([
    ['show', 'season', 'season', 'episodes'],
    ['course', 'season', 'course', 'lessons'],
    ['course', 'show', 'collection', 'lessons'],
    ['sessions', 'season', 'season', 'sessions'],
    ['sessions', 'show', 'show', 'sessions'],
    ['music', 'playlist', 'playlist', 'tracks'],
    ['music', 'artist', 'artist', 'albums'],
    ['book', 'artist', 'author', 'books'],
    ['film', 'collection', 'collection', 'films'],
    ['show', 'collection', 'collection', 'episodes'],
    ['music', 'album', 'album', 'tracks'],
  ])('%s %s is a %s of %s', (kind, level, collection, units) => {
    expect(termsFor(kind, { level })).toMatchObject({ collection, units });
  });
  it('a session names its season and show; its own collection stays a collection', () => {
    expect(termsFor('sessions', { position: { index: 4, count: 12 } }))
      .toMatchObject({ collection: 'collection', parent: 'season', grandparent: 'show', ordinal: 'Session 4 of 12' });
    expect(termsFor('sessions', { level: 'show' })).toMatchObject({ collections: 'shows', parent: 'season' });
  });
  it('a word that is its own plural stays so', () => {
    expect(termsFor('talks', { level: 'season' })).toMatchObject({ collection: 'series', collections: 'series' });
  });
  it('a source\'s own word wins over the level\'s', () => {
    expect(termsFor('music', { level: 'playlist', override: { collection: 'mix' } }).collection).toBe('mix');
  });
  it('a poem container is a poem collection', () => {
    expect(termsFor('poems')).toMatchObject({ collection: 'poem collection', collections: 'poem collections' });
  });
});
