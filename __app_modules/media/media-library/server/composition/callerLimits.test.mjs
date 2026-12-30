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

const RATED = { 'films:r': 'R', 'films:g': 'G' };
const film = (id) => (RATED[id] ? { id, title: `Title ${id}`, thumbnail: `/t/${id}`, metadata: { type: 'movie', contentRating: RATED[id] } } : null);
const child = { labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) };
const as = (access, fn) => runWithContentAccess(access, fn);
const adult = null;

function house() {
  let now = Date.parse('2026-10-03T03:00:00Z');
  const source = { source: 'films', prefixes: [{ prefix: 'films' }], getItem: vi.fn(async (id) => film(id)), getList: async () => [], resolvePlayables: async () => [] };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(source, { category: 'media' });
  let favourites = [];
  const started = (id, at) => ({ contentId: id, title: `Title ${id}`, kind: 'movie', deviceId: 'fleet:tv', startedAt: at, localTime: at.replace('T', ' ').slice(0, 19) });
  const playLedger = { plays: async () => [started('films:r', '2026-10-03T01:00:00Z'), started('films:g', '2026-10-02T01:00:00Z')] };
  const spot = (id, day) => ({ namespaceId: 'films', progress: { contentId: id, playhead: 2400, duration: 7200, lastPlayed: `2026-10-0${day} 18:00:00` } });
  const memory = new HouseholdMediaMemoryService({
    progressMemory: { listAllProgress: async () => [spot('films:r', 2), spot('films:g', 1)] },
    listsStore: { loadRemoved: async () => ({}), loadFavourites: async () => favourites, saveFavourites: async (next) => { favourites = next; } },
    contentCatalog: { resolveSource: (name, id) => ({ name, id }), getItem: (_r, id) => registry.get('films').getItem(id), getList: async () => [] },
    markContentWatched: null, playLedger, clock: { now: () => now }, nowTimestamp: () => '2026-10-02 21:00:00', logger: { info() {}, warn() {}, debug() {} },
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess }),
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
