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
function house({ file, queries, saved = {}, source = {} }) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({ source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [], ...source }, { category: 'media' });
  const at = { now: Date.parse('2026-12-10T12:00:00Z'), date: '2026-12-10' };
  const orders = new Map(Object.entries(saved));
  const store = {
    load: vi.fn(async () => { if (file instanceof Error) throw file; return typeof file === 'string' ? file : { tabs: null, ...file }; }),
    loadShelf: vi.fn(async (_, id) => orders.get(id) ?? null),
    saveShelf: vi.fn(async (_, id, shelf) => { orders.set(id, structuredClone(shelf)); }),
  };
  const limitsWhenBuilt = [];
  const lines = {};
  const catalog = {
    titlesOf: vi.fn(async (name) => {
      limitsWhenBuilt.push(currentContentAccess());
      const found = queries[name];
      return (typeof found === 'function' ? await found() : found) ?? null;
    }),
    describe: vi.fn(async (ids) => ({ titles: ids.map((id) => film(id.split(':')[1])), failed: [], missing: [], lines: [] })),
    fillOf: vi.fn((name) => (queries[name] ? { lines: lines[name] ?? [name], words: ['Chosen titles'] } : null)),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const start = () => new DisplaysService({
    store, queries: catalog, logger, clock: () => at.now, nowLocal: () => `${at.date} 12:00:00`,
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger }),
  });
  const warned = (event) => logger.warn.mock.calls.filter(([name]) => name === event).map(([, data]) => data);
  return { registry, service: start(), start, at, store, orders, catalog, limitsWhenBuilt, warned, setFile: (next) => { file = next; }, setLines: (name, next) => { lines[name] = next; }, queries };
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
      date: '2026-12-10', pending: false, tab: 'first', tabs: [{ id: 'first', name: 'First' }, { id: 'both', name: 'Both' }],
      displays: [{ id: 'a', name: 'Shelf A', note: null, rows: 1, total: 2, titles: [drawn, { ...drawn, id: 'films:2', title: 'Film 2', art: { url: '/2.jpg', shape: 'tall' } }] }],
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
    expect(await house({ file: { displays: [] }, queries: {} }).service.page()).toEqual({ date: '2026-12-10', pending: false, tab: null, tabs: [], displays: [] });
  });

  it('leaves out a shelf and a tab with nothing in them', async () => {
    const { service } = house({ file: two, queries: { qa: answer([]), qb: answer(films(1, 1)) } });
    const page = await service.page();
    expect([page.tab, page.tabs.map(({ id }) => id), page.displays.map(({ id }) => id)]).toEqual(['both', ['both'], ['b']]);
  });

  it('a file that cannot be read any more: as it was, and said once per change what is wrong in it', async () => {
    const home = house({ file: { ...two, tabs: [{ id: 'first', displays: ['a', 'gone'] }] }, queries: { qa: answer(films(1, 1)), qb: answer(films(2, 2)) } });
    await home.service.page(); await home.service.page();
    expect(home.warned('media.displays.tab_problems')).toHaveLength(1);
    home.setFile(new Error('bad file'));
    for (let i = 0; i < 2; i += 1) expect((await home.service.page()).displays).toHaveLength(1);
    expect(home.warned('media.displays.file_unreadable')).toEqual([{ householdId: null, error: 'bad file', kept: true }]);
    await expect(house({ file: new Error('bad file'), queries: {} }).service.page()).rejects.toThrow('bad file');
  });
});

describe('a file edited by hand', () => {
  it('a display or tab with something wrong in it takes nothing else down, and is named in the log', async () => {
    const home = house({
      file: {
        tabs: [{ id: 'first', name: 'First', displays: 'a' }, { id: 'bad', displays: 5 }, 'x', { id: 'both', name: 'Both', displays: ['b', 'c', 'd'] }],
        displays: [{ id: 'a', query: 'qa', leaveOut: 'films:1', pins: 5 }, { id: 'b', query: 'qb', pins: 'films:3' }, { id: 'c', query: { x: 1 } }, { id: 'd', query: 'qa', up: 'winter' }, null],
      },
      queries: { qa: answer(films(1, 2)), qb: answer(films(2, 3)) },
    });
    const page = await home.service.page();
    expect([page.tabs.map(({ id }) => id), page.displays.map(ids)]).toEqual([['first', 'both'], [['films:2']]]);
    expect((await home.service.page({ tab: 'both' })).displays.map(ids)).toEqual([['films:3', 'films:2']]);
    const [{ problems }] = home.warned('media.displays.file_problems');
    expect(problems.map(({ id }) => id)).toEqual(expect.arrayContaining(['a', 'c', 'display 5', 'tab 3']));
    const named = home.warned('media.displays.tab_problems').flatMap(({ problems: some }) => some.map(({ id }) => id));
    expect(named).toContain('d');
    expect(home.warned('media.displays.file_problems')).toHaveLength(1);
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

  it('a check with no answer is pending, never an empty page, and names nothing it does not know', async () => {
    let answers = false;
    const file2 = { tabs: [{ id: 'first', name: 'First', displays: ['a'] }, { id: 'both', name: 'Both', displays: ['b'] }], displays: two.displays };
    const home = house({ file: file2, queries: { qa: answer(films(1, 2)), qb: answer(films(3, 4)) }, source: {
      contentFactsFor: async (items) => { if (!answers) throw new Error('no answer'); return new Map(items.map((item) => [item, { rating: 'G', labels: [] }])); },
    } });
    expect((await home.service.page()).pending).toBe(false);
    expect(await child(() => home.service.page())).toEqual({ date: '2026-12-10', pending: true, tab: null, tabs: [], displays: [] });
    expect(await child(() => home.service.display({ id: 'a' }))).toEqual({ date: '2026-12-10', id: 'a', pending: true });
    answers = true;
    const page = await child(() => home.service.page());
    expect([page.pending, page.tab, page.tabs.length, page.displays[0].total]).toEqual([false, 'first', 2, 2]);
    expect((await child(() => home.service.display({ id: 'a' }))).pending).toBe(false);
  });

  it('one source with no answer: the shelves of the others are there, and the page is pending', async () => {
    const home = house({ file: { displays: two.displays }, queries: { qa: answer([film(1), { ...film(2), id: 'slow:2' }]), qb: answer(films(3, 4)) } });
    home.registry.register({ source: 'slow', prefixes: [{ prefix: 'slow' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [], contentFactsFor: async () => { throw new Error('late'); } }, { category: 'media' });
    const page = await child(() => home.service.page());
    expect([page.pending, page.tab, page.displays.map(({ id }) => id)]).toEqual([true, 'all', ['b']]);
  });

  it('while a source gives no answer, a display with only hidden titles and one that does not exist answer a limited caller alike', async () => {
    let answers = false;
    const home = house({
      file: { displays: [...two.displays, { id: 'over', query: 'qa', up: { from: '06-01', to: '06-30' } }] },
      queries: { qa: answer([film(1, 'R')]), qb: answer([{ ...film(2, 'R'), id: 'slow:2' }]) },
    });
    home.registry.register({ source: 'slow', prefixes: [{ prefix: 'slow' }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [],
      contentFactsFor: async (items) => { if (!answers) throw new Error('late'); return new Map(items.map((item) => [item, { rating: 'R', labels: [] }])); } }, { category: 'media' });
    await home.service.warm();
    const all = ['a', 'b', 'over', 'nothing'];
    const each = (as) => Promise.all(all.map((id) => as(() => home.service.display({ id }))));
    expect(await each(child)).toEqual(all.map((id) => ({ date: '2026-12-10', id, pending: true })));
    expect((await each((ask) => ask())).map((shown) => shown?.total ?? null)).toEqual([1, 1, null, null]);
    answers = true;
    expect(await each(child)).toEqual([null, null, null, null]);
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
      date: '2026-12-10', id: 'a', pending: false, name: 'Shelf A', note: null, filledWith: ['Chosen titles'], order: expect.any(String), total: 70, skip: 60, take: 60,
      titles: films(61, 70).map(({ id }) => id),
    });
    const small = await child(() => service.display({ id: 'a', skip: 0, take: 2 }));
    expect([small.total, ids(small)]).toEqual([69, ['films:2', 'films:3']]);
    expect(ids(await child(() => service.display({ id: 'a', skip: 68, take: 5 })))).toEqual(['films:70']);
    expect((await service.display({ id: 'a', skip: 500 })).titles).toEqual([]);
  });

  it('a new week, a new title or a title left out between two pages: the pages are of one order', async () => {
    const display = { id: 'a', query: 'qa', turn: 'weekly' };
    const queries = { qa: answer(films(1, 70)) };
    const home = house({ file: { displays: [display] }, queries });
    const first = await home.service.display({ id: 'a' });
    home.at.date = '2026-12-14';
    const second = await home.service.display({ id: 'a', skip: 60, order: first.order });
    expect(second.order).toBe(first.order);
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(70);
    const turned = await home.service.display({ id: 'a' });
    expect(turned.order).not.toBe(first.order);
    expect(ids(turned)).not.toEqual(ids(first));

    queries.qa = answer(films(1, 71));
    home.at.now += 6 * HOUR;
    await home.service.display({ id: 'a' }); await settled();
    expect((await home.service.display({ id: 'a' })).total).toBe(71);
    const left = ids(turned)[0];
    home.setFile({ displays: [{ ...display, leaveOut: [left] }] });
    const [again, rest] = [await home.service.display({ id: 'a', order: turned.order }), await home.service.display({ id: 'a', skip: 60, order: turned.order })];
    expect(ids(again)).not.toContain(left);
    expect(new Set([...ids(again), ...ids(rest)]).size).toBe(69);
  });

  it('an order no longer kept, or one never given, is refused; one that did not change keeps its mark', async () => {
    const home = house({ file: { displays: [{ id: 'a', query: 'qa', turn: 'daily' }] }, queries: { qa: answer(films(1, 70)), qz: answer(films(5, 9)) } });
    const { order } = await home.service.display({ id: 'a' });
    home.at.now += 6 * HOUR;
    await home.service.display({ id: 'a' }); await settled();
    expect((await home.service.display({ id: 'a' })).order).toBe(order);
    const changed = { code: 'ORDER_CHANGED' };
    await expect(home.service.display({ id: 'a', order: 'other' })).rejects.toMatchObject(changed);
    home.at.date = '2026-12-11';
    await home.service.display({ id: 'a' });
    home.at.now += 29 * 60_000;
    expect((await home.service.display({ id: 'a', order })).order).toBe(order);
    home.at.now += 60_000;
    await expect(home.service.display({ id: 'a', order })).rejects.toMatchObject(changed);
    const now = await home.service.display({ id: 'a' });
    home.setFile({ displays: [{ id: 'a', query: 'qz' }] });
    await expect(home.service.display({ id: 'a', order: now.order })).rejects.toMatchObject(changed);
  });

  it('the mark is of the titles the caller may see: a hidden one that comes or goes does not change it', async () => {
    const queries = { qa: answer([...films(1, 70), film(80, 'R')]) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    const small = await child(() => home.service.display({ id: 'a' }));
    const adult = await home.service.display({ id: 'a' });
    expect(small.order).not.toBe(adult.order);
    queries.qa = answer([film(81, 'R'), ...films(1, 70)]);
    home.at.now += 6 * HOUR;
    await home.service.display({ id: 'a' }); await settled();
    expect((await child(() => home.service.display({ id: 'a' }))).order).toBe(small.order);
    expect((await home.service.display({ id: 'a' })).order).not.toBe(adult.order);

    // Each goes on in the order they began, by their own mark.
    queries.qa = answer(films(2, 71));
    home.at.now += 6 * HOUR;
    await home.service.display({ id: 'a' }); await settled();
    const rest = await child(() => home.service.display({ id: 'a', skip: 60, order: small.order }));
    expect([rest.order, rest.total, ids(rest)]).toEqual([small.order, 70, films(61, 70).map(({ id }) => id)]);
  });

  it('a caller with nothing in it is told that, whatever mark they send', async () => {
    const { service } = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries: { qa: answer([film(1, 'R')]) } });
    expect(await child(() => service.display({ id: 'a', order: 'x' }))).toBeNull();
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
    expect(home.catalog.titlesOf.mock.calls).toEqual([['qb', { display: 'b' }], ['qa', { display: 'a' }]]);
    await home.service.page({ tab: 't2' });
    expect(home.catalog.titlesOf).toHaveBeenCalledTimes(2);
  });

  it('keeps every title of the query, and answers from it after a restart', async () => {
    const home = house({ file: { displays: [{ id: 'a', query: 'qa', pins: ['films:3', 'films:9'], leaveOut: ['films:2'] }] }, queries: { qa: answer(films(1, 30)) } });
    await home.service.page();
    const kept = home.orders.get('a');
    expect(kept.titles.map(({ id }) => id)).toEqual(films(1, 30).map(({ id }) => id));
    expect(kept.titles[0].facts).toEqual({ contentRating: 'G' });
    const again = home.start();
    const { displays } = await again.page();
    expect([displays[0].total, ids(displays[0]).slice(0, 4)]).toEqual([29, ['films:3', 'films:9', 'films:1', 'films:4']]);
    await settled();
    expect(home.catalog.titlesOf).toHaveBeenCalledTimes(1);
  });

  it('is read again after six hours; what was there is served meanwhile', async () => {
    const queries = { qa: answer(films(1, 2)) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    const total = async () => { const { displays } = await home.service.page(); await settled(); return displays[0].total; };
    expect(await total()).toBe(2);
    queries.qa = answer(films(1, 5));
    home.at.now += 5 * HOUR;
    expect([await total(), await total()]).toEqual([2, 2]);
    home.at.now += HOUR;
    expect([await total(), await total()]).toEqual([2, 5]);
  });

  it('turns with the week, and takes a title left out or a pin it knows, at once and without a source', async () => {
    const display = { id: 'a', query: 'qa', turn: 'weekly' };
    const home = house({ file: { displays: [display] }, queries: { qa: answer(films(1, 30)) } });
    const faces = async () => { const { displays } = await home.service.page(); await settled(); return ids(displays[0]); };
    const before = await faces();
    home.at.date = '2026-12-13';
    expect(await faces()).toEqual(before);
    home.at.date = '2026-12-14';
    expect(await faces()).not.toEqual(before);
    home.setFile({ displays: [{ ...display, leaveOut: [(await faces())[0]] }] });
    expect((await home.service.page()).displays[0].total).toBe(29);
    expect(home.catalog.titlesOf).toHaveBeenCalledTimes(1);
    home.setFile({ displays: [{ ...display, pins: ['films:17'] }] });
    expect((await faces())[0]).toBe('films:17');
    home.setFile({ displays: [{ ...display, pins: ['films:99'] }] });
    await faces();
    expect((await faces())[0]).toBe('films:99');
  });

  it('never shows the titles of another query, or of its old lines, under its name', async () => {
    for (const bad of [answer([]), { ...answer([]), failed: [down] }, () => { throw new Error('broken'); }, null]) {
      const home = house({ file: { displays: [{ id: 'a', query: 'qa' }, { id: 'b', query: 'qb' }] }, queries: { qa: answer(films(1, 5)), qb: answer(films(8, 8)), qz: bad } });
      await home.service.page();
      home.setFile({ displays: [{ id: 'a', query: 'qz' }, { id: 'b', query: 'qb' }] });
      expect((await home.service.page()).displays.map(({ id }) => id)).toEqual(['b']);
      expect((await home.start().page()).displays.map(({ id }) => id)).toEqual(['b']);
    }
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries: { qa: answer(films(1, 5)) } });
    await home.service.page();
    home.queries.qa = answer(films(6, 7));
    home.setLines('qa', ['another list']);
    home.at.now += 60_000;
    expect(ids((await home.service.page()).displays[0])).toEqual(['films:6', 'films:7']);
  });

  it('writes its file only when something in it changed, a restart between or not', async () => {
    const queries = { qa: answer(films(1, 5)) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa', turn: 'daily' }] }, queries });
    await home.service.page();
    for (const service of [home.service, home.start()]) {
      home.at.now += 6 * HOUR;
      home.at.date = '2026-12-11';
      await service.page(); await settled();
    }
    expect([home.catalog.titlesOf.mock.calls.length, home.store.saveShelf.mock.calls.length]).toEqual([3, 1]);
    queries.qa = answer(films(1, 6));
    home.at.now += 6 * HOUR;
    await home.service.page(); await settled();
    expect(home.store.saveShelf).toHaveBeenCalledTimes(2);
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
    expect(home.store.saveShelf).toHaveBeenCalledTimes(1);
    queries.qa = answer(films(1, 6));
    expect([await total(), await total()]).toEqual([5, 6]);
  });

  it('with no good order yet, what could be read is served and not saved', async () => {
    const queries = { qa: { ...answer(films(1, 1)), failed: [down] } };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    expect((await home.service.page()).displays[0].total).toBe(1);
    expect(home.store.saveShelf).not.toHaveBeenCalled();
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

  it('a pin set while a line is held back shows at once, and does not make the empty line believed', async () => {
    const queries = { qa: answer(films(1, 5), films(6, 7)) };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    const visit = async () => { const { displays } = await home.service.page(); await settled(); return displays[0]; };
    await visit();
    queries.qa = answer(films(1, 5), []);
    home.at.now += 6 * HOUR;
    await visit();
    home.at.now += HOUR;
    home.setFile({ displays: [{ id: 'a', query: 'qa', pins: ['films:99'] }] });
    await visit();
    const shelf = await visit();
    expect([shelf.total, ids(shelf)[0]]).toEqual([8, 'films:99']);
    home.at.now += 5 * HOUR;
    await visit();
    expect((await visit()).total).toBe(6);
    expect(home.warned('media.displays.line_emptied')).toHaveLength(1);
  });

  it('while a line is empty it is read again each hour, so what comes back is not hours late', async () => {
    const full = answer(films(1, 5), films(6, 7)), without = answer(films(1, 5), []);
    const queries = { qa: full };
    const home = house({ file: { displays: [{ id: 'a', query: 'qa' }] }, queries });
    const total = async () => { await home.service.page(); await settled(); return (await home.service.page()).displays[0].total; };
    await total();
    queries.qa = without;
    home.at.now += 6 * HOUR;
    expect(await total()).toBe(7);
    // Hourly readings do not make it believed any sooner.
    for (let hour = 1; hour < 6; hour += 1) { home.at.now += HOUR; expect(await total()).toBe(7); }
    home.at.now += HOUR;
    expect(await total()).toBe(5);
    queries.qa = full;
    home.at.now += HOUR;
    expect(await total()).toBe(7);
    const { calls } = home.catalog.titlesOf.mock;
    const before = calls.length;
    home.at.now += HOUR;
    await total();
    expect(calls.length).toBe(before);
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
