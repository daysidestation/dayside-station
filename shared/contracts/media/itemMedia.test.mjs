import { describe, it, expect } from 'vitest';
import { presentedMedia, withStartedFrom, withRowMedia } from './itemMedia.mjs';
import { validatePlayableItem, validateSessionSnapshot, createIdleSessionSnapshot } from './shapes.mjs';

const terms = { kind: 'music', collection: 'album', unit: 'track', units: 'tracks', ordinal: 'Track 2', inOrder: false };
const relations = { tree: [{ role: 'parent', kind: 'album', id: 'plex:10', title: 'An Album' }], credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }] };
const art = { url: '/art/10', shape: 'square' };

describe('presentedMedia', () => {
  it('takes the presented answer first, then the item it was loaded as, field by field', () => {
    expect(presentedMedia({ terms, title: 'x' }, { terms: { kind: 'film' }, relations, art })).toEqual({ terms, relations, art });
    expect(presentedMedia(null, { terms, art })).toEqual({ terms, art });
    expect(presentedMedia({ title: 'x' }, null)).toEqual({});
    expect(presentedMedia(undefined)).toEqual({});
  });

  it('a field that is not an object is not there', () => {
    expect(presentedMedia({ terms: 'music', relations: [1], art: null }, { terms, relations: 7, art: '/a.jpg' })).toEqual({ terms });
  });
});

describe('withStartedFrom', () => {
  const source = { kind: 'playlist', id: 'plex:9', title: 'Sunday', ordinal: 2, count: 11 };
  const entry = { terms: { ...terms, ordinal: 'Track 2 of 11' }, relations: { ...relations, source } };

  it('an answer that does not know its list takes the list and the place in it from the queue entry', () => {
    const out = withStartedFrom({ terms, relations, art }, entry);
    expect(out.terms.ordinal).toBe('Track 2 of 11');
    expect(out.relations).toEqual({ ...relations, source });
    expect(out.art).toBe(art);
    expect(terms.ordinal).toBe('Track 2');
  });

  it("an answer that names its own list keeps it, and an entry without one changes nothing", () => {
    const own = { terms, relations: { ...relations, source: { kind: 'album', id: 'plex:10' } } };
    expect(withStartedFrom(own, entry)).toBe(own);
    const bare = { terms, relations };
    expect(withStartedFrom(bare, { terms: { ordinal: 'Track 9' } })).toBe(bare);
    expect(withStartedFrom(bare, null)).toBe(bare);
  });

  it('never gives words to an item that has none', () => {
    expect(withStartedFrom({}, { terms: 'x', relations: { source } })).toEqual({ relations: { source } });
  });
});

describe('withRowMedia', () => {
  const row = { queueItemId: 'q1', contentId: 'plex:1', title: 'A', terms, relations, art };
  const snapshot = (items, currentItem = null) => ({ currentItem, queue: { items, currentIndex: 0, upNextCount: 0 } });

  it('a queue row keeps its words and its picture shape; only the current item keeps what it belongs to and who made it', () => {
    const current = { contentId: 'plex:1', format: 'audio', terms, relations, art };
    const out = withRowMedia(snapshot([row], current));
    expect(out.queue.items[0]).toEqual({ queueItemId: 'q1', contentId: 'plex:1', title: 'A', terms, art: { shape: 'square' } });
    expect(out.currentItem).toBe(current);
    expect(row.relations).toBe(relations);
  });

  it('a queue row keeps the list it was started from, and nothing else of its relations', () => {
    const source = { kind: 'playlist', id: 'plex:9', title: 'Sunday', ordinal: 3, count: 40 };
    const listed = { ...row, relations: { ...relations, source } };
    const a = withRowMedia(snapshot([listed])).queue.items[0];
    expect(a.relations).toEqual({ source });
    expect(withRowMedia(snapshot([{ ...listed }])).queue.items[0].relations).toBe(a.relations);
    expect(withRowMedia(snapshot([{ ...listed, relations: { source: 'Sunday' } }])).queue.items[0]).not.toHaveProperty('relations');
  });

  it('gives equal references for an unchanged row, so an unchanged queue still compares as unchanged', () => {
    const a = withRowMedia(snapshot([{ ...row }])).queue.items[0];
    const b = withRowMedia(snapshot([{ ...row }])).queue.items[0];
    expect(Object.keys(a).every((k) => a[k] === b[k])).toBe(true);
  });

  it('leaves a queue without the block as it is, and drops a broken one', () => {
    const plain = snapshot([{ queueItemId: 'q', contentId: 'a' }]);
    expect(withRowMedia(plain)).toBe(plain);
    expect(withRowMedia(snapshot([{ queueItemId: 'q', contentId: 'a', terms: 3, art: 'x', relations: null }])).queue.items[0])
      .toEqual({ queueItemId: 'q', contentId: 'a' });
    for (const odd of [null, undefined, {}, { queue: null }, { queue: { items: 'x' } }]) expect(withRowMedia(odd)).toBe(odd);
    expect(withRowMedia(snapshot([null])).queue.items).toEqual([null]);
  });
});

describe('a snapshot is never refused for its words', () => {
  it('whatever the block holds', () => {
    for (const broken of [3, 'x', null, [], { kind: 7 }]) {
      const item = { contentId: 'a', format: 'audio', terms: broken, relations: broken, art: broken };
      expect(validatePlayableItem(item)).toEqual({ valid: true, errors: [] });
      const snap = createIdleSessionSnapshot({ sessionId: 's', ownerId: 'o' });
      const played = { ...snap, currentItem: item, queue: { items: [{ queueItemId: 'q', ...item }], currentIndex: 0, upNextCount: 0 } };
      expect(validateSessionSnapshot(played)).toEqual(validateSessionSnapshot({ ...played, currentItem: { contentId: 'a', format: 'audio' } }));
      expect(validateSessionSnapshot(played).valid).toBe(true);
    }
  });
});

describe('the library an item is from', () => {
  it('leaves a published queue row, with its words or without', () => {
    const items = [{ contentId: 'plex:1', library: 'Music' }, { contentId: 'plex:2', library: 'Music', terms }];
    expect(withRowMedia({ queue: { items } }).queue.items).toEqual([{ contentId: 'plex:1' }, { contentId: 'plex:2', terms }]);
  });
});
