import { describe, expect, it } from 'vitest';
import {
  applyOptimistic, beforeOf, formatMeetingLabel, itemInput, placementChoices, rowChanges, toCommands, toListAndColumns,
} from './tableModel.js';
import { createFakeServer } from './journeys/fakeServer.js';
import { applyCommand } from '../../portable/programCommands.mjs';
import { rowState } from '../../portable/presence.mjs';
import { eveningSeries, midweekSeries } from './journeys/fixtures.js';

async function loadTable(fixture = eveningSeries()) {
  const server = createFakeServer(fixture);
  return (await server.table('x')).document;
}

describe('formatMeetingLabel', () => {
  it('names the current meeting on its own day "Tonight", others by weekday and date', () => {
    expect(formatMeetingLabel('2026-01-04', { tonight: true })).toBe('Tonight');
    const label = formatMeetingLabel('2026-01-11');
    expect(label).toMatch(/Jan/);
    expect(label).toMatch(/11/);
    expect(label).not.toMatch(/2026/);
  });
});

describe('toListAndColumns', () => {
  it('maps rows to list items and meeting dates to columns', async () => {
    const table = await loadTable();
    const { list, columns } = toListAndColumns(table);
    expect(list.sections[0].items.map((item) => item.uid)).toEqual(['opening', 'featured', 'review', 'story', 'game']);
    expect(list.sections[0].items[0]).toMatchObject({ title: 'Opening song', active: true });
    // The first date was before anything was held: it is not shown.
    expect(columns).toHaveLength(8);
    expect(columns[0]).toMatchObject({ key: '2025-12-28', readOnly: true });
    expect(columns[1]).toMatchObject({ key: '2026-01-04', current: true, label: 'Tonight', readOnly: false });
  });

  it('a cell shows the resolved value, filled by the row or planned, with its marks in words', async () => {
    const table = await loadTable();
    const { list, columns, cellFor } = toListAndColumns(table);
    const [opening, featured] = list.sections[0].items;
    const tonight = columns[1];
    expect(cellFor(opening, tonight)).toMatchObject({ value: 'src:song/1', active: true, filledByRow: false });
    expect(cellFor(featured, tonight)).toMatchObject({ value: 'app:bank/person-1', filledByRow: true });
    const later = cellFor(opening, columns[2]);
    expect(later.value).toBe('src:song/1');
    expect(later.marks.map((mark) => mark.text).join(' ')).not.toMatch(/not_picked|repeats_last/);
    expect(later.marks.length).toBeGreaterThan(0);
  });

  it('a row unchecked from the current meeting reads as unchecked', async () => {
    const fixture = eveningSeries();
    fixture.program.rows.game.off_from = '2026-01-04';
    const { list } = toListAndColumns(await loadTable(fixture));
    expect(list.sections[0].items[4].active).toBe(false);
  });

  it('keeps sections and their titles', async () => {
    const { list } = toListAndColumns(await loadTable(midweekSeries()));
    expect(list.sections.map((section) => section.uid)).toEqual(['first', 'second']);
    expect(list.sections[1].title).toBe('After');
  });
});

describe('toCommands', () => {
  const context = async () => {
    const table = await loadTable();
    return { table, currentDate: '2026-01-04', focusDate: '2026-01-04' };
  };

  it('a picked value is a set-cell with what the editor was showing', async () => {
    const edit = { type: 'update-cell', itemUid: 'opening', column: '2026-01-11', changes: { input: 'src:song/2' } };
    expect(toCommands(edit, await context())).toEqual([{
      type: 'set-cell',
      row: 'opening',
      date: '2026-01-11',
      value: { input: 'src:song/2' },
      prev: { input: 'src:song/1' },
    }]);
  });

  it('on a row that goes in order, a pick plays that date only, even one the row reaches later', async () => {
    const edit = { type: 'update-cell', itemUid: 'story', column: '2026-01-11', changes: { input: 'src:film/1' } };
    expect(toCommands(edit, await context())[0].value).toEqual({ input: 'src:film/1', once: true });
    const later = { ...edit, changes: { input: 'src:episode/5' } };
    expect(toCommands(later, await context())[0].value).toEqual({ input: 'src:episode/5', once: true });
  });

  it('the cell checkbox is that date; the row checkbox is from the current meeting on', async () => {
    const cell = { type: 'update-cell', itemUid: 'game', column: '2026-01-18', changes: { active: false } };
    expect(toCommands(cell, await context()))
      .toEqual([{ type: 'set-cell-on', row: 'game', date: '2026-01-18', on: false }]);
    const row = { type: 'update-item', itemUid: 'game', changes: { active: false } };
    expect(toCommands(row, await context()))
      .toEqual([{ type: 'set-row-on', row: 'game', date: '2026-01-04', on: false }]);
  });

  it('row settings become update-row', async () => {
    const edit = { type: 'update-item', itemUid: 'review', changes: { title: 'Week review' } };
    expect(toCommands(edit, await context())).toEqual([
      { type: 'update-row', row: 'review', changes: { title: 'Week review' } },
    ]);
    const image = { type: 'update-item', itemUid: 'review', changes: { image: '/media/img/x.jpg' } };
    expect(toCommands(image, await context())[0].changes.item).toMatchObject({ image: '/media/img/x.jpg' });
  });

  it('a new target from the item editor sets the row item in one encoding', () => {
    const row = { item: { input: 'app:weekly-review', action: 'Open' } };
    const changes = { play: { contentId: 'src:item/5' }, open: undefined, input: undefined, action: undefined };
    expect(rowChanges(row, changes)).toEqual({ item: { input: 'src:item/5', action: 'Play' } });
  });

  it('add, delete, duplicate, move and swap', async () => {
    const ctx = await context();
    const addItem = { type: 'add-item', sectionUid: 'main', item: { play: { contentId: 'src:item/7' } } };
    const [add] = toCommands(addItem, ctx);
    expect(add).toMatchObject({ type: 'add-row', section: 'main', date: '2026-01-04' });
    expect(add.row.item).toEqual({ input: 'src:item/7', action: 'Play' });
    expect(add.rowId).toMatch(/^row-/);
    const [onLater] = toCommands({ ...addItem, column: '2026-01-18' }, ctx);
    expect(onLater).toMatchObject({ type: 'add-row', date: '2026-01-18' });
    expect(toCommands({ type: 'delete-item', itemUid: 'game' }, ctx))
      .toEqual([{ type: 'delete-row', row: 'game', date: '2026-01-04' }]);
    const [copy] = toCommands({ type: 'duplicate-item', itemUid: 'review' }, ctx);
    expect(copy).toMatchObject({ type: 'add-row', before: 'story' });
    expect(copy.row).toMatchObject({ title: 'Review', rule: { kind: 'repeat' } });
    expect(toCommands({ type: 'move-item', itemUid: 'game', beforeUid: 'opening' }, ctx))
      .toEqual([{ type: 'move-row', row: 'game', section: 'main', before: 'opening' }]);
    const [swap] = toCommands({ type: 'swap-items', firstUid: 'review', secondUid: 'game' }, ctx);
    expect(swap).toEqual({
      type: 'swap-cells',
      first: 'review',
      second: 'game',
      date: '2026-01-04',
      values: { review: { input: 'app:gratitude' }, game: { input: 'app:weekly-review' } },
    });
    expect(toCommands({ type: 'add-section', section: {} }, ctx)).toEqual([]);
  });
});

describe('applyOptimistic', () => {
  it('shows a picked value at once and keeps every other cell as the server sent it', async () => {
    const table = await loadTable();
    const value = { input: 'src:song/3' };
    const command = { op_id: 'a', type: 'set-cell', row: 'opening', date: '2026-01-18', value };
    const next = applyOptimistic(table, [command]);
    const { list, columns, cellFor } = toListAndColumns(next);
    const opening = list.sections[0].items[0];
    expect(cellFor(opening, columns[3]).value).toBe('src:song/3');
    expect(cellFor(opening, columns[3]).filledByRow).toBe(false);
    expect(cellFor(opening, columns[2]).value).toBe('src:song/1');
    expect(itemInput(next.columns[5].rows.find((entry) => entry.rowId === 'opening').item)).toBe('src:song/3');
  });

  it('re-anchors a rotation from a planned person', async () => {
    const table = await loadTable();
    const command = {
      op_id: 'a', type: 'set-cell', row: 'featured', date: '2026-01-04', value: { input: 'app:bank/person-2' },
    };
    const next = applyOptimistic(table, [command]);
    const after = (date) => {
      const column = next.columns.find((entry) => entry.date === date);
      return itemInput(column.rows.find((entry) => entry.rowId === 'featured').item);
    };
    expect(after('2026-01-04')).toBe('app:bank/person-2');
    expect(after('2026-01-11')).toBe('app:bank/person-1');
  });

  it('a one-off on a held date moves no rotation in the re-resolved dates either', async () => {
    const table = await loadTable();
    // The held 28th played person-1 as a one-off; the 4th had a planned person.
    const held = table.columns.find((column) => column.date === '2025-12-28');
    held.rows.find((entry) => entry.rowId === 'featured').item.input = 'app:bank/person-1';
    table.program.rows.featured.cells = {
      '2025-12-28': { input: 'app:bank/person-1', once: true },
      '2026-01-04': { input: 'app:bank/person-2' },
    };
    const next = applyOptimistic(table, [{ op_id: 'a', type: 'clear-cell', row: 'featured', date: '2026-01-04' }]);
    const tonight = next.columns.find((column) => column.date === '2026-01-04');
    // The one-off did not take person-1's turn: the rotation starts from its own place.
    expect(itemInput(tonight.rows.find((entry) => entry.rowId === 'featured').item)).toBe('app:bank/person-1');
  });

  it('a new row appears and a deleted row leaves', async () => {
    const table = await loadTable();
    const add = { op_id: 'a', type: 'add-row', rowId: 'row-new', section: 'main', date: '2026-01-04', row: {
      title: 'New', item: { input: 'src:item/1', action: 'Play' },
    } };
    const del = { op_id: 'b', type: 'delete-row', row: 'game', date: '2026-01-04' };
    const next = applyOptimistic(table, [add, del]);
    const tonight = next.columns.find((column) => column.date === '2026-01-04');
    expect(tonight.rows.map((entry) => entry.rowId)).toEqual(['opening', 'featured', 'review', 'story', 'row-new']);
    const held = next.columns.find((column) => column.date === '2025-12-28');
    expect(held.rows.map((entry) => entry.rowId)).toContain('game');
  });

  it('ignores a command the shared functions refuse', async () => {
    const table = await loadTable();
    const refused = { op_id: 'a', type: 'set-cell', row: 'opening', date: '2025-12-28', value: { input: 'src:x/1' } };
    expect(applyOptimistic(table, [refused])).toBe(table);
  });
});

describe('this week only', () => {
  async function presenceAfter(focusDate) {
    const table = await loadTable();
    const ctx = { table, currentDate: '2026-01-04', focusDate };
    const commands = toCommands({ type: 'row-this-week-only', itemUid: 'game' }, ctx);
    let program = table.program;
    for (const command of commands) {
      program = applyCommand(program, command, { currentDate: '2026-01-04', calendar: table.series.calendar }).program;
    }
    const dates = ['2025-12-28', '2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25'];
    const before = rowState(table.program.rows.game, '2025-12-28');
    return { before, ...Object.fromEntries(dates.map((date) => [date, rowState(program.rows.game, date)])) };
  }

  it('keeps the row on the planned date only, from tonight on; past dates keep it', async () => {
    const presence = await presenceAfter('2026-01-11');
    expect(presence['2025-12-28']).toBe(presence.before);
    expect(presence['2026-01-04']).not.toBe('on');
    expect(presence['2026-01-11']).toBe('on');
    expect(presence['2026-01-18']).not.toBe('on');
    expect(presence['2026-01-25']).not.toBe('on');
  });

  it('on tonight, it is tonight only', async () => {
    const presence = await presenceAfter('2026-01-04');
    expect(presence['2026-01-04']).toBe('on');
    expect(presence['2026-01-11']).not.toBe('on');
  });
});

describe('undo shows at once', () => {
  const value = { input: 'src:song/2' };
  const pick = { op_id: 'op-pick', type: 'set-cell', row: 'opening', date: '2026-01-11', value };
  const valueOn = (table) => table.program.rows.opening.cells?.['2026-01-11'];

  it('an undo of a change still on its way drops the change', async () => {
    const table = await loadTable();
    const shown = applyOptimistic(table, [pick, { op_id: 'op-undo', type: 'undo', undoes: 'op-pick' }]);
    expect(valueOn(shown)).toEqual(valueOn(table));
  });

  it('an undo of a change the server already shows puts back what it replaced', async () => {
    const server = createFakeServer(eveningSeries());
    const before = beforeOf((await server.table('x')).document, pick);
    await server.commands('x', [pick]);
    const changed = (await server.table('x')).document;
    expect(valueOn(changed)).toEqual({ input: 'src:song/2' });
    const shown = applyOptimistic(changed, [{ op_id: 'op-undo', type: 'undo', undoes: 'op-pick', restore: before }]);
    expect(valueOn(shown)).toBeUndefined();
  });
});

describe('cannot be played', () => {
  const gone = { input: 'src:song/2' };

  async function goneTable() {
    const server = createFakeServer({ ...eveningSeries(), unplayable: ['src:song/2'] });
    await server.commands('x', [{ op_id: 'g', type: 'set-cell', row: 'opening', date: '2026-01-11', value: gone }]);
    return (await server.table('x')).document;
  }

  it('a cell the server marks shows the mark in the household\'s words', async () => {
    const { list, columns, cellFor } = toListAndColumns(await goneTable());
    const opening = list.sections[0].items[0];
    const date = columns.find((column) => column.key === '2026-01-11');
    expect(cellFor(opening, date).marks).toEqual([
      { key: 'cannot_play', text: 'This can\'t be played any more. Choose another.' },
    ]);
  });

  it('the mark stays on a cell the browser re-resolves while a change is on its way', async () => {
    const table = await goneTable();
    const move = { op_id: 'm', type: 'set-cell', row: 'opening', date: '2026-01-18', value: gone };
    const { list, columns, cellFor } = toListAndColumns(applyOptimistic(table, [move]));
    const opening = list.sections[0].items[0];
    const date = columns.find((column) => column.key === '2026-01-18');
    expect(cellFor(opening, date).marks.map((mark) => mark.key)).toContain('cannot_play');
  });
});

describe('placementChoices (a date\'s own place for an item)', () => {
  const table = {
    program: {
      sections: [{ uid: 'open', title: 'Opening', rows: ['song', 'game'] }, { uid: 'close', title: '', rows: ['prayer'] }],
      rows: { song: { title: 'Song' }, game: { title: 'Game' }, prayer: { title: 'Prayer' } },
    },
    columns: [{
      date: '2026-01-11',
      rows: [
        { rowId: 'game', itemId: 'game' },
        { rowId: 'film', itemId: 'film', oneOff: true, title: 'Film', section: 'open' },
        { rowId: 'song', itemId: 'song' },
        { rowId: 'gone', itemId: 'gone', hidden: true },
        { rowId: 'prayer', itemId: 'prayer' },
      ],
    }],
  };

  it('offers the start of each section and a place after each other item, in the date\'s order, with where it is now', () => {
    const { choices, current } = placementChoices(table, '2026-01-11', 'film');
    expect(choices.map((choice) => choice.label)).toEqual([
      'At the start of Opening', 'After Game', 'After Song', 'At the start of section 2', 'After Prayer',
    ]);
    expect(choices[1].placement).toEqual({ section: 'open', after: 'game' });
    expect(choices[0].placement).toEqual({ section: 'open', after: 'start' });
    expect(choices.find((choice) => choice.value === current).label).toBe('After Game');
  });

  it('an item first in its section is at its start; an unknown column offers nothing', () => {
    expect(placementChoices(table, '2026-01-11', 'game').current).toBe('open:start');
    expect(placementChoices(table, '2026-01-18', 'game')).toEqual({ choices: [], current: null });
  });
});
