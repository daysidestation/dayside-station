/**
 * Bonus meetings end to end (Phase 9, on the series files since Phase 10):
 * "add a meeting (with basis)" is a series command. A bonus has its own list
 * (computed on read), is the TV's current meeting while it is the next to
 * meet, launches, closes held (or lapsed, or skipped when cancelled), and its
 * held column shows in the planner. A bonus on a meeting date is a second
 * meeting that day: two columns for one date, keyed apart, open and held.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { AgendaMenuProjector } from './AgendaMenuProjector.mjs';
import { WrittenListItems } from './launchEntries.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { LAUNCH_ACTIONS } from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';
import {
  createSeriesCommands, createSeriesRuntime, fakeDirectory, heldOccurrencePlain, seriesPlain, writeOccurrenceFile, writeSeriesFile,
} from '../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const span = { from: '2030-01-06' };
const people = ['user:parent-1', 'user:child-1'];
const series = seriesPlain({
  id: 'series-a', day: 'sunday',
  sections: [{ id: 'main', title: 'Main', items: ['item-a', 'song'] }],
  items: [
    { id: 'item-a', title: 'Item A', target: 'app:item-a', action: 'Open', rule: { kind: 'repeat' }, availability: { span } },
    { id: 'song', title: 'Song', action: 'Play', rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, availability: { span } },
  ],
  standing: people,
});
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const viewer = { participant_id: 'parent-1', householdId: 'home' };

let dir;
let now;
let runtime;
let raw;
let service;
let commands;
let content;
let items;
let codec;
let opCount;
const clock = () => now;
/** A list as built, before the list codec turns its values into a screen's actions. */
const listOf = async (occurrenceId) => {
  const id = OccurrenceId.parse(occurrenceId);
  return (await raw.lists.read({ ...ids, date: id.date, sequence: id.sequence }))?.document ?? null;
};
const inputs = (plan) => Object.fromEntries(plan.list.sections.flatMap((section) => section.items.map((item) => [item.uid, item.input ?? null])));
const occurrence = (occurrenceId) => runtime.occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.parse(occurrenceId) });

async function addBonus(date, basis = 'template') {
  opCount += 1;
  const result = await commands.apply.execute({ ...ids, opId: `bonus-${opCount}`, commands: [{ type: 'addBonus', date, basis }] });
  return { opId: result.opId, occurrenceId: result.results[0].occurrenceId };
}

async function change(occurrenceId, command) {
  opCount += 1;
  await commands.apply.execute({ ...ids, opId: `change-${opCount}`, commands: [{ aggregate: occurrenceId, ...command }] });
}

const launched = (occurrenceId, at) => commands.launched('home', occurrenceId, at);

/** The job's closing pass at an instant. */
async function pass(at) {
  now = new Date(at);
  await commands.closing.execute(ids);
}

/** The TV's menu: the series' current list, as a screen asks for it. */
const screenMenu = () => content.getList(AgendaContentId.forCurrent('series-a').toString(), { viewer });
const occurrenceOfMenu = (menu) => {
  const row = menu.items.find((entry) => entry.participantLaunches);
  return row ? codec.decode(Object.values(row.participantLaunches)[0].ref).occurrenceId : null;
};
const columnKey = (column) => column.occurrenceId ?? column.date;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-bonus-'));
  opCount = 0;
  now = new Date('2030-01-14T12:00:00Z');
  writeSeriesFile(dir, series);
  // Sundays the 6th and 13th closed held, as the closing job left them.
  writeOccurrenceFile(dir, heldOccurrencePlain({ date: '2030-01-06', values: { 'item-a': 'app:item-a', song: 'song:1' } }));
  writeOccurrenceFile(dir, heldOccurrencePlain({ date: '2030-01-13', values: { 'item-a': 'app:item-a', song: 'song:2' } }));
  const directory = fakeDirectory(people);
  runtime = createSeriesRuntime({ dir, clock, logger: quiet, directory });
  raw = createSeriesRuntime({ dir, clock, logger: quiet, directory, listCodec: null });
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger: quiet, people });
  codec = new AgendaLaunchRefCodec({ actions: () => LAUNCH_ACTIONS });
  const projector = new AgendaMenuProjector({ listProjector: new ListMenuProjector(), codec, resolveTarget: async () => ({ kind: 'app', appId: 'plain-app' }), logger: quiet });
  content = new AgendaContentAdapter({ lists: runtime.lists, projector, resolveHousehold: async () => 'home', clock, logger: quiet, programs: { store: runtime.store, service } });
  items = new WrittenListItems({ repository: runtime.lists, programs: service, occurrences: runtime.occurrences });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a bonus meeting, end to end', () => {
  it('gets its own list, is the TV\'s meeting until it rolls over, launches, closes held, and shows held in the planner', async () => {
    const before = inputs(await listOf('series-a/2030-01-20'));
    const { occurrenceId } = await addBonus('2030-01-16');
    expect(occurrenceId).toBe('series-a/2030-01-16');

    // Its own list, from the series' items (a copy of the next meeting), the rotation walking on.
    const bonusList = await listOf(occurrenceId);
    expect(bonusList).toMatchObject({ plan_id: writtenPlanId('2030-01-16'), meeting_on: '2030-01-16', status: 'open' });
    expect(inputs(bonusList)).toEqual(before);
    expect(inputs(await listOf('series-a/2030-01-20')).song).not.toBe(before.song);

    // The TV's current meeting, and its rows launch against the bonus.
    const meeting = await service.currentMeeting(ids);
    expect(meeting.current).toMatchObject({ date: '2030-01-16', occurrenceId });
    const menu = await screenMenu();
    expect(menu.title).toContain('Series A');
    expect(occurrenceOfMenu(menu)).toBe(occurrenceId);
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'item-a' })).launchable).toBe(true);
    expect((await items.read({ householdId: 'home', occurrenceId: 'series-a/2030-01-20', itemId: 'item-a' })).launchable).toBe(false);

    // A launch, then its rollover: it closes held, freezing what it showed.
    await launched(occurrenceId, '2030-01-16T19:00:00Z');
    await pass('2030-01-17T12:00:00Z');
    const closed = await occurrence(occurrenceId);
    expect(closed.status).toBe('held');
    expect(closed.held.items.map((item) => [item.itemId, item.value ?? null])).toEqual(Object.entries(before));
    expect((await service.currentMeeting(ids)).current).toMatchObject({ date: '2030-01-20' });
    expect(occurrenceOfMenu(await screenMenu())).toBe('series-a/2030-01-20');

    // The planner shows its held column between the Sundays, and the Sunday after reads on from it.
    const table = await service.table({ ...ids, from: '2030-01-13', count: 3 });
    expect(table.columns.map((column) => [columnKey(column), column.held])).toEqual([
      ['2030-01-13', true], ['series-a/2030-01-16', true], ['2030-01-20', false], ['2030-01-27', false],
    ]);
    const bonusColumn = table.columns[1];
    expect(bonusColumn).toMatchObject({ date: '2030-01-16', bonus: true, held: true });
    expect(bonusColumn.rows.map((row) => [row.rowId, row.item.input ?? null])).toEqual(Object.entries(before));
    expect(table.columns[2].rows.find((row) => row.rowId === 'song').item.input).toBe(inputs(await listOf('series-a/2030-01-20')).song);
  });

  it('a second meeting on a meeting date: two columns for that date, keyed apart, open and then held', async () => {
    const { occurrenceId } = await addBonus('2030-01-20');
    expect(occurrenceId).toBe('series-a/2030-01-20-1');
    expect(await listOf(occurrenceId)).toMatchObject({ plan_id: writtenPlanId('2030-01-20', 'series-a', 1), meeting_on: '2030-01-20' });
    expect(await listOf('series-a/2030-01-20')).toMatchObject({ plan_id: writtenPlanId('2030-01-20') });

    now = new Date('2030-01-20T17:00:00Z');
    // The day's first meeting is the TV's; the second launches too, on its day.
    expect((await service.currentMeeting(ids)).current).toMatchObject({ date: '2030-01-20' });
    expect((await service.currentMeeting(ids)).current.occurrenceId ?? null).toBe(null);
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'item-a' })).launchable).toBe(true);
    const second = await content.getList(AgendaContentId.forOccurrence(OccurrenceId.parse(occurrenceId)).toString(), { viewer });
    expect(second.preview).toBe(false);
    expect(occurrenceOfMenu(second)).toBe(occurrenceId);
    // The day's own meeting offers it beside its list.
    const tonight = await screenMenu();
    expect(occurrenceOfMenu(tonight)).toBe('series-a/2030-01-20');
    expect(tonight.items.at(-1)).toMatchObject({ itemType: 'container', actions: { list: { contentId: expect.stringContaining('series-a/2030-01-20-1') } } });

    const open = await service.table({ ...ids, from: '2030-01-20', count: 2 });
    expect(open.columns.map(columnKey)).toEqual(['2030-01-20', 'series-a/2030-01-20-1', '2030-01-27']);

    await launched('series-a/2030-01-20', '2030-01-20T18:00:00Z');
    await launched(occurrenceId, '2030-01-20T19:00:00Z');
    await pass('2030-01-21T12:00:00Z');
    expect((await occurrence('series-a/2030-01-20')).status).toBe('held');
    expect((await occurrence(occurrenceId)).status).toBe('held');
    const held = await service.table({ ...ids, from: '2030-01-20', count: 2 });
    expect(held.columns.map((column) => [columnKey(column), column.held])).toEqual([
      ['2030-01-20', true], ['series-a/2030-01-20-1', true], ['2030-01-27', false],
    ]);
    expect(new Set(held.columns.map(columnKey)).size).toBe(held.columns.length);
  });

  it('a bonus nothing launched closes lapsed and leaves no held column; a cancelled one is not the TV\'s and closes skipped', async () => {
    const lapsing = await addBonus('2030-01-16');
    const cancelled = await addBonus('2030-01-18', 'empty');
    await change(cancelled.occurrenceId, { type: 'skip' });
    expect((await service.currentMeeting(ids)).current).toMatchObject({ date: '2030-01-16' });
    await pass('2030-01-17T12:00:00Z');
    expect((await service.currentMeeting(ids)).current).toMatchObject({ date: '2030-01-20' });
    await pass('2030-01-19T12:00:00Z');
    expect((await occurrence(lapsing.occurrenceId)).status).toBe('lapsed');
    expect((await occurrence(cancelled.occurrenceId)).status).toBe('skipped');
    const table = await service.table({ ...ids, from: '2030-01-13', count: 3 });
    expect(table.columns.map(columnKey)).toEqual(['2030-01-13', '2030-01-20', '2030-01-27']);
  });

  it('cancelling a bonus takes it off the TV; un-cancelling brings it back; undoing the add cancels it', async () => {
    const { opId, occurrenceId } = await addBonus('2030-01-16');
    await change(occurrenceId, { type: 'skip' });
    expect((await service.currentMeeting(ids)).current.date).toBe('2030-01-20');
    // A cancelled bonus has no list (it was written and not launchable): nothing of it launches.
    expect(await items.read({ householdId: 'home', occurrenceId, itemId: 'item-a' })).toBeNull();
    await change(occurrenceId, { type: 'unskip' });
    expect((await service.currentMeeting(ids)).current.date).toBe('2030-01-16');
    await commands.undo.execute({ ...ids, opId });
    expect((await occurrence(occurrenceId)).status).toBe('skipped');
    expect((await service.currentMeeting(ids)).current.date).toBe('2030-01-20');
  });

  it('an empty bonus lists only what is added to it, and walks no rotation', async () => {
    const before = inputs(await listOf('series-a/2030-01-20'));
    const { occurrenceId } = await addBonus('2030-01-16', 'empty');
    await change(occurrenceId, { type: 'addItem', item: { title: 'Film', target: 'video:3', action: 'Play' } });
    expect(inputs(await listOf(occurrenceId))).toEqual({ 'once-film': 'video:3' });
    expect(inputs(await listOf('series-a/2030-01-20'))).toEqual(before);
  });
});

describe('a bonus meeting beside a moved meeting date (review)', () => {
  const song = async (occurrenceId) => inputs(await listOf(occurrenceId)).song;

  it('a closed bonus before a moved Sunday leaves that Sunday open: its column, its edits on the TV list, and its held value', async () => {
    // Sunday the 20th meets on Thursday the 24th; a bonus on Tuesday the 22nd closes before it.
    await change('series-a/2030-01-20', { type: 'move', to: '2030-01-24' });
    const { occurrenceId } = await addBonus('2030-01-22');
    await launched(occurrenceId, '2030-01-22T19:00:00Z');
    await pass('2030-01-23T12:00:00Z');
    expect((await occurrence(occurrenceId)).status).toBe('held');

    const columns = (await service.table({ ...ids, from: '2030-01-13', count: 3 })).columns;
    const sunday = columns.find((column) => !column.bonus && column.date === '2030-01-20');
    expect(sunday.held).toBeFalsy();
    expect(sunday.rows.length).toBeGreaterThan(0);

    // A planner edit to the still-open 20th reaches its list, and is what it holds.
    await change('series-a/2030-01-20', { type: 'changeItem', itemId: 'song', change: { selection: { value: 'song:9', mode: 'once' } } });
    expect(await song('series-a/2030-01-20')).toBe('song:9');
    await launched('series-a/2030-01-20', '2030-01-24T19:00:00Z');
    await pass('2030-01-25T12:00:00Z');
    const held = await occurrence('series-a/2030-01-20');
    expect(held.status).toBe('held');
    expect(held.held.items.find((item) => item.itemId === 'song').value).toBe('song:9');
  });

  it('moving Sunday onto a bonus\'s day is refused (date_taken); the bonus launches on its day', async () => {
    const { occurrenceId } = await addBonus('2030-01-22');
    await expect(change('series-a/2030-01-20', { type: 'move', to: '2030-01-22' })).rejects.toMatchObject({ code: 'date_taken' });
    await pass('2030-01-22T12:00:00Z');
    const meeting = await service.currentMeeting(ids);
    expect(meeting.current).toMatchObject({ date: '2030-01-22', occurrenceId });
    const list = await content.getList(AgendaContentId.forOccurrence(OccurrenceId.parse(occurrenceId)).toString(), { viewer });
    expect(list.preview).toBeFalsy();
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'item-a' })).launchable).toBe(true);
  });
});
