import { describe, expect, it } from 'vitest';
import {
  arrangedFile, arrangementMark, changesBetween, checkedDisplay, checkedTabs, keepUnshown, newId, shownLine, whenUp, withDisplay, withLines, withTabList, withoutDisplay,
} from './arranging.mjs';

const raw = {
  mine: 1,
  tabs: [{ id: 'one', name: 'One', displays: ['a', 'secret', 'b'], colour: 'red' }, 'nonsense', { id: 'two', name: 'Two', displays: ['a'] }],
  displays: [{ id: 'a', name: 'A', query: 'qa', pins: ['films:1', 'films:9', 'films:2'], extra: true }, { id: 'secret', query: 'qs' }, { id: 'b', name: 'B', query: 'qb' }],
};
const shown = {
  tabs: [{ id: 'one', name: 'One', up: null, hidden: false, displays: ['a', 'b'] }, { id: 'two', name: 'Two', up: null, hidden: false, displays: ['a'] }],
  displays: [{ id: 'a' }, { id: 'b' }],
};

describe('what was not shown', () => {
  it('stays behind what it stood behind', () => {
    const is = (x) => x !== 'h' && x !== 'i';
    expect(keepUnshown(['a', 'h', 'b', 'i'], is, ['b', 'a'])).toEqual(['b', 'i', 'a', 'h']);
    expect(keepUnshown(['h', 'a', 'i'], is, ['c'])).toEqual(['h', 'i', 'c']);
    expect(keepUnshown(['a', 'h'], is, ['h', 'a'])).toEqual(['h', 'a']);
  });
});

describe('tabs', () => {
  const save = (tabs, file = raw, as = shown) => withTabList(file, as, checkedTabs(tabs), 's');

  it('order, name, dates, hidden and displays; unknown fields, entries nobody can read and hidden displays stay', () => {
    const next = save([{ id: 'two', name: 'Second', up: { from: '06-01', to: '06-30' }, hidden: true }, { id: 'one', displays: ['b'] }]);
    expect(next.tabs).toEqual([
      { id: 'two', name: 'Second', up: { from: '06-01', to: '06-30' }, hidden: true, displays: ['a'] },
      { id: 'one', name: 'One', displays: ['secret', 'b'], colour: 'red' }, 'nonsense',
    ]);
    expect([next.mine, next.displays]).toEqual([1, raw.displays]);
    expect(save(next.tabs.slice(0, 1).map(({ id }) => ({ id, up: null, hidden: false })), next, { ...shown, tabs: [{ ...next.tabs[0] }] }).tabs[0]).toEqual({ id: 'two', name: 'Second', displays: ['a'] });
  });

  it('a removed tab leaves its displays; a new one gets an id', () => {
    const next = save([{ id: 'one' }, { name: 'Größe & more', displays: ['b'] }]);
    expect(next.displays).toEqual(raw.displays);
    expect(next.tabs.map((tab) => tab.id ?? tab)).toEqual(['one', 'nonsense', expect.stringMatching(/^gro-e-more-[0-9a-f]{5}$/)]);
  });

  it('a file without tabs gets them only when something about its one tab changes', () => {
    const file = { displays: raw.displays };
    const all = { tabs: arrangedFile(file).tabs.map((tab) => ({ ...tab, up: null })), displays: raw.displays };
    expect(save([{ id: 'all', name: 'On display', displays: ['a', 'secret', 'b'] }], file, all)).toEqual(file);
    expect(save([{ id: 'all', name: 'Home' }], file, all).tabs).toEqual([{ id: 'all', name: 'Home', displays: ['a', 'secret', 'b'] }]);
  });

  it('refuses what cannot be a tab, and in the same words one that is not there and one not shown', () => {
    for (const bad of ['x', [{}], [{ id: 'one' }, { id: 'one' }], [{ id: 5 }], [{ id: 'one', name: ' ' }], [{ id: 'one', colour: 'x' }], [{ id: 'one', hidden: 'yes' }],
      [{ id: 'one', up: { from: '02-31', to: '03-01' } }], [{ id: 'one', up: { from: 'winter', to: '03-01' } }], [{ id: 'one', up: { from: '01-01' } }], [{ id: 'one', displays: ['a', 'a'] }]]) {
      expect(() => save(bad), JSON.stringify(bad)).toThrow(expect.objectContaining({ code: 'INVALID_ARRANGEMENT' }));
    }
    const said = (id) => { try { save([{ id: 'one', displays: [id] }]); } catch (error) { return [error.code, error.message]; } return null; };
    expect(said('secret')).toEqual(['DISPLAY_NOT_FOUND', 'Nothing on display under this name']);
    expect(said('gone')).toEqual(said('secret'));
    expect(() => save([{ id: 'gone' }])).toThrow(expect.objectContaining({ code: 'TAB_NOT_FOUND' }));
  });
});

describe('a display', () => {
  const a = { id: 'a', name: 'A', note: null, up: null, turn: 'never', rows: 1, query: 'qa', pins: ['films:1', 'films:2'], leaveOut: [] };
  const save = (changes, file = raw) => withDisplay(file, 'a', a, checkedDisplay(changes), ['one', 'two']).displays[0];

  it('only what is sent changes; hidden pins stay in their place; a usual value is not written', () => {
    expect(save({ name: 'A', pins: ['films:1', 'films:2'], turn: 'never', rows: 1 })).toEqual(raw.displays[0]);
    expect(save({ turn: 'weekly', rows: 2, note: 'Hello', pins: ['films:2', 'films:5', 'films:1'], leaveOut: ['films:4'] })).toEqual({
      ...raw.displays[0], turn: 'weekly', rows: 2, note: 'Hello', pins: ['films:2', 'films:5', 'films:1', 'films:9'], leaveOut: ['films:4'],
    });
    expect(save({ pins: [] }).pins).toEqual(['films:9']);
  });

  it('goes on and off tabs, a new one too', () => {
    const next = withDisplay(raw, 'new', { pins: [], leaveOut: [], turn: 'never', rows: 1, note: null, up: null }, { name: 'New', query: 'qn', tabs: ['two'] }, ['one', 'two']);
    expect([next.displays.at(-1), next.tabs[2].displays, next.tabs[0]]).toEqual([{ id: 'new', name: 'New', query: 'qn' }, ['a', 'new'], raw.tabs[0]]);
    expect(withDisplay(raw, 'a', a, { tabs: ['two'] }, ['one', 'two']).tabs[0].displays).toEqual(['secret', 'b']);
    expect(() => withDisplay(raw, 'a', a, { tabs: ['gone'] }, ['one'])).toThrow(expect.objectContaining({ code: 'TAB_NOT_FOUND' }));
  });

  it('deleted, it is on no tab', () => {
    const next = withoutDisplay(raw, 'a');
    expect([next.displays.map(({ id }) => id), next.tabs.map((tab) => tab.displays)]).toEqual([['secret', 'b'], [['secret', 'b'], undefined, []]]);
  });

  it('refuses what cannot be one', () => {
    for (const bad of [{ turn: 'monthly' }, { rows: 3 }, { pins: ['nothing'] }, { pins: 'films:1' }, { query: 'other' }, { id: 'b' }, { name: null }, { lines: ['x'] }]) {
      expect(() => checkedDisplay(bad), JSON.stringify(bad)).toThrow(expect.objectContaining({ code: 'INVALID_ARRANGEMENT' }));
    }
  });
});

describe('lines', () => {
  const was = [{ type: 'titles', ids: ['films:1', 'films:9'], why: 'mine' }, { type: 'list', id: 'films:secret' }, { type: 'films', library: 6, newest: 5 }];
  const seen = [shownLine(was[0], ['films:1']), null, shownLine(was[2], ['films:1'])];

  it('hidden lines and ids stay, a line that is changed keeps its own words, and only new lines are to check', () => {
    expect(seen).toEqual([{ type: 'titles', ids: ['films:1'] }, null, { type: 'films', library: 6, newest: 5 }]);
    expect(withLines(was, seen, [seen[0], seen[2]])).toEqual({ lines: was, at: [0, 2], added: [] });
    const films = { type: 'films', library: 6, notPlayedFor: 90 };
    const titles = { type: 'titles', ids: ['films:3', 'films:1'] };
    expect(withLines(was, seen, [films, titles])).toEqual({
      lines: [films, { type: 'titles', ids: ['films:3', 'films:1', 'films:9'], why: 'mine' }, was[1]], at: [0, 1], added: [films, titles],
    });
    expect(withLines(was, seen, []).lines).toEqual([was[1]]);
  });
});

describe('when it is up', () => {
  it('today, until when, and when it comes back', () => {
    const june = { up: { from: '06-01', to: '06-30' } };
    expect(whenUp(june, '2026-06-10')).toEqual({ now: true, until: '2026-06-30', from: null });
    expect(whenUp(june, '2026-05-10')).toEqual({ now: false, until: null, from: '2026-06-01' });
    expect(whenUp(june, '2026-12-10')).toEqual({ now: false, until: null, from: '2027-06-01' });
    expect(whenUp({ up: 'winter' }, '2026-12-10')).toEqual({ now: false, until: null, from: null });
    expect(whenUp({}, '2026-12-10')).toEqual({ now: true, until: null, from: null });
  });
});

describe('two people at once', () => {
  it('the mark is of what was shown, whatever the order of the fields', () => {
    expect(arrangementMark({ a: 1, b: [2] })).toBe(arrangementMark({ b: [2], a: 1 }));
    expect(arrangementMark({ a: 1 }, 'x')).not.toBe(arrangementMark({ a: 1 }, 'y'));
    expect(newId('A', 's', new Set())).not.toBe(newId('A', 's', new Set([newId('A', 's', new Set())])));
  });

  it('says what is new, changed, moved and gone', () => {
    const tab = (id, displays = []) => ({ id, name: id.toUpperCase(), displays });
    expect(changesBetween({ tabs: [tab('a'), tab('b'), tab('c')], displays: [tab('x')] }, { tabs: [tab('b'), tab('a', ['y']), tab('d')], displays: [tab('x'), tab('y')] })).toEqual([
      { tab: 'b', name: 'B', how: 'moved' }, { tab: 'a', name: 'A', how: 'changed' }, { tab: 'd', name: 'D', how: 'added' }, { tab: 'c', name: 'C', how: 'gone' },
      { display: 'y', name: 'Y', how: 'added' },
    ]);
  });
});

it('a new tab never gets a word of the page’s own addresses as its id', () => {
  const made = withTabList({ tabs: [], displays: [] }, { tabs: [], displays: [] }, ['Shelf', 'Arrange'].map((name) => ({ id: null, name })), 's').tabs;
  expect(made.map(({ id }) => id)).toEqual([expect.stringMatching(/^shelf-.+/), expect.stringMatching(/^arrange-.+/)]);
});
