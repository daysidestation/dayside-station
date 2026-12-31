// Tag-mode Immich entries (`params.tags`), hand-set clip windows and random order.
import { describe, it, expect, vi } from 'vitest';
import { queryAdapter } from '../../../../_lib/savedQueries.mjs';

const asset = (id, localDateTime, extra = {}) => ({
  id: `immich:${id}`, mediaType: 'image', metadata: { localDateTime }, ...extra,
});
const video = (id, localDateTime, duration) => asset(id, localDateTime, { mediaType: 'video', duration, title: id });

function resolve(entry, search, random) {
  const adapter = queryAdapter({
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
    const search = vi.fn(async () => { throw Object.assign(new Error('Immich tag not found: Nope'), { code: 'not_found' }); });
    expect(await resolve({ params: { tags: ['Nope'] } }, search)).toEqual([]);
  });

  it('a tag that could not be searched is not one that nothing carries', async () => {
    const search = vi.fn(async () => { throw new Error('down'); });
    expect((await resolve({ params: { tags: ['A'] } }, search)).incomplete).toEqual({ failed: 1 });
  });

  // Four bursts of three shots a minute apart, two in each month.
  const bursts = ['2020-11-20T09', '2020-11-21T09', '2020-12-24T18', '2020-12-25T08'];
  const shots = bursts.flatMap((hour, b) => [0, 1, 2].map(m => asset(`${b}-${m}`, `${hour}:0${m}:00.000Z`)));
  const search = async () => ({ items: shots });
  const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const ids = (items) => items.map(i => i.id.slice('immich:'.length));
  const touching = (list) => list.filter((id, i) => i && id[0] === list[i - 1][0]);

  it('sort: random keeps every shot and never plays one sequence back to back', async () => {
    const orders = new Set();
    for (let seed = 1; seed <= 25; seed += 1) {
      const list = ids(await resolve({ sort: 'random', params: { tags: ['A'] } }, search, seeded(seed)));
      expect([...list].sort()).toEqual(ids(shots));
      expect(touching(list)).toEqual([]);
      orders.add(list.join());
    }
    expect(orders.size).toBeGreaterThan(20);
  });

  it('keeps one moment apart when a second camera is hours off', async () => {
    const hours = ['2016-12-17T16', '2016-12-17T19', '2016-12-24T09'];
    const items = hours.flatMap((hour, b) => [0, 1, 2].slice(0, b === 2 ? 3 : 2).map(m => asset(`${b}-${m}`, `${hour}:3${m}:00.000Z`)));
    for (let seed = 1; seed <= 25; seed += 1) {
      const list = ids(await resolve({ sort: 'random', params: { tags: ['A'] } }, async () => ({ items }), seeded(seed * 7919993)));
      const day = id => (id[0] === '2' ? 'b' : 'a');
      expect([...list].sort()).toEqual(ids(items));
      expect(list.filter((id, i) => i && day(id) === day(list[i - 1]))).toEqual([]);
    }
  });

  it('mixWithin: season keeps one winter together across New Year', async () => {
    const winter = ['2019-12-24T09', '2020-01-02T09', '2020-12-24T18', '2021-01-01T08'];
    const items = winter.flatMap((hour, b) => [0, 1, 2].map(m => asset(`${b}-${m}`, `${hour}:0${m}:00.000Z`)));
    const firsts = new Set();
    for (let seed = 1; seed <= 25; seed += 1) {
      const list = ids(await resolve({ sort: 'date_asc', mixWithin: 'season', params: { tags: ['A'] } }, async () => ({ items }), seeded(seed * 7919993)));
      expect(list.slice(0, 6).every(id => id[0] < '2')).toBe(true);
      expect(list.slice(6).every(id => id[0] >= '2')).toBe(true);
      firsts.add(list[0][0]);
    }
    expect([...firsts].sort()).toEqual(['0', '1']);
  });

  it('mixWithin: month keeps months in order and separates each sequence inside them', async () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const list = ids(await resolve({ sort: 'date_asc', mixWithin: 'month', params: { tags: ['A'] } }, search, seeded(seed)));
      expect(list.slice(0, 6).every(id => id[0] < '2')).toBe(true);
      expect(list.slice(6).every(id => id[0] >= '2')).toBe(true);
      expect(touching(list.slice(0, 6)).concat(touching(list.slice(6)))).toEqual([]);
    }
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

describe('QueryAdapter posters', () => {
  it('a list of covers or card images shows a different one from time to time', async () => {
    let turn = 0;
    const adapter = queryAdapter({
      savedQueryService: { getQuery: () => ({
        title: 'Lookback', cover: ['immich:a', 'immich:b'],
        items: [{ type: 'titlecard', image: ['immich:c', 'immich:d'], text: { title: 'Hi' } }],
      }) },
      random: () => [0, 0.99][turn++ % 2],
    });
    expect(await adapter.getThumbnailUrl('query:x')).toContain('/a/thumbnail');
    expect(await adapter.getThumbnailUrl('query:x')).toContain('/b/thumbnail');
    const [card] = await adapter.resolvePlayables('query:x');
    expect(card.titlecard.imageUrl).toBe('/api/v1/proxy/immich/assets/c/original');
  });
});
