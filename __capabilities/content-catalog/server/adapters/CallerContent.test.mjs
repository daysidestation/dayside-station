import { describe, expect, it, vi } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../iam/server/public.mjs';
import { ContentSourceRegistry } from './ContentSourceRegistry.mjs';
import { createCallerContent, limitFactsOf } from './CallerContent.mjs';

const source = (name, extra = {}) => ({ source: name, prefixes: [{ prefix: name }], getItem: async () => null, getList: async () => [], resolvePlayables: async () => [], ...extra });
const limits = (rules, labels = []) => ({ labels, decide: (facts) => decideContent([rules], facts) });
const pg = limits({ maxRating: 'PG' });
const noScary = limits({ blockLabels: ['scary'] }, ['scary']);

function setup({ deadline, looksUp } = {}) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(source('films'), { category: 'media' });
  registry.register(source('byid', { limitFactsById: true, contentFactsFor: looksUp ?? (async (items) => new Map(items.map((item) => [item, { rating: item.id === 'byid:1' ? 'G' : 'R', labels: [] }]))) }), { category: 'media' });
  const logger = { warn: vi.fn() };
  const caller = createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, deadline, logger });
  const ask = async (access, rows, how) => (await runWithContentAccess(access, () => caller.permitted(rows, how))).map(({ id }) => id);
  return { caller, ask, logged: () => logger.warn.mock.calls.map(([, data]) => data) };
}
const film = (id, contentRating, labels) => ({ id, facts: { contentRating, ...(labels ? { labels } : {}) } });

describe('caller content', () => {
  it('returns every row to a caller without limits, and only the allowed ones, in order, to one with them', async () => {
    const { ask } = setup();
    const rows = [film('films:g', 'G'), film('films:r', 'R'), film('films:pg', 'PG')];
    expect(await ask(null, rows)).toEqual(['films:g', 'films:r', 'films:pg']);
    expect(await ask(pg, rows)).toEqual(['films:g', 'films:pg']);
    expect(await ask(noScary, [film('films:a', 'G', ['Scary']), film('films:b', 'R', [])])).toEqual(['films:b']);
  });

  it('hides a row of an unknown source, and one whose facts nobody has', async () => {
    const { ask } = setup();
    expect(await ask(noScary, [film('gone:1', 'G'), { id: 'films:1' }, film('films:2', 'G')])).toEqual(['films:2']);
    expect(await ask(noScary, [{ id: 'films:1' }, { id: 'films:2' }], {
      factsFor: async (id) => { if (id === 'films:1') throw new Error('unreachable'); return { labels: [] }; },
    })).toEqual(['films:2']);
  });

  it('asks a source that knows its facts by id, and hides its rows when it fails or hangs, no one else\'s', async () => {
    expect(await setup().ask(pg, [{ id: 'byid:1' }, { id: 'byid:2' }])).toEqual(['byid:1']);
    const rows = [{ id: 'byid:1' }, film('films:g', 'G')];
    expect(await setup({ looksUp: async () => { throw new Error('down'); } }).ask(pg, rows)).toEqual(['films:g']);
    const deadline = (work) => Promise.race([work, new Promise((_, reject) => { setTimeout(() => reject(new Error('late')), 20); })]);
    expect(await setup({ looksUp: () => new Promise(() => {}), deadline }).ask(pg, rows)).toEqual(['films:g']);
  });

  it('logs which source gave no answer and whether time ran out, and names no title', async () => {
    const down = new Error('no answer for films:1');
    const failing = setup({ looksUp: async () => { throw down; } });
    await failing.ask(pg, [{ id: 'byid:1' }]);
    expect(failing.logged()).toEqual([{ source: 'byid', reason: 'failed' }]);
    const deadline = (work) => Promise.race([work, new Promise((_, reject) => { setTimeout(() => reject(new Error('late')), 20); })]);
    const hanging = setup({ looksUp: () => new Promise(() => {}), deadline });
    await hanging.ask(pg, [{ id: 'byid:1' }]);
    expect(hanging.logged()).toEqual([{ source: 'byid', reason: 'timeout' }]);
    const facts = setup();
    await facts.ask(noScary, [{ id: 'films:1' }], { factsFor: async () => { throw down; } });
    expect(facts.logged()).toEqual([{ source: 'films', reason: 'failed' }]);
  });

  it('runs a shared read without the caller\'s limits, and puts them back after', async () => {
    const { caller } = setup();
    await runWithContentAccess(pg, async () => {
      expect(caller.limited()).toBe(true);
      expect(await caller.unrestricted(async () => { await null; return caller.limited(); })).toBe(false);
      expect(caller.limited()).toBe(true);
    });
  });

  it('keeps what limits read of an item and nothing else', () => {
    expect(limitFactsOf({ id: 'films:1', title: 'Secret', metadata: { contentRating: 'R', parentId: '7', seriesId: 's', labels: ['x'] } }))
      .toEqual({ contentRating: 'R', parentId: '7', labels: ['x'], metadata: { seriesId: 's' } });
  });
});
