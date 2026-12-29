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
    expect(readingOf(ebook)).toBe('ebook');
    expect(readingOf({ id: 'abs:e', type: 'ebook', mediaType: 'document' })).toBe('ebook');
  });

  it('is nothing that plays', () => {
    for (const item of [null, { type: 'movie', mediaType: 'video' }, { type: 'book', mediaType: 'audio' }, { type: 'series' }, { format: 'readalong' }]) expect(readingOf(item)).toBeNull();
  });

  it('is never offered to play or to queue, on any surface', () => {
    const kinds = (surface, item) => splitItemMenu(itemMenuEntries({ surface, kind: menuItemKind({ reading: readingOf(item) }) })).filter((e) => !e.divider).map((e) => e.kind);
    for (const surface of ['row', 'tile', 'detail']) {
      expect(kinds(surface, issueFound)).toEqual(['playOn', 'details', 'favourite']);
      expect(kinds(surface, ebook)).toEqual(['details', 'favourite']);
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
