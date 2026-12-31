import { kindLabel } from '../../../../../__capabilities/content-catalog/browser/lib/kindLabel.js';
import { headerFacts, watchedSubtitle, watchState } from '../browse/browseHeaderModel.js';
import { describe, expect, it } from 'vitest';
import { readingOf } from './reading.js';
import { itemMenuEntries, menuItemKind, splitItemMenu } from '../actions/itemMenuTable.js';
import { resultSubtitle } from '../search/resultPresentation.js';

const terms = { collection: 'series', collections: 'series', unit: 'issue', units: 'issues' };
const issueFound = { id: 'komga:b', title: 'December 1985', itemType: 'leaf', mediaType: 'document', metadata: { type: 'issue', contentFormat: 'readable_paged', parentTitle: 'Sample Geographic', mediaTerms: terms } };
const issueListed = { id: 'komga:b', title: 'December 1985', type: 'issue', itemType: 'leaf', mediaType: 'document', contentFormat: 'readable_paged', parentTitle: 'Sample Geographic', terms };
const issuePage = { id: 'komga:b', type: 'issue', format: 'readable_paged', metadata: {} };
const series = { id: 'komga:series:s', title: 'Sample Geographic', itemType: 'container', childCount: 3, mediaType: 'document', metadata: { type: 'series', mediaTerms: terms } };
const ebook = { id: 'abs:e', title: 'A Novel', format: 'epub', mediaType: 'document', metadata: { type: 'ebook', author: 'A. Writer', contentFormat: 'readable_flow' } };

describe('what is read', () => {
  it('is told apart wherever the row came from', () => {
    expect([issueFound, issueListed, issuePage].map(readingOf)).toEqual(['pages', 'pages', 'pages']);
    expect(readingOf(series)).toBe('series');
    expect(readingOf({ id: 'komga:lib:l', type: 'library', mediaType: 'document' })).toBe('series');
    expect(readingOf(ebook)).toBe('pages');
    expect(kindLabel({ ...ebook, terms: { kind: 'unknown', unit: 'track', collection: 'collection' } })).toBe('Ebook');
    expect(readingOf({ id: 'abs:e', type: 'ebook', mediaType: 'document' })).toBe('pages');
    expect(readingOf({ ...ebook, metadata: { ...ebook.metadata, fileFormat: 'mobi' } })).toBe('closed');
    expect(readingOf({ ...ebook, metadata: { ...ebook.metadata, fileFormat: 'pdf' } })).toBe('pages');
  });

  it('is nothing that plays', () => {
    for (const item of [null, { type: 'movie', mediaType: 'video' }, { type: 'book', mediaType: 'audio' }, { type: 'series' }, { format: 'readalong' }]) expect(readingOf(item)).toBeNull();
  });

  it('is never offered to play or to queue, on any surface', () => {
    const kinds = (surface, item) => splitItemMenu(itemMenuEntries({ surface, kind: menuItemKind({ reading: readingOf(item) }) })).filter((e) => !e.divider).map((e) => e.kind);
    for (const surface of ['row', 'tile', 'detail']) {
      expect(kinds(surface, issueFound)).toEqual(['playOn', 'details', 'favourite']);
      expect(kinds(surface, ebook)).toEqual(['playOn', 'details', 'favourite']);
      expect(kinds(surface, { ...ebook, metadata: { ...ebook.metadata, fileFormat: 'azw3' } })).toEqual(['details', 'favourite']);
      expect(kinds(surface, series)).toEqual(['details', 'favourite']);
    }
    expect(itemMenuEntries({ surface: 'row', kind: 'pages' })[0].label).toBe('Read on…');
  });

  it('says what it is and whose', () => {
    expect(resultSubtitle(issueFound)).toBe('Issue · Sample Geographic');
    expect(resultSubtitle(issueListed)).toBe('Issue · Sample Geographic');
    expect(resultSubtitle(series)).toBe('Series · 3 issues');
    expect(resultSubtitle(ebook)).toBe('Ebook · A. Writer');
  });
});

describe('a magazine in Browse', () => {
  const terms = { kind: 'unknown', collection: 'series', collections: 'series', unit: 'issue', units: 'issues' };
  const issue = { id: 'komga:b', title: 'August', type: 'issue', itemType: 'leaf', mediaType: 'document', duration: 128, watchSeconds: 104, watchProgress: 81, terms };

  it('says what it is, though the server knows no media kind for it', () => {
    expect(headerFacts({ id: 'komga:series:s', type: 'series', mediaType: 'document', terms }, { itemCount: 12 })).toEqual(['Series', '12 issues']);
    expect(headerFacts({ id: 'komga:lib:l', type: 'library', mediaType: 'document', terms }, { itemCount: 4 })).toEqual(['Library', '4 series']);
    expect(headerFacts({ id: 'plex:1', type: 'series', terms }, { itemCount: 12 })[0]).toBe('TV Show');
  });

  it('gives its place in pages, never in minutes', () => {
    expect(resultSubtitle(issue)).toBe('Issue');
    expect(watchedSubtitle('Issue', watchState(issue))).toBe('Issue · Page 104 of 128');
    expect(watchedSubtitle('Issue', watchState({ ...issue, watchProgress: 100 }))).toBe('Read · Issue');
    expect(watchState({ ...issue, watchSeconds: undefined, watchProgress: undefined })).toBeNull();
  });
});

it('a cover that says only its type is read when the type is', () => {
  expect(['issue', 'comic', 'magazine', 'document', 'ebook'].map((type) => readingOf({ id: 'x:1', type }))).toEqual(Array(5).fill('pages'));
  expect(['movie', 'audiobook', 'book', 'series', 'album', null].map((type) => readingOf({ id: 'x:1', type }))).toEqual(Array(6).fill(null));
  expect(readingOf({ id: 'komga:series:s', type: 'series' })).toBe('series');
  expect(readingOf({ id: 'komga:b' })).toBe('pages');
});
