import { describe, it, expect } from 'vitest';
import {
  MEDIA_KINDS, normalizeKind, libraryKindsMap, resolveKind, resolveKindWithSource,
  kindFromLabels, isInOrderKind, audioFamilyOf,
} from './mediaKinds.mjs';

describe('the fixed kinds list', () => {
  it('holds the fifteen kinds, hymns, songs and games among them', () => {
    expect(MEDIA_KINDS).toEqual(['show', 'course', 'film', 'clip', 'collection', 'sessions', 'music',
      'book', 'talks', 'poems', 'scripture', 'hymns', 'songs', 'game', 'unknown']);
  });
  it('reads values trimmed and case-folded; off-list values are null', () => {
    expect(normalizeKind(' Hymns ')).toBe('hymns');
    expect(normalizeKind('poemz')).toBe(null);
    expect(normalizeKind(7)).toBe(null);
  });
});

describe('backward-compatible library_kinds values', () => {
  it('old `books` reads as book; talks and music keep their meaning', () => {
    const kinds = libraryKindsMap({ Audiobooks: 'books', Speech: 'talks', Music: 'music' });
    expect(kinds.get('audiobooks')).toBe('book');
    expect(kinds.get('speech')).toBe('talks');
    expect(kinds.get('music')).toBe('music');
  });
  it('accepts the new values and drops unknown ones', () => {
    const kinds = libraryKindsMap({ Lectures: 'course', Fitness: 'sessions', 12: 'film', Odd: 'podcasts' });
    expect([...kinds.entries()]).toEqual([['12', 'film'], ['lectures', 'course'], ['fitness', 'sessions']]);
  });
  it('malformed config is an empty map', () => {
    expect(libraryKindsMap(null).size).toBe(0);
    expect(libraryKindsMap(['course']).size).toBe(0);
  });
});

describe('resolution order', () => {
  const kinds = libraryKindsMap({ Lectures: 'course', 7: 'sessions', 'Children’s Stories': 'book' });
  const item = (metadata) => ({ metadata });

  it('1. a kind: label wins over everything', () => {
    const it1 = item({ labels: ['kidsafe', 'kind:course'], mediaKind: 'book', librarySectionTitle: 'Lectures', defaultKind: 'show' });
    expect(resolveKindWithSource(it1, kinds)).toEqual({ kind: 'course', from: 'label' });
  });
  it('2. a declared kind wins over the library and the type default', () => {
    expect(resolveKindWithSource(item({ mediaKind: 'poems', librarySectionTitle: 'Lectures', defaultKind: 'music' }), kinds))
      .toEqual({ kind: 'poems', from: 'declared' });
    expect(resolveKind(item({ libraryKind: 'books' }), kinds)).toBe('book');
  });
  it('3. library_kinds by section id, then exact title', () => {
    expect(resolveKindWithSource(item({ librarySectionID: 7, librarySectionTitle: 'Lectures', defaultKind: 'show' }), kinds))
      .toEqual({ kind: 'sessions', from: 'library' });
    expect(resolveKind(item({ librarySectionTitle: 'Lectures', defaultKind: 'show' }), kinds)).toBe('course');
    expect(resolveKind(item({ librarySectionTitle: 'Children’s Stories' }), kinds)).toBe('book');
  });
  it('4. the source type default', () => {
    expect(resolveKindWithSource(item({ librarySectionTitle: 'TV Shows', defaultKind: 'show' }), kinds))
      .toEqual({ kind: 'show', from: 'default' });
  });
  it('5. otherwise unknown', () => {
    expect(resolveKindWithSource(item({}), kinds)).toEqual({ kind: 'unknown', from: 'none' });
    expect(resolveKind(null, kinds)).toBe('unknown');
  });
  it('never reads a library title as a pattern: an unlisted "Fitness Classics" is not sessions', () => {
    const fitness = libraryKindsMap({ Fitness: 'sessions' });
    expect(resolveKind(item({ librarySectionTitle: 'Fitness Classics' }), fitness)).toBe('unknown');
  });
  it('an invalid kind: label is skipped', () => {
    expect(kindFromLabels(['kind:poemz', 'kind:songs'])).toBe('songs');
    expect(kindFromLabels([{ tag: 'Kind:Film' }])).toBe('film');
  });
});

describe('in-order kinds and the audio family', () => {
  it('course, book, talks, poems and scripture play in order', () => {
    expect(['course', 'book', 'talks', 'poems', 'scripture'].every(isInOrderKind)).toBe(true);
    expect(['show', 'music', 'hymns', 'songs', 'unknown'].some(isInOrderKind)).toBe(false);
  });
  it('maps kinds to the older books/talks/music family', () => {
    expect(audioFamilyOf('book')).toBe('books');
    expect(audioFamilyOf('scripture')).toBe('books');
    expect(audioFamilyOf('course')).toBe('talks');
    expect(audioFamilyOf('poems')).toBe('talks');
    expect(audioFamilyOf('hymns')).toBe('music');
  });
});
