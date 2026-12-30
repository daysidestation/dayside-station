import { describe, it, expect } from 'vitest';
import { queryAdapter } from '../../../../../../tests/_lib/savedQueries.mjs';

const saved = (defs) => ({
  listQueries: () => Object.keys(defs),
  getQuery: (n) => defs[n],
});

describe('QueryAdapter.search: saved queries are household lists', () => {
  const adapter = queryAdapter({ savedQueryService: saved({
    dailynews: { title: 'Daily News', items: [{ source: 'freshvideo' }] },
    'scripture-bom': { items: [{ source: 'readalong' }] },
  }) });

  it('marks each hit as a list so it ranks with the household lists', async () => {
    const { items } = await adapter.search({ text: 'daily' });
    expect(items.map(i => i.id)).toEqual(['query:dailynews']);
    expect(items[0].metadata.category).toBe('list');
    expect(items[0].metadata.match).toBeUndefined();
  });

  it('vouches for a query found by its name when the title does not carry the words', async () => {
    const { items } = await adapter.search({ text: 'bom' });
    expect(items.map(i => i.id)).toEqual(['query:scripture-bom']);
    expect(items[0].metadata.match.kind).toBe('listKeyword');
  });

  it('leaves out a query that holds only titles to look at: there is nothing in it to play', async () => {
    const mixed = queryAdapter({ savedQueryService: saved({
      'shelf-one': { title: 'Shelf one', items: [{ type: 'titles', ids: ['plex:1'] }, { type: 'list', id: 'plex:2' }, { type: 'newest', ids: [] }, { type: 'films', library: 6 }] },
      'shelf-two': { title: 'Shelf two', items: [{ type: 'list', id: 'plex:2' }, { type: 'plex', contentId: 'plex:3' }] },
      'shelf-three': { title: 'Shelf three', items: [] },
    }) });
    const { items, total } = await mixed.search({ text: 'shelf' });
    expect(items.map(i => i.id)).toEqual(['query:shelf-two', 'query:shelf-three']);
    expect(total).toBe(2);
  });
});
