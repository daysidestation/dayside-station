/**
 * Carry on's shared build: one per household, held in memory, never an old
 * answer to a person's own change, never an unread source shown as empty.
 */
import { describe, it, expect, vi } from 'vitest';
import { HouseholdMediaMemoryService } from './HouseholdMediaMemoryService.mjs';
import { MediaSuggestionsService } from './MediaSuggestionsService.mjs';

const row = (contentId, day, over = {}) => ({
  namespaceId: 'plex/1_films',
  progress: { contentId, playhead: 2400, duration: 7200, lastPlayed: `2026-10-0${day} 20:00:00`, ...over },
});
const film = (id) => ({ id, title: `Film ${id}`, thumbnail: `/t/${id}`, metadata: { type: 'movie' } });
const ids = (answer) => answer.items.map((item) => item.contentId);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Real timers for deadlines; the service's clock is moved by hand. */
function build({ records = [row('plex:a', 2), row('plex:b', 1)], getItem = async (_r, id) => film(id), getList = async () => [], plays = null } = {}) {
  let now = Date.parse('2026-10-03T03:00:00Z');
  const removed = new Map();
  const state = { records, playing: [] };
  const deps = {
    progressMemory: { listAllProgress: vi.fn(async () => state.records) },
    listsStore: {
      loadRemoved: vi.fn(async (hid = 'home') => removed.get(hid) || {}),
      saveRemoved: vi.fn(async (map, hid = 'home') => { removed.set(hid, map); }),
      loadFavourites: vi.fn(async () => []),
    },
    contentCatalog: { resolveSource: (source, id) => ({ source, id }), getItem: vi.fn(getItem), getList: vi.fn(getList) },
    markContentWatched: { execute: vi.fn(async () => ({})) },
    nowPlaying: { list: vi.fn(async () => state.playing) },
    nowTimestamp: () => '2026-10-02 21:00:00',
    clock: { now: () => now },
    runtime: { withDeadline: (work, ms, message) => Promise.race([work, new Promise((_, reject) => { setTimeout(() => reject(new Error(message)), ms); })]) },
    logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    defaultHouseholdId: () => 'home',
    outsideSources: ['video-site'],
    ...(plays ? { playLedger: { plays } } : {}),
  };
  return { service: new HouseholdMediaMemoryService(deps), deps, state, advance: (ms) => { now += ms; } };
}

describe('one build for everyone', () => {
  it('callers at the same moment share it, and a young one answers without building', async () => {
    const { service, deps } = build();
    const suggestions = new MediaSuggestionsService({ memory: service, logger: deps.logger });
    const [first, second, suggested] = await Promise.all([
      service.carryOn({ limit: 12 }), service.carryOn({ householdId: 'home' }), suggestions.suggest({ deviceId: 'browser:a' }),
    ]);
    expect(ids(first)).toEqual(['plex:a', 'plex:b']);
    expect(ids(second)).toEqual(ids(first));
    expect(suggested.rows[0].items.map((item) => item.id)).toEqual(ids(first));
    await service.carryOn({ limit: 5 });
    expect(deps.progressMemory.listAllProgress).toHaveBeenCalledTimes(1);
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(2);
  });

  it('another household has its own', async () => {
    const { service, deps } = build();
    await service.carryOn({});
    await service.carryOn({ householdId: 'other' });
    expect(deps.progressMemory.listAllProgress).toHaveBeenCalledTimes(2);
  });

  it('an older build is made again and the new play is in the same answer', async () => {
    const { service, state, advance } = build();
    await service.carryOn({});
    state.records = [row('plex:c', 2, { lastPlayed: '2026-10-02 20:30:00' }), ...state.records];
    advance(60 * 60_000);
    expect(ids(await service.carryOn({}))).toEqual(['plex:c', 'plex:a', 'plex:b']);
  });

  it('known items are not waited for: an hour later they are asked for again behind the answer', async () => {
    const { service, deps, advance } = build();
    await service.carryOn({});
    advance(60 * 60_000);
    deps.contentCatalog.getItem.mockImplementation(() => new Promise(() => {}));
    const later = await service.carryOn({});
    expect(later).toMatchObject({ degraded: false, items: [{ title: 'Film plex:a' }, { title: 'Film plex:b' }] });
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(4);
  });

  it('when a new item holds the build up, the last list answers, says it is not complete, and the new one follows', async () => {
    const { service, deps, state, advance } = build();
    await service.carryOn({});
    let arrive;
    deps.contentCatalog.getItem.mockImplementation((_r, id) => new Promise((resolve) => { arrive = () => resolve(film(id)); }));
    state.records = [row('plex:c', 2, { lastPlayed: '2026-10-02 20:30:00' }), ...state.records];
    advance(60_000);
    const meanwhile = await service.carryOn({});
    expect(ids(meanwhile)).toEqual(['plex:a', 'plex:b']);
    expect(meanwhile.degraded).toBe(true);
    arrive();
    await settle();
    expect(await service.carryOn({})).toMatchObject({ degraded: false, items: [{ title: 'Film plex:c' }, {}, {}] });
  });
});

describe('a person\'s own change', () => {
  it('a removal, its undo and a watched mark show in the next answer', async () => {
    const { service, state } = build();
    await service.carryOn({});
    await service.removeFromList('home', 'plex:a');
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
    await service.restoreToList('home', 'plex:a');
    expect(ids(await service.carryOn({}))).toEqual(['plex:a', 'plex:b']);
    state.records = [row('plex:a', 2)];
    await service.markWatched('plex:b', true);
    expect(ids(await service.carryOn({}))).toEqual(['plex:a']);
  });

  it('a build under way when the change came is not kept', async () => {
    const { service, deps } = build();
    let read;
    deps.progressMemory.listAllProgress.mockImplementationOnce(() => new Promise((resolve) => { read = resolve; }));
    const before = service.carryOn({});
    await settle();
    await service.removeFromList('home', 'plex:a');
    const after = service.carryOn({});
    read([row('plex:a', 2), row('plex:b', 1)]);
    expect(ids(await before)).toEqual(['plex:b']);
    expect(ids(await after)).toEqual(['plex:b']);
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
  });

  it('shows even when the build after it fails', async () => {
    const { service, deps } = build();
    await service.carryOn({});
    deps.progressMemory.listAllProgress.mockRejectedValue(new Error('disk'));
    await service.markWatched('plex:b', true);
    expect(ids(await service.carryOn({}))).toEqual(['plex:a']);
    await service.removeFromList('home', 'plex:a');
    expect(await service.carryOn({})).toMatchObject({ items: [], degraded: true });
  });
});

describe('a source that cannot be read', () => {
  it('keeps the last list, whether the read fails or comes back empty, and says to ask again', async () => {
    const { service, deps, state, advance } = build();
    await service.carryOn({});
    advance(60_000);
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    expect(await service.carryOn({})).toMatchObject({ degraded: true, items: [{ contentId: 'plex:a' }, { contentId: 'plex:b' }] });
    state.records = [];
    expect(await service.carryOn({})).toMatchObject({ degraded: true, items: [{ contentId: 'plex:a' }, { contentId: 'plex:b' }] });
  });

  it('with nothing to stand on, the failure is the answer', async () => {
    const { service, deps } = build();
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    await expect(service.carryOn({})).rejects.toThrow('disk');
    expect(ids(await service.carryOn({}))).toEqual(['plex:a', 'plex:b']);
  });

  it('a ledger that cannot be read keeps what it said last', async () => {
    const plays = vi.fn(async () => [{
      contentId: 'plex:a', deviceId: 'fleet:tv', startedAt: '2026-10-03T03:00:00Z', localTime: '2026-10-02 20:00:00', context: { surface: 'fitness' },
    }]);
    const { service, advance } = build({ plays });
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
    advance(60_000);
    plays.mockRejectedValue(new Error('disk'));
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
  });
});

describe('what is on now', () => {
  it('is read on every request, also while the build is young', async () => {
    const { service, deps, state } = build();
    expect((await service.carryOn({})).nowOn).toEqual([]);
    state.playing = [{ deviceId: 'fleet:tv', screenId: 'tv', contentId: 'plex:a', state: 'playing' }];
    const during = await service.carryOn({});
    expect(ids(during)).toEqual(['plex:b']);
    expect(during.nowOn).toMatchObject([{ contentId: 'plex:a', deviceId: 'fleet:tv', title: 'Film plex:a' }]);
    state.playing = [];
    expect(ids(await service.carryOn({}))).toEqual(['plex:a', 'plex:b']);
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(2);
  });
});

describe('a cold start', () => {
  it('a slow site outside the house does not hold up the household\'s own items', async () => {
    const outside = Array.from({ length: 6 }, (_, i) => row(`video-site:v${i}`, 2));
    const { service, deps } = build({
      records: [...outside, row('plex:a', 1)],
      getItem: (_r, id) => (id.startsWith('video-site:') ? new Promise(() => {}) : Promise.resolve(film(id))),
      plays: async () => [{ contentId: 'video-site:v0', title: 'A named video', startedAt: '2026-10-03T03:00:00Z' }],
    });
    const started = Date.now();
    const answer = await service.carryOn({});
    expect(Date.now() - started).toBeLessThan(3000);
    expect(answer.degraded).toBe(true);
    expect(answer.items.find((item) => item.contentId === 'plex:a')).toMatchObject({ title: 'Film plex:a' });
    // What its play was recorded as, until the site answers.
    expect(answer.items.find((item) => item.contentId === 'video-site:v0')).toMatchObject({ title: 'A named video' });
    expect(deps.contentCatalog.getItem.mock.calls.filter(([, id]) => id.startsWith('video-site:'))).toHaveLength(4);
  });

  it('finished items are looked up together, not one after another', async () => {
    const done = Array.from({ length: 8 }, (_, i) => row(`plex:s${i}`, 1, { playhead: 7200 }));
    let active = 0;
    let most = 0;
    const { service } = build({
      records: done,
      getItem: async (_r, id) => { active += 1; most = Math.max(most, active); await settle(); active -= 1; return film(id); },
    });
    await service.warmCarryOn();
    expect(most).toBe(4);
  });

  it('warming never throws, and leaves the build for the first visit', async () => {
    const { service, deps } = build();
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    await expect(service.warmCarryOn()).resolves.toBeUndefined();
    await service.warmCarryOn();
    deps.progressMemory.listAllProgress.mockClear();
    expect(ids(await service.carryOn({}))).toEqual(['plex:a', 'plex:b']);
    expect(deps.progressMemory.listAllProgress).not.toHaveBeenCalled();
  });
});

describe('a review decision', () => {
  it('is refused, not written over the list, when the decisions cannot be read', async () => {
    const { service, deps } = build();
    deps.listsStore.loadContinueDecisions = vi.fn(async () => { throw new Error('invalid list'); });
    deps.listsStore.saveContinueDecisions = vi.fn();
    await expect(service.decideContinueReview({ contentId: 'plex:a', decision: 'keep' })).rejects.toThrow('invalid list');
    expect(deps.listsStore.saveContinueDecisions).not.toHaveBeenCalled();
  });
});
