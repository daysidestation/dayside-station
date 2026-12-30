import { describe, expect, it, vi } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../../../__capabilities/iam/server/public.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { createCallerContent } from '../../../../../__capabilities/content-catalog/server/caller-content.mjs';
import { DisplaysService } from './DisplaysService.mjs';

const HOUR = 3_600_000;
const pg = { labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) };
const child = (fn) => runWithContentAccess(pg, fn);
const film = (n, contentRating = 'G') => ({
  id: `films:${n}`, title: `Film ${n}`, type: 'movie', parentTitle: null, art: { url: `/${n}.jpg`, shape: 'tall' }, facts: { contentRating },
});
const films = (from, to, rating) => Array.from({ length: to - from + 1 }, (_, i) => film(from + i, rating));
const answer = (...lines) => ({ title: 'x', titles: lines.flat(), lines: lines.map((held) => ({ type: 'list', count: held.length })), missing: [], failed: [] });
const down = { type: 'list', id: 'films:x', source: 'films', reason: 'unreachable' };
const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });

/** `queries`: query name → its answer, or a function giving one. */
function house({ file, queries, saved = {} }) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({ source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [] }, { category: 'media' });
  const at = { now: Date.parse('2026-12-10T12:00:00Z'), date: '2026-12-10' };
  const orders = new Map(Object.entries(saved));
  const store = {
    load: vi.fn(async () => { if (file instanceof Error) throw file; return { tabs: null, ...file }; }),
    loadOrder: vi.fn(async (_, id) => orders.get(id) ?? null),
    saveOrder: vi.fn(async (_, id, order) => { orders.set(id, structuredClone(order)); }),
  };
  const limitsWhenBuilt = [];
  const catalog = {
    titlesOf: vi.fn(async (name) => {
      limitsWhenBuilt.push(currentContentAccess());
      const found = queries[name];
      return (typeof found === 'function' ? await found() : found) ?? null;
    }),
    describe: vi.fn(async (ids) => ({ titles: ids.map((id) => film(id.split(':')[1])), failed: [], missing: [], lines: [] })),
    fillOf: vi.fn((name) => (queries[name] ? { lines: [name], words: ['Chosen titles'] } : null)),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const start = () => new DisplaysService({
    store, queries: catalog, logger, clock: () => at.now, nowLocal: () => `${at.date} 12:00:00`,
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger }),
  });
  const warned = (event) => logger.warn.mock.calls.filter(([name]) => name === event).map(([, data]) => data);
  return { service: start(), start, at, store, orders, catalog, limitsWhenBuilt, warned, setFile: (next) => { file = next; }, queries };
}
const ids = (shelf) => shelf.titles.map(({ id }) => id);
const two = {
  tabs: [{ id: 'first', name: 'First', displays: ['a'] }, { id: 'both', name: 'Both', displays: ['a', 'b'] }],
  displays: [{ id: 'a', name: 'Shelf A', query: 'qa' }, { id: 'b', name: 'Shelf B', query: 'qb' }],
};

describe('a tab', () => {
  it('answers the first tab, the asked one, or the first for one that is not up, with only what the page draws', async () => {
    const { service } = house({ file: { ...two, tabs: [...two.tabs, { id: 'over', up: { from: '06-01', to: '06-30' }, displays: ['a'] }] }, queries: { qa: answer(films(1, 2)), qb: answer(films(2, 3)) } });
    const { facts, ...drawn } = film(1);
    expect(await service.page()).toEqual({
      date: '2026-12-10', tab: 'first', tabs: [{ id: 'first', name: 'First' }, { id: 'both', name: 'Both' }],
      displays: [{ id: 'a', name: 'Shelf A', note: null, total: 2, titles: [drawn, { ...drawn, id: 'films:2', title: 'Film 2', art: { url: '/2.jpg', shape: 'tall' } }] }],
    });
    const both = await service.page({ tab: 'both' });
    expect([both.tab, both.displays.map(ids)]).toEqual(['both', [['films:1', 'films:2'], ['films:3']]]);
    expect(both.displays[1].total).toBe(2);
    expect((await service.page({ tab: 'over' })).tab).toBe('first');
    expect((await service.page({ tab: 'nothing' })).tab).toBe('first');
  });

  it('without tabs, one page with every display; without a file, an empty page', async () => {
    const all = await house({ file: { displays: two.displays }, queries: { qa: answer(films(1, 1)), qb: answer(films(2, 2)) } }).service.page();
    expect([all.tabs, all.displays.map(({ id }) => id)]).toEqual([[{ id: 'all', name: 'On display' }], ['a', 'b']]);
    expect(await house({ file: { displays: [] }, queries: {} }).service.page()).toEqual({ date: '2026-12-10', tab: null, tabs: [], displays: [] });
  });

  it('leaves out a shelf and a tab with nothing in them', async () => {
    const { service } = house({ file: two, queries: { qa: answer([]), qb: answer(films(1, 1)) } });
    const page = await service.page();
    expect([page.tab, page.tabs.map(({ id }) => id), page.displays.map(({ id }) => id)]).toEqual(['both', ['both'], ['b']]);
  });

  it('a file that cannot be read any more: as it was, and said once per change what is wrong in it', async () => {
    const home = house({ file: { ...two, tabs: [{ id: 'first', displays: ['a', 'gone'] }] }, queries: { qa: answer(films(1, 1)), qb: answer(films(2, 2)) } });
    await home.service.page(); await home.service.page();
    expect(home.warned('media.displays.file_problems')).toHaveLength(1);
    home.setFile(new Error('bad file'));
    expect((await home.service.page()).displays).toHaveLength(1);
    expect(home.warned('media.displays.file_unreadable')).toHaveLength(1);
    await expect(house({ file: new Error('bad file'), queries: {} }).service.page()).rejects.toThrow('bad file');
  });
});

describe('content limits', () => {
  const mixed = { qa: answer([film(1, 'R'), ...films(2, 30), film(31, 'R'), film(32)]), qb: answer([film(40, 'R')]) };
  const file = { ...two, tabs: [{ id: 'grown', name: 'Grown', displays: ['b'] }, ...two.tabs] };

  it('two people get their own titles, totals and tabs from one stored order, whoever came first', async () => {
    for (const first of ['child', 'adult']) {
      const home = house({ file, queries: mixed });
      if (first === 'child') await child(() => home.service.page({ tab: 'first' }));
      const adult = await home.service.page({ tab: 'first' });
      expect([adult.displays[0].total, adult.displays[0].titles[0].id, adult.tabs.map(({ id }) => id)]).toEqual([32, 'films:1', ['grown', 'first', 'both']]);
      const small = await child(() => home.service.page({ tab: 'grown' }));
      expect([small.tab, small.displays[0].total, small.displays[0].titles.length, small.displays[0].titles[0].id, small.tabs.map(({ id }) => id)])
        .toEqual(['first', 30, 12, 'films:2', ['first', 'both']]);
      expect(home.orders.get('a').titles).toHaveLength(32);
      expect(home.limitsWhenBuilt.every((access) => !access)).toBe(true);
      expect(home.catalog.titlesOf.mock.calls.filter(([name]) => name === 'qa')).toHaveLength(1);
    }
  });

  it('tells a limited caller nothing of what is hidden, stored facts or a failure', async () => {
    const home = house({ file, queries: { ...mixed, qa: { ...mixed.qa, failed: [down], missing: ['films:99'] } } });
    const said = JSON.stringify([await child(() => home.service.page()), await child(() => home.service.display({ id: 'a' }))]);
    for (const word of ['films:1"', 'films:31', 'films:40', 'films:99', 'facts', 'contentRating', 'failed', 'missing', 'lines', 'grown', 'Grown']) expect(said).not.toContain(word);
  });

  it('finds what is allowed far down a tab it is not opening', async () => {
    const home = house({ file: { ...two, tabs: [{ id: 'first', displays: ['a'] }, { id: 'deep', displays: ['b'] }] }, queries: { qa: answer(films(1, 1)), qb: answer([...films(100, 160, 'R'), film(161)]) } });
    await home.service.warm();
    expect((await child(() => home.service.page())).tabs.map(({ id }) => id)).toEqual(['first', 'deep']);
  });

  it('a title of an unknown source, or with no facts to go by, is hidden', async () => {
    const home = house({ file: { displays: two.displays }, queries: { qa: answer([{ ...film(1), id: 'gone:1' }, { ...film(2), facts: {} }, film(3)]), qb: answer([]) } });
    expect(ids((await child(() => home.service.page())).displays[0])).toEqual(['films:3']);
    expect(ids((await home.service.page()).displays[0])).toEqual(['gone:1', 'films:2', 'films:3']);
  });
});

describe('a display opened', () => {
  it('pages through its whole order, and through what a limited caller may see', async () => {
    const { service } = house({ file: two, queries: { qa: answer([film(1, 'R'), ...films(2, 70)]), qb: answer([]) } });
    const page = await service.display({ id: 'a', skip: 60 });
    expect({ ...page, titles: ids(page) }).toEqual({
      date: '2026-12-10', id: 'a', name: 'Shelf A', note: null, filledWith: ['Chosen titles'], total: 70, skip: 60, take: 60,
      titles: films(61, 70).map(({ id }) => id),
    });
    const small = await child(() => service.display({ id: 'a', skip: 0, take: 2 }));
    expect([small.total, ids(small)]).toEqual([69, ['films:2', 'films:3']]);
    expect(ids(await child(() => service.display({ id: 'a', skip: 68, take: 5 })))).toEqual(['films:70']);
    expect((await service.display({ id: 'a', skip: 500 })).titles).toEqual([]);
  });

  it('null alike for one that does not exist, is not up, or holds nothing for the caller', async () => {
    const { service } = house({
      file: { displays: [{ id: 'a', query: 'qa' }, { id: 'over', query: 'qa', up: { from: '06-01', to: '06-30' } }] }, queries: { qa: answer([film(1, 'R')]) },
    });
    expect(await service.display({ id: 'nothing' })).toBeNull();
    expect(await service.display({ id: 'over' })).toBeNull();
    expect(await child(() => service.display({ id: 'a' }))).toBeNull();
    expect((await service.display({ id: 'a' })).total).toBe(1);
  });
});

describe('building', () => {
  it('after a start: the first tab first, each display once, none on a tab that is not up', async () => {
    const home = house({
      file: { tabs: [{ id: 't1', displays: ['b'] }, { id: 't2', displays: ['a', 'b'] }, { id: 't3', hidden: true, displays: ['c'] }], displays: [...two.displays, { id: 'c', query: 'qc' }] },
      queries: { qa: answer(films(1, 1)), qb: answer(films(2, 2)), qc: answer(films(3, 3)) },
    });
    await home.service.warm();
    expect(home.catalog.titlesOf.mock.calls).toEqual([['qb'], ['qa']]);
    await home.service.page({ tab: 't2' });
    expect(home.catalog.titlesOf).toHaveBeenCalledTimes(2);
  });

  it('keeps the whole order, pins first and nothing left out, and answers from it after a restart', async () => {
    const home = house({ file: { displays: [{ id: 'a', query: 'qa', pins: ['films:3', 'films:9'], leaveOut: ['films:2'] }] }, queries: { qa: answer(films(1, 30)) } });
    await home.service.page();
    const kept = home.orders.get('a');
    expect(kept.titles.map(({ id }) => id)).toEqual(['films:3', 'films:9', 'films:1', ...films(4, 30).map(({ id }) => id).filter((id) => id !== 'films:9')]);
    expect(kept.titles[0].facts).toEqual({ contentRating: 'G' });
    const again = home.start();
    expect((await again.page()).displays[0].total).toBe(29);
    await settled();
    expect(home.catalog.titlesOf).toHaveBeenCalledTimes(1);
  });

  it('is built again after six hours, on its new week, and when it is edited; the old one is served meanwhile', async () => {
    const queries = { qa: answer(films(1, 2)), qz: answer(films(8, 8)) };
    const display = { id: 'a', query: 'qa', turn: 'weekly' };
    const home = house({ file: { displays: [display] }, queries });
    const total = async () => { const { displays } = await home.service.page(); await settled(); return displays[0].total; };
    expect(await total()).toBe(2);
    queries.qa = answer(films(1, 5));
    home.at.now += 5 * HOUR;
    expect([await total(), await total()]).toEqual([2, 2]);
    home.at.now += HOUR;
    expect([await total(), await total()]).toEqual([2, 5]);
    queries.qa = answer(films(1, 7));
    home.at.date = '2026-12-13';
    expect([await total(), await total()]).toEqual([5, 5]);
    home.at.date = '2026-12-14';
    expect([await total(), await total()]).toEqual([5, 7]);
    home.setFile({ displays: [{ ...display, leaveOut: ['films:1'] }] });
    // What is left out now is gone at once, before the display is built again.
    expect(await total()).toBe(6);
    home.setFile({ displays: [{ ...display, query: 'qz' }] });
    expect([await total(), await total()]).toEqual([6, 1]);
  });

  it('a source that fails never replaces a good order, and is tried again in minutes', async () => {
    const queries = { qa: answer(films(1, 5)) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    const total = async () => { const { displays } = await home.service.page(); await settled(); return displays[0]?.total; };
    await total();
    home.at.now += 6 * HOUR;
    for (const bad of [{ ...answer(films(1, 1)), failed: [down] }, () => { throw new Error('broken'); }, null]) {
      queries.qa = bad;
      expect([await total(), await total()]).toEqual([5, 5]);
      home.at.now += 5 * 60_000;
    }
    expect(home.store.saveOrder).toHaveBeenCalledTimes(1);
    queries.qa = answer(films(1, 6));
    expect([await total(), await total()]).toEqual([5, 6]);
  });

  it('with no good order yet, what could be read is served and not saved', async () => {
    const queries = { qa: { ...answer(films(1, 1)), failed: [down] } };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    expect((await home.service.page()).displays[0].total).toBe(1);
    expect(home.store.saveOrder).not.toHaveBeenCalled();
    queries.qa = answer(films(1, 3));
    home.at.now += 5 * 60_000;
    await home.service.page(); await settled();
    expect((await home.service.page()).displays[0].total).toBe(3);
  });

  it('a line of an unknown type holds nothing back', async () => {
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries: { qa: { ...answer(films(1, 2)), failed: [{ ...down, reason: 'unsupported' }] } } });
    await home.service.page();
    expect(home.orders.get('a').titles).toHaveLength(2);
  });

  it('a line that had titles and has none is believed when the next build finds the same, a restart between or not', async () => {
    const queries = { qa: answer(films(1, 5), films(6, 7)) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    await home.service.page();
    queries.qa = answer(films(1, 5), []);
    home.at.now += 6 * HOUR;
    await home.service.page(); await settled();
    expect((await home.service.page()).displays[0].total).toBe(7);
    expect(home.warned('media.displays.line_emptied')).toEqual([expect.objectContaining({ display: 'a', lines: [{ line: 1, type: 'list', had: 2 }] })]);
    const again = home.start();
    home.at.now += 6 * HOUR;
    await again.page(); await settled();
    expect((await again.page()).displays[0].total).toBe(5);
  });

  it('a line that comes back in time starts over', async () => {
    const full = answer(films(1, 2)), none = answer([]);
    const queries = { qa: full };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    for (const next of [full, none, full, none]) {
      queries.qa = next;
      await home.service.page(); await settled();
      home.at.now += 6 * HOUR;
    }
    expect((await home.service.page()).displays[0].total).toBe(2);
  });
});
