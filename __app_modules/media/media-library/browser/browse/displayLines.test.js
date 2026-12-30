// What fills a display, in words.
import { describe, expect, it } from 'vitest';
import { lineWords } from './displayLines.js';

const list = (type, title = 'Rainy days') => ({ line: { type: 'list', id: 'x:1' }, lists: [{ title, type }], count: 7 });
const films = (rule, count = 24) => ({ line: { type: 'films', library: 1, ...rule }, lists: [], count });

describe('lineWords', () => {
  it.each([
    ['a menu of the TV', list('menu', 'Movie'), 'The TV’s Movie menu', '7 titles'],
    ['a collection', list('collection'), 'Rainy days', 'Collection · 7 titles'],
    ['a show', list('show'), 'Rainy days', 'TV Show · 7 titles'],
    ['a list of no known kind', list(null), 'Rainy days', 'List · 7 titles'],
    ['a list that is gone', { ...list(null, null), count: 0 }, 'A list no longer in the library', 'Nothing found'],
    ['a list nobody could read', { ...list('collection'), count: null }, 'Rainy days', 'Collection'],
    ['the newest of series', { line: { type: 'newest', ids: ['x:1', 'x:2'] }, lists: [{ title: 'One', type: 'show' }, { title: 'Two', type: 'show' }], count: 2 }, 'Newest of One, Two', '2 titles'],
    ['chosen titles', { line: { type: 'titles', ids: ['x:1'] }, lists: [], count: 1 }, 'Chosen titles', '1 title'],
    ['the newest films', films({ newest: 24, ratings: ['G', 'PG'] }), 'Films by rule: newest 24, G and PG', '24 titles'],
    ['films not seen for years', films({ notPlayedFor: 730 }, 3), 'Films by rule: not seen for 2 years', '3 titles'],
    ['films not seen for days', films({ notPlayedFor: 45, ratings: ['G', 'PG', 'PG-13'] }, 3), 'Films by rule: not seen for 45 days, G, PG and PG-13', '3 titles'],
    ['all films', films({}), 'Films by rule: all', '24 titles'],
    ['a line of another kind', { line: { type: null }, lists: [], count: 0 }, 'A line this page cannot show', 'Nothing found'],
  ])('%s', (_, line, name, facts) => {
    expect(lineWords(line)).toEqual({ name, facts });
  });
});
