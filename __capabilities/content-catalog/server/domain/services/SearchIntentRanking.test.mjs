import { describe as suite, it, expect } from 'vitest';
import { RelevanceScoringService } from './RelevanceScoringService.mjs';
import { applyFits, describe, groupOrder, rankByIntent, topOf } from './SearchIntentRanking.mjs';

const item = (id, title, type, extra = {}) => {
  const { source = 'plex', childCount = 0, category, ...metadata } = extra;
  return { id, source, title, itemType: 'x', childCount, metadata: { type, ...(category ? { category } : {}), ...metadata } };
};
const scored = (text, items) => items.map((i) => ({ ...i, score: RelevanceScoringService.score(i, text) }));
const ids = (entries) => entries.map(({ item: i }) => i.id);

const christmas = scored('christmas', [
  item('menu:christmas', 'Christmas', 'menu', { source: 'list', category: 'list' }),
  item('menu:christmas-music', 'Christmas Music', 'menu', { source: 'list', category: 'list' }),
  item('program:christmas-music', 'Christmas Music', 'program', { source: 'list', category: 'list' }),
  item('plex:song', 'Christmas', 'track'),
  item('plex:film', 'Christmas Jars', 'movie'),
  item('plex:artist', 'Now! Christmas', 'artist'),
  item('plex:playlist', 'Christmas', 'playlist', { childCount: 21 }),
  item('plex:genre', 'Christmas', 'genre', { childCount: 90, librarySectionType: 'artist' }),
  item('plex:collection', 'Christmas', 'collection', { childCount: 147, librarySectionType: 'movie' }),
]);

suite('rankByIntent', () => {
  it('leads the name of a whole collection with the collection, then the genre, then our own lists', () => {
    const { broad, ranked } = rankByIntent(christmas, 'christmas');
    expect(broad).toBe(true);
    const top = ids(topOf(ranked));
    expect(top.slice(0, 3)).toEqual(['plex:collection', 'plex:genre', 'plex:playlist']);
    expect(top).toContain('plex:artist');
    expect(top).toContain('program:christmas-music');
    expect(top.some((id) => id.startsWith('menu:'))).toBe(false);
  });

  it('puts a list of ours first when the words are exactly its name', () => {
    expect(ids(rankByIntent(scored('christmas music', christmas), 'christmas music').ranked)[0]).toBe('program:christmas-music');
  });

  it('puts an exact title first for a specific search, a person before a show about them', () => {
    const results = scored('beethoven', [
      item('plex:show', 'Beethoven', 'show', { childCount: 24 }), item('plex:movie', 'Beethoven', 'movie'),
      item('plex:artist', 'Beethoven', 'artist'), item('plex:album', 'Beethoven Symphonies', 'album'),
    ]);
    expect(ids(rankByIntent(results, 'beethoven').ranked)).toEqual(['plex:artist', 'plex:show', 'plex:movie', 'plex:album']);
  });

  it('puts a genre found by another word where an exact name would go, over a tiny exact one', () => {
    const results = scored('christmas', [
      item('plex:collection', 'Christmas', 'collection', { childCount: 147 }),
      item('plex:tiny', 'Christmas', 'genre', { childCount: 2, librarySectionType: 'artist' }),
      item('plex:holiday', 'Holiday', 'genre', { childCount: 113, librarySectionType: 'artist', match: { kind: 'synonym' } }),
      item('plex:artist', 'Now! Christmas', 'artist'),
    ]);
    expect(ids(rankByIntent(results, 'christmas').ranked)).toEqual(['plex:collection', 'plex:holiday', 'plex:artist', 'plex:tiny']);
  });

  it('does not lead with a collection of one that only contains the words', () => {
    const results = scored('christmas', [
      item('plex:tiny', 'Christmas, Bible', 'collection', { childCount: 1 }), item('plex:artist', 'Now! Christmas', 'artist'),
    ]);
    expect(ids(rankByIntent(results, 'christmas').ranked)[0]).toBe('plex:artist');
  });

  it('keeps a pasted id first', () => {
    const results = [...christmas, { ...item('plex:9', 'Other', 'movie'), score: 10000 }];
    expect(ids(rankByIntent(results, 'christmas').ranked)[0]).toBe('plex:9');
  });
});

suite('topOf', () => {
  it('shows at most two of a kind', () => {
    const results = scored('piano', [1, 2, 3, 4].map((n) => item(`plex:${n}`, `Piano ${n}`, 'album')));
    expect(topOf(rankByIntent(results, 'piano').ranked)).toHaveLength(2);
  });

  it('shows folders only when there is nothing else', () => {
    const results = scored('space', [item('files:a', 'Space', 'directory', { source: 'files' })]);
    expect(ids(topOf(rankByIntent(results, 'space').ranked))).toEqual(['files:a']);
  });
});

suite('applyFits', () => {
  it('reorders inside a step and never across steps', () => {
    const { ranked } = rankByIntent(christmas, 'christmas');
    const order = ids(applyFits(ranked, new Map([['plex:song', 3], ['plex:genre', 2.5], ['plex:collection', 1]])));
    expect(order.slice(0, 2)).toEqual(['plex:genre', 'plex:collection']);
    expect(order.indexOf('plex:song')).toBeGreaterThan(order.indexOf('plex:artist'));
  });
});

suite('groupOrder', () => {
  it('draws the likeliest domain first, and folders last', () => {
    const { ranked } = rankByIntent(christmas, 'christmas');
    const order = groupOrder(ranked, { music: 0.8, watch: 0.2 });
    expect(order[0]).toBe('Collections and genres');
    expect(order.indexOf('Artists')).toBeLessThan(order.indexOf('Movies'));
  });
});

suite('describe', () => {
  it('says what a row is', () => {
    expect(describe(christmas.find(({ id }) => id === 'plex:collection'))).toBe('Movie collection · 147 films');
    expect(describe(christmas.find(({ id }) => id === 'plex:genre'))).toBe('Music genre · 90 albums');
    expect(describe(item('plex:1', 'X', 'show', { childCount: 1 }))).toBe('Show · 1 episode');
  });
});

suite('plural titles', () => {
  it('finds the singular title', () => {
    expect(RelevanceScoringService.score(item('plex:1', 'Silly Symphony', 'show'), 'silly symphonies')).toBeGreaterThan(0);
  });
});

suite('things to read', () => {
  const words = 'geographic';
  const { ranked } = rankByIntent(scored(words, [
    item('komga:b', 'December 1985', 'issue', { source: 'komga', parentTitle: 'Sample Geographic' }),
    item('komga:series:s', 'Sample Geographic', 'series', { source: 'komga', childCount: 3 }),
    item('abs:e', 'Geographic Tales', 'ebook', { source: 'abs', author: 'A. Writer' }),
  ]), words);
  it('have headings of their own and say what they are', () => {
    expect(groupOrder(ranked).sort()).toEqual(['Books', 'Magazines and comics']);
    expect(Object.fromEntries(ranked.map(({ item: i, kind }) => [i.id, describe(i, kind)]))).toEqual({
      'komga:b': 'Issue · Sample Geographic', 'komga:series:s': 'Series · 3 issues', 'abs:e': 'Ebook · A. Writer',
    });
  });
  it('a single item is a document, with no series and no issue', () => {
    const single = item('komga:p', 'Example Rag', 'document', { source: 'komga' });
    const [entry] = rankByIntent([{ ...single, score: 1 }], 'example').ranked;
    expect([entry.kind, describe(single), groupOrder([entry])]).toEqual(['document', 'Document', ['Documents']]);
  });
  it('a magazine leads its own issues', () => { expect(ids(ranked)[0]).toBe('komga:series:s'); });
  it("another source's series is no magazine", () => {
    expect(rankByIntent([{ ...item('talk:s', 'Geographic', 'series', { source: 'talk' }), score: 1 }], words).ranked[0].kind).toBe('series');
  });
});
