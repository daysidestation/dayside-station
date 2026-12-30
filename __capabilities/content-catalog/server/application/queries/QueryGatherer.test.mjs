import { describe, it, expect, vi } from 'vitest';
import { QueryGatherer } from './QueryGatherer.mjs';
import { QueryAnswers } from './QueryAnswers.mjs';
import { flat, titleNode } from '../../domain/queries/nodes.mjs';

const deadline = {
  run(work, { timeoutMs, message }) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  },
};
const moment = { now: new Date('2026-12-30T20:00:00Z'), timeZone: 'America/Los_Angeles', household: 'home' };
const t = (id) => titleNode({ id, art: { url: null, shape: 'tall' } });

const noLimits = { limited: () => false, permitted: async (rows) => rows, unrestricted: (work) => work() };

/** `kinds`: kind → what its `find` does with (entry, moment, options). */
function setup({ files, kinds = {}, readers = {}, limits, callerContent = noLimits } = {}) {
  const sources = {
    ids: { find: vi.fn(async ({ line }) => ({ nodes: line.ids.map(t), failed: [], missing: [] })) },
    ...Object.fromEntries(Object.entries(kinds).map(([kind, find]) => [kind, typeof find === 'function' ? { find: vi.fn(find) } : find])),
  };
  const logger = { warn: vi.fn(), debug: vi.fn() };
  const savedQueries = { getQuery: (name) => files[name] ?? null };
  const gatherer = new QueryGatherer({ sources, savedQueries, deadline, logger, limits });
  return { sources, logger, gatherer, answers: new QueryAnswers({ gatherer, readers, callerContent, logger, deadline }) };
}
const ids = (result) => flat(result.nodes).map(({ id }) => id);

describe('gather', () => {
  it('reads each entry through the source of its kind, all of a query in a query and of a group too', async () => {
    const { gatherer, answers, sources } = setup({ files: {
      top: { title: 'Top', items: [{ type: 'ids', ids: ['a'] }, { query: 'inner' }, { type: 'group', items: [{ type: 'ids', ids: ['c'] }] }] },
      inner: { title: 'Inner', items: [{ type: 'ids', ids: ['b'] }] },
    } });
    const gathered = await gatherer.gather('top', moment);
    expect(gathered.parts.map(({ entry, nodes }) => [entry.id, nodes.length])).toEqual([['top:0', 1], ['top:1', 0], ['top:2', 0]]);
    expect(gathered.parts[1].gathered.query.title).toBe('Inner');
    expect(ids(await answers.answer('top', moment))).toEqual(['a', 'b', 'c']);
    expect(sources.ids.find.mock.calls[0][1]).toBe(moment);
  });

  it('null for a query that does not exist; one inside another gives nothing and is named', async () => {
    const { gatherer, answers } = setup({ files: { top: { items: [{ query: 'gone' }] } } });
    expect(await gatherer.gather('gone', moment)).toBeNull();
    expect(await answers.answer('gone', moment)).toBeNull();
    expect(await answers.answer('top', moment)).toMatchObject({ nodes: [], missing: ['query:gone'], failed: [] });
  });

  it('a query that holds itself gives nothing there', async () => {
    const { answers } = setup({ files: { a: { items: [{ type: 'ids', ids: ['x'] }, { query: 'b' }] }, b: { items: [{ query: 'a' }] } } });
    const result = await answers.answer('a', moment);
    expect(ids(result)).toEqual(['x']);
    expect(result.failed).toEqual([{ type: 'query', id: 'query:a', source: 'query', reason: 'unsupported' }]);
  });

  it('does not read what does not stand today, and says when that ends', async () => {
    const { gatherer, answers, sources } = setup({ files: { q: { items: [{ type: 'ids', ids: ['a'], days: 'Sunday' }, { type: 'ids', ids: ['b'] }] } } });
    const gathered = await gatherer.gather('q', moment);
    expect(sources.ids.find).toHaveBeenCalledTimes(1);
    expect(gathered.until.toISOString()).toBe('2027-01-03T08:00:00.000Z');
    expect(ids(await answers.answer('q', moment))).toEqual(['b']);
  });

  it('a source that fails, or is late, empties only its own entry', async () => {
    const { answers } = setup({
      limits: { buildMs: 60 },
      files: { q: { items: [{ type: 'broken' }, { type: 'slow' }, { type: 'odd' }, { type: 'ids', ids: ['a'] }] } },
      kinds: {
        broken: async () => { throw new Error('no'); },
        slow: async (entry, _moment, { read }) => {
          const { reason } = await read('slow', () => new Promise(() => {}));
          return { nodes: [], missing: [], failed: [{ type: 'slow', id: null, source: 'slow', reason }] };
        },
      },
    });
    const result = await answers.answer('q', moment);
    expect(ids(result)).toEqual(['a']);
    expect(result.failed.map(({ type, reason }) => [type, reason])).toEqual([['broken', 'unreachable'], ['slow', 'timeout'], ['odd', 'unsupported']]);
  });

  it('until is the soonest a source says; a source that keeps its own order says so', async () => {
    const until = new Date('2026-12-30T21:00:00Z');
    const { gatherer, answers } = setup({
      files: { q: { items: [{ type: 'own' }, { type: 'ids', ids: [] }] }, sunday: { items: [{ type: 'own', days: 'Sunday' }] } },
      kinds: { own: { ordered: true, find: async () => ({ nodes: [t('a')], failed: [], missing: [], until }) } },
    });
    expect((await gatherer.gather('q', moment)).until).toEqual(until);
    expect((await answers.answer('q', moment)).ordered).toBe(true);
    expect((await answers.answer('sunday', moment)).ordered).toBe(true);
  });

  it('a word nobody knows is logged once', async () => {
    const { gatherer, logger } = setup({ files: { q: { items: [{ type: 'ids', ids: [], when: [{ type: 'moon' }] }] } } });
    await gatherer.gather('q', moment);
    await gatherer.gather('q', moment);
    expect(logger.warn.mock.calls.filter(([event]) => event === 'content.query.problem')).toEqual([
      ['content.query.problem', { query: 'q', entry: 'q:0', what: 'condition', message: 'no condition is called "moon"' }],
    ]);
  });
});

describe('what an answer has to know', () => {
  const files = { q: { items: [{ type: 'ids', ids: ['a', 'b'], rule: { keep: [{ type: 'watched' }], order: 'least_recent' } }] } };

  it('is read at once, by the reader of its kind', async () => {
    const read = vi.fn(async (asks) => asks.map((ask) => [ask, { known: true, done: ask.subject === 'a' }]));
    const { answers } = setup({ files, readers: { played: { read } } });
    expect(ids(await answers.answer('q', moment, { id: 'anna' }))).toEqual(['b']);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]).toEqual([
      [{ fact: 'played', subject: 'a', by: 'household' }, { fact: 'played', subject: 'b', by: 'household' }], moment, { id: 'anna' },
    ]);
  });

  it('without a reader nothing is known, and that is no "never"', async () => {
    const result = await setup({ files }).answers.answer('q', moment);
    expect(ids(result).sort()).toEqual(['a', 'b']);
    expect(result.pending).toBe(false);
  });

  it('when reading fails the answer is pending', async () => {
    const { answers, logger } = setup({ files, readers: { played: { read: async () => { throw new Error('no'); } } } });
    expect((await answers.answer('q', moment)).pending).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('content.query.facts_failed', { fact: 'played', error: 'Error' });
  });
});

describe('how long whoever asks can wait', () => {
  it('a source that needs longer than a shelf waits is named; a player gives it the time', async () => {
    const { answers } = setup({
      limits: { buildMs: 20 },
      files: { q: { items: [{ type: 'slow' }] } },
      kinds: { slow: async (_entry, _moment, { read }) => {
        const { value, reason } = await read('slow', () => new Promise((resolve) => { setTimeout(() => resolve([t('a')]), 60); }), { whole: true });
        return { nodes: value ?? [], missing: [], failed: reason ? [{ type: 'slow', id: null, source: 'slow', reason }] : [] };
      } },
    });
    expect(await answers.answer('q', moment)).toMatchObject({ nodes: [], failed: [{ source: 'slow', reason: 'timeout' }] });
    expect(ids(await answers.answer('q', moment, undefined, { limits: { buildMs: 5000 } }))).toEqual(['a']);
  });
});

describe('content limits of the caller', () => {
  const files = { q: { items: [{ type: 'ids', ids: ['a', 'b', 'c'] }] }, first: { choose: 'first', items: [{ type: 'ids', ids: ['a'] }, { type: 'ids', ids: ['b'] }] } };
  const caller = (permitted) => ({ limited: () => true, permitted: vi.fn(permitted), unrestricted: vi.fn((work) => work()) });

  it('are asked once for all titles, and reading is without them', async () => {
    const callerContent = caller(async (rows) => rows.filter(({ id }) => id !== 'b'));
    const result = await setup({ files, callerContent }).answers.answer('q', moment);
    expect(ids(result)).toEqual(['a', 'c']);
    expect(result.pending).toBe(false);
    expect(callerContent.permitted).toHaveBeenCalledTimes(1);
    expect(callerContent.permitted.mock.calls[0][0]).toEqual(['a', 'b', 'c'].map((id) => ({ id, facts: {} })));
    expect(callerContent.unrestricted).toHaveBeenCalled();
  });

  it('a check without an answer hides what it did not clear, and the answer is pending', async () => {
    const half = caller(async (rows, { unanswered }) => { unanswered(); return rows.slice(0, 1); });
    expect(await setup({ files, callerContent: half }).answers.answer('q', moment)).toMatchObject({ nodes: [{ id: 'a' }], pending: true });
    const down = caller(async () => { throw new Error('no'); });
    expect(await setup({ files, callerContent: down }).answers.answer('first', moment)).toMatchObject({ nodes: [], pending: true });
    const refused = caller(async (rows) => rows.filter(({ id }) => id === 'b'));
    expect(ids(await setup({ files, callerContent: refused }).answers.answer('first', moment))).toEqual(['b']);
  });

  it('a piece of a recording is checked as the recording', async () => {
    const callerContent = caller(async (rows) => rows);
    const piece = titleNode({ id: 'v:1#2', of: 'v:1', part: { start: 0, end: 1 }, art: { url: null, shape: 'wide' }, facts: { labels: ['x'] } });
    const { answers } = setup({ files: { q: { items: [{ type: 'cut' }] } }, kinds: { cut: async () => ({ nodes: [piece], failed: [], missing: [] }) }, callerContent });
    expect(ids(await answers.answer('q', moment))).toEqual(['v:1#2']);
    expect(callerContent.permitted.mock.calls[0][0]).toEqual([{ id: 'v:1', facts: { labels: ['x'] } }]);
  });

  it('there is no answering without them', () => {
    expect(() => new QueryAnswers({ gatherer: {}, deadline })).toThrow(/callerContent/);
  });
});

describe('what whoever asks can wait for one read, a fact and a check', () => {
  const late = (value) => new Promise((resolve) => { setTimeout(() => resolve(value), 60); });
  const byFact = { q: { items: [{ type: 'ids', ids: ['a'], rule: { keep: ['watched'] } }] } };

  it('one read', async () => {
    const slow = async (_entry, _moment, { read }) => {
      const { value, reason } = await read('slow', () => late([t('a')]));
      return { nodes: value ?? [], missing: [], failed: reason ? [{ type: 'slow', id: null, source: 'slow', reason }] : [] };
    };
    const { answers } = setup({ files: { q: { items: [{ type: 'slow' }] } }, kinds: { slow } });
    expect((await answers.answer('q', moment, undefined, { limits: { readMs: 20 } })).failed).toMatchObject([{ reason: 'timeout' }]);
    expect(ids(await answers.answer('q', moment))).toEqual(['a']);
  });

  it('a fact', async () => {
    const read = (asks) => late(asks.map((ask) => [ask, { known: true }]));
    const { answers } = setup({ files: byFact, readers: { played: { read } } });
    expect((await answers.answer('q', moment, undefined, { limits: { factsMs: 20 } })).pending).toBe(true);
    expect((await answers.answer('q', moment)).pending).toBe(false);
  });

  it('a check of content limits; what it did not clear stays hidden', async () => {
    const callerContent = { limited: () => true, permitted: (rows) => late(rows), unrestricted: (work) => work() };
    const { answers } = setup({ files: byFact, callerContent });
    expect(await answers.answer('q', moment, undefined, { limits: { factsMs: 20 } })).toMatchObject({ nodes: [], pending: true });
    expect(ids(await answers.answer('q', moment))).toEqual(['a']);
  });

  it('and all of it until a time', async () => {
    const callerContent = { limited: () => true, permitted: (rows) => late(rows), unrestricted: (work) => work() };
    const { answers } = setup({ files: byFact, callerContent });
    expect(await answers.answer('q', moment, undefined, { limits: { until: Date.now() + 20 } })).toMatchObject({ nodes: [], pending: true });
  });
});

describe('whose limits hold where', () => {
  it('two rows of one title with other facts are checked each by its own', async () => {
    const [open, closed] = [{ labels: [] }, { labels: ['private'] }];
    const row = (facts) => titleNode({ id: 'a', title: facts.labels.length ? 'Closed' : 'Open', art: { url: null, shape: 'wide' }, facts });
    for (const rows of [[row(open), row(closed)], [row(closed), row(open)]]) {
      const callerContent = { limited: () => true, permitted: async (asked) => asked.filter(({ facts }) => !facts.labels.length), unrestricted: (work) => work() };
      const { answers } = setup({ files: { q: { items: [{ type: 'rows' }] } }, kinds: { rows: async () => ({ nodes: rows, failed: [], missing: [] }) }, callerContent });
      expect((await answers.answer('q', moment)).nodes.map(({ title }) => title)).toEqual(['Open']);
    }
  });

  it('sources and facts are read without the caller\'s, titles are checked with them', async () => {
    let limited = true;
    const seen = [];
    const unrestricted = async (work) => { limited = false; try { return await work(); } finally { limited = true; } };
    const permitted = async (rows) => { seen.push(['check', limited]); return rows; };
    const { answers } = setup({
      files: { q: { items: [{ type: 'some', rule: { keep: ['watched'] } }] } },
      kinds: { some: async () => { seen.push(['source', limited]); return { nodes: [t('a')], failed: [], missing: [] }; } },
      readers: { played: { read: async (asks) => { seen.push(['facts', limited]); return asks.map((ask) => [ask, { known: true }]); } } },
      callerContent: { limited: () => true, permitted, unrestricted },
    });
    await answers.answer('q', moment);
    expect(seen.slice(0, 2)).toEqual([['source', false], ['facts', false]]);
    expect(seen).toHaveLength(3);
  });
});


describe('the first thing in an answer', () => {
  const files = {
    two: { items: [{ type: 'ids', ids: [] }, { type: 'ids', ids: ['b', 'c'] }, { type: 'ids', ids: ['d'] }] },
    covered: { cover: 'photos:1', items: [{ type: 'ids', ids: ['a'] }] },
    outer: { items: [{ query: 'covered' }] },
    turning: { items: [{ type: 'ids', ids: ['a', 'b'], rule: { order: 'title' } }] },
  };

  it('reads one entry after another until there is one, and no more of it than one', async () => {
    const { answers, sources } = setup({ files });
    expect((await answers.first('two', moment)).first.id).toBe('b');
    expect(sources.ids.find).toHaveBeenCalledTimes(2);
    expect(sources.ids.find.mock.calls[1][2].limit).toBe(1);
  });

  it('a cover needs no reading; that of a query in it is told too', async () => {
    const { answers, sources } = setup({ files });
    expect(await answers.first('covered', moment)).toEqual({ cover: 'photos:1', first: null });
    expect(sources.ids.find).not.toHaveBeenCalled();
    expect(await answers.first('outer', moment)).toMatchObject({ cover: 'photos:1' });
    expect(await answers.first('gone', moment)).toEqual({ cover: undefined, first: null });
  });

  it('all are read where a rule chooses among them, or for a caller with limits', async () => {
    const asked = async (options, name) => { const { answers, sources } = setup({ files, ...options }); const { first } = await answers.first(name, moment); return [first.id, sources.ids.find.mock.calls.at(-1)[2].limit]; };
    expect((await asked({}, 'turning'))[1]).toBeUndefined();
    const callerContent = { limited: () => true, permitted: async (rows) => rows.filter(({ id }) => id !== 'b'), unrestricted: (work) => work() };
    expect(await asked({ callerContent }, 'two')).toEqual(['c', undefined]);
  });
});

it('the log names no title and no error text of a source, and of a person\'s own query not its name', async () => {
  const secret = 'Anna\'s surprise';
  const { answers, logger } = setup({
    files: { '~mine-1': { title: secret, items: [{ type: 'ids', ids: ['a'], days: 'Someday' }, { type: 'bad' }] } },
    kinds: { bad: async () => { throw new Error(`no answer about ${secret}`); } },
    readers: { played: { read: async () => { throw new Error(secret); } } },
  });
  await answers.answer('~mine-1', moment);
  const said = JSON.stringify([logger.warn.mock.calls, logger.debug.mock.calls]);
  expect(logger.warn.mock.calls.map(([event]) => event)).toEqual(expect.arrayContaining(['content.query.problem', 'content.query.source_failed']));
  expect(said).not.toContain('surprise');
  expect(said).not.toContain('~mine');
});
