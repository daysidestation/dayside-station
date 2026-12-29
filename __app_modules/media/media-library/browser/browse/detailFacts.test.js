import { describe, expect, it } from 'vitest';
import { briefFacts, contentsHeading, detailFacts } from './detailFacts.js';

const film = {
  id: 'plex:1', type: 'movie',
  metadata: {
    rating: 9.1, studio: 'Example Films', parentTitle: 'Example Collection', parentType: 'collection', addedAt: '2026-11-06T12:00:00.000Z',
    Media: [{ videoResolution: '1080', Part: [{ Stream: [
      { streamType: 1, language: 'English' },
      { streamType: 2, language: 'Français', audioChannelLayout: '5.1(side)' },
      { streamType: 2, language: 'English', audioChannelLayout: 'stereo', title: 'Commentary by the director' },
      { streamType: 3, language: 'English' }, { streamType: 3, language: 'English' },
    ] }] }],
  },
};

describe('detailFacts', () => {
  it('says what the file offers and who made it, in order', () => {
    expect(detailFacts(film).map((fact) => [fact.label, fact.value])).toEqual([
      ['Audio', 'Français 5.1, English commentary'],
      ['Subtitles', 'English'],
      ['Picture', '1080p'],
      ['Score', '9.1 out of 10'],
      ['Studio', 'Example Films'],
      ['Collection', 'Example Collection'],
      ['Added', 'Nov 6, 2026'],
    ]);
  });

  it('a show names its genres and rating; a library is not a collection', () => {
    const show = { type: 'show', metadata: { genres: ['Comedy', 'Drama'], contentRating: 'TV-MA', studio: 'Example TV', parentTitle: 'TV Shows', parentType: 'library' } };
    expect(detailFacts(show).map((fact) => [fact.label, fact.value])).toEqual([
      ['Genres', 'Comedy, Drama'], ['Rated', 'TV-MA'], ['Studio', 'Example TV'],
    ]);
  });

  it('has no row for a fact the info does not carry', () => {
    expect(detailFacts({ metadata: {} })).toEqual([]);
    expect(detailFacts(null)).toEqual([]);
    expect(detailFacts({ metadata: { rating: 10, Media: [{ videoResolution: '4k' }] } }).map((fact) => fact.value)).toEqual(['4K', '10 out of 10']);
  });

  it('names a collection\'s rows by what they are', () => {
    expect(contentsHeading({ type: 'show' }, [{ type: 'season' }])).toBe('Seasons');
    expect(contentsHeading({ type: 'show' }, [{ type: 'episode' }, { type: 'episode' }])).toBe('Episodes');
    expect(contentsHeading({ terms: { units: 'lessons' } }, [{ type: 'clip' }])).toBe('Lessons');
    expect(contentsHeading({}, [{ type: 'album' }, { type: 'track' }])).toBe('Inside');
  });
});

describe('briefFacts', () => {
  it('says up to three values that need no label', () => {
    expect(briefFacts(detailFacts(film))).toBe('1080p · 9.1 out of 10 · Example Films');
    expect(briefFacts([{ key: 'genre', label: 'Genres', value: 'Comedy, Drama' }, { key: 'rated', label: 'Rated', value: 'TV-MA' },
      { key: 'studio', label: 'Studio', value: 'Example TV' }, { key: 'picture', label: 'Picture', value: '4K' }])).toBe('Comedy, Drama · TV-MA · 4K');
  });

  it('falls back to the first fact with its label, and to nothing', () => {
    expect(briefFacts([{ key: 'added', label: 'Added', value: 'Nov 6, 2026' }])).toBe('Added Nov 6, 2026');
    expect(briefFacts([])).toBe('');
  });
});
