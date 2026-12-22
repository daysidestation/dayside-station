/**
 * The planner's reads and the closing job after a change of meeting day
 * (Phase 10): the change is a series command that adds a weekly rule in
 * force from its `since` (ChangeRecurrence, checked by meetingDayCheck and
 * carried by meetingDayCarry, which the route tests cover). Here the series
 * files are seeded as such a change leaves them, and what is read and closed
 * after it is checked: the held meeting stays in the past columns, the new
 * day is the current meeting, nothing is invented on the dates between, and
 * a rotation goes on from the last held meeting on the first new date.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { OccurrenceId } from '../domain/ids.mjs';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createSeriesCommands, createSeriesRuntime, fakeDirectory, heldOccurrencePlain, seriesPlain, writeOccurrenceFile, writeSeriesFile,
} from '../testing/seriesRuntime.mjs';

const TZ = 'America/Los_Angeles';
const recurrence = (rules) => ({ timezone: TZ, rolloverTime: '03:00', rules: rules.map((rule) => ({ frequency: 'weekly', ...rule })) });
const occurrencePlain = (seriesId, date, fields = {}) => ({ schema: 'agenda-occurrence/v1', version: 1, id: OccurrenceId.of(seriesId, date).toString(), origin: 'recurring', status: 'planned', ...fields });
const pick = (value) => ({ selection: { value, mode: 'carry' } });

let dir;
let now;
let runtime;
let service;
let commands;
const clock = () => now;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-day-'));
  runtime = createSeriesRuntime({ dir, clock, logger: quiet, directory: fakeDirectory(['user:reader-a']) });
  service = runtime.service;
  commands = createSeriesCommands({ dir, runtime, clock, logger: quiet, people: ['user:reader-a'] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('after a change from Mondays to Sundays', () => {
  const ids = { householdId: 'home', seriesId: 'weekly' };
  beforeEach(() => {
    // Met on Mondays (Dec 7 held); Sundays from Dec 13, the later dates' picks and note carried to the new day.
    writeSeriesFile(dir, seriesPlain({
      id: 'weekly', title: 'Weekly',
      recurrence: recurrence([{ day: 'monday' }, { day: 'sunday', since: '2026-12-13' }]),
      sections: [{ id: 'main', title: '', items: ['song'] }],
      items: [{ id: 'song', title: 'Song', rule: { kind: 'pick', when_empty: 'hold' }, availability: { span: { from: '2026-12-07' } } }],
      standing: ['user:reader-a'],
    }));
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'weekly', date: '2026-12-07', values: { song: 'x:held' }, closedOn: '2026-12-08', closedAt: '2026-12-08T11:00:00.000Z' }));
    writeOccurrenceFile(dir, occurrencePlain('weekly', '2026-12-13', { itemChanges: { song: pick('x:next') } }));
    writeOccurrenceFile(dir, occurrencePlain('weekly', '2026-12-20', { note: 'bring snacks', itemChanges: { song: pick('x:later') } }));
    // Thu Dec 10, 20:00.
    now = new Date('2026-12-11T04:00:00Z');
  });

  it('shows the held meeting, not the new day, in past columns, and the new day from then on', async () => {
    const table = await service.table(ids);
    const dates = table.columns.map((column) => column.date);
    expect(dates).toContain('2026-12-07');
    expect(dates).not.toContain('2026-12-06');
    expect(dates).not.toContain('2026-12-14');
    expect(table.current.date).toBe('2026-12-13');
    const held = table.columns.find((column) => column.date === '2026-12-07');
    expect(held).toMatchObject({ held: true });
    expect(held.rows.map((row) => row.item.input)).toEqual(['x:held']);
    const input = (date) => table.columns.find((column) => column.date === date).rows[0].item.input;
    expect(input('2026-12-13')).toBe('x:next');
    expect(input('2026-12-20')).toBe('x:later');
    expect(table.program.occurrences['2026-12-20']).toEqual({ note: 'bring snacks' });
  });

  it('closes the new day when it passes, and never a date on the old day or between', async () => {
    await commands.launched('home', 'weekly/2026-12-13', '2026-12-14T03:00:00Z');
    // Mon Dec 14, 19:00: Sun Dec 13 has passed; Dec 6 and Dec 14 were never meetings.
    now = new Date('2026-12-15T03:00:00Z');
    const result = await commands.closing.execute(ids);
    expect(result.closed.map((entry) => [entry.occurrenceId, entry.outcome])).toEqual([['weekly/2026-12-13', 'held']]);
    expect(await runtime.lists.heldDates(ids)).toEqual(['2026-12-07', '2026-12-13']);
    for (const stem of ['20261206', '20261214']) {
      expect(existsSync(path.join(dir, 'agendas', 'weekly', `${stem}.yml`))).toBe(false);
    }
    expect((await service.currentMeeting(ids)).current.date).toBe('2026-12-20');
  });
});

describe('after a change from Sundays to Mondays', () => {
  it('starts a rotation from the last held meeting on the first new date, never on the dates between', async () => {
    const ids = { householdId: 'home', seriesId: 'sundays' };
    writeSeriesFile(dir, seriesPlain({
      id: 'sundays', title: 'Sundays',
      recurrence: recurrence([{ day: 'sunday' }, { day: 'monday', since: '2026-12-14' }]),
      sections: [{ id: 'main', title: '', items: ['turn'] }],
      items: [{ id: 'turn', title: 'Turn', rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, availability: { span: { from: '2026-11-29' } } }],
      standing: ['user:reader-a'],
    }));
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'sundays', date: '2026-11-29', values: { turn: 'x:1' }, closedOn: '2026-11-30', closedAt: '2026-11-30T11:00:00.000Z' }));
    writeOccurrenceFile(dir, heldOccurrencePlain({ seriesId: 'sundays', date: '2026-12-06', values: { turn: 'x:2' }, closedOn: '2026-12-07', closedAt: '2026-12-07T11:00:00.000Z' }));
    now = new Date('2026-12-11T04:00:00Z');
    const table = await service.table(ids);
    expect(table.columns.map((column) => column.date)).not.toContain('2026-12-07');
    expect(table.columns.map((column) => column.date)).not.toContain('2026-12-13');
    const first = table.columns.find((column) => column.date === '2026-12-14');
    expect(first.rows[0].item.input).toBe('x:3');
    const list = await runtime.lists.read({ ...ids, date: '2026-12-14' });
    const item = list.document.list.sections[0].items[0];
    expect(item.input ?? item.play?.contentId).toBe('x:3');
  });
});
