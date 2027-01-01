import { describe, expect, it, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';
import { MediaDescriber } from '../../../application/MediaDescriber.mjs';
import { QueueService } from '../../../../../playback/server/application/services/QueueService.mjs';

/**
 * A `kind:` label on a show names the kind of its seasons and episodes, on every
 * route that answers them, for at most one read of the show.
 */
const LIB = { librarySectionID: 2, librarySectionTitle: 'Invented Library' };
const EVENT_FAILED = 'plex.series-count.fetch-failed';
/** A /children row: Plex sends no labels on it. */
const row = ({ Label, ...item }) => item;
const COURSE = [{ tag: 'kind:course' }, { tag: 'Governed' }];

function plexWith({ showLabels = COURSE, seasonLabels, episodeLabels = {}, libraryKinds, onShow, onSeason, childCount = 1, clock } = {}) {
  const show = { ratingKey: '1', type: 'show', title: 'Sample Lectures', childCount, ...LIB, ...(showLabels ? { Label: showLabels } : {}) };
  const season = (key, index) => ({
    ratingKey: key, type: 'season', title: `Season ${index}`, index, parentRatingKey: '1', parentTitle: 'Sample Lectures', leafCount: 3,
    ...LIB, ...(seasonLabels ? { Label: seasonLabels } : {}),
  });
  const episode = (n, parent = '2') => ({
    ratingKey: String(10 + n), type: 'episode', title: `Lecture ${n}`, index: n, parentIndex: 1, parentRatingKey: parent,
    grandparentRatingKey: '1', ...LIB, ...(episodeLabels[n] ? { Label: episodeLabels[n] } : {}),
    Media: [{ Part: [{ id: n, key: `/library/parts/${n}/file.mp4` }] }],
  });
  const one = (item) => ({ Metadata: [item] });
  const routes = {
    '/library/metadata/1': () => (onShow ? onShow(one(show)) : one(show)),
    '/library/metadata/1/children': () => ({ size: 2, viewGroup: 'season', Metadata: [season('2', 1), season('3', 2)].map(row) }),
    '/library/metadata/2': () => (onSeason ? onSeason(one(season('2', 1))) : one(season('2', 1))),
    '/library/metadata/3': () => one(season('3', 2)),
    '/library/metadata/2/children': () => ({ size: 3, viewGroup: 'episode', Metadata: [episode(1), episode(2), episode(3)].map(row) }),
    '/library/metadata/3/children': () => ({ size: 1, viewGroup: 'episode', Metadata: [episode(4, '3')].map(row) }),
    '/library/metadata/9': () => one({ type: 'playlist', ratingKey: '9' }),
    '/playlists/9/items': () => ({ Metadata: [episode(1), episode(2), { ...episode(3, '4'), grandparentRatingKey: '5' }] }),
    '/library/metadata/2,1,4,5': () => ({ Metadata: [
      { type: 'show', ratingKey: '5' }, season('2', 1), { type: 'season', ratingKey: '4' }, show,
    ] }),
    '/library/metadata/11': () => one(episode(1)),
  };
  const calls = [];
  const get = vi.fn(async (url, opts = {}) => {
    const { pathname } = new URL(url);
    calls.push(pathname);
    if (!routes[pathname]) throw new Error(`unexpected ${pathname}`);
    const aborted = new Promise((_, reject) => {
      opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    return { status: 200, data: { MediaContainer: await Promise.race([routes[pathname](), aborted]) } };
  });
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const adapter = new PlexAdapter(
    { host: 'http://plex.test:32400', token: 't', logger, ...(libraryKinds ? { libraryKinds: () => libraryKinds } : {}) },
    { httpClient: { get }, logger, ...(clock ? { clock } : {}) },
  );
  const describer = new MediaDescriber({ readConfig: () => ({ library_kinds: libraryKinds ?? null }) });
  const words = (item) => {
    const { kind, unit, inOrder } = describer.describe(item).terms;
    return [kind, unit, inOrder];
  };
  const unsure = (item) => describer.describe(item).terms.unsure;
  return { adapter, calls, words, unsure, logger, showReads: () => calls.filter((path) => path === '/library/metadata/1').length };
}

const LESSON = ['course', 'lesson', true];
const EPISODE = ['show', 'episode', false];

describe('a course labelled only on its show', () => {
  it('the show, its season rows, a season and its episodes all say course', async () => {
    const read = () => plexWith();
    let plex = read();
    expect(plex.words(await plex.adapter.getItem('1'))).toEqual(LESSON);
    plex = read();
    expect((await plex.adapter.getList('1')).map(plex.words)).toEqual([LESSON, LESSON]);
    plex = read();
    expect(plex.words(await plex.adapter.getItem('plex:2'))).toEqual(LESSON);
    plex = read();
    expect((await plex.adapter.getList('2')).map(plex.words)).toEqual([LESSON, LESSON, LESSON]);
    plex = read();
    expect(plex.words(await plex.adapter.getItem('11'))).toEqual(LESSON);
  });

  it("a season's queue keeps its order when a shuffle is asked for", async () => {
    const { adapter } = plexWith();
    const queue = await new QueueService({ random: () => 0 }).resolveQueue(await adapter.resolvePlayables('2'), 'plex', { shuffle: true });
    expect(queue.map((item) => item.id)).toEqual(['plex:11', 'plex:12', 'plex:13']);
    expect(queue.startIndex).toBe(0);
  });

  // A row in the show's list takes the show's kind: Plex sends no labels on a list's rows.
  it.each([
    ['the show only', COURSE, undefined, { page: 'course', row: 'course', listed: 'course', alone: 'course', ordered: true }],
    ['the season only', null, COURSE, { page: 'course', row: 'show', listed: 'course', alone: 'course', ordered: true }],
    ['both, the season a show', COURSE, [{ tag: 'kind:show' }], { page: 'show', row: 'course', listed: 'show', alone: 'show', ordered: false }],
  ])('a kind label on %s', async (_, showLabels, seasonLabels, expected) => {
    const kindOf = async (read) => {
      const plex = plexWith({ showLabels, seasonLabels });
      const answer = await read(plex.adapter);
      return plex.words(Array.isArray(answer) ? answer[0] : answer)[0];
    };
    const { adapter } = plexWith({ showLabels, seasonLabels });
    const queue = await new QueueService({ random: () => 0 }).resolveQueue(await adapter.resolvePlayables('2'), 'plex', { shuffle: true });
    expect({
      page: await kindOf((plex) => plex.getItem('2')),
      row: await kindOf((plex) => plex.getList('1')),
      listed: await kindOf((plex) => plex.getList('2')),
      alone: await kindOf((plex) => plex.getItem('11')),
      ordered: queue.map((item) => item.localId).join() === '11,12,13',
    }).toEqual(expected);
  });

  it("an episode's own kind label wins over its season's and its show's", async () => {
    const { adapter, words } = plexWith({ seasonLabels: [{ tag: 'kind:talks' }], episodeLabels: { 1: [{ tag: 'kind:clip' }] } });
    expect(words(await adapter.getItem('11'))[0]).toBe('clip');
  });

  it("a list takes only the kind from the show, never its other labels", async () => {
    const { adapter } = plexWith();
    expect((await adapter.getList('2'))[0].metadata.labels).toEqual(['kind:course']);
    expect((await adapter.getItem('2')).metadata.labels).toEqual(['kind:course']);
  });

  it('a show with no kind label leaves its seasons and episodes as they were', async () => {
    const { adapter, words } = plexWith({ showLabels: [{ tag: 'Governed' }] });
    const [season] = await adapter.getList('1');
    const [episode] = await adapter.getList('2');
    expect([words(season), words(episode)]).toEqual([EPISODE, EPISODE]);
    expect(season.metadata.labels).toBeUndefined();
    expect(episode.metadata.labels).toBeNull();
  });
});

describe('what the show\'s label costs', () => {
  it("a season's list reads its show once, whatever its length", async () => {
    const { adapter, calls } = plexWith();
    await adapter.getList('2');
    expect([...calls].sort()).toEqual(['/library/metadata/1', '/library/metadata/2', '/library/metadata/2/children']);
  });

  it("a show's list reads nothing more than the show and its children", async () => {
    const { adapter, calls } = plexWith();
    await adapter.getList('1');
    expect(calls).toEqual(['/library/metadata/1', '/library/metadata/1/children']);
  });

  it('a season page (the season, then its list) and its queue read the show once, even with no season count', async () => {
    const page = plexWith({ childCount: undefined });
    await page.adapter.getItem('2');
    await page.adapter.getList('2');
    expect(page.showReads()).toBe(1);
    const queue = plexWith();
    await Promise.all([queue.adapter.getItem('2'), queue.adapter.resolvePlayables('2')]);
    expect(queue.showReads()).toBe(1);
  });

  it('a whole show played reads the show no more often than its item and list do', async () => {
    const { adapter, showReads } = plexWith();
    expect(await adapter.resolvePlayables('1')).toHaveLength(4);
    expect(showReads()).toBe(2);
  });

  it('a season is not worth a read when its own label or its library names the kind', async () => {
    const labelled = plexWith({ seasonLabels: [{ tag: 'kind:talks' }] });
    await labelled.adapter.getItem('2');
    expect(labelled.showReads()).toBe(0);
    const configured = plexWith({ libraryKinds: { 'Invented Library': 'course' } });
    expect(configured.words(await configured.adapter.getItem('2'))).toEqual(LESSON);
    expect(configured.showReads()).toBe(0);
  });

  it('a caller that does not describe the season can leave the read out', async () => {
    const { adapter, calls } = plexWith();
    await adapter.getItem('2', { inheritKind: false });
    expect(calls).toEqual(['/library/metadata/2']);
  });

  it('a full search result that is a season reads only the season', async () => {
    const { adapter, showReads } = plexWith();
    adapter.client.hubSearch = vi.fn(async () => ({ results: [{ ratingKey: '2', type: 'season', title: 'Season 1' }] }));
    adapter.client.searchSeasons = vi.fn(async () => []);
    adapter._searchPlaylists = vi.fn(async () => []);
    adapter._searchCollections = vi.fn(async () => []);
    const { items } = await adapter.search({ text: 'season', tier: 2 });
    expect(items.map((item) => item.id)).toEqual(['plex:2']);
    expect(showReads()).toBe(0);
  });
});

describe("a show that cannot be read", () => {
  it('leaves the season and its list described without it, logged at debug', async () => {
    const { adapter, words, logger } = plexWith({ onShow: () => { throw new Error('plex down'); } });
    expect(words(await adapter.getItem('2'))).toEqual(EPISODE);
    expect((await adapter.getList('2')).map(words)).toEqual([EPISODE, EPISODE, EPISODE]);
    expect(logger.debug).toHaveBeenCalledWith(EVENT_FAILED, expect.objectContaining({ kind: 'show' }));
    expect(logger.error.mock.calls.filter(([event]) => event === 'plex.getList.exception')).toEqual([]);
  });

  it('a read that never answers does not hold the season past the deadline', async () => {
    const { adapter, words } = plexWith({ onShow: () => new Promise(() => {}) });
    const started = Date.now();
    expect(words(await adapter.getItem('2'))).toEqual(EPISODE);
    expect((await adapter.getList('2')).map(words)).toEqual([EPISODE, EPISODE, EPISODE]);
    expect(Date.now() - started).toBeLessThan(1200);
  });

  it('is asked again a few seconds later, and what it then says replaces the failure', async () => {
    let now = 0;
    let down = true;
    const { adapter, words, showReads } = plexWith({
      clock: () => now, onShow: (show) => { if (down) throw new Error('plex down'); return show; },
    });
    await adapter.getItem('2');
    down = false;
    now = 4_000;
    expect(words(await adapter.getItem('2'))).toEqual(EPISODE);
    expect(showReads()).toBe(1);
    now = 5_000;
    expect(words(await adapter.getItem('2'))).toEqual(LESSON);
    expect(showReads()).toBe(2);
  });

  it('a show read by another route replaces the failure at once', async () => {
    let down = true;
    const { adapter, words } = plexWith({ clock: () => 0, onShow: (show) => { if (down) throw new Error('plex down'); return show; } });
    await adapter.getItem('2');
    down = false;
    await adapter.getItem('1');
    expect(words(await adapter.getItem('2'))).toEqual(LESSON);
  });

  it('says the kind is unsure, keeping the usual words, unless a label or the library names it', async () => {
    const onShow = () => { throw new Error('plex down'); };
    const down = plexWith({ onShow });
    expect(down.unsure(await down.adapter.getItem('2'))).toBe(true);
    expect((await down.adapter.getList('2')).map(down.unsure)).toEqual([true, true, true]);
    expect(down.unsure(await down.adapter.getItem('11'))).toBe(true);
    const labelled = plexWith({ onShow, seasonLabels: COURSE });
    expect((await labelled.adapter.getList('2')).map(labelled.unsure)).toEqual([undefined, undefined, undefined]);
    const configured = plexWith({ onShow, libraryKinds: { 'Invented Library': 'course' } });
    expect((await configured.adapter.getList('2')).map(configured.unsure)).toEqual([undefined, undefined, undefined]);
    const plain = plexWith({ showLabels: null });
    expect((await plain.adapter.getList('2')).map(plain.unsure)).toEqual([undefined, undefined, undefined]);
    expect(plain.unsure(await plain.adapter.getItem('11'))).toBeUndefined();
  });
});

describe('playlist episode labels', () => {
  it('reads distinct seasons and shows together and keeps ordinary episodes certain', async () => {
    const { adapter, calls, words, unsure } = plexWith();
    const rows = await adapter.getList('9');
    expect(rows.map(words)).toEqual([LESSON, LESSON, EPISODE]);
    expect(rows.map(unsure)).toEqual([undefined, undefined, undefined]);
    expect(calls).toEqual(['/library/metadata/9', '/playlists/9/items', '/library/metadata/2,1,4,5']);
  });

  it('prefers the episode label, then season, then show', async () => {
    const { adapter, words } = plexWith({ seasonLabels: [{ tag: 'kind:show' }], episodeLabels: { 1: COURSE } });
    expect((await adapter.getList('9')).map(words)).toEqual([LESSON, EPISODE, EPISODE]);
  });

  it('keeps playable rows when the batch fails and marks unresolved kinds unsure', async () => {
    const { adapter, unsure } = plexWith({ episodeLabels: { 1: COURSE } });
    vi.spyOn(adapter.client, 'getMetadata').mockResolvedValueOnce({ MediaContainer: { Metadata: [{ type: 'playlist' }] } })
      .mockRejectedValue(new Error('offline'));
    expect((await adapter.getList('9')).map(unsure)).toEqual([undefined, true, true]);
  });
});
