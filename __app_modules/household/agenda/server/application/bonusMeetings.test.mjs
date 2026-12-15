/**
 * Bonus meetings end to end (Phase 9): "add a meeting (with basis)" under the
 * series flag and the closed held reads. A bonus gets its own written list,
 * is the TV's current meeting while it is the next to meet, launches, closes
 * held (or lapsed, or skipped when cancelled), and its held column shows in
 * the planner. A bonus on a meeting date is a second meeting that day: two
 * columns for one date, keyed apart, open and held.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import { AgendaMenuProjector } from './AgendaMenuProjector.mjs';
import { WrittenListItems } from './launchEntries.mjs';
import { HeldStateReader } from './heldHistory.mjs';
import { SeriesColumns } from './usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram } from './usecases/SyncSeriesFromProgram.mjs';
import { ApplyCommands } from './usecases/ApplyCommands.mjs';
import { Undo } from './usecases/Undo.mjs';
import { CloseDueOccurrences } from './usecases/CloseDueOccurrences.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlJournal } from '../adapters/yaml/YamlJournal.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import backfill from '../adapters/housekeeping/steps/2026-12-15-backfill-closed-occurrences.mjs';
import { SeriesSerialization } from './SeriesSerialization.mjs';
import { WrittenListSchedule } from '../adapters/writtenList/WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from '../adapters/writtenList/WrittenListContents.mjs';
import { launchActivity, knownPeople } from '../testing/occurrenceFakes.mjs';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { LAUNCH_ACTIONS } from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
const program = {
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 1,
  people: [
    { id: 'p1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'c1', person: { kind: 'user', id: 'child-1' } },
  ],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 's'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open' }, rule: { kind: 'repeat' }, span },
    s: { title: 'Song', item: { action: 'Play' }, rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, span },
  },
  occurrences: {},
};
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const viewer = { participant_id: 'parent-1', householdId: 'home' };

let dir;
let now;
let service;
let occurrences;
let apply;
let undo;
let closing;
let content;
let items;
let codec;
let opCount;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const listFile = (occurrenceId) => path.join(seriesDir(), 'plans', `${OccurrenceId.parse(occurrenceId).legacyPlanId()}.yml`);
const listOf = (occurrenceId) => yaml.load(readFileSync(listFile(occurrenceId), 'utf8'));
const inputs = (plan) => Object.fromEntries(plan.list.sections.flatMap((section) => section.items.map((item) => [item.uid, item.input ?? null])));
const occurrence = (occurrenceId) => occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.parse(occurrenceId) });

async function addBonus(date, basis = 'template') {
  opCount += 1;
  const result = await apply.execute({ ...ids, opId: `bonus-${opCount}`, commands: [{ type: 'addBonus', date, basis }] });
  await service.rewriteLists(ids);
  return { opId: result.opId, occurrenceId: result.results[0].occurrenceId };
}

async function change(occurrenceId, command) {
  opCount += 1;
  await apply.execute({ ...ids, opId: `change-${opCount}`, commands: [{ aggregate: occurrenceId, ...command }] });
  await service.rewriteLists(ids);
}

/** A tap on the TV: the launch marks the date, as ItemLaunched does. */
async function launched(occurrenceId, at) {
  const found = await occurrence(occurrenceId);
  found.markLaunched(new Date(at));
  await occurrences.save({ householdId: 'home', occurrence: found, expectedVersion: found.version });
}

/** The job's pass at an instant: the legacy keep (hold, then write), then the closing job. */
async function pass(at) {
  now = new Date(at);
  await service.keepCurrent(ids);
  await closing.execute(ids);
  await service.rewriteLists(ids);
}

/** The TV's menu: the series' current list, as a screen asks for it. */
const screenMenu = () => content.getList(AgendaContentId.forCurrent('series-a').toString(), { viewer });
const occurrenceOfMenu = (menu) => {
  const row = menu.items.find((entry) => entry.participantLaunches);
  return row ? codec.decode(Object.values(row.participantLaunches)[0].ref).occurrenceId : null;
};
const columnKey = (column) => column.occurrenceId ?? column.date;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-bonus-'));
  opCount = 0;
  now = new Date('2030-01-03T12:00:00Z');
  const pathForHousehold = () => dir;
  const store = new YamlProgramStore({ pathForHousehold, lanes: new AgendaWriteLanes() });
  const seriesModel = new YamlSeriesRepository({ pathForHousehold });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const serialization = new SeriesSerialization();
  const materializer = () => 'series';
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, logger: quiet });
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, logger: quiet, serialization });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads: () => 'closed', logger: quiet });
  const directory = { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) };
  const writer = new OccurrenceWriter({ store, directory, sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger: quiet, seriesColumns, heldState });
  service = new AgendaProgramService({ store, writer, clock, logger: quiet, materializer, heldState, syncSeries: (input) => sync.execute(input) });
  const journal = new YamlJournal({ pathForHousehold, householdId: 'home', clock, logger: quiet });
  apply = new ApplyCommands({ series: seriesModel, occurrences, journal, clock, serialization, logger: quiet });
  undo = new Undo({ series: seriesModel, occurrences, journal, serialization, applyCommands: apply });
  closing = new CloseDueOccurrences({
    schedule: new WrittenListSchedule({ store }), occurrences, launchActivity: launchActivity(),
    contents: new WrittenListContents({ store }), presentation: new WrittenListPresentation(),
    directory: knownPeople(['user:parent-1', 'user:child-1']), clock, logger: quiet, serialization,
  });
  const repository = new YamlAgendaRepository({ pathForHousehold, listCodec: EmbeddedListCodec });
  codec = new AgendaLaunchRefCodec({ actions: () => LAUNCH_ACTIONS });
  const projector = new AgendaMenuProjector({ listProjector: new ListMenuProjector(), codec, resolveTarget: async () => ({ kind: 'app', appId: 'plain-app' }), logger: quiet });
  content = new AgendaContentAdapter({ repository, projector, resolveHousehold: async () => 'home', clock, logger: quiet, programs: { store, service } });
  items = new WrittenListItems({ repository, programs: service, occurrences });

  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program });
  await service.syncFromProgram(ids);
  // Sundays the 6th and 13th held; the backfill writes their closed files, as a deploy does.
  await service.keepCurrent(ids);
  now = new Date('2030-01-07T12:00:00Z');
  await service.keepCurrent(ids);
  await new YamlAgendaHousekeeping({ pathForHousehold, steps: [backfill], clock, logger: quiet, occurrences }).runPending({ householdId: 'home' });
  await launched('series-a/2030-01-13', '2030-01-13T20:00:00Z');
  await pass('2030-01-14T12:00:00Z');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a bonus meeting, end to end', () => {
  it('gets its own list, is the TV\'s meeting until it rolls over, launches, closes held, and shows held in the planner', async () => {
    const before = inputs(listOf('series-a/2030-01-20'));
    const { occurrenceId } = await addBonus('2030-01-16');
    expect(occurrenceId).toBe('series-a/2030-01-16');

    // Its own written list, from the series' items (a copy of the next meeting), the rotation walking on.
    const bonusList = listOf(occurrenceId);
    expect(bonusList).toMatchObject({ plan_id: writtenPlanId('2030-01-16'), meeting_on: '2030-01-16', status: 'open' });
    expect(inputs(bonusList)).toEqual(before);
    expect(inputs(listOf('series-a/2030-01-20')).s).not.toBe(before.s);

    // The TV's current meeting, and its rows launch against the bonus.
    const meeting = await service.currentMeeting(ids);
    expect(meeting.current).toMatchObject({ date: '2030-01-16', occurrenceId });
    const menu = await screenMenu();
    expect(menu.title).toContain('Series A');
    expect(occurrenceOfMenu(menu)).toBe(occurrenceId);
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'a' })).launchable).toBe(true);
    expect((await items.read({ householdId: 'home', occurrenceId: 'series-a/2030-01-20', itemId: 'a' })).launchable).toBe(false);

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
    expect(table.columns[2].rows.find((row) => row.rowId === 's').item.input).toBe(inputs(listOf('series-a/2030-01-20')).s);
  });

  it('a second meeting on a meeting date: two columns for that date, keyed apart, open and then held', async () => {
    const { occurrenceId } = await addBonus('2030-01-20');
    expect(occurrenceId).toBe('series-a/2030-01-20-1');
    expect(listOf(occurrenceId)).toMatchObject({ plan_id: writtenPlanId('2030-01-20', 'series-a', 1), meeting_on: '2030-01-20' });
    expect(listOf('series-a/2030-01-20')).toMatchObject({ plan_id: writtenPlanId('2030-01-20') });

    now = new Date('2030-01-20T17:00:00Z');
    // The day's first meeting is the TV's; the second launches too, on its day.
    expect((await service.currentMeeting(ids)).current).toMatchObject({ date: '2030-01-20' });
    expect((await service.currentMeeting(ids)).current.occurrenceId ?? null).toBe(null);
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'a' })).launchable).toBe(true);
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
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'a' })).launchable).toBe(false);
    await change(occurrenceId, { type: 'unskip' });
    expect((await service.currentMeeting(ids)).current.date).toBe('2030-01-16');
    await undo.execute({ ...ids, opId });
    await service.rewriteLists(ids);
    expect((await occurrence(occurrenceId)).status).toBe('skipped');
    expect((await service.currentMeeting(ids)).current.date).toBe('2030-01-20');
  });

  it('an empty bonus lists only what is added to it, and walks no rotation', async () => {
    const before = inputs(listOf('series-a/2030-01-20'));
    const { occurrenceId } = await addBonus('2030-01-16', 'empty');
    await change(occurrenceId, { type: 'addItem', item: { title: 'Film', target: 'video:3', action: 'Play' } });
    expect(inputs(listOf(occurrenceId))).toEqual({ 'once-film': 'video:3' });
    expect(inputs(listOf('series-a/2030-01-20'))).toEqual(before);
    expect(existsSync(listFile('series-a/2030-01-16'))).toBe(true);
  });
});

describe('a bonus meeting beside a moved meeting date (review)', () => {
  const planner = (command, opId) => service.applyCommands({ ...ids, commands: [{ ...command, op_id: opId }], actor: 'parent-1', device: null });
  const song = (occurrenceId) => inputs(listOf(occurrenceId)).s;

  it('a closed bonus before a moved Sunday leaves that Sunday open: its column, its edits on the TV list, and its held value', async () => {
    // Sunday the 20th meets on Thursday the 24th; a bonus on Tuesday the 22nd closes before it.
    await planner({ type: 'move-occurrence', date: '2030-01-20', held_on: '2030-01-24' }, 'move-20');
    const { occurrenceId } = await addBonus('2030-01-22');
    await launched(occurrenceId, '2030-01-22T19:00:00Z');
    await pass('2030-01-23T12:00:00Z');
    expect((await occurrence(occurrenceId)).status).toBe('held');

    const columns = (await service.table({ ...ids, from: '2030-01-13', count: 3 })).columns;
    const sunday = columns.find((column) => !column.bonus && column.date === '2030-01-20');
    expect(sunday.held).toBeFalsy();
    expect(sunday.rows.length).toBeGreaterThan(0);

    // A planner edit to the still-open 20th reaches its list, and is what it holds.
    const result = await planner({ type: 'set-cell', date: '2030-01-20', row: 's', value: { input: 'song:9', once: true } }, 'cell-20');
    expect(result.rejected).toEqual([]);
    expect(song('series-a/2030-01-20')).toBe('song:9');
    await launched('series-a/2030-01-20', '2030-01-24T19:00:00Z');
    await pass('2030-01-25T12:00:00Z');
    const held = await occurrence('series-a/2030-01-20');
    expect(held.status).toBe('held');
    expect(held.held.items.find((item) => item.itemId === 's').value).toBe('song:9');
  });

  it('when the planner moves Sunday onto a bonus\'s day, the "also" bonus list still launches', async () => {
    const { occurrenceId } = await addBonus('2030-01-22');
    await planner({ type: 'move-occurrence', date: '2030-01-20', held_on: '2030-01-22' }, 'move-onto');
    await pass('2030-01-22T12:00:00Z');
    const meeting = await service.currentMeeting(ids);
    expect(meeting.current.date).toBe('2030-01-20');
    expect(meeting.alsoToday.map((entry) => entry.occurrenceId)).toEqual([occurrenceId]);
    const list = await content.getList(AgendaContentId.forOccurrence(OccurrenceId.parse(occurrenceId)).toString(), { viewer });
    expect(list.preview).toBeFalsy();
    expect((await items.read({ householdId: 'home', occurrenceId, itemId: 'a' })).launchable).toBe(true);
  });
});
