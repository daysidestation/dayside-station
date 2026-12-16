/**
 * A one-off (`once`) value on a held meeting moves no rotation (H9): the
 * next meeting's turn is the one after the rotation's own last value, before
 * the date is closed and after. On the series files: the planner's pick is a
 * date command, closing is the job's, and held values come from the closed
 * date files.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OccurrenceId } from '../domain/ids.mjs';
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

let dir;
let now;
let runtime;
let service;
let commands;
let opCount;
const clock = () => now;

/** The list's value for `itemId` on a date, read as a screen reads it (a value plays as `play.contentId`). */
async function valueOn(date, itemId) {
  const found = await runtime.lists.read({ ...ids, date });
  const item = found?.document.list.sections.flatMap((section) => section.items).find((entry) => entry.uid === itemId);
  return item?.input ?? item?.play?.contentId;
}
const song = (date) => valueOn(date, 'song');

/** The planner's one-off pick for a date: a date command. */
function once(date, value) {
  opCount += 1;
  return commands.apply.execute({
    ...ids, opId: `once-${opCount}`,
    commands: [{ aggregate: `series-a/${date}`, type: 'changeItem', itemId: 'song', change: { selection: { value, mode: 'once' } } }],
  });
}

/** The job's closing pass at an instant. */
async function pass(at) {
  now = new Date(at);
  await commands.closing.execute(ids);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-rotation-'));
  opCount = 0;
  now = new Date('2030-01-14T12:00:00Z');
  writeSeriesFile(dir, series);
  // Sundays the 6th and 13th closed held, as the closing job left them.
  writeOccurrenceFile(dir, heldOccurrencePlain({ date: '2030-01-06', values: { 'item-a': 'app:item-a', song: 'song:1' } }));
  writeOccurrenceFile(dir, heldOccurrencePlain({ date: '2030-01-13', values: { 'item-a': 'app:item-a', song: 'song:2' } }));
  runtime = createSeriesRuntime({ dir, clock, logger: quiet, directory: fakeDirectory(people) });
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger: quiet, people });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a rotation after a held meeting that played a one-off value', () => {
  it('goes on from the rotation\'s own last value once the date is held', async () => {
    const next = await song('2030-01-27');
    await once('2030-01-20', 'song:9');
    expect(await song('2030-01-20')).toBe('song:9');
    // While the 20th is open the 27th takes the turn the 20th would have had.
    const whileOpen = await song('2030-01-27');
    expect(whileOpen).not.toBe(next);
    await commands.launched('home', 'series-a/2030-01-20', '2030-01-20T19:00:00Z');
    await pass('2030-01-21T12:00:00Z');
    expect((await runtime.occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-20') })).status).toBe('held');
    expect(await song('2030-01-27')).toBe(whileOpen);
    const table = await service.table({ ...ids, from: '2030-01-27', count: 1 });
    expect(table.columns[0].rows.find((row) => row.rowId === 'song').item.input).toBe(whileOpen);
    // The held values are still what played.
    expect((await service.heldValues(ids)).song).toBe('song:9');
  });

  it('still flags the same one-off on the next Sunday as a repeat once the first is held', async () => {
    const flagsOn = async (date) => (await service.table({ ...ids, from: date, count: 1 })).columns[0].rows.find((row) => row.rowId === 'song').flags;
    await once('2030-01-20', 'song:9');
    await once('2030-01-27', 'song:9');
    expect(await flagsOn('2030-01-27')).toContain('repeats_last');
    await commands.launched('home', 'series-a/2030-01-20', '2030-01-20T19:00:00Z');
    await pass('2030-01-21T12:00:00Z');
    expect(await song('2030-01-27')).toBe('song:9');
    expect(await flagsOn('2030-01-27')).toContain('repeats_last');
  });
});
