import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import { createAdminAgendasRouter } from '../api/adminAgendas.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'weekly' };
// Meets on Mondays: Nov 30, Dec 7, Dec 14, Dec 21 …
const series = {
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: 'weekly',
  revision: 0,
  title: 'Weekly',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'monday', rollover: '03:00' },
};
const program = {
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'weekly',
  revision: 2,
  people: [{ id: 'p1', person: { kind: 'user', id: 'reader-a' } }],
  sections: [{ uid: 'main', rows: ['a'] }],
  rows: {
    a: {
      title: 'Song',
      item: {},
      rule: { kind: 'pick', when_empty: 'hold' },
      span: { from: '2026-12-07', until: null },
      cells: {
        '2026-12-07': { input: 'x:held' },
        '2026-12-14': { input: 'x:next' },
        '2026-12-21': { input: 'x:later' },
      },
    },
  },
  occurrences: { '2026-12-21': { note: 'bring snacks' } },
};

const directory = { resolve: async () => ({ display: { name: 'Reader', avatar: null } }) };
const sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) };
const logs = [];
const logger = {
  info: (event, data) => logs.push({ event, data }),
  warn: (event, data) => logs.push({ event, data }),
  error: (event, data) => logs.push({ event, data }),
};
const events = (name) => logs.filter((entry) => entry.event === name);

let dir;
let now;
let store;
let repository;
let service;
let writer;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'weekly');
const listFiles = (...folder) => {
  const target = path.join(seriesDir(), 'plans', ...folder);
  return existsSync(target) ? readdirSync(target).filter((name) => name.endsWith('.yml')).sort() : [];
};
const etag = async () => (await repository.readSeries(ids)).etag;
const change = async (meetingDay, expectedEtag) => service.changeMeetingDay({
  ...ids, meetingDay, expectedEtag: expectedEtag ?? await etag(), actor: 'reader-a',
});

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-day-'));
  logs.length = 0;
  const lanes = new AgendaWriteLanes();
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes });
  repository = new YamlAgendaRepository({ pathForHousehold: () => dir, lanes });
  writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  service = new AgendaProgramService({ store, writer, clock, logger, seriesRepository: repository });
  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program });
  // Wed Dec 2: the lists for Dec 7 and Dec 14 are written.
  now = new Date('2026-12-02T20:00:00Z');
  await service.keepCurrent(ids);
  // Thu Dec 10, 20:00: Dec 7 is held; Dec 14 and Dec 21 are open.
  now = new Date('2026-12-11T04:00:00Z');
  await service.keepCurrent(ids);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('changeMeetingDay', () => {
  it('moves the future dates to the Sunday before and leaves the held meeting alone', async () => {
    expect(listFiles()).toEqual([writtenListFile('2026-12-07'), writtenListFile('2026-12-14'), writtenListFile('2026-12-21')]);
    const result = await change('sunday');
    expect(result).toMatchObject({ revision: 3, shift: -1 });
    expect(result.dates).toMatchObject({ '2026-12-14': '2026-12-13', '2026-12-21': '2026-12-20' });
    expect(result.series.document).toMatchObject({
      revision: 1,
      calendar: { meeting_day: 'sunday', rollover: '03:00', since: '2026-12-13' },
    });

    const saved = (await store.readProgram(ids)).document;
    expect(saved.revision).toBe(3);
    expect(saved.rows.a.cells).toEqual({
      '2026-12-07': { input: 'x:held' },
      '2026-12-13': { input: 'x:next' },
      '2026-12-20': { input: 'x:later' },
    });
    expect(saved.occurrences).toEqual({ '2026-12-20': { note: 'bring snacks' } });
    expect(Object.keys((await store.readHistory(ids)).held)).toEqual(['2026-12-07']);

    // The old open lists are set aside; the new current and next are written.
    expect(listFiles('_rescheduled')).toEqual([writtenListFile('2026-12-14'), writtenListFile('2026-12-21')]);
    expect(listFiles()).toEqual([writtenListFile('2026-12-07'), writtenListFile('2026-12-13'), writtenListFile('2026-12-20')]);
    const held = await store.readOccurrence({ ...ids, date: '2026-12-07' });
    expect(held.document.status).toBe('held');
    const next = await store.readOccurrence({ ...ids, date: '2026-12-13' });
    expect(next.document.list.sections[0].items[0].input).toBe('x:next');

    const [logged] = events('agenda.series.meeting_day_changed');
    expect(logged.data).toMatchObject({ seriesId: 'weekly', from: 'monday', to: 'sunday', programRevision: 3 });
    expect(logged.data.dates['2026-12-14']).toBe('2026-12-13');
  });

  it('shows the held meeting, not the new day, in past columns, and never fills the new day in backfill', async () => {
    await change('sunday');
    const table = await service.table(ids);
    const dates = table.columns.map((column) => column.date);
    expect(dates).toContain('2026-12-07');
    expect(dates).not.toContain('2026-12-06');
    expect(table.current.date).toBe('2026-12-13');
    expect(table.series.etag).toBe(await etag());

    // Mon Dec 14 evening: Sun Dec 13 has passed and is held; Dec 6 was never a meeting.
    now = new Date('2026-12-15T03:00:00Z');
    await service.keepCurrent(ids);
    expect(Object.keys((await store.readHistory(ids)).held).sort()).toEqual(['2026-12-07', '2026-12-13']);
    expect(events('agenda.occurrence.backfilled')).toEqual([]);
  });

  it('moves a Sunday series to the Monday after', async () => {
    await change('sunday');
    const result = await change('monday');
    expect(result.shift).toBe(1);
    const saved = (await store.readProgram(ids)).document;
    expect(Object.keys(saved.rows.a.cells)).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']);
    expect(listFiles()).toEqual([writtenListFile('2026-12-07'), writtenListFile('2026-12-14'), writtenListFile('2026-12-21')]);
    expect(listFiles('_rescheduled')).toEqual(expect.arrayContaining([writtenListFile('2026-12-13'), writtenListFile('2026-12-20')]));
  });

  it('refuses a stale series ETag and changes nothing', async () => {
    await expect(change('sunday', '"stale"')).rejects.toMatchObject({ code: 'revision_conflict' });
    expect((await store.readProgram(ids)).document.revision).toBe(2);
    expect(listFiles('_rescheduled')).toEqual([]);
  });

  it('refuses while the meeting is tonight, and the same day', async () => {
    await expect(change('monday')).rejects.toMatchObject({ code: 'same_meeting_day' });
    now = new Date('2026-12-15T03:00:00Z'); // Mon Dec 14, 19:00
    await expect(change('sunday')).rejects.toMatchObject({ code: 'meeting_tonight' });
    const stored = await repository.readSeries(ids);
    expect(stored.document.calendar.meeting_day).toBe('monday');
    expect(Object.keys((await store.readProgram(ids)).document.rows.a.cells)).toContain('2026-12-14');
  });

  it('runs under the series lane: a command batch waits for it', async () => {
    const current = await etag();
    const moving = change('sunday', current);
    const command = { op_id: 'op-1', type: 'set-note', date: '2026-12-13', note: 'after the move' };
    const applying = service.applyCommands({ ...ids, commands: [command] });
    const [moved, applied] = await Promise.all([moving, applying]);
    // The batch started second and was applied to the moved program.
    expect(moved.revision).toBe(3);
    expect(applied).toMatchObject({ applied: ['op-1'], revision: 4 });
    expect((await store.readProgram(ids)).document.occurrences['2026-12-13']).toEqual({ note: 'after the move' });
  });
});

/** A second series in the same folder tree, written as its owner left it. */
async function addSeries(seriesId, calendarDay, document) {
  const folder = path.join(dir, 'agendas', 'series', seriesId);
  mkdirSync(path.join(folder, 'plans'), { recursive: true });
  const calendar = { ...series.calendar, meeting_day: calendarDay };
  writeFileSync(path.join(folder, 'series.yml'), yaml.dump({ ...series, series_id: seriesId, calendar }));
  await store.writeProgram({ householdId: 'home', seriesId, document: { ...document, series_id: seriesId } });
  return { householdId: 'home', seriesId };
}

describe('an interrupted change', () => {
  /** A repository whose first series write fails after the program was saved. */
  function failingOnce() {
    let failed = false;
    const flaky = Object.create(repository);
    flaky.mutateSeries = (args) => repository.mutateSeries({
      ...args,
      mutate: async (document) => {
        const next = await args.mutate(document);
        if (!failed) {
          failed = true;
          throw Object.assign(new Error('Disk full'), { code: 'io_failed' });
        }
        return next;
      },
    });
    return new AgendaProgramService({ store, writer, clock, logger, seriesRepository: flaky });
  }
  const cellDates = async () => Object.keys((await store.readProgram(ids)).document.rows.a.cells);

  it('is finished by a retry, which moves the dates once', async () => {
    const flaky = failingOnce();
    const before = await etag();
    const attempt = () => flaky.changeMeetingDay({ ...ids, meetingDay: 'sunday', expectedEtag: before });
    await expect(attempt()).rejects.toMatchObject({ code: 'io_failed' });
    expect((await repository.readSeries(ids)).document.calendar.meeting_day).toBe('monday');
    expect((await store.readProgram(ids)).document.meeting_day).toEqual({ day: 'sunday', since: '2026-12-13' });

    const result = await attempt();
    expect(result.revision).toBe(3);
    expect(await cellDates()).toEqual(['2026-12-07', '2026-12-13', '2026-12-20']);
    expect((await repository.readSeries(ids)).document.calendar).toMatchObject({
      meeting_day: 'sunday', since: '2026-12-13',
    });
    expect(listFiles()).toEqual([writtenListFile('2026-12-07'), writtenListFile('2026-12-13'), writtenListFile('2026-12-20')]);
    const journal = await store.readJournal({ ...ids, limit: 10 });
    expect(journal.filter((entry) => entry.type === 'meeting-day')).toHaveLength(1);
    expect(events('agenda.series.meeting_day_changed').at(-1).data.resumed).toBe(true);
  });

  it('is finished by the next write under the lane, and read with the program\'s day before that', async () => {
    const flaky = failingOnce();
    await expect(flaky.changeMeetingDay({ ...ids, meetingDay: 'sunday', expectedEtag: await etag() }))
      .rejects.toMatchObject({ code: 'io_failed' });
    expect((await service.currentMeeting(ids)).current.date).toBe('2026-12-13');
    await service.keepCurrent(ids);
    expect((await repository.readSeries(ids)).document.calendar).toMatchObject({
      meeting_day: 'sunday', since: '2026-12-13',
    });
    expect(events('agenda.series.meeting_day_finished')).toHaveLength(1);
    expect(await cellDates()).toEqual(['2026-12-07', '2026-12-13', '2026-12-20']);
    expect(listFiles()).toContain(writtenListFile('2026-12-13'));
  });

  it('only lets the meeting day change when dates move', async () => {
    const write = repository.mutateSeries({
      ...ids, expectedEtag: await etag(), movesDates: true, mutate: (document) => ({ ...document, title: 'Other' }),
    });
    await expect(write).rejects.toMatchObject({ code: 'invalid_document' });
  });
});

describe('after a change', () => {
  it('starts a rotation from the last held meeting on the first new date, never on the dates between', async () => {
    const rotating = await addSeries('sundays', 'sunday', {
      ...program,
      revision: 0,
      rows: { a: { title: 'Turn', item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span: { from: '2026-11-29', until: null } } },
      occurrences: {},
    });
    now = new Date('2026-12-02T20:00:00Z');
    await service.keepCurrent(rotating);
    now = new Date('2026-12-11T04:00:00Z');
    await service.keepCurrent(rotating);
    const heldList = (await store.readOccurrence({ ...rotating, date: '2026-12-06' })).document;
    expect(heldList.status).toBe('held');
    const heldValue = heldList.list.sections[0].items[0].input;
    const following = { 'x:1': 'x:2', 'x:2': 'x:3', 'x:3': 'x:1' }[heldValue];

    const current = (await repository.readSeries(rotating)).etag;
    await service.changeMeetingDay({ ...rotating, meetingDay: 'monday', expectedEtag: current });
    const table = await service.table(rotating);
    expect(table.columns.map((column) => column.date)).not.toContain('2026-12-07');
    const first = table.columns.find((column) => column.date === '2026-12-14');
    expect(first.rows[0].item.input).toBe(following);
    const written = (await store.readOccurrence({ ...rotating, date: '2026-12-14' })).document;
    expect(written.list.sections[0].items[0].input).toBe(following);
  });

  it('refuses commands and undos that name the old day', async () => {
    const before = await service.applyCommands({
      ...ids, commands: [{ op_id: 'op-a', type: 'set-cell', row: 'a', date: '2026-12-28', value: { input: 'x:9' } }],
    });
    expect(before.applied).toEqual(['op-a']);
    await change('sunday');
    const stale = await service.applyCommands({
      ...ids, commands: [{ op_id: 'op-b', type: 'set-cell', row: 'a', date: '2026-12-14', value: { input: 'x:8' } }],
    });
    expect(stale.rejected).toEqual([expect.objectContaining({ op_id: 'op-b', code: 'not_a_meeting_date' })]);
    const undo = await service.undo({ ...ids, opId: 'op-a', undoOpId: 'u-a' });
    expect(undo.rejected).toEqual([expect.objectContaining({ op_id: 'u-a', code: 'not_a_meeting_date' })]);
  });

  it('moves who is away with the meeting and refuses who\'s-here changes on the old day', async () => {
    const reader = { kind: 'user', id: 'reader-a' };
    const away = { op_id: 'op-away', type: 'set-away', person: reader, date: '2026-12-21', away: true };
    expect((await service.applyCommands({ ...ids, commands: [away] })).applied).toEqual(['op-away']);
    await change('sunday');
    expect((await store.readProgram(ids)).document.people[0].away).toEqual(['2026-12-20']);
    const stale = await service.applyCommands({ ...ids, commands: [{ ...away, op_id: 'op-away-2', date: '2026-12-28' }] });
    expect(stale.rejected).toEqual([expect.objectContaining({ code: 'not_a_meeting_date' })]);
    const undo = await service.undo({ ...ids, opId: 'op-away', undoOpId: 'u-away' });
    expect(undo.rejected).toEqual([expect.objectContaining({ op_id: 'u-away', code: 'not_a_meeting_date' })]);
    expect((await store.readProgram(ids)).document.people[0].away).toEqual(['2026-12-20']);
  });

  it('refuses while a passed meeting is still waiting to be filled in', async () => {
    const failing = { sequence: async () => { throw Object.assign(new Error('Down'), { code: 'source_unavailable' }); } };
    const waitingWriter = new OccurrenceWriter({ store, directory, sequenceSource: failing, clock, logger });
    const waiting = new AgendaProgramService({ store, writer: waitingWriter, clock, logger, seriesRepository: repository });
    const ordered = await addSeries('ordered', 'monday', {
      ...program,
      revision: 0,
      rows: { a: { title: 'Story', item: {}, rule: { kind: 'next', within: 'src:book' }, span: { from: '2026-11-23', until: null } } },
      occurrences: {},
    });
    // Wed Nov 25 writes Nov 30 and Dec 7; nothing is written for Dec 14 before Thu Dec 17.
    now = new Date('2026-11-25T20:00:00Z');
    await waiting.keepCurrent(ordered);
    now = new Date('2026-12-18T04:00:00Z');
    const expectedEtag = (await repository.readSeries(ordered)).etag;
    await expect(waiting.changeMeetingDay({ ...ordered, meetingDay: 'sunday', expectedEtag }))
      .rejects.toMatchObject({ code: 'meeting_not_held' });
    expect((await repository.readSeries(ordered)).document.calendar.meeting_day).toBe('monday');
  });
});

describe('PUT /:seriesId/calendar', () => {
  let app;
  beforeEach(() => {
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { sub: 'host', roles: ['parent'] };
      next();
    });
    app.use('/agendas', createAdminAgendasRouter({ householdId: 'home', planning: null, program: service, logger }));
  });

  it('needs If-Match, a weekday, and the current ETag', async () => {
    const url = '/agendas/weekly/calendar';
    expect((await request(app).put(url).send({ meeting_day: 'sunday' })).status).toBe(428);
    const bad = await request(app).put(url).set('If-Match', await etag()).send({ meeting_day: 'someday' });
    expect(bad).toMatchObject({ status: 422, body: { code: 'invalid_request' } });
    const stale = await request(app).put(url).set('If-Match', '"stale"').send({ meeting_day: 'sunday' });
    expect(stale).toMatchObject({ status: 409, body: { code: 'revision_conflict' } });
  });

  it('changes the day and answers the new series ETag', async () => {
    const response = await request(app).put('/agendas/weekly/calendar')
      .set('If-Match', await etag()).send({ meeting_day: 'sunday' });
    expect(response).toMatchObject({ status: 200, body: { revision: 3, shift: -1 } });
    expect(response.body.series.calendar.meeting_day).toBe('sunday');
    expect(response.headers.etag).toBe(await etag());
  });

  it('answers 409 meeting_tonight during the meeting', async () => {
    now = new Date('2026-12-15T03:00:00Z');
    const response = await request(app).put('/agendas/weekly/calendar')
      .set('If-Match', await etag()).send({ meeting_day: 'sunday' });
    expect(response).toMatchObject({ status: 409, body: { code: 'meeting_tonight' } });
  });
});
