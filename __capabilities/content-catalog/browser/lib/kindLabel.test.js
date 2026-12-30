import { describe, it, expect } from 'vitest';
import { kindLabel, kindNamed, kindNouns, kindWord } from './kindLabel.js';

// Owner report 2026-11-27: Plex audiobooks read "Track" everywhere
// ("Track • Boethius", "Track · 9 hr 5 min"). Label by library kind.
describe('kindLabel', () => {
  const inSection = (type, section) => ({ type, metadata: { type, librarySectionTitle: section } });
  it('a track in an audiobook library is an Audiobook; in music a Song', () => {
    expect(kindLabel(inSection('track', 'Audiobooks'))).toBe('Audiobook');
    expect(kindLabel(inSection('track', 'Music'))).toBe('Song');
    expect(kindLabel({ type: 'track' })).toBe('Song');
  });
  it('an audiobook album is a Book and its artist an Author', () => {
    expect(kindLabel(inSection('album', 'Audiobooks'))).toBe('Book');
    expect(kindLabel(inSection('artist', 'Audiobooks'))).toBe('Author');
    expect(kindLabel(inSection('album', 'Music'))).toBe('Album');
    expect(kindLabel(inSection('artist', 'Music'))).toBe('Artist');
  });
  it('films, episodes and shows by their kind', () => {
    expect(kindLabel({ type: 'movie' })).toBe('Film');
    expect(kindLabel({ type: 'episode' })).toBe('Episode');
    expect(kindLabel({ type: 'show' })).toBe('TV Show');
    expect(kindLabel({ metadata: { type: 'season' } })).toBe('Season');
  });
  it.each([
    ['playlist', 'Playlist'], ['issue', 'Issue'], ['ebook', 'Ebook'], ['photo', 'Photo'], ['chapter', 'Chapter'],
    ['something-new', null],
  ])('a kind it knows has its word, and one it does not has none: %s', (type, word) => {
    expect(kindLabel({ type })).toBe(word);
  });
  it('one word for a thing, whether the server sent its words or not', () => {
    const show = { kind: 'show', collection: 'show', collections: 'shows', unit: 'episode', units: 'episodes', parent: 'season' };
    const music = { kind: 'music', collection: 'album', collections: 'albums', unit: 'track', units: 'tracks' };
    expect(kindLabel({ type: 'show', terms: show })).toBe('TV Show');
    expect(kindLabel({ type: 'track', terms: music })).toBe('Song');
    // A programme that is no TV show keeps the word its kind has.
    expect(kindLabel({ type: 'show', terms: { ...show, kind: 'sessions' } })).toBe('Show');
    // A household's own word for it stays.
    expect(kindLabel({ type: 'track', terms: { ...music, unit: 'recording' } })).toBe('Recording');
  });
  it('nothing is null', () => {
    expect(kindLabel({})).toBeNull();
    expect(kindLabel(null)).toBeNull();
  });
});

describe('kindWord: what a row says it is', () => {
  it.each([
    [{ type: 'movie' }, 'Film'], [{ type: 'album' }, 'Album'], [{ type: 'track' }, 'Song'],
    [{ type: 'episode', parentIndex: 2, itemIndex: 4 }, 'S2 E4'],
    [{ metadata: { type: 'episode', parentIndex: 0, itemIndex: 1 } }, 'S0 E1'],
    [{ type: 'episode', terms: { kind: 'show', unit: 'episode', ordinal: 'S1 E3' } }, 'S1 E3'],
    [{ type: 'episode', itemIndex: 4 }, 'Episode'], [{ type: 'episode' }, 'Episode'],
    [{ type: 'episode', parentIndex: 1, itemIndex: 2, terms: { kind: 'course', unit: 'lesson' } }, 'Lesson'],
    [{ type: 'issue', mediaType: 'document', terms: { kind: 'unknown', unit: 'issue', collection: 'series' } }, 'Issue'],
    [{ type: 'series', mediaType: 'document', itemType: 'container', terms: { kind: 'unknown', unit: 'issue', collection: 'series' } }, 'Series'],
    [{ type: 'ebook', mediaType: 'document' }, 'Ebook'], [{ type: 'audiobook' }, 'Audiobook'], [{ type: 'book' }, 'Book'],
    [{ type: 'something-new' }, null], [null, null],
  ])('%o is %s', (item, word) => expect(kindWord(item)).toBe(word));
});

describe('the words that follow from a kind\'s one word', () => {
  it('counts it', () => {
    expect(kindNouns({ type: 'track' })).toEqual(['song', 'songs']);
    expect(kindNouns({ type: 'show' })).toEqual(['TV show', 'TV shows']);
    expect(kindNouns({ type: 'series', mediaType: 'document', itemType: 'container', terms: { kind: 'unknown', collection: 'series' } })).toEqual(['series', 'series']);
    expect(kindNouns({ type: 'something-new' })).toBeNull();
  });
  it('reads a library named for a kind, and leaves any other name', () => {
    expect(['Movies', 'TV Shows', 'Tracks', 'Audiobooks'].map(kindNamed)).toEqual(['Film', 'TV Show', 'Song', 'Audiobook']);
    expect(['News', 'Series', 'Home Movies'].map(kindNamed)).toEqual([null, null, null]);
  });
});
