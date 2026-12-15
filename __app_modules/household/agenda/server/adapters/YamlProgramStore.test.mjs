import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YamlProgramStore } from './YamlProgramStore.mjs';
import { AgendaWriteLanes, sharedAgendaWriteLanes } from './AgendaWriteLanes.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';

const ids = { householdId: 'home', seriesId: 'group' };
const program = () => ({
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'group',
  revision: 1,
  people: [{ id: 'p1', person: { kind: 'user', id: 'person-1' } }],
  sections: [{ uid: 'main', rows: ['row-a'] }],
  rows: {
    'row-a': {
      title: 'A',
      item: { input: 'src:item/1' },
      rule: { kind: 'repeat' },
      span: { from: '2026-01-04', until: null },
    },
  },
  occurrences: {},
});
const written = (date, extra = {}) => ({
  schema: 'agenda-plan/v2',
  plan_id: writtenPlanId(date),
  series_id: 'group',
  household_id: 'home',
  meeting_on: date,
  revision: 1,
  status: 'open',
  written_from: { program_revision: 1, digest: 'sha256:x' },
  title: 'T',
  participants: [],
  list: {
    title: 'T',
    sections: [{ uid: 'main', items: [{ uid: 'row-a', title: 'A', input: 'src:item/1', active: true }] }],
  },
  activity_settings: {},
  ...extra,
});

let dir;
let store;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'group');

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  store = new YamlProgramStore({ pathForHousehold: () => dir });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('program file', () => {
  it('round trips and reports the digest of the bytes written', async () => {
    expect(await store.readProgram(ids)).toBeNull();
    await store.writeProgram({ ...ids, document: program() });
    const read = await store.readProgram(ids);
    expect(read.document).toEqual(program());
    expect(read.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(readFileSync(path.join(seriesDir(), 'program.digest'), 'utf8').trim()).toBe(read.digest);
  });
  it('refuses to write an invalid program, and refuses to read one', async () => {
    const bad = program();
    bad.rows['row-a'].rule = { kind: 'magic' };
    await expect(store.writeProgram({ ...ids, document: bad })).rejects.toMatchObject({ code: 'invalid_document' });
    expect(existsSync(path.join(seriesDir(), 'program.yml'))).toBe(false);
    await store.writeProgram({ ...ids, document: program() });
    writeFileSync(path.join(seriesDir(), 'program.yml'), 'schema: agenda-program/v1\nrows: [');
    await expect(store.readProgram(ids)).rejects.toMatchObject({ code: 'invalid_document' });
  });
  it('refuses a program that belongs to another series, and an unsafe id', async () => {
    await expect(store.writeProgram({ ...ids, document: { ...program(), series_id: 'other' } }))
      .rejects.toMatchObject({ code: 'invalid_document' });
    const unsafe = store.readProgram({ householdId: 'home', seriesId: '../x' });
    await expect(unsafe).rejects.toMatchObject({ code: 'invalid_id' });
  });
  it('detects a write made outside the store', async () => {
    expect(await store.externalWrite(ids)).toBe(false);
    await store.writeProgram({ ...ids, document: program() });
    expect(await store.externalWrite(ids)).toBe(false);
    const file = path.join(seriesDir(), 'program.yml');
    writeFileSync(file, readFileSync(file, 'utf8').replace("title: A", "title: Edited"));
    expect(await store.externalWrite(ids)).toBe(true);
  });
  it('a crash on either side of the program write never reads as a hand edit', async () => {
    await store.writeProgram({ ...ids, document: program() });
    const changed = { ...program(), revision: 2 };
    // Crash on the `nth` call of a step, once.
    const crashOnce = (method, nth = 1) => {
      const original = store[method].bind(store);
      let calls = 0;
      store[method] = (...args) => {
        calls += 1;
        if (calls < nth) {
          return original(...args);
        }
        store[method] = original;
        throw Object.assign(new Error('power cut'), { code: 'EIO' });
      };
    };
    crashOnce('saveProgramFile');
    await expect(store.writeProgram({ ...ids, document: changed })).rejects.toMatchObject({ code: 'EIO' });
    expect(await store.externalWrite(ids)).toBe(false);
    expect((await store.readProgram(ids)).document.revision).toBe(1);
    // The second digest write is the one after the program is saved.
    crashOnce('recordDigest', 2);
    await expect(store.writeProgram({ ...ids, document: changed })).rejects.toMatchObject({ code: 'EIO' });
    expect((await store.readProgram(ids)).document.revision).toBe(2);
    expect(await store.externalWrite(ids)).toBe(false);
    const file = path.join(seriesDir(), 'program.yml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('title: A', 'title: Edited'));
    expect(await store.externalWrite(ids)).toBe(true);
  });
  it('honours the writability guard', async () => {
    const guarded = new YamlProgramStore({
      pathForHousehold: () => dir,
      assertWritable: () => {
        throw Object.assign(new Error('moved'), { code: 'resource_moved' });
      },
    });
    const write = guarded.writeProgram({ ...ids, document: program() });
    await expect(write).rejects.toMatchObject({ code: 'resource_moved' });
  });
});

describe('journal', () => {
  const entry = (opId, at, date = '2026-01-11') => ({
    op_id: opId,
    at,
    type: 'set-cell',
    target: { row: 'row-a', date },
  });

  it('forgets a purged series, so a series re-created under its id reuses no op ids', async () => {
    await store.appendJournal({ ...ids, entries: [entry('op-1', '2026-01-02T10:00:00.000Z')] });
    expect(await store.hasOp({ ...ids, opId: 'op-1' })).toBe(true);
    rmSync(seriesDir(), { recursive: true, force: true });
    expect(await store.hasOp({ ...ids, opId: 'op-1' })).toBe(true);
    store.forgetSeries(ids);
    expect(await store.hasOp({ ...ids, opId: 'op-1' })).toBe(false);
  });

  it('finds an entry another writer appended after the index was built', async () => {
    await store.appendJournal({ ...ids, entries: [entry('op-1', '2026-01-02T10:00:00.000Z')] });
    expect(await store.hasOp({ ...ids, opId: 'op-9' })).toBe(false);
    const outside = JSON.stringify(entry('op-2', '2026-01-03T10:00:00.000Z'));
    appendFileSync(path.join(seriesDir(), 'journal', '2026-01.ndjson'), `${outside}\n`);
    const march = JSON.stringify(entry('op-3', '2026-03-01T10:00:00.000Z'));
    writeFileSync(path.join(seriesDir(), 'journal', '2026-03.ndjson'), `${march}\n`);
    expect(await store.readJournalEntry({ ...ids, opId: 'op-2' })).toMatchObject({ op_id: 'op-2' });
    expect(await store.hasOp({ ...ids, opId: 'op-3' })).toBe(true);
  });

  it('appends one line per entry into the month file and finds ops', async () => {
    const entries = [entry('op-1', '2026-01-02T10:00:00.000Z'), entry('op-2', '2026-02-01T10:00:00.000Z')];
    await store.appendJournal({ ...ids, entries });
    const january = readFileSync(path.join(seriesDir(), 'journal', '2026-01.ndjson'), 'utf8');
    expect(january.trim().split('\n')).toHaveLength(1);
    expect(existsSync(path.join(seriesDir(), 'journal', '2026-02.ndjson'))).toBe(true);
    const now = new Date('2026-02-10T00:00:00Z');
    expect(await store.hasOp({ ...ids, opId: 'op-1', now })).toBe(true);
    expect(await store.hasOp({ ...ids, opId: 'op-2', now })).toBe(true);
    expect(await store.hasOp({ ...ids, opId: 'op-3', now })).toBe(false);
    expect(await store.hasOp({ ...ids, opId: 'op-1', now: new Date('2026-09-01T00:00:00Z') })).toBe(true);
  });
  it('reads newest first, by date, with a limit', async () => {
    await store.appendJournal({
      ...ids,
      entries: [
        entry('op-1', '2026-01-02T10:00:00.000Z'),
        entry('op-2', '2026-01-03T10:00:00.000Z', '2026-01-18'),
        entry('op-3', '2026-02-01T10:00:00.000Z'),
      ],
    });
    expect((await store.readJournal({ ...ids, limit: 10 })).map((e) => e.op_id)).toEqual(['op-3', 'op-2', 'op-1']);
    const forDate = await store.readJournal({ ...ids, date: '2026-01-11', limit: 10 });
    expect(forDate.map((e) => e.op_id)).toEqual(['op-3', 'op-1']);
    expect((await store.readJournal({ ...ids, limit: 1 })).map((e) => e.op_id)).toEqual(['op-3']);
    expect(await store.readJournalEntry({ ...ids, opId: 'op-2' })).toMatchObject({ op_id: 'op-2' });
  });
});

describe('history and occurrences', () => {
  it('reads an empty history and round trips one', async () => {
    expect(await store.readHistory(ids)).toEqual({ held: {}, aliases: {} });
    const history = {
      held: { '2026-01-04': { plan_id: 'old-1', rows: { 'row-a': 'item-9' } } },
      aliases: { 'old-2': '2026-01-11' },
    };
    await store.writeHistory({ ...ids, history });
    expect(await store.readHistory(ids)).toEqual(history);
  });
  it('writes and reads an occurrence, and lists the written ones', async () => {
    expect(await store.readOccurrence({ ...ids, date: '2026-01-11' })).toBeNull();
    await store.writeOccurrence({ ...ids, plan: written('2026-01-11') });
    await store.writeOccurrence({ ...ids, plan: written('2026-01-04', { status: 'held' }) });
    expect((await store.readOccurrence({ ...ids, date: '2026-01-11' })).document).toEqual(written('2026-01-11'));
    const listed = await store.listOccurrences(ids);
    expect(listed.map((entry) => entry.document.meeting_on)).toEqual(['2026-01-04', '2026-01-11']);
  });
  it('never overwrites a list already set aside', async () => {
    for (let round = 0; round < 3; round += 1) {
      await store.writeOccurrence({ ...ids, plan: written('2026-01-11') });
      await store.moveOccurrenceAside({ ...ids, date: '2026-01-11', folder: '_broken' });
    }
    const aside = readdirSync(path.join(seriesDir(), 'plans', '_broken')).sort();
    expect(aside).toEqual([1, 2].map((n) => `${writtenPlanId('2026-01-11')}.${n}.yml`).concat(writtenListFile('2026-01-11')));
  });
  it('lists a broken list file as broken instead of failing the whole series', async () => {
    await store.writeOccurrence({ ...ids, plan: written('2026-01-11') });
    writeFileSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-18')), 'list: [');
    const listed = await store.listOccurrences(ids);
    expect(listed.map((entry) => [entry.date, Boolean(entry.document), entry.broken ?? false])).toEqual([
      ['2026-01-11', true, false],
      ['2026-01-18', false, true],
    ]);
  });
  it('refuses an occurrence whose id does not match its date', async () => {
    await expect(store.writeOccurrence({ ...ids, plan: { ...written('2026-01-11'), plan_id: writtenPlanId('2026-01-18') } }))
      .rejects.toMatchObject({ code: 'invalid_document' });
  });
  it('reads any plan file by id, without judging its schema', async () => {
    const plansDir = path.join(seriesDir(), 'plans');
    await store.writeOccurrence({ ...ids, plan: written('2026-01-11') });
    writeFileSync(path.join(plansDir, 'old-1.yml'), 'schema: agenda-plan/v1\nplan_id: old-1\n');
    expect((await store.readPlanFile({ ...ids, planId: 'old-1' })).plan_id).toBe('old-1');
    expect(await store.readPlanFile({ ...ids, planId: 'missing' })).toBeNull();
    const listed = await store.listPlanFiles(ids);
    expect(listed.map((entry) => entry.planId)).toEqual([writtenPlanId('2026-01-11'), 'old-1']);
  });
});

describe('series lane', () => {
  it('shares the agenda lanes by default and serializes work per series', async () => {
    expect(store.lanes).toBe(sharedAgendaWriteLanes);
    const lanes = new AgendaWriteLanes();
    const one = new YamlProgramStore({ pathForHousehold: () => dir, lanes });
    const order = [];
    let release;
    const first = one.withSeriesLane(ids, async () => {
      await new Promise((resolve) => {
        release = resolve;
      });
      order.push('first');
    });
    const second = one.withSeriesLane(ids, async () => order.push('second'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });
  it('reads a v2 series and refuses an invalid one', async () => {
    expect(await store.readSeries(ids)).toBeNull();
    const series = {
      schema: 'agenda-series/v2', household_id: 'home', series_id: 'group', revision: 0, title: 'T', status: 'active',
      calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' },
    };
    const { mkdirSync } = await import('node:fs');
    mkdirSync(seriesDir(), { recursive: true });
    const yaml = (await import('js-yaml')).default;
    writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
    expect((await store.readSeries(ids)).document).toEqual(series);
    writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump({ ...series, status: 'paused' }));
    await expect(store.readSeries(ids)).rejects.toMatchObject({ code: 'invalid_document' });
  });
});
