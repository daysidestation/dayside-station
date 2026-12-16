import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WrittenListSchedule } from './WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from './WrittenListContents.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';
import { createSeriesRuntime, seriesPlain, writeOccurrenceFile, writeSeriesFile } from '../../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const DAY = WEEKDAYS[new Date('2030-01-06T00:00:00Z').getUTCDay()];
const span = { from: '2030-01-06' };

const series = (overrides = {}) => seriesPlain({
  id: 'series-a',
  timezone: 'America/Los_Angeles',
  recurrence: { timezone: 'America/Los_Angeles', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY, since: '2030-01-06' }] },
  sections: [{ id: 'main', title: '', items: ['row-a', 'row-b'] }],
  items: [
    // A rotation: a value picked for one date only (`once`) moves it nowhere.
    { id: 'row-a', title: 'A', label: 'First', rule: { kind: 'rotate', values: ['song:1', 'song:2'] }, availability: { span }, options: { image: '/media/img/a.jpg' } },
    // Off unless a date picks something for it.
    { id: 'row-b', title: 'B', rule: { kind: 'pick', when_empty: 'off' }, availability: { span } },
  ],
  standing: ['user:parent-1'],
  ...overrides,
});
/** The first meeting, closed as the job closes it before the next one: lapsed (nothing launched). */
const lapsedJan6 = () => ({ schema: 'agenda-occurrence/v1', version: 1, id: 'series-a/2030-01-06', origin: 'recurring', status: 'lapsed', closed: { at: '2030-01-07T12:00:00.000Z', on: '2030-01-07' } });
const occurrence = (date, fields = {}) => ({ schema: 'agenda-occurrence/v1', version: 1, id: `series-a/${date}`, origin: 'recurring', status: 'planned', ...fields });
const avatar = { kind: 'user-avatar', userId: 'parent-1' };
// The people directory: the named person's display, as the household's directory gives it.
const directory = {
  async resolve({ person }) {
    return person.kind === 'user' && person.id === 'parent-1' ? { display: { name: 'Parent 1', avatar }, active: true } : null;
  },
};

let dir;
let now;
let runtime;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-written-'));
  now = new Date('2030-01-14T12:00:00Z');
  runtime = createSeriesRuntime({ dir, clock: () => now, directory });
  writeSeriesFile(dir, series());
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('WrittenListSchedule', () => {
  it('reads the recurrence and the planner\'s skips and moves', async () => {
    writeOccurrenceFile(dir, occurrence('2030-01-20', { status: 'skipped' }));
    writeOccurrenceFile(dir, occurrence('2030-01-27', { movedTo: '2030-01-28' }));
    const schedule = await new WrittenListSchedule({ store: runtime.store }).read(ids);
    expect(schedule.active).toBe(true);
    expect(schedule.recurrence).toMatchObject({ timezone: 'America/Los_Angeles', rolloverTime: '03:00' });
    expect(schedule.recurrence.startsOn.toString()).toBe('2030-01-06');
    expect(Object.fromEntries(schedule.facts)).toEqual({
      '2030-01-20': { skipped: true, movedTo: null },
      '2030-01-27': { skipped: false, movedTo: '2030-01-28' },
    });
  });

  it('a missing series, or one with only one-off meetings, has no schedule; an archived one is inactive', async () => {
    const schedule = new WrittenListSchedule({ store: runtime.store });
    expect(await schedule.read({ householdId: 'home', seriesId: 'series-b' })).toBeNull();
    writeSeriesFile(dir, series({ status: 'archived' }));
    expect((await schedule.read(ids)).active).toBe(false);
    writeSeriesFile(dir, series({ recurrence: { timezone: 'America/Los_Angeles', rolloverTime: '03:00', rules: [] } }));
    expect(await schedule.read(ids)).toBeNull();
  });
});

describe('WrittenListContents', () => {
  it('a passed date gives its items in order, once flags from the date\'s pick, and its named people', async () => {
    writeOccurrenceFile(dir, lapsedJan6());
    writeOccurrenceFile(dir, occurrence('2030-01-13', { itemChanges: { 'row-a': { selection: { value: 'song:9', mode: 'once' } } } }));
    const contents = await new WrittenListContents({ lists: runtime.lists }).read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
    expect(contents).toEqual({
      items: [
        { itemId: 'row-a', title: 'A', label: 'First', image: '/media/img/a.jpg', value: 'song:9', once: true },
        { itemId: 'row-b', title: 'B', once: false },
      ],
      participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1', avatar } }],
    });
    const shown = await new WrittenListPresentation().present({ householdId: 'home', items: contents.items });
    expect(shown).toEqual([{ itemId: 'row-a', title: 'A', label: 'First', image: '/media/img/a.jpg' }, { itemId: 'row-b', title: 'B' }]);
  });

  it('has nothing (null) for a skipped date, or a further meeting of a day that is no bonus', async () => {
    writeOccurrenceFile(dir, occurrence('2030-01-13', { status: 'skipped' }));
    const contents = new WrittenListContents({ lists: runtime.lists });
    expect(await contents.read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') })).toBeNull();
    expect(await contents.read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-06', 1) })).toBeNull();
  });

  it('waits (null) while a row\'s source is failing inside the date\'s week, then closes with the row empty', async () => {
    const warnings = [];
    const logger = { info() {}, debug() {}, error() {}, warn: (event, data) => warnings.push({ event, data }) };
    const failing = { sequence: async () => { throw Object.assign(new Error('down'), { code: 'EHOSTUNREACH' }); } };
    runtime = createSeriesRuntime({ dir, clock: () => now, directory, logger, sequenceSource: failing });
    writeSeriesFile(dir, series({
      sections: [{ id: 'main', title: '', items: ['row-a', 'row-c'] }],
      items: [
        { id: 'row-a', title: 'A', target: 'song:1', rule: { kind: 'repeat' }, availability: { span } },
        { id: 'row-c', title: 'C', rule: { kind: 'next', within: 'container:1' }, availability: { span } },
      ],
    }));
    writeOccurrenceFile(dir, lapsedJan6());
    const contents = new WrittenListContents({ lists: runtime.lists, logger });
    const occurrenceId = OccurrenceId.of('series-a', '2030-01-13');
    expect(await contents.read({ householdId: 'home', occurrenceId })).toBeNull();
    now = new Date('2030-01-22T12:00:00Z');
    const late = await contents.read({ householdId: 'home', occurrenceId });
    expect(late.items).toEqual([{ itemId: 'row-a', title: 'A', value: 'song:1', once: false }, { itemId: 'row-c', title: 'C', once: false }]);
    expect(warnings.find((entry) => entry.event === 'agenda.occurrence.held_without_source').data)
      .toEqual({ seriesId: 'series-a', date: '2030-01-13', rowIds: ['row-c'] });
  });

  describe('a `next` row whose source fails', () => {
    const nextSeries = () => series({
      sections: [{ id: 'main', title: '', items: ['row-a', 'row-c'] }],
      items: [
        { id: 'row-a', title: 'A', target: 'song:1', rule: { kind: 'repeat' }, availability: { span } },
        { id: 'row-c', title: 'C', rule: { kind: 'next', within: 'container:1' }, availability: { span } },
      ],
    });
    const rowC = (document) => document.list.sections.flatMap((section) => section.items).find((item) => item.uid === 'row-c');

    it('keeps playing what it played before the outage, warns, and the date still waits to close', async () => {
      const warnings = [];
      const logger = { info() {}, debug() {}, error() {}, warn: (event, data) => warnings.push({ event, data }) };
      let down = false;
      const source = { sequence: async () => { if (down) throw Object.assign(new Error('down'), { code: 'EHOSTUNREACH' }); return { ids: ['episode:1', 'episode:2'] }; } };
      runtime = createSeriesRuntime({ dir, clock: () => now, directory, logger, sequenceSource: source });
      writeSeriesFile(dir, nextSeries());
      writeOccurrenceFile(dir, lapsedJan6());
      const before = await runtime.lists.read({ ...ids, date: '2030-01-20' });
      const played = runtime.lists.contentIdOf(rowC(before.document));
      expect(played).toMatch(/^episode:/);
      down = true;
      now = new Date(now.getTime() + 5 * 60 * 1000);
      const during = await runtime.lists.read({ ...ids, date: '2030-01-20' });
      expect(runtime.lists.contentIdOf(rowC(during.document))).toBe(played);
      expect(rowC(during.document).active).toBe(true);
      expect(during.failed).toEqual(['row-c']);
      expect(warnings.map((entry) => entry.event)).toContain('agenda.program.sequence_unavailable');
    });

    it('with nothing played before, is shown not playable and warned of, never silently left out', async () => {
      const warnings = [];
      const logger = { info() {}, debug() {}, error() {}, warn: (event, data) => warnings.push({ event, data }) };
      const failing = { sequence: async () => { throw Object.assign(new Error('down'), { code: 'EHOSTUNREACH' }); } };
      runtime = createSeriesRuntime({ dir, clock: () => now, directory, logger, sequenceSource: failing });
      writeSeriesFile(dir, nextSeries());
      writeOccurrenceFile(dir, lapsedJan6());
      const { document, failed } = await runtime.lists.read({ ...ids, date: '2030-01-20' });
      expect(failed).toEqual(['row-c']);
      expect(rowC(document)).toMatchObject({ uid: 'row-c', title: 'C', active: true });
      // Named on the list document, not on the row: the row's `playable` is the catalog's play-action modifier.
      expect(rowC(document)).not.toHaveProperty('playable');
      expect(document.sequence_unavailable).toEqual(['row-c']);
      expect(warnings.find((entry) => entry.event === 'agenda.program.sequence_unavailable').data).toMatchObject({ seriesId: 'series-a', rowIds: ['row-c'] });
      const { lists } = await runtime.lists.openLists(ids, now);
      expect(lists.every((entry) => entry.document.sequence_unavailable?.includes('row-c'))).toBe(true);
      expect(lists.every((entry) => !('playable' in (rowC(entry.document) ?? {})))).toBe(true);
    });
  });

  it('freezes an Android row\'s value the way it freezes every other row\'s', async () => {
    writeSeriesFile(dir, series({
      sections: [{ id: 'main', title: '', items: ['row-a', 'row-d'] }],
      items: [
        { id: 'row-a', title: 'A', target: 'song:1', rule: { kind: 'repeat' }, availability: { span } },
        { id: 'row-d', title: 'D', target: 'android:com.example.reader/MainActivity', rule: { kind: 'repeat' }, availability: { span } },
      ],
    }));
    writeOccurrenceFile(dir, lapsedJan6());
    const contents = await new WrittenListContents({ lists: runtime.lists }).read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') });
    expect(contents.items).toEqual([
      { itemId: 'row-a', title: 'A', value: 'song:1', once: false },
      { itemId: 'row-d', title: 'D', value: 'android:com.example.reader/MainActivity', once: false },
    ]);
  });

  it('the first meeting of a series gives its contents after its rollover, when the job closes it', async () => {
    // Nothing is closed before it: the close reads it the morning after.
    writeOccurrenceFile(dir, occurrence('2030-01-06', { launchedAt: '2030-01-06T19:00:00.000Z' }));
    now = new Date('2030-01-07T12:00:00Z');
    const contents = await new WrittenListContents({ lists: runtime.lists }).read({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-06') });
    expect(contents?.items.map((item) => item.itemId)).toEqual(['row-a', 'row-b']);
  });
});
