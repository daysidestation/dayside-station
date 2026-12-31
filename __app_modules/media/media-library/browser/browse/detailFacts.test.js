import { describe, expect, it } from 'vitest';
import { briefFacts, contentsHeading, detailFacts, nearestOthers } from './detailFacts.js';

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

  it('something to read says who wrote it, when it came out, its pages and its publisher', () => {
    const issue = { type: 'issue', mediaType: 'document', metadata: { releaseDate: '2026-10-01', pageCount: 52, publisher: 'Sample Press' } };
    expect(detailFacts(issue).map((fact) => [fact.label, fact.value])).toEqual([['Published', 'Oct 2026'], ['Pages', '52'], ['Publisher', 'Sample Press']]);
    expect(briefFacts(detailFacts(issue))).toBe('Oct 2026 · Sample Press');
    const ebook = { type: 'ebook', mediaType: 'document', metadata: { author: 'Ada Quill', releaseDate: '1965' } };
    expect(detailFacts(ebook).map((fact) => [fact.label, fact.value])).toEqual([['Author', 'Ada Quill'], ['Published', '1965']]);
  });

  it.each([
    ['2026-10-14', 'Oct 14, 2026'], ['2026-10-01', 'Oct 2026'], ['2026-01-01', '2026'], ['1965-06', 'Jun 1965'], ['1965-01', 'Jan 1965'], ['1965', '1965'],
  ])('a source that knows only the month or the year writes day 1 or January: %s is said as %s', (releaseDate, said) => {
    expect(detailFacts({ mediaType: 'document', metadata: { releaseDate } })).toEqual([{ key: 'published', label: 'Published', value: said }]);
  });
  it.each(['June 1965', '1965-13', '1965-02-31', ''])('a date that is none has no row: "%s"', (releaseDate) => {
    expect(detailFacts({ mediaType: 'document', metadata: { releaseDate } })).toEqual([]);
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

describe('nearestOthers', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ id: `komga:${i}` }));
  const ids = (id) => nearestOthers(rows, id, 4).map((row) => row.id.slice(6)).join('');
  it('the ones around it, in the order of the series, never itself', () => {
    expect([ids('komga:4'), ids('komga:8'), ids('komga:0')]).toEqual(['2356', '4567', '1234']);
  });
  it('with itself not among them, the first ones', () => { expect(ids('komga:x')).toBe('0123'); });
});
