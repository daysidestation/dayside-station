import { describe, expect, it } from 'vitest';
import { letterIndexPathOf, letterOfRows, letterOfTitle, letterPageOf, letterPathOf, letterStarts, lettersOf } from "./letterIndex.js";

const LETTERS = ['#', 'A', 'B', 'C'];
const row = (id, title) => ({ id, title });

describe('a library\'s jump index', () => {
  it('a library\'s whole list has an index path; other pages have none', () => {
    expect(letterIndexPathOf('plex/library/sections/6/all')).toBe('plex/library/sections/6/firstCharacter');
    expect(letterIndexPathOf('plex/library/sections/6/firstCharacter/M')).toBeNull();
    expect(letterIndexPathOf('plex/347773')).toBeNull();
    expect(letterIndexPathOf('')).toBeNull();
  });
  it('a letter\'s page names its letter, its index and its library; "#" is written so the server never reads it as a fragment', () => {
    expect(letterPageOf('plex/library/sections/6/firstCharacter/M')).toEqual({ letter: 'M', indexPath: 'plex/library/sections/6/firstCharacter', allPath: 'plex/library/sections/6/all' });
    expect(letterPathOf('plex/library/sections/6/firstCharacter', '#')).toBe('plex/library/sections/6/firstCharacter/%2523');
    expect(letterPageOf('plex/library/sections/6/firstCharacter/%2523').letter).toBe('#');
    expect(letterPageOf(letterPathOf('plex/library/sections/6/firstCharacter', '강')).letter).toBe('강');
    expect(letterPageOf('plex/library/sections/6/all')).toBeNull();
  });
  it('lettersOf: the index list\'s names, once each, in its order', () => {
    expect(lettersOf([{ title: '#' }, { title: 'A' }, { title: 'A' }, { title: '' }, { title: 'B' }])).toEqual(['#', 'A', 'B']);
    expect(lettersOf(null)).toEqual([]);
  });
  it('letterOfTitle: a leading article is set aside; a digit or a mark is under "#"', () => {
    expect(letterOfTitle('The A-Team', LETTERS)).toBe('A');
    expect(letterOfTitle('about time', LETTERS)).toBe('A');
    expect(letterOfTitle('7th Heaven', LETTERS)).toBe('#');
    expect(letterOfTitle("The 'High Sign'", LETTERS)).toBe('#');
    // A letter the library does not list has no heading of its own.
    expect(letterOfTitle('Zelig', LETTERS)).toBeNull();
  });
  it('letterStarts: the first row of each letter, and a letter never goes back', () => {
    const rows = [row('1', "The 'High Sign'"), row('2', '7th Heaven'), row('3', 'The A-Team'), row('4', 'Abe'), row('5', '9 to 5'), row('6', 'Babe'), row('7', 'Alien')];
    expect([...letterStarts(rows, LETTERS)]).toEqual([['1', '#'], ['3', 'A'], ['6', 'B']]);
    expect(letterOfRows(rows, LETTERS).get('5')).toBe('A');
    expect(letterOfRows(rows, LETTERS).get('7')).toBe('B');
    expect(letterStarts(rows, ['A']).size).toBe(0);
  });
});
