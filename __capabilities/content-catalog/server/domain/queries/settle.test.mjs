import { describe, it, expect } from 'vitest';
import { asksOf, factsBook, settle } from './settle.mjs';
import { cardNode, flat, titleNode } from './nodes.mjs';

const NOW = new Date('2026-12-30T20:00:00Z');
const moment = { now: NOW, timeZone: 'America/Los_Angeles', household: 'home' };
const t = (id, more = {}) => titleNode({ id, title: `Title ${id}`, type: 'movie', art: { url: null, shape: 'tall' }, facts: {}, ...more });
const card = (id, role) => cardNode({ id, role, content: {} });
const ids = (result) => flat(result.nodes).map(({ id }) => id);

/** Made-up rules, so settle is tried without the real ones. */
const registers = {
  conditions: {
    knows: ({ type }) => ['yes', 'no', 'fact', 'factOrNot'].includes(type),
    needs: ({ type }) => (type.startsWith('fact') ? [{ fact: 'birthday', subject: 'anna', by: 'household' }] : []),
    holds: ({ type, until }, _moment, facts) => ({
      holds: type === 'yes' || (type.startsWith('fact') && facts({ fact: 'birthday', subject: 'anna', by: 'household' }).done === true) || type === 'factOrNot',
      until,
    }),
  },
  titles: {
    needs: ({ keep = [] }) => (keep.some(({ type }) => type === 'watched') ? [{ fact: 'played', subject: 'title', by: 'person' }] : []),
    keep: (titles, { type, ids: out }, { factOf }) => titles.filter((title) => (type === 'out' ? !out.includes(title.id) : factOf('played', title, 'person').done !== true)),
    order: (titles, order, { seed }) => (order === 'backwards' ? [...titles].reverse() : order === 'seed' ? [...titles, t(seed)] : titles),
  },
};

const part = (entry, nodes = [], more = {}) => ({ entry: { id: 'q:0', kind: 'titles', ...entry }, nodes, failed: [], missing: [], ...more });
const gathered = (parts, query = {}) => ({ query: { id: 'q', title: 'Q', choose: 'all', entries: parts.map(({ entry }) => entry), ...query }, parts });
const run = (parts, query, person) => settle(gathered(parts, query), moment, person, registers);

describe('settle: which entries', () => {
  it('all that hold, in the order written, and why', () => {
    const until = new Date('2027-01-07T08:00:00Z');
    const result = run([
      part({ id: 'q:0', when: [{ type: 'yes', until }] }, [t('a')]),
      part({ id: 'q:1', when: [{ type: 'yes' }, { type: 'no' }] }, [t('b')]),
      part({ id: 'q:2' }, [t('c')]),
    ]);
    expect(ids(result)).toEqual(['a', 'c']);
    expect(result.because).toEqual([{ entry: 'q:0', type: 'yes', until }]);
    expect(result.until).toEqual(until);
    expect(result.query).toEqual({ id: 'q', title: 'Q' });
  });

  it('a condition nobody knows, or that throws, does not hold', () => {
    expect(ids(run([part({ when: [{ type: 'moon' }] }, [t('a')])]))).toEqual([]);
    const broken = { ...registers, conditions: { ...registers.conditions, holds: () => { throw new Error('bad anchor'); } } };
    expect(ids(settle(gathered([part({ when: [{ type: 'yes' }] }, [t('a')])]), moment, {}, broken))).toEqual([]);
  });

  it('first: the highest priority that has something, else the next', () => {
    const parts = [
      part({ id: 'q:0' }, [t('usual')]),
      part({ id: 'q:1', priority: 'high' }, []),
      part({ id: 'q:2', priority: 'high', when: [{ type: 'no' }] }, [t('not now')]),
      part({ id: 'q:3', priority: 'low' }, [t('low')]),
    ];
    expect(ids(run(parts, { choose: 'first' }))).toEqual(['usual']);
  });

  it('first: never passes over an entry whose source failed or that cannot be checked', () => {
    const failed = [{ type: 'titles', id: 'x:1', source: 'x', reason: 'timeout' }];
    const byFailure = run([part({ id: 'q:0' }, [], { failed }), part({ id: 'q:1' }, [t('b')])], { choose: 'first' });
    expect(byFailure.nodes).toEqual([]);
    expect(byFailure.failed).toEqual(failed);
    const unsure = run([part({ id: 'q:0' }, [t('a')]), part({ id: 'q:1' }, [t('b')])], { choose: 'first' }, { may: ({ id }) => (id === 'a' ? null : true) });
    expect(unsure).toMatchObject({ nodes: [], pending: true });
  });

  it('first: a kind nobody knows, and ids that are gone, are surely empty', () => {
    const result = run([
      part({ id: 'q:0' }, [], { failed: [{ type: 'odd', id: null, source: null, reason: 'unsupported' }] }),
      part({ id: 'q:1' }, [], { missing: ['x:9'] }),
      part({ id: 'q:2' }, [t('c')]),
    ], { choose: 'first' });
    expect(ids(result)).toEqual(['c']);
    expect(result.missing).toEqual(['x:9']);
  });
});

describe('settle: the titles of an entry', () => {
  it('limits first, then filters, order and cut, for that entry alone', () => {
    const result = run([
      part({ id: 'q:0' }, [t('pin')]),
      part({ id: 'q:1', rule: { keep: [{ type: 'out', ids: ['b'] }], order: 'backwards', take: 2 } }, ['a', 'b', 'c', 'hidden', 'd'].map((id) => t(id))),
    ], {}, { may: ({ id }) => id !== 'hidden' });
    expect(ids(result)).toEqual(['pin', 'd', 'c']);
    expect(result.pending).toBe(false);
  });

  it('a filter or order nobody knows: the filter keeps nothing, the order changes nothing', () => {
    const picky = { ...registers, titles: { ...registers.titles, knows: () => false } };
    const list = [t('a'), t('b')];
    expect(ids(settle(gathered([part({ rule: { keep: [{ type: 'odd' }] } }, list)]), moment, {}, picky))).toEqual([]);
    expect(ids(settle(gathered([part({ rule: { order: 'odd' } }, list)]), moment, {}, picky))).toEqual(['a', 'b']);
  });

  it('cards stand where they stood when titles are filtered; when they are put in order the opening leads and the closing ends', () => {
    const nodes = [card('open', 'opening'), t('a'), card('mid', 'divider'), t('b'), card('end', 'closing')];
    expect(ids(run([part({ rule: { keep: [{ type: 'out', ids: ['a'] }] } }, nodes)]))).toEqual(['open', 'mid', 'b', 'end']);
    expect(ids(run([part({ rule: { order: 'backwards' } }, nodes)]))).toEqual(['open', 'b', 'a', 'end']);
  });

  it('one choice for a day, a week or a month: the seed and until go by it', () => {
    const seeded = (per) => run([part({ rule: { order: 'seed', per } }, [])]);
    expect(ids(seeded('week'))).toEqual(['q|2026-12-28']);
    expect(seeded('week').until.toISOString()).toBe('2027-01-04T08:00:00.000Z');
    expect(ids(seeded('day'))).toEqual(['q|2026-12-30']);
    expect(ids(seeded('month'))).toEqual(['q|2026-12-01']);
    expect(ids(seeded(undefined))).toEqual([`q|${NOW.toISOString()}`]);
  });
});

describe('settle: queries in queries, groups, cards and music', () => {
  const inner = (nodes, query = {}, more = {}) => gathered([part({ id: 'in:0', ...more }, nodes)], { id: 'in', title: 'In', ...query });

  it('a query in a query is a group, laid flat for whoever plays it', () => {
    const result = run([part({ id: 'q:0', kind: 'query' }, [], { gathered: inner([card('titlecard:in:0', 'opening'), t('a')], { audio: 'inner' }) }), part({ id: 'q:1' }, [t('b')])]);
    expect(result.nodes[0]).toMatchObject({ id: 'q:0', nodes: [{ id: 'titlecard:in:0' }, { id: 'a' }], audio: 'inner' });
    expect(ids(result)).toEqual(['titlecard:in:0', 'a', 'b']);
  });

  it('a rule on it goes for all its titles together', () => {
    const two = gathered([part({ id: 'in:0' }, [t('a')]), part({ id: 'in:1' }, [t('b')])], { id: 'in' });
    expect(ids(run([part({ kind: 'query', rule: { order: 'backwards' } }, [], { gathered: two })]))).toEqual(['b', 'a']);
  });

  it('a group goes with its cards when it has no title; a query of cards alone stays', () => {
    const cards = () => inner([card('c', 'opening')]);
    expect(run([part({ kind: 'group' }, [], { gathered: cards() })]).nodes).toEqual([]);
    expect(ids(run([part({ kind: 'query' }, [], { gathered: cards() })]))).toEqual(['c']);
    expect(ids(run([part({}, [card('c', 'opening')])]))).toEqual(['c']);
  });

  it('the music: of the first entry that holds, also of a query in it and also when it is empty, else of the query', () => {
    const audio = (parts) => run(parts, { audio: 'root' }).audio;
    expect(audio([part({ when: [{ type: 'no' }], audio: 'not now' }), part({ audio: 'second' })])).toBe('second');
    expect(audio([part({ kind: 'query' }, [], { gathered: inner([], { audio: 'inner' }) }), part({ audio: 'second' })])).toBe('inner');
    expect(audio([part({})])).toBe('root');
    expect('audio' in run([part({})])).toBe(false);
  });

  it('ordered: a source that keeps its own order, today or not, or a query in it that plays today', () => {
    expect(run([part({ when: [{ type: 'no' }] }, [], { ordered: true })]).ordered).toBe(true);
    const sub = () => gathered([part({ id: 'in:0' }, [t('a')], { ordered: true })], { id: 'in' });
    expect(run([part({ kind: 'query' }, [], { gathered: sub() })]).ordered).toBe(true);
    expect(run([part({ kind: 'query', when: [{ type: 'no' }] }, [], { gathered: sub() })]).ordered).toBe(false);
  });

  it('once: a title counts where it is first found, also in a group; without it, it may come again', () => {
    const parts = () => [
      part({ id: 'q:0' }, [t('a')]),
      part({ id: 'q:1', kind: 'group' }, [], { gathered: inner([card('c', 'opening'), t('a')]) }),
      part({ id: 'q:2' }, [t('b'), t('a')]),
    ];
    expect(ids(run(parts(), { once: true }))).toEqual(['a', 'b']);
    expect(ids(run(parts()))).toEqual(['a', 'c', 'a', 'b', 'a']);
  });
});

describe('settle: a title found twice, with once', () => {
  const pins = (nodes, more) => part({ id: 'q:pins' }, nodes, more);
  const named = (id, more) => t(id, { title: 'Our name', parentTitle: 'Our shelf', art: { url: '/ours', shape: 'tall' }, own: true, ...more });
  const only = (result) => result.nodes.map(({ id, title }) => [id, title]);

  it('stands where it was found first, in the words a list has of its own; its facts stay', () => {
    const result = run([pins([t('a', { facts: { rating: 'G' } })]), part({ id: 'q:1' }, [t('b'), named('a')])], { once: true });
    expect(result.nodes).toEqual([
      t('a', { title: 'Our name', parentTitle: 'Our shelf', art: { url: '/ours', shape: 'tall' }, own: true, facts: { rating: 'G' } }),
      t('b'),
    ]);
    expect(only(run([pins([t('a')]), part({ id: 'q:1' }, [named('a')])]))).toEqual([['a', 'Title a'], ['a', 'Our name']]);
  });

  it('an id only another row knows is filled in from it, in its place, also when a rule keeps that row out', () => {
    const lost = { asked: ['x', 'a', 'gone'], missing: ['x', 'gone'] };
    const rest = part({ id: 'q:1', rule: { keep: [{ type: 'out', ids: ['x'] }] } }, [t('b'), named('x')]);
    const result = run([pins([t('a')], lost), rest], { once: true });
    expect(only(result)).toEqual([['x', 'Our name'], ['a', 'Title a'], ['b', 'Title b']]);
    expect(result.missing).toEqual(['gone']);
    expect(run([pins([t('a')], lost), rest]).missing).toEqual(['x', 'gone']);
  });

  it('is no way round a limit', () => {
    const parts = [pins([], { asked: ['x'], missing: ['x'] }), part({ id: 'q:1' }, [named('x'), t('b')])];
    expect(ids(run(parts, { once: true }, { may: ({ id }) => id !== 'x' }))).toEqual(['b']);
  });

  it('takes no words from a row the person may not see, or that nobody could check', () => {
    const parts = [pins([t('a', { facts: { known: true } })]), part({ id: 'q:1' }, [named('a'), t('b')])];
    const lost = [pins([], { asked: ['a'], missing: ['a'] }), part({ id: 'q:1' }, [named('a'), t('b')])];
    for (const said of [false, null]) {
      const may = (title) => (title.own ? said : true);
      const kept = run(parts, { once: true }, { may });
      expect(only(kept)).toEqual([['a', 'Title a'], ['b', 'Title b']]);
      expect(JSON.stringify(kept.nodes)).not.toContain('ours');
      expect(kept.pending).toBe(said === null);
      expect(run(lost, { once: true }, { may })).toMatchObject({ nodes: [t('b')], pending: said === null });
    }
  });

  it('takes nothing from an entry that does not stand, or that a query in it did not choose', () => {
    const pinned = pins([t('a')], { asked: ['x', 'a'], missing: ['x'] });
    const away = [named('a'), named('x')];
    expect(only(run([pinned, part({ id: 'q:1', when: [{ type: 'no' }] }, away)], { once: true }))).toEqual([['a', 'Title a']]);
    const first = gathered([part({ id: 'in:0', priority: 'high' }, [t('b')]), part({ id: 'in:1' }, away)], { id: 'in', choose: 'first' });
    expect(ids(run([pinned, part({ id: 'q:1', kind: 'query' }, [], { gathered: first })], { once: true }))).toEqual(['a', 'b']);
    // Nor does one that the query itself may pass over.
    expect(ids(run([pins([], { asked: ['x'], missing: ['x'] }), part({ id: 'q:1' }, away)], { once: true, choose: 'first' }))).toEqual(['a', 'x']);
  });
});

describe('settle: what it rests on', () => {
  it('names what a source itself goes by, also in a query in it', () => {
    const inner = gathered([part({ id: 'in:0' }, [t('a')], { dependsOn: ['played'] })], { id: 'in' });
    expect(run([part({ kind: 'query' }, [], { gathered: inner })]).dependsOn).toEqual(['played']);
  });

  const parts = () => [
    part({ id: 'q:0', when: [{ type: 'fact' }] }, [t('cake')]),
    part({ id: 'q:1', rule: { keep: [{ type: 'watched' }] } }, [t('a'), t('b')]),
  ];
  const played = (subject) => ({ fact: 'played', subject, by: 'person' });

  it('asks for all of it at once, each thing one time', () => {
    const twice = [...parts(), part({ id: 'q:2', rule: { keep: [{ type: 'watched' }] } }, [t('a')])];
    expect(asksOf(gathered(twice), registers)).toEqual([{ fact: 'birthday', subject: 'anna', by: 'household' }, played('a'), played('b')]);
  });

  it('uses what is known; what is not known is no "never"', () => {
    const facts = factsBook([[played('a'), { known: true, done: true }], [{ fact: 'birthday', subject: 'anna', by: 'household' }, { known: true, done: true }]]);
    const result = run(parts(), {}, { facts });
    expect(ids(result)).toEqual(['cake', 'b']);
    expect(result.dependsOn).toEqual(['birthday', 'played']);
    expect(facts(played('b'))).toEqual({ known: false });
    expect(ids(run(parts()))).toEqual(['a', 'b']);
  });

  it('a fact that could not be read makes the answer pending, never empty, and `first` waits for it', () => {
    const down = { facts: () => ({ known: false, failed: true }) };
    const nobody = { facts: () => ({ known: false }) };
    const byFact = [part({ id: 'q:0', when: [{ type: 'fact' }] }, [t('a')]), part({ id: 'q:1' }, [t('b')])];
    expect(run(byFact, { choose: 'first' }, down)).toMatchObject({ nodes: [], pending: true });
    expect(run(byFact, { choose: 'first' }, nobody)).toMatchObject({ nodes: [t('b')], pending: false });
    expect(run(byFact, {}, down)).toMatchObject({ nodes: [t('b')], pending: true });
    // Another condition says no by itself, on either side of it.
    for (const when of [[{ type: 'no' }, { type: 'fact' }], [{ type: 'fact' }, { type: 'no' }]]) {
      expect(run([part({ id: 'q:0', when }, [t('a')]), part({ id: 'q:1' }, [t('b')])], { choose: 'first' }, down)).toMatchObject({ nodes: [t('b')], pending: false });
    }
    // It stands although the fact failed: what it holds is there, and may not be all.
    expect(run([part({ id: 'q:0', when: [{ type: 'factOrNot' }] }, [t('a')])], {}, down)).toMatchObject({ nodes: [t('a')], pending: true });
    // A filter that keeps only what is known would leave nothing.
    const strict = { ...registers, titles: { ...registers.titles, keep: (titles, _filter, { factOf }) => titles.filter((title) => factOf('played', title, 'person').known) } };
    const byRule = gathered([part({ id: 'q:0', rule: { keep: [{ type: 'watched' }] } }, [t('a')]), part({ id: 'q:1' }, [t('b')])], { choose: 'first' });
    expect(settle(byRule, moment, down, strict)).toMatchObject({ nodes: [], pending: true });
    expect(settle(byRule, moment, nobody, strict)).toMatchObject({ nodes: [t('b')], pending: false });
  });

  it('until: the soonest of all it rests on', () => {
    const soon = new Date('2026-12-31T08:00:00Z');
    const later = new Date('2027-01-07T08:00:00Z');
    expect(run([part({ when: [{ type: 'no', until: soon }] }), part({ id: 'q:1' }, [t('a')], { until: later })]).until).toEqual(soon);
    expect('until' in run([part({}, [t('a')])])).toBe(false);
  });
});
