import { describe, it, expect } from 'vitest';
import { headingBefore, orderByIntent, withSections } from './intentOrder.js';

const song = { id: 's', title: 'Christmas', group: 'Songs' };
const film = { id: 'f', title: 'Christmas Jars', group: 'Movies' };
const collection = { id: 'c', title: 'Christmas', group: 'Collections and genres', line: 'Movie collection · 147 films' };
const late = { id: 'b', title: 'A Christmas Carol', group: 'Books' };
const top = { items: [collection], groups: ['Movies', 'Songs'] };

describe('orderByIntent', () => {
  it('leads with the picked rows, then the rest by group, a late kind last', () => {
    expect(orderByIntent([song, late, film, collection], top).map(({ id }) => id)).toEqual(['c', 'f', 's', 'b']);
  });

  it('leaves the results alone when nothing was picked', () => {
    const results = [song, film];
    expect(orderByIntent(results, null)).toBe(results);
  });
});

describe('withSections', () => {
  it('names the heading over each row, once per run', () => {
    const rows = withSections(orderByIntent([song, film, collection], top), top);
    expect(rows.map((_, i) => headingBefore(rows, i))).toEqual(['Top results', 'Movies', 'Songs']);
  });

  it('counts a row picked before for these words as a top result', () => {
    const rows = withSections([song, collection, film], top, (id) => id === 's');
    expect(rows.map(({ section }) => section)).toEqual(['Top results', 'Top results', 'Movies']);
  });
});
