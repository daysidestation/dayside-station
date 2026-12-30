/**
 * How carry on is built: progress and the ledger as they are now, titles from
 * memory, a slow or failing source never hiding or ageing what a person did.
 */
import { describe, it, expect, vi } from 'vitest';
import { HouseholdMediaMemoryService } from './HouseholdMediaMemoryService.mjs';
import { selectPlays } from '../domain/playLedger.mjs';
import { resolveHouseholdEntry, resumePlan } from '../../browser/household/householdModel.js';

const row = (contentId, day, over = {}) => ({
  namespaceId: 'plex/1_films',
  progress: { contentId, playhead: 2400, duration: 7200, lastPlayed: `2026-10-0${day} 20:00:00`, ...over },
});
const film = (id) => ({ id, title: `Film ${id}`, thumbnail: `/t/${id}`, metadata: { type: 'movie' } });
const ids = (answer) => answer.items.map((item) => item.contentId);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const never = () => new Promise(() => {});

/** Real timers for deadlines; the service's clock is moved by hand. */
function build({ records = [row('plex:a', 2), row('plex:b', 1)], getItem = async (_r, id) => film(id), getList = async () => [], plays = null, over = {} } = {}) {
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
    outsideSources: ['video-site'],
    ...(plays ? { playLedger: { plays } } : {}),
    ...over,
  };
  return { service: new HouseholdMediaMemoryService(deps), deps, state, advance: (ms) => { now += ms; } };
}

describe('progress as it is now, titles from memory', () => {
  it('a film stopped while its lookup is slow is in the next answer at its new position, and its page resumes there', async () => {
    const { service, deps, state } = build({ plays: async () => [{ contentId: 'plex:c', title: 'New film', kind: 'movie', startedAt: '2026-10-03T03:00:00Z' }], over: { describeTimeoutMs: 100 } });
    await service.carryOn({});
    deps.contentCatalog.getItem.mockImplementation(never);
    const stopped = (playhead) => row('plex:c', 2, {
      playhead, lastPlayed: '2026-10-02 20:30:00', lastDevice: 'fleet:tv',
      spots: { 'fleet:tv': { playhead, duration: 7200, lastPlayed: '2026-10-02 20:30:00' } },
    });
    for (const playhead of [1200, 3000]) {
      state.records = [stopped(playhead), row('plex:a', 2), row('plex:b', 1)];
      const started = Date.now();
      const answer = await service.carryOn({});
      expect(Date.now() - started).toBeLessThan(1000);
      expect(answer.degraded).toBe(true);
      expect(answer.items.find((item) => item.contentId === 'plex:c')).toMatchObject({ playhead, title: 'New film', type: 'movie' });
      const { entry } = resolveHouseholdEntry('plex:c', { data: answer });
      expect(resumePlan(entry)).toMatchObject({ kind: 'continue', spot: { playhead } });
    }
  });

  it('a known film moves to its new position at once', async () => {
    const { service, deps, state } = build();
    await service.carryOn({});
    state.records = [row('plex:a', 2, { playhead: 5000 }), row('plex:b', 1)];
    const answer = await service.carryOn({});
    expect(answer).toMatchObject({ degraded: false, items: [{ contentId: 'plex:a', playhead: 5000, title: 'Film plex:a' }, { contentId: 'plex:b' }] });
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(2);
  });

  it('known items are not waited for: an hour later they are asked for again behind the answer', async () => {
    const { service, deps, advance } = build();
    await service.carryOn({});
    advance(60 * 60_000);
    deps.contentCatalog.getItem.mockImplementation(never);
    expect(await service.carryOn({})).toMatchObject({ degraded: false, items: [{ title: 'Film plex:a' }, { title: 'Film plex:b' }] });
    await settle();
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(4);
  });

  it('callers at the same moment share the lookups', async () => {
    const { service, deps } = build();
    const [first, second] = await Promise.all([service.carryOn({}), service.carryOn({ limit: 5 })]);
    expect(ids(first)).toEqual(['plex:a', 'plex:b']);
    expect(ids(second)).toEqual(ids(first));
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(2);
  });

  it('a removal, its undo and a watched mark show in the next answer', async () => {
    const { service, state } = build();
    await service.carryOn({});
    await service.removeFromList('home', 'plex:a');
    expect(ids(await service.carryOn({ householdId: 'home' }))).toEqual(['plex:b']);
    await service.restoreToList('home', 'plex:a');
    expect(ids(await service.carryOn({ householdId: 'home' }))).toEqual(['plex:a', 'plex:b']);
    state.records = [row('plex:a', 2)];
    await service.markWatched('plex:b', true);
    expect(ids(await service.carryOn({}))).toEqual(['plex:a']);
  });
});

describe('what decides a row is waited for, only its looks may be late', () => {
  const late = (value, ms = 200) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
  const chapter = (n) => ({ id: `plex:ch${n}`, title: `Chapter ${n}`, duration: 1800, metadata: { type: 'track', parentId: 'book', librarySectionTitle: 'Audiobooks' } });
  const heard = (n, time) => row(`plex:ch${n}`, 2, { playhead: 600, duration: 1800, listenedSec: 900, lastPlayed: `2026-10-02 ${time}:00` });
  const bookCatalog = (delayOf = () => 0) => async (_r, id) => {
    if (id === 'plex:book') return { id, title: 'The Book', type: 'album', metadata: { type: 'album', librarySectionTitle: 'Audiobooks' } };
    return late(chapter(Number(id.slice('plex:ch'.length))), delayOf(id));
  };
  const books = { libraryKinds: () => ({ Audiobooks: 'books' }), describeTimeoutMs: 400 };

  it('a book stopped on a new chapter resumes that chapter, however late its lookup', async () => {
    const { service, state } = build({
      records: [heard(1, '18:00')], getItem: bookCatalog((id) => (id === 'plex:ch2' ? 200 : 0)), getList: async () => [chapter(1), chapter(2)], over: books,
    });
    expect((await service.carryOn({})).items).toMatchObject([{ contentId: 'plex:book', playContentId: 'plex:ch1' }]);
    state.records = [heard(2, '19:50'), heard(1, '18:00')];
    expect((await service.carryOn({})).items).toMatchObject([{ contentId: 'plex:book', playContentId: 'plex:ch2', playhead: 600 }]);
  });

  it('a chapter whose lookup never answers is put in its known book by the parent the ledger wrote down', async () => {
    const { service, deps, state } = build({
      records: [heard(1, '18:00')], getItem: bookCatalog(), getList: async () => [chapter(1), chapter(2)], over: books,
      plays: async () => [{ contentId: 'plex:ch2', title: 'Chapter 2', kind: 'track', parentId: 'plex:book', startedAt: '2026-10-03T03:00:00Z' }],
    });
    await service.carryOn({});
    deps.contentCatalog.getItem.mockImplementation(never);
    state.records = [heard(2, '19:50'), heard(1, '18:00')];
    const started = Date.now();
    expect(await service.carryOn({})).toMatchObject({ degraded: true, items: [{ contentId: 'plex:book', playContentId: 'plex:ch2' }] });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('a new chapter of a book heard to the end of its remembered parts is not taken for finished', async () => {
    const done = (n) => heard(n, '12:00');
    const finished = { ...done(1), progress: { ...done(1).progress, playhead: 1800, completedAt: '2026-10-02 12:00:00' } };
    const listed = [chapter(1)];
    const { service, state, advance } = build({ records: [finished, heard(3, '11:00')], getItem: bookCatalog(), getList: async () => [...listed], over: books });
    await service.carryOn({});
    listed.push(chapter(2));
    advance(6 * 60_000);
    state.records = [heard(2, '19:50'), finished];
    expect((await service.carryOn({})).items).toMatchObject([{ contentId: 'plex:book', playContentId: 'plex:ch2', partCount: 2 }]);
  });

  it('remembers so many items and no more, the oldest going first', async () => {
    const { service, deps } = build({ records: [], over: { rememberedMax: 2 } });
    await service.describeMany(['plex:a']);
    await service.describeMany(['plex:b']);
    await service.describeMany(['plex:c']);
    await service.describeMany(['plex:b', 'plex:c']);
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(3);
    await service.describeMany(['plex:a']);
    expect(deps.contentCatalog.getItem).toHaveBeenCalledTimes(4);
  });

  const episode = (n) => ({ id: `plex:e${n}`, title: `Episode ${n}`, metadata: { type: 'episode', parentId: 's1', grandparentId: 'show' } });
  const seen = (lastPlayed) => row('plex:e1', 2, { playhead: 7200, lastPlayed });
  const show = (lastPlayed) => {
    const listed = { s1: [episode(1)], show: [{ id: 'plex:s1' }] };
    const built = build({
      records: [seen(lastPlayed)], getItem: async (_r, id) => episode(Number(id.slice('plex:e'.length))), getList: async (_r, id) => listed[id] ?? [],
    });
    return { ...built, listed };
  };

  it('an episode added since the season was last read: the answer says it is not complete, the next one has it', async () => {
    const { service, advance, listed } = show('2026-10-02 12:00:00');
    expect(await service.carryOn({})).toMatchObject({ items: [], degraded: false });
    listed.s1 = [episode(1), episode(2)];
    advance(6 * 60_000);
    expect((await service.carryOn({})).degraded).toBe(true);
    await settle();
    expect(await service.carryOn({})).toMatchObject({ degraded: false, items: [{ contentId: 'plex:e2', reason: 'next-episode' }] });
  });

  it('after an episode finished within the hour the season is read before answering', async () => {
    const { service, advance, listed } = show('2026-10-02 19:50:00');
    await service.carryOn({});
    listed.s1 = [episode(1), episode(2)];
    advance(6 * 60_000);
    expect(ids(await service.carryOn({}))).toEqual(['plex:e2']);
  });
});

describe('a catalog that hangs', () => {
  it('carry on, recent, history and continue all answer within their deadline, also after one another', async () => {
    const records = Array.from({ length: 60 }, (_, i) => row(`plex:m${i}`, 2));
    const plays = async () => records.slice(0, 20).map(({ progress }, i) => ({
      contentId: progress.contentId, deviceId: `fleet:tv${i}`, startedAt: '2026-10-03T03:00:00Z', localTime: '2026-10-02 20:00:00',
    }));
    const { service } = build({
      records, plays, getItem: never, over: { clock: { now: () => Date.now() }, describeTimeoutMs: 100, carryOnDeadlineMs: 300 },
    });
    vi.useFakeTimers({ now: Date.parse('2026-10-03T03:00:00Z') });
    try {
      const timed = async (read) => {
        const started = Date.now();
        let took = null;
        const answer = read().then((value) => { took = Date.now() - started; return value; });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(took).not.toBeNull();
        expect(took).toBeLessThanOrEqual(310);
        return answer;
      };
      // All at once, then again while what the first ones left behind is still queued.
      for (let round = 0; round < 2; round++) {
        const started = Date.now();
        const took = [];
        const reads = [service.carryOn({}), service.recent({}), service.history({}), service.continueListening({})];
        reads.forEach((read) => read.then((value) => took.push([Date.now() - started, value.degraded])));
        await vi.advanceTimersByTimeAsync(320);
        expect(took).toHaveLength(4);
        for (const [ms, degraded] of took) { expect(ms).toBeLessThanOrEqual(310); expect(degraded).toBe(true); }
      }
      await timed(() => service.recent({}));
    } finally { vi.useRealTimers(); }
  });

  it('an item that never answers is asked again in time, with no change by a person', async () => {
    const { service, deps, advance } = build({ records: [row('plex:a', 2)], getItem: never, over: { describeTimeoutMs: 20, carryOnDeadlineMs: 40 } });
    expect((await service.carryOn({})).degraded).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 60));
    advance(2 * 60_000);
    deps.contentCatalog.getItem.mockImplementation(async (_r, id) => film(id));
    expect(await service.carryOn({})).toMatchObject({ degraded: false, items: [{ title: 'Film plex:a' }] });
  });
});

describe('an item nobody can name yet', () => {
  const slow = (id) => (id === 'plex:b' ? never() : Promise.resolve(film(id)));
  it('an entry whose lookup timed out is left out and counted as unresolved', async () => {
    const { service } = build({ getItem: (_r, id) => slow(id), over: { describeTimeoutMs: 30 } });
    const answer = await service.carryOn({});
    expect(ids(answer)).toEqual(['plex:a']);
    expect(answer).toMatchObject({ unresolved: 1, degraded: true });
  });

  it('is a row again when its lookup has answered', async () => {
    let arrive;
    const { service } = build({ over: { describeTimeoutMs: 30 }, getItem: (_r, id) => (id === 'plex:b' ? new Promise((resolve) => { arrive = resolve; }) : Promise.resolve(film(id))) });
    await service.carryOn({});
    arrive(film('plex:b'));
    await settle();
    const later = await service.carryOn({});
    expect(ids(later)).toEqual(['plex:a', 'plex:b']);
    expect(later).toMatchObject({ unresolved: 0, degraded: false });
  });

  it('the title the ledger wrote of its play is enough to show it', async () => {
    const plays = async () => [{ contentId: 'plex:b', title: 'Written film', kind: 'movie', startedAt: '2026-10-01T20:00:00Z' }];
    const known = await build({ getItem: (_r, id) => slow(id), plays, over: { describeTimeoutMs: 30 } }).service.carryOn({});
    expect(known.items.map((item) => item.title)).toEqual(['Film plex:a', 'Written film']);
    expect(known.unresolved).toBe(0);
  });

  it('one the library no longer has is left out and not waited for', async () => {
    const { service } = build({ getItem: async (_r, id) => (id === 'plex:b' ? null : film(id)) });
    const answer = await service.carryOn({});
    expect(ids(answer)).toEqual(['plex:a']);
    expect(answer).toMatchObject({ unresolved: 0, degraded: false });
  });

  it('one the rules leave out anyway is not counted, nor are more than there is room for', async () => {
    const records = [row('plex:a', 2), row('plex:b', 1, { playhead: 7190 }), row('plex:c', 1), row('plex:d', 1)];
    const { service } = build({ records, getItem: (_r, id) => (id === 'plex:a' ? Promise.resolve(film(id)) : never()), over: { describeTimeoutMs: 30 } });
    expect((await service.carryOn({})).unresolved).toBe(2);
    expect((await service.carryOn({ limit: 2 })).unresolved).toBe(1);
  });
});

describe('a source that cannot be read', () => {
  it('keeps what it last said, whether the read fails or comes back empty, and says to ask again', async () => {
    const { service, deps, state } = build();
    await service.carryOn({});
    const last = { degraded: true, items: [{ contentId: 'plex:a' }, { contentId: 'plex:b' }] };
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    expect(await service.carryOn({})).toMatchObject(last);
    state.records = [];
    expect(await service.carryOn({})).toMatchObject(last);
    // A removal made meanwhile still counts.
    await service.removeFromList(undefined, 'plex:a');
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
  });

  it('with nothing said yet, the failure is the answer', async () => {
    const { service, deps } = build();
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    await expect(service.carryOn({})).rejects.toThrow('disk');
    expect(ids(await service.carryOn({}))).toEqual(['plex:a', 'plex:b']);
  });

  it('a ledger that cannot be read keeps what it last said', async () => {
    const plays = vi.fn(async () => [{
      contentId: 'plex:a', deviceId: 'fleet:tv', startedAt: '2026-10-03T03:00:00Z', localTime: '2026-10-02 20:00:00', context: { surface: 'fitness' },
    }]);
    const { service } = build({ plays });
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
    plays.mockRejectedValue(new Error('disk'));
    expect(await service.carryOn({})).toMatchObject({ degraded: true, items: [{ contentId: 'plex:b' }] });
  });
});

describe('the ledger window', () => {
  it('an app\'s play counts however many plays came after it', async () => {
    const app = { contentId: 'plex:a', deviceId: 'fleet:tv', startedAt: '2026-09-13T03:00:00Z', localTime: '2026-09-12 20:00:00', context: { surface: 'fitness' } };
    const later = Array.from({ length: 6000 }, (_, i) => ({ contentId: `plex:song${i}`, deviceId: 'fleet:tv', startedAt: '2026-10-01T03:00:00Z', localTime: '2026-09-30 20:00:00' }));
    const { service } = build({ plays: async (query) => selectPlays([app, ...later], query) });
    expect(ids(await service.carryOn({}))).toEqual(['plex:b']);
  });
});

describe('what is on now', () => {
  it('is read on every request', async () => {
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
    // Four that were waited for, two behind the answer.
    expect(deps.contentCatalog.getItem.mock.calls.filter(([, id]) => id.startsWith('video-site:'))).toHaveLength(6);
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

  it('warming never throws, and the first visit after it finds every title', async () => {
    const { service, deps } = build();
    deps.progressMemory.listAllProgress.mockRejectedValueOnce(new Error('disk'));
    await expect(service.warmCarryOn()).resolves.toBeUndefined();
    await service.warmCarryOn();
    deps.contentCatalog.getItem.mockClear();
    expect(await service.carryOn({})).toMatchObject({ degraded: false, items: [{ title: 'Film plex:a' }, { title: 'Film plex:b' }] });
    expect(deps.contentCatalog.getItem).not.toHaveBeenCalled();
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
