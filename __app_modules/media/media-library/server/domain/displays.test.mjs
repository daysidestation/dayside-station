import { describe, it, expect } from 'vitest';
import {
  FACING_OUT_MAX, readableDisplays, upPeriod, pageOrder, tabsUp, turnPeriod, noteOf, pinsToDescribe, shelfOrder, arrangePage,
} from './displays.mjs';

const title = (id) => ({ id, title: `Title ${id}`, art: { url: `/${id}.jpg`, shape: 'tall' } });
const titles = (...ids) => ids.map(title);
const ids = (list) => list.map(({ id }) => id);
const many = (prefix, count) => Array.from({ length: count }, (_, n) => title(`${prefix}:${n + 1}`));

const winter = { id: 'winter', name: 'Winter', up: { from: '11-15', to: 'epiphany' } };

describe('upPeriod: is a display up on this date', () => {
  it('a display without dates is always up and never ends', () => {
    expect(upPeriod({ id: 'a' }, '2026-07-01')).toEqual({ up: true, until: null });
    expect(upPeriod({ id: 'a', up: null }, '2026-07-01')).toEqual({ up: true, until: null });
  });

  it.each([
    ['2026-11-14', false, null],
    ['2026-11-15', true, '2027-01-06'],
    ['2026-12-31', true, '2027-01-06'],
    ['2027-01-01', true, '2027-01-06'],
    ['2027-01-06', true, '2027-01-06'],
    ['2027-01-07', false, null],
  ])('dates across New Year, on %s', (date, up, until) => {
    expect(upPeriod(winter, date)).toEqual({ up, until });
  });

  it('dates inside one year', () => {
    const summer = { id: 's', up: { from: '06-01', to: '08-31' } };
    expect(upPeriod(summer, '2026-08-31')).toEqual({ up: true, until: '2026-08-31' });
    expect(upPeriod(summer, '2026-09-01').up).toBe(false);
  });

  it('refuses a date it cannot read, on the display or from the caller', () => {
    expect(() => upPeriod({ id: 'x', up: { from: '11-15', to: 'soon' } }, '2026-12-01')).toThrow(/soon/);
    expect(() => upPeriod({ id: 'x', up: { from: '11-15' } }, '2026-12-01')).toThrow();
    expect(() => upPeriod(winter, 'today')).toThrow(/YYYY-MM-DD/);
  });
});

describe('pageOrder', () => {
  const house = { id: 'house' };
  const other = { id: 'other' };
  const advent = { id: 'advent', up: { from: '12-01', to: 'christmas' } };

  it('keeps the order the household gave, dates or not', () => {
    const { displays, problems } = pageOrder([house, winter, other, advent], '2026-12-10');
    expect(ids(displays)).toEqual(['house', 'winter', 'other', 'advent']);
    expect(problems).toEqual([]);
  });

  it('leaves out what is not up', () => {
    expect(ids(pageOrder([winter, house], '2026-07-01').displays)).toEqual(['house']);
  });

  it('a display listed twice counts once', () => {
    expect(ids(pageOrder([house, other, house], '2026-07-01').displays)).toEqual(['house', 'other']);
  });

  it('names a display whose dates cannot be read and keeps the others', () => {
    const broken = { id: 'broken', up: { from: 'someday', to: '12-31' } };
    const { displays, problems } = pageOrder([broken, house], '2026-12-10');
    expect(ids(displays)).toEqual(['house']);
    expect(problems).toEqual([{ id: 'broken', message: expect.stringContaining('someday') }]);
  });
});

describe('readableDisplays: a file edited by hand', () => {
  const read = (displays, tabs) => readableDisplays({ displays, tabs });
  const plain = { name: 'a', query: 'q', turn: null, note: null, pins: [], leaveOut: [] };

  it('one id is a list of one, and a number can be an id or a name', () => {
    const { displays, tabs, problems } = read([{ id: 2024, name: 1999, query: 'q', pins: 'films:1', leaveOut: 'films:2' }], [{ id: 't', displays: 2024 }]);
    expect(displays).toEqual([{ ...plain, id: '2024', name: '1999', pins: ['films:1'], leaveOut: ['films:2'] }]);
    expect(tabs).toEqual([{ id: 't', name: 't', hidden: false, displays: ['2024'] }]);
    expect(problems).toEqual([]);
  });

  it('leaves out what it cannot use, names whose it is, and keeps the rest', () => {
    const { displays, problems } = read([
      { id: 'a', query: 'q', pins: 5, leaveOut: ['films:1', { id: 'films:2' }, null], turn: 'monthly', note: ['x'], name: {} },
      'text', null, { query: 'q' }, { id: '../a', query: 'q' }, { id: 'b' }, { id: 'a', query: 'other' }, { id: 'c', query: 'q' },
    ]);
    expect(displays).toEqual([{ ...plain, id: 'a', turn: 'monthly', leaveOut: ['films:1'] }, { ...plain, id: 'c', name: 'c' }]);
    expect(problems.map(({ id }) => id)).toEqual(['a', 'a', 'a', 'a', 'a', 'a', 'display 2', 'display 3', 'display 4', '../a', 'b', 'a']);
  });

  it('a tab with an unreadable "hidden" is hidden, and one whose displays cannot be read is empty', () => {
    const { tabs, problems } = read([], [{ id: 'a', hidden: 'yes', displays: ['x'] }, { id: 'b', displays: { x: 1 } }, 7]);
    expect(tabs.map(({ id, hidden, displays }) => [id, hidden, displays])).toEqual([['a', true, ['x']], ['b', false, []]]);
    expect(problems.map(({ id }) => id)).toEqual(['a', 'b', 'tab 3']);
    expect(read([], undefined).tabs).toBeNull();
  });

  it('a tab with a word of the page’s own addresses as its id is still shown, and named', () => {
    const { tabs, problems } = read([{ id: 'shelf', query: 'q' }], [{ id: 'shelf', displays: ['shelf'] }, { id: 'arrange' }, { id: 'a' }]);
    expect(tabs.map(({ id }) => id)).toEqual(['shelf', 'arrange', 'a']);
    expect(problems).toEqual(['shelf', 'arrange'].map((id) => ({ id, message: `id: "${id}" is a word of the page's own addresses, so choose another` })));
  });
});

describe('tabsUp', () => {
  const house = { id: 'house' };
  const displays = [house, winter];
  const up = (tabs, date = '2026-12-10') => tabsUp({ tabs, displays, date });
  const shape = ({ tabs }) => tabs.map((tab) => [tab.id, tab.name, ids(tab.displays)]);

  it('answers the tabs and their displays in the order given, a display on as many as name it', () => {
    const answer = up([{ id: 'a', name: 'First', displays: ['winter', 'house'] }, { id: 'b', displays: ['house', 'house'] }]);
    expect(shape(answer)).toEqual([['a', 'First', ['winter', 'house']], ['b', 'b', ['house']]]);
    expect(answer.tabs[0].displays[0]).toBe(winter);
    expect(answer.problems).toEqual([]);
  });

  it('leaves out a tab that is hidden, out of its dates, or has no display up', () => {
    const tabs = [
      { id: 'hidden', hidden: true, displays: ['house'] },
      { id: 'dated', up: { from: '11-15', to: 'epiphany' }, displays: ['house'] },
      { id: 'winter', displays: ['winter'] }, { id: 'empty', displays: [] }, { id: 'none' }, { id: 'house', displays: ['winter', 'house'] },
    ];
    expect(shape(up(tabs, '2027-01-06'))).toEqual([['dated', 'dated', ['house']], ['winter', 'winter', ['winter']], ['house', 'house', ['winter', 'house']]]);
    expect(shape(up(tabs, '2027-01-07'))).toEqual([['house', 'house', ['house']]]);
  });

  it('without tabs, one tab with every display; with none listed, none', () => {
    expect(shape(up(undefined))).toEqual([['all', 'On display', ['house', 'winter']]]);
    expect(shape(up(null, '2026-07-01'))).toEqual([['all', 'On display', ['house']]]);
    expect(shape(up([]))).toEqual([]);
    expect(tabsUp({ displays: [], date: '2026-12-10' })).toEqual({ tabs: [], problems: [] });
  });

  it('names an id that does not exist and dates that cannot be read, and keeps the rest', () => {
    const answer = up([{ id: 'a', displays: ['gone', 'house'] }, { id: 'b', up: { from: 'someday', to: '12-31' }, displays: ['house'] }]);
    expect(shape(answer)).toEqual([['a', 'a', ['house']]]);
    expect(answer.problems).toEqual([
      { id: 'a', message: expect.stringContaining('gone') }, { id: 'b', message: expect.stringContaining('someday') },
    ]);
  });
});

describe('turnPeriod: how long one choice holds', () => {
  it('daily is the date, weekly the Monday it began on, never has none', () => {
    expect(turnPeriod('daily', '2026-12-29')).toBe('2026-12-29');
    expect(turnPeriod('weekly', '2026-12-28')).toBe('2026-12-28');
    expect(turnPeriod('weekly', '2027-01-03')).toBe('2026-12-28');
    expect(turnPeriod('weekly', '2027-01-04')).toBe('2027-01-04');
    expect(turnPeriod('never', '2026-12-29')).toBeNull();
    expect(turnPeriod(undefined, '2026-12-29')).toBeNull();
  });
});

describe('noteOf', () => {
  it('says what was written, else when it ends, else when it changes', () => {
    expect(noteOf({ ...winter, note: 'Tree goes up Saturday' }, '2026-12-10')).toBe('Tree goes up Saturday');
    expect(noteOf({ ...winter, turn: 'weekly' }, '2026-12-10')).toBe('Until 6 January');
    expect(noteOf({ id: 'a', turn: 'weekly' }, '2026-12-10')).toBe('Changes every Monday');
    expect(noteOf({ id: 'a', turn: 'daily' }, '2026-12-10')).toBe('Changes every day');
    expect(noteOf({ id: 'a' }, '2026-12-10')).toBeNull();
  });
});

describe('shelfOrder: which titles face out first', () => {
  it('pins in their order, then the query\'s order without what is left out', () => {
    const display = { id: 'd', pins: ['t:3', 't:1'], leaveOut: ['t:2'] };
    expect(ids(shelfOrder({ display, titles: titles('t:1', 't:2', 't:3', 't:4'), date: '2026-12-29' })))
      .toEqual(['t:3', 't:1', 't:4']);
  });

  it('a pin the query does not hold is described by the caller and still shown', () => {
    const display = { id: 'd', pins: ['t:9', 't:1'] };
    const found = titles('t:1', 't:2');
    expect(pinsToDescribe(display, found)).toEqual(['t:9']);
    expect(ids(shelfOrder({ display, titles: found, pinned: titles('t:9'), date: '2026-12-29' }))).toEqual(['t:9', 't:1', 't:2']);
    expect(ids(shelfOrder({ display, titles: found, date: '2026-12-29' }))).toEqual(['t:1', 't:2']);
  });

  it('a pin wins over leaving out, and nothing is there twice', () => {
    const display = { id: 'd', pins: ['t:1', 't:1'], leaveOut: ['t:1'] };
    expect(ids(shelfOrder({ display, titles: titles('t:1', 't:2', 't:2'), date: '2026-12-29' }))).toEqual(['t:1', 't:2']);
  });

  describe('turning', () => {
    const list = many('t', 40);
    const weekly = { id: 'd', turn: 'weekly', pins: ['t:7'] };
    const on = (date, display = weekly, from = list) => ids(shelfOrder({ display, titles: from, date }));

    it('is the same all week and another the next, with the pins still first', () => {
      expect(on('2026-12-28')).toEqual(on('2027-01-03'));
      expect(on('2026-12-28')).not.toEqual(on('2027-01-04'));
      expect(on('2027-01-04')[0]).toBe('t:7');
      expect([...on('2026-12-28')].sort()).toEqual(ids(list).sort());
    });

    // Written out: any other way of turning would move every shelf in the house in the middle of its week.
    it('is this order and no other', () => {
      const six = many('t', 6);
      expect(on('2026-12-29', { id: 'd', turn: 'daily' }, six)).toEqual(['t:1', 't:2', 't:3', 't:6', 't:5', 't:4']);
      expect(on('2026-12-29', { id: 'd', turn: 'weekly' }, six)).toEqual(['t:1', 't:2', 't:5', 't:6', 't:4', 't:3']);
    });

    it('daily changes with the date', () => {
      expect(on('2026-12-28', { id: 'd', turn: 'daily' })).not.toEqual(on('2026-12-29', { id: 'd', turn: 'daily' }));
    });

    it('two displays of the same titles turn differently', () => {
      expect(on('2026-12-28', { id: 'e', turn: 'weekly' })).not.toEqual(on('2026-12-28', { id: 'f', turn: 'weekly' }));
    });

    it('a title that comes or goes, or a source that answers in another order, moves no other in the week', () => {
      const without = list.filter(({ id }) => id !== 't:12');
      expect(on('2026-12-28', weekly, without)).toEqual(on('2026-12-28').filter((id) => id !== 't:12'));
      expect(on('2026-12-28', weekly, [...list].reverse())).toEqual(on('2026-12-28'));
    });
  });
});

describe('arrangePage: one tab', () => {
  const a = { id: 'a', name: 'First' };
  const b = { id: 'b', name: 'Second', turn: 'weekly' };

  it('gives each shelf its name, note, whole count and the titles that face out', () => {
    const page = arrangePage({ displays: [a, b], titles: new Map([['a', many('x', 20)], ['b', many('y', 2)]]), date: '2026-12-29' });
    expect(page.problems).toEqual([]);
    expect(page.shelves.map(({ id, name, note, total }) => ({ id, name, note, total }))).toEqual([
      { id: 'a', name: 'First', note: null, total: 20 },
      { id: 'b', name: 'Second', note: 'Changes every Monday', total: 2 },
    ]);
    expect(page.shelves[0].titles).toHaveLength(FACING_OUT_MAX);
  });

  it('a display of two rows faces out twice as many; anything but 2 is one row', () => {
    const at = (rows) => { const [shelf] = arrangePage({ displays: [{ ...a, rows }], titles: new Map([['a', many('x', 30)]]), date: '2026-12-29' }).shelves; return [shelf.rows, shelf.titles.length]; };
    expect([2, 1, undefined, 3, 'two'].map(at)).toEqual([[2, 24], ...Array(4).fill([1, 12])]);
  });

  it('a title faces out once: the upper shelf keeps it, the lower takes its next one', () => {
    const lower = many('y', 14);
    const page = arrangePage({ displays: [a, b], titles: new Map([['a', [lower[0], title('x:1')]], ['b', lower]]), date: '2026-12-29' });
    expect(ids(page.shelves[0].titles)).toEqual(['y:1', 'x:1']);
    expect(ids(page.shelves[1].titles)).toEqual(ids(lower.slice(1, 13)));
    expect(page.shelves[1].total).toBe(14);
  });

  it('a title the upper shelf holds but does not face out is free for the lower', () => {
    const upper = many('x', 13);
    const page = arrangePage({ displays: [a, b], titles: new Map([['a', upper], ['b', [upper[12]]]]), date: '2026-12-29' });
    expect(ids(page.shelves[1].titles)).toEqual(['x:13']);
  });

  it('leaves out a shelf with nothing to face out', () => {
    const same = titles('t:1');
    const page = arrangePage({ displays: [a, b, { id: 'c', name: 'Not built' }], titles: new Map([['a', same], ['b', same]]), date: '2026-12-29' });
    expect(ids(page.shelves)).toEqual(['a']);
  });

  it('each tab is its own page: the same display and title can face out on both', () => {
    const held = new Map([['a', titles('t:1')], ['b', titles('t:1', 't:2')]]);
    const both = arrangePage({ displays: [a, b], titles: held, date: '2026-12-29' });
    const alone = arrangePage({ displays: [b], titles: held, date: '2026-12-29' });
    expect(ids(both.shelves[1].titles)).toEqual(['t:2']);
    expect(ids(alone.shelves[0].titles)).toEqual(['t:1', 't:2']);
  });

  it('passes on the displays whose dates cannot be read', () => {
    const broken = { id: 'broken', up: { from: 'someday', to: '12-31' } };
    expect(arrangePage({ displays: [broken], titles: new Map(), date: '2026-12-29' }))
      .toEqual({ shelves: [], problems: [{ id: 'broken', message: expect.any(String) }] });
  });
});
