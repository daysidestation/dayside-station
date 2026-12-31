import { describe, it, expect } from 'vitest';
import { conditions, problemsIn, titles } from './registers.mjs';
import { queryOf } from './query.mjs';
import { factsBook, settle } from './settle.mjs';
import { flat, titleNode } from './nodes.mjs';
import { ItemSelectionService } from '../services/ItemSelectionService.mjs';

const ZONE = 'America/Los_Angeles';
const at = (iso) => ({ now: new Date(iso), timeZone: ZONE, household: 'home' });
const WED = at('2026-12-30T12:00:00-08:00');
const day = (iso) => new Date(`${iso}T00:00:00-08:00`);
const t = (id, facts = {}) => titleNode({ id, art: { url: null, shape: 'tall' }, facts });

describe('conditions', () => {
  const holds = (condition, moment = WED) => conditions.holds(condition, moment);

  it('days: in the words of lists and programs, until the answer changes', () => {
    expect(holds({ type: 'days', days: 'weekdays' })).toEqual({ holds: true, until: day('2027-01-02') });
    expect(holds({ type: 'days', days: 'weekend' })).toEqual({ holds: false, until: day('2027-01-02') });
    expect(holds({ type: 'days', days: 'T•Th' })).toEqual({ holds: false, until: day('2026-12-31') });
    expect(holds({ type: 'days', days: ['Wednesday'] })).toEqual({ holds: true, until: day('2026-12-31') });
    expect(holds({ type: 'days', days: 'daily' })).toEqual({ holds: true });
  });

  it('a day is a day of the household', () => {
    const late = at('2026-12-30T23:30:00-08:00');
    expect(holds({ type: 'days', days: 'W' }, late).holds).toBe(true);
  });

  it('dates and named days', () => {
    expect(holds({ type: 'dates', dates: ['12-30'] })).toEqual({ holds: true, until: day('2026-12-31') });
    expect(holds({ type: 'dates', dates: ['christmas', 'epiphany'] })).toEqual({ holds: false, until: day('2027-01-06') });
    expect(holds({ type: 'dates', dates: ['12-30', '12-31'] })).toEqual({ holds: true, until: day('2027-01-01') });
  });

  it('season: by its name, or from a day to a day', () => {
    expect(holds({ type: 'season', season: 'Christmas' })).toEqual({ holds: true, until: day('2027-01-07') });
    expect(holds({ type: 'season', from: '03-01', to: '03-31' })).toEqual({ holds: false, until: day('2027-03-01') });
    expect(holds({ type: 'season', season: 'christmas' }, at('2027-01-07T00:00:00-08:00')).holds).toBe(false);
  });

  it('words that cannot be used are named', () => {
    expect(conditions.problemOf({ type: 'moon' })).toBe('no condition is called "moon"');
    expect(conditions.problemOf({ type: 'days', days: ['Someday'] })).toMatch(/Someday/);
    expect(conditions.problemOf({ type: 'days' })).toMatch(/day/);
    expect(conditions.problemOf({ type: 'days', days: ['W', 'Someday'] })).toMatch(/Someday/);
    expect(conditions.usable({ type: 'days', days: ['W', 'Someday'] })).toBe(true);
    expect(holds({ type: 'days', days: ['W', 'Someday'] })).toEqual({ holds: true, until: day('2026-12-31') });
    expect(conditions.usable({ type: 'days', days: ['Someday'] })).toBe(false);
    expect(conditions.usable({ type: 'moon' })).toBe(false);
    expect(conditions.problemOf({ type: 'season', season: 'monsoon' })).toMatch(/monsoon/);
    expect(conditions.problemOf({ type: 'season', from: 'soon', to: 'epiphany' })).toMatch(/soon/);
    expect(conditions.problemOf({ type: 'dates', dates: [] })).toMatch(/date/);
    expect(conditions.problemOf({ type: 'dates', dates: ['12-24', 'christmas+1'] })).toBeNull();
    expect(conditions.needs({ type: 'days', days: 'M' })).toEqual([]);
  });
});

describe('filters and orders: the one chooser', () => {
  const context = (facts = factsBook(), seed = 'q|2026-12-28') => ({
    now: WED.now, seed, factOf: (fact, title, by) => facts({ fact, subject: title.id, by }),
  });
  const played = (id, fact, by = 'household') => [{ fact: 'played', subject: id, by }, fact];
  const book = factsBook([
    played('done', { known: true, done: true, at: '2026-12-29T10:00:00Z' }),
    played('old', { known: true, done: false, at: '2026-10-01T10:00:00Z' }),
    played('never', { known: true }),
  ]);
  const all = ['done', 'old', 'never', 'unknown'].map((id) => t(id));
  const ids = (list) => list.map(({ id }) => id);

  it('watched, not played for some days, left out', () => {
    expect(ids(titles.keep(all, { type: 'watched' }, context(book)))).toEqual(['old', 'never', 'unknown']);
    expect(ids(titles.keep(all, { type: 'notPlayedFor', days: 30 }, context(book)))).toEqual(['old', 'never']);
    expect(ids(titles.keep(all, { type: 'leftOut', ids: ['old'] }, context(book)))).toEqual(['done', 'never', 'unknown']);
  });

  it('the same titles come back, not copies', () => {
    expect(titles.keep(all, { type: 'leftOut', ids: [] }, context())[0]).toBe(all[0]);
    expect(titles.order(all, 'random', context())).toEqual(expect.arrayContaining(all));
  });

  it('least recent first, newest first, as they come, and in turn', () => {
    expect(ids(titles.order(all.slice(0, 2), 'least_recent', context(book)))).toEqual(['old', 'done']);
    const dated = [t('a', { date: '2026-01-01' }), t('b', { date: '2026-03-01' }), t('c')];
    expect(ids(titles.order(dated, 'date_desc', context()))).toEqual(['b', 'a', 'c']);
    expect(ids(titles.order(all, 'source_order', context()))).toEqual(ids(all));
    const turned = ids(titles.order(all, 'turn', context()));
    expect(ids(titles.order([...all].reverse(), 'turn', context()))).toEqual(turned);
    expect(ids(titles.order(all.slice(1), 'turn', context()))).toEqual(turned.filter((id) => id !== 'done'));
  });

  it('random is the same for the same seed', () => {
    const many = Array.from({ length: 12 }, (_, i) => t(`n${i}`));
    const one = ids(titles.order(many, 'random', context(undefined, 'q|a')));
    expect(ids(titles.order(many, 'random', context(undefined, 'q|a')))).toEqual(one);
    expect(ids(titles.order(many, 'random', context(undefined, 'q|b')))).not.toEqual(one);
  });

  it('says what it needs to know', () => {
    expect(titles.needs({ keep: [{ type: 'watched', by: 'person' }, { type: 'leftOut', ids: [] }], order: 'least_recent' })).toEqual([
      { fact: 'played', subject: 'title', by: 'person' }, { fact: 'played', subject: 'title', by: 'household' },
    ]);
    expect(titles.needs({ keep: [{ type: 'odd' }], order: 'odd' })).toEqual([]);
  });

  it('refuses what is for the lines of a list, and a word that says too little', () => {
    for (const type of ['hold', 'skipAfter', 'waitUntil', 'days']) {
      expect(titles.knows({ filter: type })).toBe(false);
      expect(titles.problemOf({ filter: { type } })).toBe(`"${type}" is for the lines of a list, not for titles`);
      expect(ItemSelectionService.knowsFilter(type)).toBe(true);
    }
    for (const days of [undefined, 0, 'soon']) expect(titles.problemOf({ filter: { type: 'notPlayedFor', days } })).toMatch(/needs `days`/);
    expect(titles.problemOf({ filter: 'notPlayedFor' })).toMatch(/needs `days`/);
    expect(titles.problemOf({ filter: { type: 'notPlayedFor', days: 30 } })).toBeNull();
    expect(titles.problemOf({ order: 'newest' })).toBe('no order is called "newest"');
  });

  it('is the register menus and programs choose from: its older words answer as before', () => {
    expect(titles.knows({ order: 'date_asc' })).toBe(true);
    expect(titles.knows({ order: 'odd' })).toBe(false);
    expect(titles.knows({ filter: { type: 'toString' } })).toBe(false);
    expect(ItemSelectionService.applyFilter([{ id: 'a', watched: true }, { id: 'b' }], 'watched', {})).toEqual([{ id: 'b' }]);
    expect(() => ItemSelectionService.applySort([], 'odd')).toThrow('Unknown sort: odd');
  });
});

describe('problemsIn: what the editor marks', () => {
  it('names each word nobody knows, with its entry', () => {
    const query = queryOf('q', { items: [
      { type: 'odd' },
      { type: 'titles', ids: [], when: [{ type: 'moon' }], rule: { keep: [{ type: 'shiny' }], order: 'sideways', per: 'century' } },
      { type: 'titlecard', role: 'spine' },
      { type: 'group', items: [{ type: 'other' }] },
      { query: 'sub' },
    ] });
    expect(problemsIn(query, ['titles', 'titlecard'])).toEqual([
      { entry: 'q:0', what: 'source', message: 'no source is called "odd"' },
      { entry: 'q:1', what: 'condition', message: 'no condition is called "moon"' },
      { entry: 'q:1', what: 'filter', message: 'no filter is called "shiny"' },
      { entry: 'q:1', what: 'order', message: 'no order is called "sideways"' },
      { entry: 'q:1', what: 'per', message: '"century" is not ask, day, week or month' },
      { entry: 'q:2', what: 'role', message: '"spine" is not opening, divider or closing' },
      { entry: 'q:3.0', what: 'source', message: 'no source is called "other"' },
    ]);
  });
});

describe('settle with the registers', () => {
  it('an order drawn by chance for one ask may not be kept; one held for a day may', () => {
    const until = (rule) => {
      const query = queryOf('q', { items: [{ type: 'titles', ids: [], rule }] });
      return settle({ query, parts: [{ entry: query.entries[0], failed: [], missing: [], nodes: [t('a'), t('b')] }] }, WED).until;
    };
    for (const order of ['random', 'turn', 'least_recent']) expect(until({ order })).toEqual(WED.now);
    expect(until({ order: 'random', per: 'ask' })).toEqual(WED.now);
    expect(until({ order: 'random', per: 'day' })).toEqual(day('2026-12-31'));
    expect(until({ order: 'date_desc' })).toBeUndefined();
  });

  it('a refused filter keeps nothing', () => {
    const query = queryOf('q', { items: [{ type: 'titles', ids: [], rule: { keep: ['hold'] } }] });
    expect(settle({ query, parts: [{ entry: query.entries[0], failed: [], missing: [], nodes: [t('a')] }] }, WED).nodes).toEqual([]);
  });

  it('pins stand still beside an entry that turns every week', () => {
    const query = queryOf('shelf', { once: true, items: [
      { type: 'titles', ids: ['p'] }, { type: 'titles', ids: [], rule: { order: 'turn', per: 'week' } },
    ] });
    const parts = query.entries.map((entry, i) => ({ entry, failed: [], missing: [], nodes: i ? ['a', 'b', 'c', 'p', 'd', 'e'].map((id) => t(id)) : [t('p')] }));
    const on = (iso) => flat(settle({ query, parts }, at(iso)).nodes).map(({ id }) => id);
    expect(on('2026-12-28T00:30:00-08:00')).toEqual(on('2027-01-03T23:30:00-08:00'));
    expect(on('2026-12-28T12:00:00-08:00')[0]).toBe('p');
    expect(on('2026-12-28T12:00:00-08:00')).toHaveLength(6);
    expect(['2027-01-04', '2027-01-11', '2027-01-18'].some((d) => String(on(`${d}T12:00:00-08:00`)) !== String(on('2026-12-28T12:00:00-08:00')))).toBe(true);
  });
});
