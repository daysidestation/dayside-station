/**
 * The household's remembered titles, asked for by people with different content limits.
 */
import { describe, expect, it, vi } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../../../__capabilities/iam/server/public.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { createCallerContent } from '../../../../../__capabilities/content-catalog/server/caller-content.mjs';
import { HouseholdMediaMemoryService } from '../application/HouseholdMediaMemoryService.mjs';
import { MediaPicksService } from '../application/MediaPicksService.mjs';
import { MediaSuggestionsService } from '../application/MediaSuggestionsService.mjs';
import { ScreenPlaybackService } from '../application/ScreenPlaybackService.mjs';
import { RoutineCatalogService } from '../application/RoutineCatalogService.mjs';
import { RoutineHistoryService } from '../application/RoutineHistoryService.mjs';
import { createMediaRouter } from '../api/media.mjs';
import express from 'express';
import request from 'supertest';

const RATED = { 'films:r': 'R', 'films:g': 'G' };
const film = (id) => (RATED[id] ? { id, title: `Title ${id}`, thumbnail: `/t/${id}`, metadata: { type: 'movie', contentRating: RATED[id] } } : null);
const child = { labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) };
const as = (access, fn) => runWithContentAccess(access, fn);
const adult = null;

const EPISODES = { 'films:e1': 'R', 'films:e2': 'G' };
const episode = (id) => ({ id, title: `Title ${id}`, metadata: { type: 'episode', contentRating: EPISODES[id], parentId: 's1', grandparentId: 'show' } });
const quietLog = { info() {}, warn() {}, debug() {}, error() {} };

function house({ plays = null, progress = null, titles = film, removed = {}, children = async () => [], deadline } = {}) {
  let now = Date.parse('2026-10-03T03:00:00Z');
  const source = { source: 'films', prefixes: [{ prefix: 'films' }], getItem: vi.fn(async (id) => titles(id)), getList: async () => [], resolvePlayables: async () => [] };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(source, { category: 'media' });
  let favourites = [];
  const started = (id, at) => ({ contentId: id, title: `Title ${id}`, kind: 'movie', deviceId: 'fleet:tv', startedAt: at, localTime: at.replace('T', ' ').slice(0, 19) });
  const playLedger = { plays: async () => plays ?? [started('films:r', '2026-10-03T01:00:00Z'), started('films:g', '2026-10-02T01:00:00Z')] };
  const spot = (id, day) => ({ namespaceId: 'films', progress: { contentId: id, playhead: 2400, duration: 7200, lastPlayed: `2026-10-0${day} 18:00:00` } });
  const memory = new HouseholdMediaMemoryService({
    progressMemory: { listAllProgress: async () => progress ?? [spot('films:r', 2), spot('films:g', 1)] },
    listsStore: { loadRemoved: async () => removed, loadFavourites: async () => favourites, saveFavourites: async (next) => { favourites = next; } },
    contentCatalog: { resolveSource: (name, id) => ({ name, id }), getItem: (_r, id) => registry.get('films').getItem(id), getList: children },
    markContentWatched: null, playLedger, clock: { now: () => now }, nowTimestamp: () => '2026-10-02 21:00:00', logger: { info() {}, warn() {}, debug() {} },
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, ...(deadline ? { deadline } : {}) }),
  });
  const quiet = { info() {}, warn() {}, debug() {} };
  const picks = new MediaPicksService({ memory, playLedger: null, nowLocal: () => '2026-10-02 21:00:00', clock: { now: () => now }, logger: quiet,
    library: { unwatched: async () => Object.keys(RATED).map((id) => ({ ...film(id), type: 'movie' })).filter(() => !currentContentAccess()), recentlyAdded: async () => [] } });
  const screens = new ScreenPlaybackService({ playLedger, memory, clock: { now: () => now }, logger: quiet });
  return { memory, source, picks, screens, suggestions: new MediaSuggestionsService({ memory, clock: { now: () => now }, logger: quiet }), advance: (ms) => { now += ms; }, favourites: () => favourites };
}

const answers = {
  'carry on': ({ memory }) => memory.carryOn({}),
  recent: ({ memory }) => memory.recent({}),
  history: ({ memory }) => memory.history({}),
  plays: ({ memory }) => memory.plays({}),
  'described titles': async ({ memory }) => [...await memory.describeMany(['films:r', 'films:g'])],
  suggestions: ({ suggestions }) => suggestions.suggest({}),
  'something for now': ({ picks }) => picks.picks({}),
  'played here': ({ screens }) => screens.playedHere({ deviceId: 'fleet:tv' }),
  'played earlier': ({ screens }) => screens.playedEarlier({ deviceId: 'fleet:tv' }),
};

describe.each(Object.entries(answers))('%s', (_name, read) => {
  it('an adult, then a child: the child is not told of the film the adult saw', async () => {
    const home = house();
    expect(JSON.stringify(await as(adult, () => read(home)))).toContain('Title films:r');
    const told = JSON.stringify(await as(child, () => read(home)));
    expect(told).not.toContain('films:r');
    expect(told).toContain('Title films:g');
  });

  it('a child, then an adult: the adult is told everything', async () => {
    const home = house();
    expect(JSON.stringify(await as(child, () => read(home)))).not.toContain('films:r');
    expect(JSON.stringify(await as(adult, () => read(home)))).toContain('Title films:r');
  });

  it('a stale memory read again on a child\'s visit stays whole for everyone', async () => {
    const home = house();
    await as(adult, () => read(home));
    home.advance(10 * 60_000);
    expect(JSON.stringify(await as(child, () => read(home)))).not.toContain('films:r');
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(JSON.stringify(await as(adult, () => read(home)))).toContain('Title films:r');
  });
});

describe('favourites keep the title they were saved with', () => {
  it('and show it only to those who may see the film', async () => {
    const home = house();
    await as(adult, () => home.memory.addFavourite(undefined, { id: 'films:r', kind: 'item' }));
    expect((await as(child, () => home.memory.listFavourites())).items).toEqual([]);
    const { item, items } = await as(child, () => home.memory.addFavourite(undefined, { id: 'films:r', kind: 'item' }));
    expect([item.title, items]).toEqual([null, []]);
    expect(home.favourites()[0].title).toBe('Title films:r');
    expect((await as(adult, () => home.memory.listFavourites())).items).toHaveLength(1);
  });
});

it('a source that cannot say what a child may see shows the child nothing', async () => {
  const home = house();
  home.source.getItem.mockImplementation(async () => { throw new Error('down'); });
  expect((await as(child, () => home.memory.recent({}))).items).toEqual([]);
});

describe('what a sitting, a list or a check says of the films left out', () => {
  const play = (id, minute) => {
    const at = new Date(Date.parse('2026-10-02T20:00:00Z') + minute * 60_000).toISOString();
    return { contentId: id, title: `Title ${id}`, kind: 'movie', parentId: 'films:box', deviceId: 'fleet:tv', startedAt: at, localTime: at.replace('T', ' ').slice(0, 19) };
  };
  const rated = (id) => ({ id, title: `Title ${id}`, metadata: { type: 'movie', contentRating: id === 'films:g' ? 'G' : 'R' } });

  it.each([['first', 0], ['last', 81]])('a sitting counts and times only the plays the child may see (the allowed one %s)', async (_when, at) => {
    const hidden = Array.from({ length: 80 }, (_, i) => play(`films:r${i}`, i + 1));
    const home = house({ plays: [...hidden, play('films:g', at)], titles: rated });
    const { sittings } = await as(child, () => home.memory.history({}));
    const seen = play('films:g', at);
    expect(sittings.map(({ count, startedAt, lastStartedAt, items }) => [count, startedAt, lastStartedAt, items.map((i) => i.contentId)]))
      .toEqual([[1, seen.startedAt, seen.startedAt, ['films:g']]]);
  });

  it.each(['recent', 'history'])('%s says when the check did not finish', async (name) => {
    const home = house({ deadline: () => Promise.reject(new Error('too slow')) });
    expect((await as(child, () => home.memory[name]({}))).degraded).toBe(true);
    expect((await as(adult, () => home.memory[name]({}))).degraded).toBe(false);
  });

  it('history says when titles could not be read to check them', async () => {
    const home = house();
    home.source.getItem.mockImplementation(async (id) => { if (id === 'films:g') throw new Error('timeout'); return film(id); });
    expect(await as(child, () => home.memory.history({}))).toMatchObject({ sittings: [], degraded: true });
  });

  it.each([
    ['a list the child may not see', 'films:r'], ['a list that cannot be judged', 'films:unknown'], ['a list with a name only', null],
  ])('%s is not named by a sitting, its label or a play', async (_what, id) => {
    const from = { kind: 'list', id, name: 'The secret list' };
    const home = house({ plays: [{ ...play('films:g', 0), context: { launchedFrom: from } }] });
    const { sittings } = await as(child, () => home.memory.history({}));
    expect(sittings).toMatchObject([{ kind: 'occasion', label: 'A household list', launchedFrom: { kind: 'list', id: null, name: null }, count: 1 }]);
    const { items } = await as(child, () => home.memory.plays({}));
    expect(items).toMatchObject([{ contentId: 'films:g', context: { launchedFrom: { kind: 'list', id: null, name: null } } }]);
    expect((await as(adult, () => home.memory.history({}))).sittings).toMatchObject([{ label: 'The secret list', launchedFrom: from }]);
    expect((await as(adult, () => home.memory.plays({}))).items[0].context.launchedFrom).toEqual(from);
  });

  it('a list the child may see keeps its name', async () => {
    const home = house({ plays: [{ ...play('films:g', 0), context: { launchedFrom: { kind: 'list', id: 'films:g', name: 'Saturday' } } }] });
    expect((await as(child, () => home.memory.history({}))).sittings[0].label).toBe('Saturday');
  });

  it('the removed list', async () => {
    const home = house({ removed: { 'films:r': { removedAt: 'x' }, 'films:g': { removedAt: 'x' } } });
    expect((await as(child, () => home.memory.listRemoved())).items.map((i) => i.id)).toEqual(['films:g']);
    expect((await as(adult, () => home.memory.listRemoved())).items).toHaveLength(2);
  });

  it('a next episode does not name the hidden one before it', async () => {
    const home = house({
      plays: [], titles: episode, children: async () => Object.keys(EPISODES).map(episode),
      progress: [{ namespaceId: 'films', progress: { contentId: 'films:e1', playhead: 7190, duration: 7200, lastPlayed: '2026-10-02 18:00:00' } }],
    });
    expect((await as(adult, () => home.memory.carryOn({}))).items).toMatchObject([{ contentId: 'films:e2', after: 'films:e1' }]);
    const { items } = await as(child, () => home.memory.carryOn({}));
    expect(items).toMatchObject([{ contentId: 'films:e2', after: null }]);
    expect(JSON.stringify(items)).not.toContain('films:e1');
  });

  it('what started the film on a screen', async () => {
    const home = house();
    home.memory.nowPlaying = async () => ({ list: [{ deviceId: 'fleet:tv', contentId: 'films:r' }] });
    const screens = new ScreenPlaybackService({
      playLedger: { plays: async () => [{ contentId: 'films:r', title: 'Title films:r', deviceId: 'fleet:tv', startedAt: '2026-10-03T02:59:00Z' }] },
      memory: home.memory, clock: { now: () => Date.parse('2026-10-03T03:00:00Z') }, logger: quietLog,
    });
    expect(JSON.stringify(await as(adult, () => screens.startedByAll()))).toContain('films:r');
    const told = await as(child, () => screens.startedByAll());
    expect(JSON.stringify(told)).not.toContain('films:r');
    expect(told.items[0].playing).toEqual({ contentId: null, title: null });
  });
});

describe('routines', () => {
  const run = (id, outcome = 'started') => ({
    at: '2026-10-03T01:00:00Z', routine: { id: 'r1', name: 'Evening' }, deviceId: 'fleet:tv', outcome,
    what: { key: 'play', value: id, contentId: id }, reason: outcome === 'failed' ? `Couldn't find ${id}` : null,
  });
  const routines = (runs) => {
    const home = house();
    const permittedIds = (ids) => home.memory.permittedIds(ids);
    const store = { load: async () => runs };
    const catalog = new RoutineCatalogService({ history: store, logger: quietLog, permittedIds });
    const playLedger = { plays: async () => runs.map((r) => ({ contentId: r.what.contentId, title: `Title ${r.what.contentId}`, deviceId: 'fleet:tv', startedAt: '2026-10-03T01:01:00Z' })) };
    return { catalog, history: new RoutineHistoryService({ store, catalog, playLedger, logger: quietLog, permittedIds,
      screens: { list: async () => ({ screens: [{ id: 'fleet:tv', name: 'TV' }], notSeenLately: [], retired: [] }) } }) };
  };

  it.each(['started', 'failed'])('a %s run is told, the film it asked for is not named', async (outcome) => {
    const { history, catalog } = routines([run('films:r', outcome)]);
    const all = async () => [await history.list({}), await history.flags({}), await catalog.listForCaller({})];
    expect(JSON.stringify(await as(adult, all))).toContain('films:r');
    const told = await as(child, all);
    expect(JSON.stringify(told)).not.toContain('films:r');
    expect(told[0].items).toMatchObject([{ routine: { name: 'Evening' }, outcome }]);
    expect(JSON.stringify(await as(adult, all))).toContain('films:r');
  });

  it('a film the caller may see is named', async () => {
    const { history } = routines([run('films:g')]);
    expect((await as(child, () => history.list({}))).items[0].played.title).toBe('Title films:g');
  });
});

describe('the household queue', () => {
  function queueApp(access) {
    const home = house();
    let stored = { position: 1, shuffle: false, repeat: 'off', volume: 1, shuffleOrder: [], items: [
      { queueId: 'a', contentId: 'films:r', title: 'Title films:r' }, { queueId: 'b', contentId: 'films:g', title: 'Title films:g' }] };
    const events = [];
    const app = express();
    app.use(express.json());
    app.use((_req, _res, next) => as(access, () => next()));
    app.use(createMediaRouter({
      mediaQueueService: { load: async () => stored, replace: async (queue) => { stored = queue; }, setPosition: async (position) => { stored = { ...stored, position }; return stored; } },
      createMediaQueue: (q) => ({ shuffleOrder: [], ...q }), mediaQueueEvents: { changed: (queue) => events.push(queue) },
      mediaSurfaceConfig: { get: () => ({}) }, householdMediaMemory: home.memory, logger: quietLog,
    }));
    return { app, events, stored: () => stored };
  }

  it('keeps the place of an item the caller may not see, and says nothing else of it', async () => {
    const { app } = queueApp(child);
    const { body } = await request(app).get('/queue');
    expect(body.position).toBe(1);
    expect(body.items).toMatchObject([{ queueId: 'a', hidden: true }, { queueId: 'b', contentId: 'films:g' }]);
    expect(JSON.stringify(body)).not.toContain('films:r');
    expect((await request(queueApp(adult).app).get('/queue')).body.items[0].contentId).toBe('films:r');
  });

  it('the screens and the store keep the whole queue when that caller changes it', async () => {
    const { app, events, stored } = queueApp(child);
    const moved = await request(app).patch('/queue/position').send({ position: 0 });
    expect(JSON.stringify(moved.body)).not.toContain('films:r');
    expect(events[0].items[0].contentId).toBe('films:r');
    const { body } = await request(app).get('/queue');
    const put = await request(app).put('/queue').send({ ...body, position: 1 });
    expect(JSON.stringify(put.body)).not.toContain('films:r');
    expect(stored().items.map((item) => item.contentId)).toEqual(['films:r', 'films:g']);
  });
});
