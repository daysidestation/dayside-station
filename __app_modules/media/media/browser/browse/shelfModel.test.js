import { describe, expect, it } from 'vitest';
import {
  countLabel, featuredUrl, groupLibraries, isEmptyShelf, isLibraryIndex, isShelfRow, orderSources, sampleLine, sourceOf, summaryOf, summaryUrl,
} from './shelfModel.js';

const library = (id, title, type) => ({ id: `plex:library/sections/${id}/all`, title, type, itemType: 'container', sourceType: 'librarySection' });

describe('Browse index model', () => {
  it('knows a source root and a library from other rows', () => {
    expect(sourceOf({ id: 'plex-live:' })).toBe('plex-live');
    expect(sourceOf({ id: 'plex:123' })).toBeNull();
    expect(isShelfRow({ id: 'abs:' })).toBe(true);
    expect(isShelfRow(library(6, 'Movies', 'movie'))).toBe(true);
    expect(isShelfRow({ id: 'plex:123', itemType: 'container' })).toBe(false);
    expect(isLibraryIndex([library(6, 'Movies', 'movie'), library(8, 'TV Shows', 'show')])).toBe(true);
    expect(isLibraryIndex([library(6, 'Movies', 'movie'), { id: 'plex:9', itemType: 'container' }])).toBe(false);
    expect(isLibraryIndex([library(6, 'Movies', 'movie')])).toBe(false);
  });

  it('puts sources in the curated order and keeps unknown ones after them, as they came', () => {
    const rows = ['files:', 'newsource:', 'app:', 'plex-live:', 'plex:', 'another:'].map((id) => ({ id }));
    expect(orderSources(rows).map((row) => row.id)).toEqual(['plex:', 'plex-live:', 'app:', 'files:', 'newsource:', 'another:']);
  });

  it('groups libraries by kind in the server order, and leaves one group without a label', () => {
    const rows = [library(12, 'Documentaries', 'movie'), library(8, 'TV Shows', 'show'), library(6, 'Movies', 'movie'), library(5, 'Music', 'artist'), library(30, 'Odd', 'photo')];
    const groups = groupLibraries(rows);
    expect(groups.map((group) => [group.label, group.items.map((row) => row.title)])).toEqual([
      ['Films', ['Documentaries', 'Movies']], ['Series', ['TV Shows']], ['Audio', ['Music']], ['More', ['Odd']],
    ]);
    expect(groupLibraries([library(6, 'Movies', 'movie')])[0].label).toBeNull();
  });

  it('reads a shelf with one small request, and the featured source with its own first page', () => {
    expect(summaryUrl({ id: 'plex:library/sections/6/all' })).toBe('api/v1/list/plex/library/sections/6/all?take=3');
    expect(summaryUrl({ id: 'abs:' })).toBe('api/v1/list/abs?take=3');
    expect(featuredUrl({ id: 'plex:' })).toBe('api/v1/list/plex?take=50');
  });

  it('summarises a first page: total, first titles worth naming, whether they are folders', () => {
    const summary = summaryOf({ total: 33, items: [
      { title: 'YK1028825', itemType: 'leaf' }, { title: '. Elijah', itemType: 'leaf' }, { title: '[no artist]' }, { title: 'Various Artists' }, { title: '???' }, { title: 'poetry' },
    ] });
    expect(summary.total).toBe(33);
    expect(summary.samples).toEqual(['Elijah', 'Poetry']);
    expect(summary.folders).toBe(false);
    expect(sampleLine(summary)).toBe('Elijah, Poetry');
    expect(summaryOf({ items: [{ title: 'Hymns', itemType: 'container' }] })).toMatchObject({ total: 1, folders: true });
    expect(summaryOf(null)).toBeNull();
  });

  it('counts in the source\'s own word, a library as a bare number', () => {
    expect(countLabel({ id: 'plex-live:' }, { total: 704 })).toBe('704 channels');
    expect(countLabel({ id: 'app:' }, { total: 1 })).toBe('1 app');
    expect(countLabel({ id: 'singalong:' }, { total: 3, folders: true })).toBe('3 folders');
    expect(countLabel({ id: 'whatever:' }, { total: 12, folders: false })).toBe('12 items');
    expect(countLabel(library(6, 'Movies', 'movie'), { total: 3656 })).toBe('3,656');
    expect(countLabel({ id: 'abs:' }, null)).toBeNull();
  });

  it('a shelf with nothing, or one whose answer has no list, has nothing to show', () => {
    expect(isEmptyShelf(summaryOf({ items: [], total: 0 }))).toBe(true);
    expect(isEmptyShelf(summaryOf({ ok: false }))).toBe(true);
    expect(isEmptyShelf(summaryOf({ items: [{ title: 'A' }], total: 1 }))).toBe(false);
    expect(isEmptyShelf(null)).toBe(false);
  });
});
