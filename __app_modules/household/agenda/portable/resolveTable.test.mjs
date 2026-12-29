import { describe, it, expect } from 'vitest';
import { resolveTable } from './resolveTable.mjs';

const dates = ['2026-01-04', '2026-01-11', '2026-01-18'];
const base = (rows) => ({
  people: [],
  occurrences: {},
  sections: [{ uid: 'main', rows: Object.keys(rows) }],
  rows,
});
const span = { from: '2026-01-04', until: null };
const cell = (table, date, rowId) => table.find((c) => c.date === date).rows.find((r) => r.rowId === rowId);

describe('repeat', () => {
  it('uses the row item every date', () => {
    const program = base({ a: { item: { input: 'src:1', action: 'Open' }, rule: { kind: 'repeat' }, span } });
    const table = resolveTable({ program, dates });
    expect(cell(table, '2026-01-18', 'a')).toMatchObject({
      state: 'on',
      source: 'rule',
      item: { input: 'src:1', action: 'Open' },
    });
  });
  it('a cell is that date only; a carry cell is from that date on', () => {
    const cells = { '2026-01-04': { input: 'src:9' }, '2026-01-11': { input: 'src:2', carry: true } };
    const program = base({ a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span, cells } });
    const table = resolveTable({ program, dates });
    expect(cell(table, '2026-01-04', 'a')).toMatchObject({ source: 'planned', item: { input: 'src:9' } });
    expect(cell(table, '2026-01-11', 'a')).toMatchObject({ source: 'planned', item: { input: 'src:2' } });
    expect(cell(table, '2026-01-18', 'a')).toMatchObject({ source: 'rule', item: { input: 'src:2' } });
  });
  it('a cell may set other list-item fields for its date, and never leaks its flags', () => {
    const cells = { '2026-01-11': { input: 'src:2', title: 'Special', once: true } };
    const program = base({ a: { title: 'A', item: { input: 'src:1' }, rule: { kind: 'repeat' }, span, cells } });
    const resolved = cell(resolveTable({ program, dates }), '2026-01-11', 'a');
    expect(resolved.item).toEqual({ input: 'src:2', title: 'Special' });
  });
});

describe('pick', () => {
  const rows = {
    h: { item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span, cells: { '2026-01-04': { input: 'src:7' } } },
  };
  it('holds the previous value and flags it', () => {
    const table = resolveTable({ program: base(rows), dates });
    expect(cell(table, '2026-01-11', 'h')).toMatchObject({ item: { input: 'src:7' }, source: 'rule' });
    expect(cell(table, '2026-01-11', 'h').flags).toContain('not_picked');
    expect(cell(table, '2026-01-04', 'h').flags).not.toContain('not_picked');
  });
  it('starts from the held value', () => {
    const program = base({ h: { item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span } });
    const table = resolveTable({ program, dates, held: { h: 'src:5' } });
    expect(cell(table, '2026-01-04', 'h').item.input).toBe('src:5');
  });
  it('with nothing to hold, the cell is empty and flagged', () => {
    const program = base({ h: { item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span } });
    const resolved = cell(resolveTable({ program, dates }), '2026-01-04', 'h');
    expect(resolved.item).toEqual({});
    expect(resolved.flags).toContain('not_picked');
  });
  it('when_empty off leaves the row off', () => {
    const program = base({ h: { item: {}, rule: { kind: 'pick', when_empty: 'off' }, span } });
    expect(cell(resolveTable({ program, dates }), '2026-01-04', 'h').state).toBe('off');
  });
  it('flags a value repeated from the previous meeting', () => {
    const cells = { '2026-01-04': { input: 'src:7' }, '2026-01-11': { input: 'src:7' } };
    const program = base({ h: { item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span, cells } });
    const table = resolveTable({ program, dates });
    expect(cell(table, '2026-01-04', 'h').flags).not.toContain('repeats_last');
    expect(cell(table, '2026-01-11', 'h').flags).toContain('repeats_last');
  });
});

describe('columns', () => {
  it('marks a skipped date and resolves no rows for it', () => {
    const program = {
      ...base({ a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span } }),
      occurrences: { '2026-01-11': { skipped: true } },
    };
    const table = resolveTable({ program, dates });
    expect(table[1]).toMatchObject({ date: '2026-01-11', skipped: true, rows: [] });
  });
  it('reports where a moved meeting is held', () => {
    const program = {
      ...base({ a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span } }),
      occurrences: { '2026-01-11': { held_on: '2026-01-12' } },
    };
    expect(resolveTable({ program, dates })[1]).toMatchObject({ skipped: false, heldOn: '2026-01-12' });
  });
  it('lists an off row unchecked and omits an absent one', () => {
    const program = base({
      a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span, off: ['2026-01-04'] },
      b: { item: { input: 'src:2' }, rule: { kind: 'repeat' }, on: ['2026-01-11'] },
    });
    const table = resolveTable({ program, dates });
    expect(cell(table, '2026-01-04', 'a').state).toBe('off');
    expect(cell(table, '2026-01-04', 'b')).toBeUndefined();
    expect(cell(table, '2026-01-11', 'b').state).toBe('on');
  });
  it('keeps section order across sections', () => {
    const program = {
      people: [],
      occurrences: {},
      sections: [{ uid: 'one', rows: ['b'] }, { uid: 'two', rows: ['a'] }],
      rows: {
        a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span },
        b: { item: { input: 'src:2' }, rule: { kind: 'repeat' }, span },
      },
    };
    expect(resolveTable({ program, dates })[0].rows.map((row) => row.rowId)).toEqual(['b', 'a']);
  });
  it('does not change the program it is given', () => {
    const program = base({ a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span } });
    const before = structuredClone(program);
    resolveTable({ program, dates });
    expect(program).toEqual(before);
  });
});

describe('rotate', () => {
  const people = [1, 2, 3].map((n) => ({ id: `p${n}`, person: { kind: 'user', id: `person-${n}` } }));
  const guest = { id: 'g', person: { kind: 'guest', id: 'visitor' }, on: ['2026-01-11'] };
  const rule = { kind: 'rotate', over: 'people', value: 'app:chooser/{person.id}' };
  const program = (extra = {}) => ({
    ...base({ r: { item: { action: 'Open' }, rule, span, ...extra } }),
    people: [...people, guest],
  });
  const inputs = (table) => table.map((column) => column.rows[0].item.input);

  it('walks the standing people in order and wraps, never a one-date guest', () => {
    const table = resolveTable({
      program: program(),
      dates: [...dates, '2026-01-25'],
      held: { r: 'app:chooser/person-2' },
    });
    expect(inputs(table)).toEqual([
      'app:chooser/person-3', 'app:chooser/person-1', 'app:chooser/person-2', 'app:chooser/person-3',
    ]);
  });
  it('starts with the first person when nothing was held', () => {
    expect(resolveTable({ program: program(), dates })[0].rows[0].item.input).toBe('app:chooser/person-1');
  });
  it('a planned cell re-anchors the rotation', () => {
    const cells = { '2026-01-04': { input: 'app:chooser/person-1' } };
    const table = resolveTable({ program: program({ cells }), dates });
    expect(table[1].rows[0].item.input).toBe('app:chooser/person-2');
  });
  it('does not advance through an off date', () => {
    const offOnce = program({ off: ['2026-01-11'] });
    const table = resolveTable({ program: offOnce, dates, held: { r: 'app:chooser/person-1' } });
    expect(table[0].rows[0].item.input).toBe('app:chooser/person-2');
    expect(table[1].rows[0].state).toBe('off');
    expect(table[2].rows[0].item.input).toBe('app:chooser/person-3');
  });
  it('does not advance through a skipped date', () => {
    const skipped = { ...program(), occurrences: { '2026-01-11': { skipped: true } } };
    const table = resolveTable({ program: skipped, dates, held: { r: 'app:chooser/person-1' } });
    expect(table[0].rows[0].item.input).toBe('app:chooser/person-2');
    expect(table[2].rows[0].item.input).toBe('app:chooser/person-3');
  });
  describe('with someone away', () => {
    const away = (n, ...awayDates) => ({ ...people[n - 1], away: awayDates });
    const withAway = (...entries) => ({ ...program(), people: entries });
    const chooser = (n) => `app:chooser/person-${n}`;

    it('passes over them: the next person present takes the turn, and they miss it', () => {
      const table = resolveTable({
        program: withAway(people[0], away(2, '2026-01-04'), people[2]),
        dates: [...dates, '2026-01-25'],
        held: { r: chooser(1) },
      });
      expect(inputs(table)).toEqual([chooser(3), chooser(1), chooser(2), chooser(3)]);
    });
    it('changes nothing on a date their turn would not come', () => {
      const table = resolveTable({
        program: withAway(people[0], people[1], away(3, '2026-01-04')),
        dates,
        held: { r: chooser(1) },
      });
      expect(inputs(table)).toEqual([chooser(2), chooser(3), chooser(1)]);
    });
    it('passes over two people away together', () => {
      const table = resolveTable({
        program: withAway(people[0], away(2, '2026-01-04'), away(3, '2026-01-04')),
        dates: ['2026-01-04', '2026-01-11'],
        held: { r: chooser(3) },
      });
      expect(inputs(table)).toEqual([chooser(1), chooser(2)]);
      const nextWeek = resolveTable({
        program: withAway(people[0], away(2, '2026-01-04'), away(3, '2026-01-04')),
        dates: ['2026-01-04'],
        held: { r: chooser(1) },
      });
      expect(inputs(nextWeek)).toEqual([chooser(1)]);
    });
    it('with everyone away the order goes on as usual', () => {
      const all = withAway(away(1, '2026-01-04'), away(2, '2026-01-04'), away(3, '2026-01-04'));
      const table = resolveTable({ program: all, dates: ['2026-01-04'], held: { r: chooser(1) } });
      expect(inputs(table)).toEqual([chooser(2)]);
    });
  });
  it('accepts an explicit values list', () => {
    const explicit = base({ r: { item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2'] }, span } });
    expect(inputs(resolveTable({ program: explicit, dates }))).toEqual(['x:1', 'x:2', 'x:1']);
  });
  it('with no one to walk, holds and flags the cell', () => {
    const empty = { ...base({ r: { item: {}, rule, span } }), people: [guest] };
    const resolved = resolveTable({ program: empty, dates, held: { r: 'app:chooser/person-1' } })[0].rows[0];
    expect(resolved.item.input).toBe('app:chooser/person-1');
    expect(resolved.flags).toContain('not_picked');
  });
});

describe('next', () => {
  const sequences = { n: ['s:1', 's:2', 's:3'] };
  const program = (cells, extra = {}) => base({
    n: { item: {}, rule: { kind: 'next', within: 'src:container' }, span, cells, ...extra },
  });
  const inputs = (table) => table.map((column) => column.rows[0].item.input);

  it('advances from the held value', () => {
    const table = resolveTable({ program: program(), dates, held: { n: 's:1' }, sequences });
    expect(inputs(table)).toEqual(['s:2', 's:3', 's:3']);
    expect(table[1].rows[0].flags).not.toContain('sequence_finished');
    expect(table[2].rows[0].flags).toContain('sequence_finished');
  });
  it('a once cell does not move the sequence', () => {
    const cells = { '2026-01-04': { input: 'other:9', once: true } };
    const table = resolveTable({ program: program(cells), dates, held: { n: 's:1' }, sequences });
    expect(inputs(table)).toEqual(['other:9', 's:2', 's:3']);
  });
  it('a planned cell inside the sequence continues from there', () => {
    const cells = { '2026-01-04': { input: 's:3' } };
    const table = resolveTable({ program: program(cells), dates, held: { n: 's:1' }, sequences });
    expect(table[1].rows[0].flags).toContain('sequence_finished');
  });
  it('starts at the first item with no history', () => {
    expect(resolveTable({ program: program(), dates, sequences })[0].rows[0].item.input).toBe('s:1');
  });
  it('does not advance through an unchecked date or a skipped one', () => {
    const offOnce = program(undefined, { off: ['2026-01-04'] });
    expect(inputs(resolveTable({ program: offOnce, dates, held: { n: 's:1' }, sequences })).slice(1))
      .toEqual(['s:2', 's:3']);
    const skipped = { ...program(), occurrences: { '2026-01-04': { skipped: true } } };
    const table = resolveTable({ program: skipped, dates, held: { n: 's:1' }, sequences });
    expect(table[1].rows[0].item.input).toBe('s:2');
  });
  it('flags a row whose sequence is unknown or empty', () => {
    const resolved = resolveTable({ program: program(), dates })[0].rows[0];
    expect(resolved.item.input).toBeUndefined();
    expect(resolved.flags).toContain('sequence_finished');
  });
});

describe('used_recently', () => {
  const pick = (cells, rule = {}) => base({
    h: { item: {}, rule: { kind: 'pick', when_empty: 'hold', ...rule }, span, cells },
  });

  it('flags a planned pick used at a recent held meeting, and not one used longer ago', () => {
    const history = { h: ['src:1', 'src:2', 'src:3', 'src:4', 'src:5'] };
    const cells = { '2026-01-04': { input: 'src:4' }, '2026-01-11': { input: 'src:5' } };
    const table = resolveTable({ program: pick(cells), dates, history });
    expect(cell(table, '2026-01-04', 'h').flags).toContain('used_recently');
    expect(cell(table, '2026-01-11', 'h').flags).not.toContain('used_recently');
  });
  it('counts earlier columns and honours the rule recent count', () => {
    const cells = {
      '2026-01-04': { input: 'src:8' },
      '2026-01-11': { input: 'src:9' },
      '2026-01-18': { input: 'src:8' },
    };
    const table = resolveTable({ program: pick(cells), dates });
    expect(cell(table, '2026-01-18', 'h').flags).toContain('used_recently');
    const short = resolveTable({ program: pick(cells, { recent: 1 }), dates });
    expect(cell(short, '2026-01-18', 'h').flags).not.toContain('used_recently');
  });
  it('is not reported on rule-filled cells or other rule kinds', () => {
    const history = { h: ['src:1'], a: ['src:1'] };
    const program = base({
      h: { item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span },
      a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span, cells: { '2026-01-04': { input: 'src:1' } } },
    });
    const table = resolveTable({ program, dates, held: { h: 'src:1' }, history });
    expect(cell(table, '2026-01-04', 'h').flags).not.toContain('used_recently');
    expect(cell(table, '2026-01-04', 'a').flags).not.toContain('used_recently');
  });
});

describe('cannot_play', () => {
  it('flags a planned or rule-filled cell whose content no longer plays', () => {
    const program = base({
      a: { item: { input: 'src:gone' }, rule: { kind: 'repeat' }, span },
      b: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span, cells: { '2026-01-11': { input: 'src:gone' } } },
    });
    const table = resolveTable({ program, dates, unplayable: new Set(['src:gone']) });
    expect(cell(table, '2026-01-04', 'a').flags).toContain('cannot_play');
    expect(cell(table, '2026-01-04', 'b').flags).not.toContain('cannot_play');
    expect(cell(table, '2026-01-11', 'b').flags).toContain('cannot_play');
  });
});

describe('repeats_last', () => {
  it('is never reported on a repeat row, which repeats by design', () => {
    const program = base({ a: { item: { input: 'src:1' }, rule: { kind: 'repeat' }, span } });
    const table = resolveTable({ program, dates, held: { a: 'src:1' } });
    expect(table.flatMap((column) => column.rows[0].flags)).not.toContain('repeats_last');
  });
  it('is reported on a rotation or sequence that did not move on', () => {
    const single = base({ r: { item: {}, rule: { kind: 'rotate', values: ['x:1'] }, span } });
    expect(resolveTable({ program: single, dates })[1].rows[0].flags).toContain('repeats_last');
    const walking = base({ r: { item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2'] }, span } });
    expect(resolveTable({ program: walking, dates })[1].rows[0].flags).not.toContain('repeats_last');
    const sequence = base({ n: { item: {}, rule: { kind: 'next', within: 'src:box' }, span } });
    const finished = resolveTable({ program: sequence, dates, held: { n: 's:1' }, sequences: { n: ['s:1'] } });
    expect(finished[0].rows[0].flags).toEqual(['sequence_finished', 'repeats_last']);
  });
  it('compares with what last played, not with where the rule stands, after a one-off', () => {
    const cells = { '2026-01-04': { input: 'x:9', once: true } };
    const program = base({ r: { item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2'] }, span, cells } });
    // The held meeting played a one-off x:9; the rule still stands at x:1.
    const table = resolveTable({ program, dates, held: { r: 'x:1' }, played: { r: 'x:9' } });
    expect(table[0].rows[0].item.input).toBe('x:9');
    expect(table[0].rows[0].flags).toContain('repeats_last');
    expect(table[1].rows[0].item.input).toBe('x:2');
  });
});

it('keeps held sequence and people turns after a one-time pick, absence, skip and move across fall rollover', () => {
  const sundays = ['2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'];
  const program = base({
    drill: { span, rule: { kind: 'next' }, cells: { [sundays[0]]: { input: 'X', once: true } }, off: [sundays[2]] },
    turn: { span, rule: { kind: 'rotate', value: '{person.id}' } },
  });
  program.people = [{ id: 'one', away: [sundays[0]] }, { id: 'two' }];
  program.occurrences = { [sundays[1]]: { skipped: true }, [sundays[2]]: { held_on: '2026-11-09' } };
  const before = structuredClone(program);
  const table = resolveTable({ program, dates: sundays, sequences: { drill: ['A', 'B', 'C'] }, held: { drill: 'A' } });
  expect(table.map(column => column.rows.map(row => row.item.input))).toEqual([
    ['X', 'two'], [], ['B', 'one'], ['B', 'two'], ['C', 'one'],
  ]);
  expect(table[2].heldOn).toBe('2026-11-09');
  expect(program).toEqual(before);
});

// A `once` cell that sets no input (a one-date title, say) plays the rule's
// value without moving the rule along: the next date gives that value again,
// so no item and no person's turn is passed over.
describe('a once cell without an input', () => {
  const fourDates = ['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25'];
  const cells = { '2026-01-11': { once: true, title: 'Guest night' } };
  const people = ['ann', 'ben', 'cat'].map((id) => ({ id, span }));
  const table = () => resolveTable({
    program: {
      ...base({
        n: { item: { action: 'Play' }, rule: { kind: 'next' }, span, cells },
        r: { item: { action: 'Open' }, rule: { kind: 'rotate', values: ['a', 'b', 'c'] }, span, cells },
        p: { item: { action: 'Open' }, rule: { kind: 'rotate', value: 'person:{person.id}' }, span, cells },
      }),
      people,
    },
    dates: fourDates,
    held: { n: 's:1', r: 'a', p: 'person:ann' },
    sequences: { n: ['s:1', 's:2', 's:3', 's:4', 's:5'] },
  });
  const row = (rowId) => table().map((column) => column.rows.find((entry) => entry.rowId === rowId));

  it('does not move a next row along', () => {
    expect(row('n').map((entry) => entry.item.input)).toEqual(['s:2', 's:3', 's:3', 's:4']);
    expect(row('n')[1]).toMatchObject({ source: 'rule', item: { title: 'Guest night' }, flags: [] });
    expect(row('n')[2].flags).toEqual(['repeats_last']);
  });
  it('does not take a turn from a rotation over values', () => {
    expect(row('r').map((entry) => entry.item.input)).toEqual(['b', 'c', 'c', 'a']);
    expect(row('r')[2].flags).toEqual(['repeats_last']);
  });
  it('does not take a turn from a rotation over people', () => {
    expect(row('p').map((entry) => entry.item.input))
      .toEqual(['person:ben', 'person:cat', 'person:cat', 'person:ann']);
  });
});
