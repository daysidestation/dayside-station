/**
 * The planner's edits as series commands (Phase 10, PR 1b). The golden check:
 * for every program command the planner sends, the series commands that say
 * what it changed, applied to the series files the program was written to,
 * project back to the program the command made (dates from the current one
 * on). So the planner table reads the same whether the program or the series
 * is planned.
 */
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../../portable/programCommands.mjs';
import { seriesCommandsFor } from '../../../portable/seriesCommandsFor.mjs';
import { programToSeries } from './programToSeries.mjs';
import { projectProgram } from './seriesToProgram.mjs';
import { Series } from '../entities/Series.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';
import { validateProgram } from '../programContract.mjs';

// The golden program's opening rows, named for what they do (their ids are the legacy fixture's): a pick, and a rotation over people.
const [PICK_ROW, PEOPLE_ROW] = goldenProgram().sections[0].rows;
const FROM = '2030-01-13';
const TODAY = LocalDate.parse('2030-01-12');

/** The series files, the commands applied to them in memory (as ApplyCommands does, one aggregate at a time). */
function applied(written, commands) {
  const series = Series.fromPlain(written.series);
  const dates = new Map([...written.occurrences].map(([date, plain]) => [plain.id, Occurrence.fromPlain(plain)]));
  for (const command of commands) {
    const { aggregate, ...body } = command;
    if (aggregate === 'series') {
      series.apply(body, { today: TODAY });
      continue;
    }
    const occurrence = dates.get(aggregate) ?? Occurrence.planned(OccurrenceId.parse(aggregate, { seriesId: 'series-a' }));
    occurrence.apply(body, { today: TODAY });
    dates.set(aggregate, occurrence);
  }
  const plain = [...dates.values()].filter((occurrence) => !occurrence.isDefault()).map((occurrence) => occurrence.toPlain());
  return { series: series.toPlain(), dates: plain };
}

const calendar = { ...goldenSeries().calendar };

/** Before → after through the planner's command, then through the series. */
// The item types as the catalog says them: each type's current version, and its settings as its defaults (as they are).
const consumerOf = (itemType) => ({ id: itemType, version: 1 });
const defaultsOf = ({ row }) => ({ itemType: row.setup.consumer.id, schemaVersion: 1, item: { ...row.setup.settings }, perParticipant: {} });
const settingsOf = ({ parameters }) => ({ ...parameters.item });

function roundTrip(command, base = goldenProgram()) {
  const after = applyCommand(base, command, { currentDate: FROM, calendar }).program;
  const written = programToSeries({ series: goldenSeries(), program: base, from: FROM });
  const commands = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, itemIds: written.aliases, defaultsOf });
  const files = applied(written, commands);
  const { program } = projectProgram({ legacy: goldenSeries(), base, series: files.series, dates: files.dates, from: FROM, consumerOf, settingsOf });
  return { after, program, commands };
}

const GAME_SETUP = { schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'plan' }, consumer: { id: 'item-type-b', version: 1 }, settings: { rounds: 3 } };

const CASES = [
  ['a pick on a date', { type: 'set-cell', row: PICK_ROW, date: '2030-02-10', value: { input: 'pick:3' } }],
  ['a pick for that date only', { type: 'set-cell', row: 'row-series', date: '2030-01-20', value: { input: 'ep:2', once: true } }],
  ['a pick changed', { type: 'set-cell', row: 'row-lesson', date: '2030-01-13', value: { input: 'video:6' } }],
  ['a pick cleared', { type: 'clear-cell', row: PICK_ROW, date: '2030-01-20' }],
  ['a row off on one date', { type: 'set-cell-on', row: PICK_ROW, date: '2030-01-20', on: false }],
  ['a row back on for a date', { type: 'set-cell-on', row: 'row-review', date: '2030-01-13', on: true }],
  ['a row off from a date', { type: 'set-row-on', row: 'row-lesson', date: '2030-01-20', on: false }],
  ['a row added', { type: 'add-row', rowId: 'row-new1', section: 'middle', date: '2030-01-20', row: { title: 'New one', item: { input: 'video:1', action: 'Play' } } }],
  ['a row added before another', { type: 'add-row', rowId: 'row-new2', section: 'opening', before: PEOPLE_ROW, date: '2030-01-13', row: { title: 'Welcome', item: {} } }],
  ['a row for this week only', { type: 'add-row', rowId: 'row-once1', section: 'middle', date: '2030-01-20', once: true, row: { title: 'Once', item: { input: 'video:2' } } }],
  ['a row deleted that played before', { type: 'delete-row', row: 'row-review', date: '2030-01-20' }],
  ['a row retitled', { type: 'update-row', row: 'row-game', changes: { title: 'Board game', label: 'Games' } }],
  ['a row\'s target and options', { type: 'update-row', row: 'row-review', changes: { item: { input: 'app:review/2', action: 'Open' } } }],
  ['a row\'s rule', { type: 'update-row', row: PICK_ROW, changes: { rule: { kind: 'rotate', values: ['pick:1', 'pick:2'] } } }],
  ['a row\'s players', { type: 'update-row', row: 'row-game', changes: { setup: { ...goldenProgram().rows['row-game'].setup, participants: { mode: 'explicit', ids: ['user-child-1'] } } } }],
  ['a row moved within its section', { type: 'move-row', row: 'row-clip', section: 'middle', before: 'row-lesson' }],
  ['a row moved to another section', { type: 'move-row', row: 'row-song', section: 'opening' }],
  ['two picks swapped', { type: 'swap-cells', first: PICK_ROW, second: 'row-lesson', date: '2030-01-20', values: { [PICK_ROW]: { input: 'video:5' }, 'row-lesson': { input: 'pick:7' } } }],
  ['a date skipped', { type: 'skip-occurrence', date: '2030-01-20', skipped: true }],
  ['a date back on', { type: 'skip-occurrence', date: '2030-01-27', skipped: false }],
  ['a date moved', { type: 'move-occurrence', date: '2030-01-20', held_on: '2030-01-21' }],
  ['a date moved back', { type: 'move-occurrence', date: '2030-02-03', held_on: null }],
  ['a note', { type: 'set-note', date: '2030-01-20', note: 'Bring snacks' }],
  ['a guest for a date', { type: 'add-person', id: 'guest-guest-9', person: { kind: 'guest', id: 'guest-9' }, date: '2030-01-20' }],
  ['a guest gone from their date', { type: 'remove-person', person: { kind: 'guest', id: 'guest-1' }, date: '2030-01-13' }],
  ['someone away', { type: 'set-away', person: { kind: 'user', id: 'parent-1' }, date: '2030-01-13', away: true }],
  ['someone back', { type: 'set-away', person: { kind: 'user', id: 'child-1' }, date: '2030-01-20', away: false }],
  // A row gaining an item type (review findings): a duplicate of a participant row, Players turned on, a type changed.
  ['a participant row duplicated', { type: 'add-row', rowId: 'row-copy1', section: 'middle', before: 'row-song', date: '2030-01-13', row: structuredClone(goldenProgram().rows['row-game']) }],
  ['players turned on', { type: 'update-row', row: 'row-review', changes: { setup: GAME_SETUP } }],
  ['an item type changed', { type: 'update-row', row: 'row-game', changes: { setup: { ...GAME_SETUP, participants: { mode: 'plan' } } } }],
];

describe('seriesCommandsFor: a planner edit as series commands', () => {
  it.each(CASES)('%s projects back to the program the planner made', (_name, command) => {
    const { after, program, commands } = roundTrip(command);
    expect(commands.length).toBeGreaterThan(0);
    // The planner's own past dates are the base's either way.
    expect(program).toEqual(after);
    expect(validateProgram(program).errors).toEqual([]);
  });

  it('a one-date row unticked on its only date stays, as under the program, to be ticked again', () => {
    const { after, program, commands } = roundTrip({ type: 'set-cell-on', row: 'row-clip', date: '2030-01-20', on: false });
    expect(commands.map((command) => command.type)).not.toContain('removeItem');
    // On no date, said so: a bare `{}` would be every date to the series.
    expect(commands).toContainEqual(expect.objectContaining({ type: 'changeItem', change: { availability: { on: [] } } }));
    // The program drops the empty list; the projection says it as `on: []`, which the contract asks for.
    expect(program).toEqual({ ...after, rows: { ...after.rows, 'row-clip': { ...after.rows['row-clip'], on: [] } } });
    expect(validateProgram(program).errors).toEqual([]);
    const again = applyCommand(program, { type: 'set-cell-on', row: 'row-clip', date: '2030-01-27', on: true }, { currentDate: FROM, calendar });
    expect(again.program.rows['row-clip'].on).toEqual(['2030-01-27']);
  });

  it('a restore (an undo shown at once) is translated like any edit', () => {
    const edit = applyCommand(goldenProgram(), { type: 'set-cell', row: PICK_ROW, date: '2030-02-10', value: { input: 'pick:3' } }, { currentDate: FROM, calendar });
    const { program, after } = roundTrip({ type: 'restore', ...edit.before }, edit.program);
    expect(program).toEqual(after);
  });

  it('a row never planned for a date is no item: deleting it removes the item', () => {
    const base = applyCommand(goldenProgram(), { type: 'add-row', rowId: 'row-x', section: 'middle', date: '2030-01-20', row: { title: 'X', item: {} } }, { currentDate: FROM, calendar }).program;
    const written = programToSeries({ series: goldenSeries(), program: base, from: FROM });
    const after = applyCommand(base, { type: 'delete-row', row: 'row-x', date: '2030-01-20' }, { currentDate: FROM, calendar }).program;
    const commands = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, itemIds: written.aliases });
    expect(commands).toEqual([{ aggregate: 'series', type: 'removeItem', itemId: 'x' }]);
  });

  it('changes nothing for an edit that changes nothing, and names no past date', () => {
    expect(seriesCommandsFor({ before: goldenProgram(), after: goldenProgram(), seriesId: 'series-a', from: FROM })).toEqual([]);
    const base = goldenProgram();
    const after = structuredClone(base);
    after.rows[PICK_ROW].cells['2030-01-06'] = { input: 'pick:2' };
    expect(seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM })).toEqual([]);
  });

  it('settings are the item type\'s defaults, keyed by people refs', () => {
    const base = goldenProgram();
    const after = structuredClone(base);
    after.rows['row-game'].setup.settings = { rounds: 2, modes: { 'user-child-1': 'fast' } };
    const defaultsOf = ({ row, refByEntry }) => ({
      itemType: row.setup.consumer.id, schemaVersion: 1, item: { rounds: row.setup.settings.rounds },
      perParticipant: Object.fromEntries(Object.entries(row.setup.settings.modes).map(([id, mode]) => [refByEntry.get(id), { mode }])),
    });
    const written = programToSeries({ series: goldenSeries(), program: base, from: FROM });
    const commands = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, itemIds: written.aliases, defaultsOf });
    expect(commands).toEqual([{
      aggregate: 'series', type: 'changeItem', itemId: 'game',
      change: { defaults: { itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 2 }, perParticipant: { 'user:child-1': { mode: 'fast' } } } },
    }]);
  });

  it('names what an edit changed that series commands cannot say: settings with no defaults, an option that is not one value', () => {
    const base = goldenProgram();
    const after = structuredClone(base);
    after.rows['row-game'].setup.settings = { rounds: 2 };
    after.rows['row-review'].item.playlist = ['a', 'b'];
    const unsaid = [];
    const commands = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, unsaid: (entry) => unsaid.push(entry) });
    expect(commands).toEqual([]);
    expect(unsaid).toEqual(expect.arrayContaining([{ rowId: 'row-game', what: 'settings' }, { rowId: 'row-review', what: 'options' }]));
    expect(unsaid).toHaveLength(2);
    // Said, they are not named.
    const said = [];
    seriesCommandsFor({ before: base, after: { ...base, rows: { ...base.rows, 'row-game': after.rows['row-game'] } }, seriesId: 'series-a', from: FROM, defaultsOf, unsaid: (entry) => said.push(entry) });
    expect(said).toEqual([]);
  });

  it('a type change with no defaults to send sends them cleared, so the old type\'s defaults never outlive it', () => {
    const base = goldenProgram();
    const after = structuredClone(base);
    after.rows['row-game'].setup = { ...after.rows['row-game'].setup, consumer: { id: 'item-type-z', version: 1 }, settings: {} };
    const commands = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, defaultsOf: () => null });
    const change = commands.find((command) => command.type === 'changeItem')?.change;
    expect(change).toMatchObject({ itemType: 'item-type-z', defaults: null });
    // A type change that can say its defaults sends them.
    const said = seriesCommandsFor({ before: base, after, seriesId: 'series-a', from: FROM, defaultsOf: () => ({ itemType: 'item-type-z', schemaVersion: 1, item: { level: 1 }, perParticipant: {} }) });
    expect(said.find((command) => command.type === 'changeItem').change.defaults).toMatchObject({ item: { level: 1 } });
  });
});

