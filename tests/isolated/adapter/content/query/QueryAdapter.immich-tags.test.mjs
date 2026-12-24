// Tag-mode Immich entries (`params.tags`), hand-set clip windows and random order.
import { describe, it, expect, vi } from 'vitest';
import { QueryAdapter } from "../../../../../__capabilities/content-catalog/server/adapters/providers/query/QueryAdapter.mjs";

const asset = (id, localDateTime, extra = {}) => ({
  id: `immich:${id}`, mediaType: 'image', metadata: { localDateTime }, ...extra,
});
const video = (id, localDateTime, duration) => asset(id, localDateTime, { mediaType: 'video', duration, title: id });

function resolve(entry, search, random) {
  const adapter = new QueryAdapter({
    registry: { get: () => ({ search }) },
    savedQueryService: { getQuery: () => ({ title: 'Q', items: [{ type: 'immich', ...entry }] }) },
    ...(random && { random }),
  });
  return adapter.resolvePlayables('query:q');
}

describe('QueryAdapter Immich tag mode', () => {
  it('returns only tagged assets, deduplicated, inside the year bounds', async () => {
    const search = vi.fn(async ({ tags }) => ({ items: tags[0] === 'A'
      ? [asset('b', '2020-12-25T08:00:00'), asset('old', '2010-12-25T08:00:00')]
      : [asset('b', '2020-12-25T08:00:00'), asset('a', '2016-12-25T08:00:00')] }));
    const items = await resolve({ sort: 'date_asc', params: { tags: ['A', 'B'], yearFrom: 2015 } }, search);
    expect(items.map(i => i.id)).toEqual(['immich:a', 'immich:b']);
    expect(search.mock.calls.every(([q]) => q.tags.length === 1 && !q.dateFrom)).toBe(true);
  });

  it('a missing tag contributes nothing', async () => {
    const search = vi.fn(async () => { throw new Error('Immich tag not found: Nope'); });
    expect(await resolve({ params: { tags: ['Nope'] } }, search)).toEqual([]);
  });

  it('sort: random shuffles with the injected generator', async () => {
    const search = async () => ({ items: ['a', 'b', 'c'].map(id => asset(id, '2020-12-25')) });
    const items = await resolve({ sort: 'random', params: { tags: ['A'] } }, search, () => 0);
    expect(items.map(i => i.id)).toEqual(['immich:b', 'immich:c', 'immich:a']);
  });
});

describe('QueryAdapter clips', () => {
  const search = async () => ({ items: [video('long', '2020-12-25', 300), video('other', '2020-12-26', 300)] });

  it('plays the named window and leaves videoRules to the other videos', async () => {
    const items = await resolve({
      params: { tags: ['A'] },
      clips: { long: { start: 40, end: 75 } },
      videoRules: { maxDuration: 60, segmentCount: 3, segmentLength: 15 },
    }, search);
    expect(items.map(i => i.id)).toEqual(['immich:long#clip', 'immich:other#seg0', 'immich:other#seg1', 'immich:other#seg2']);
    expect(items[0]).toMatchObject({ duration: 35, segment: { start: 40, end: 75 }, clipSource: { contentId: 'immich:long', duration: 300 } });
  });

  it('caps the end at the video length and ignores an impossible window', async () => {
    const items = await resolve({ params: { tags: ['A'] }, clips: { long: { start: 280, end: 999 }, other: { start: 50, end: 20 } } }, search);
    expect(items[0].segment).toMatchObject({ start: 280, end: 300 });
    expect(items[1].segment).toBeUndefined();
  });
});
