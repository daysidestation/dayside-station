import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { AgendaWriteLanes } from './AgendaWriteLanes.mjs';
import { YamlProgramStore } from './YamlProgramStore.mjs';
import { YamlAgendaRepository } from './YamlAgendaRepository.mjs';
import { AgendaLaunchRefCodec } from './AgendaLaunchRefCodec.mjs';
import { AgendaContentAdapter } from './AgendaContentAdapter.mjs';
import { AgendaMenuProjector } from '../application/AgendaMenuProjector.mjs';
import { OccurrenceWriter } from '../application/OccurrenceWriter.mjs';
import { AgendaProgramService } from '../application/AgendaProgramService.mjs';
import { ProgramJobs } from '../application/ProgramJobs.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';
import { itemTypesOf } from '../testing/launchWiring.mjs';

const ids = { householdId: 'home', seriesId: 'midweek' };
const span = { from: '2026-01-07', until: null };
// Meets on Wednesdays (2026-01-07, 01-14, 01-21), Los Angeles time, rollover 03:00.
const series = {
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: 'midweek',
  revision: 0,
  title: 'Midweek',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' },
};
const program = (occurrences = {}) => ({
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'midweek',
  revision: 1,
  people: [],
  sections: [{ uid: 'main', rows: ['a', 'b'] }],
  rows: {
    a: { title: 'Song', item: { input: 'src:song/1' }, rule: { kind: 'repeat' }, span },
    b: {
      title: 'Video',
      item: {},
      rule: { kind: 'pick', when_empty: 'hold' },
      span,
      cells: { '2026-01-07': { input: 'src:video/1' }, '2026-01-14': { input: 'src:video/2' } },
    },
  },
  occurrences,
});

// Los Angeles is UTC-8 in January.
const WED_JAN_7_EVENING = '2026-01-08T03:00:00Z';
const THU_JAN_8_0200 = '2026-01-08T10:00:00Z';
const THU_JAN_8_0400 = '2026-01-08T12:00:00Z';
const SUN_JAN_11_NOON = '2026-01-11T20:00:00Z';
const THU_JAN_15_NOON = '2026-01-15T20:00:00Z';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, '..', 'application', '__fixtures__', 'program-migration');

let dir;
let now;
let logs;
let infos;
let debugs;
let store;
let service;
let adapter;
let scheduled;
const seriesDir = (seriesId = 'midweek') => path.join(dir, 'agendas', 'series', seriesId);
const at = (instant) => {
  now = new Date(instant);
};
const list = (address) => adapter.getList(address, { viewer: {}, participantLaunchVersion: 1 });
/** The job's pass (at boot and at each rollover): holds passed meetings, writes the current and next lists. */
const keep = () => service.keepCurrent(ids);
/** Runs the passes screens asked the job for. */
const runRequested = async () => {
  while (scheduled.length) {
    await scheduled.shift()();
  }
};
const titles = (menu) => menu.items.map((item) => item.title);

function install({ occurrences, image } = {}) {
  mkdirSync(seriesDir(), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(image ? { ...series, image } : series));
  return store.writeProgram({ ...ids, document: program(occurrences) });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  logs = [];
  infos = [];
  debugs = [];
  at(WED_JAN_7_EVENING);
  const clock = () => now;
  const logger = {
    debug: (event, data) => debugs.push({ event, data }),
    info: (event, data) => infos.push({ event, data }),
    warn: (event, data) => logs.push({ event, data }),
    error: (event, data) => logs.push({ event, data }),
  };
  const lanes = new AgendaWriteLanes();
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes });
  const repository = new YamlAgendaRepository({ pathForHousehold: () => dir, lanes, listCodec: EmbeddedListCodec });
  const sequenceSource = { sequence: async () => ({ ids: [] }) };
  const directory = { resolve: async () => null };
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  service = new AgendaProgramService({ store, writer, clock, logger });
  scheduled = [];
  const scheduler = { after: (_ms, task) => { scheduled.push(task); return () => {}; }, every: () => () => {} };
  const jobs = new ProgramJobs({ householdId: 'home', store, service, clock, logger, scheduler });
  const projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(),
    codec: new AgendaLaunchRefCodec(),
    resolveTarget: async () => ({ kind: 'content' }),
    catalog: itemTypesOf(() => null),
    logger,
  });
  adapter = new AgendaContentAdapter({
    repository,
    projector,
    clock,
    logger,
    programs: { store, service },
    resolveHousehold: async () => 'home',
    householdId: 'home',
    requestKeep: (keepIds) => jobs.request(keepIds),
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a program series on screens', () => {
  it('offers tonight on the meeting evening, once the job has written the missing list', async () => {
    await install();
    const before = await list('agenda:midweek');
    expect(before.notice).toBe('No list is available.');
    expect(before.pendingList).toBe(true);
    expect(existsSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-07')))).toBe(false);
    await runRequested();
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Tonight');
    expect(menu.preview).toBe(false);
    expect(menu.notice).toBeUndefined();
    expect(titles(menu)).toEqual(['Song', 'Video']);
    expect(existsSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-07')))).toBe(true);
    expect((await list('agenda:midweek/current')).title).toBe('Midweek · Tonight');
  });

  it('keeps tonight until the rollover the next morning, then moves to the coming meeting', async () => {
    await install();
    await keep();
    at(THU_JAN_8_0200);
    expect((await list('agenda:midweek')).title).toBe('Midweek · Tonight');
    at(THU_JAN_8_0400);
    expect((await list('agenda:midweek')).title).toBe('Midweek · Wed Jan 14');
  });

  it('offers the coming meeting mid-week, startable', async () => {
    await install();
    await keep();
    at(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Wed Jan 14');
    expect(menu.preview).toBe(false);
  });

  it('notes a skipped meeting and offers the one after it', async () => {
    await install({ occurrences: { '2026-01-14': { skipped: true } } });
    await keep();
    at(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Wed Jan 21');
    expect(menu.notice).toBe('No Midweek on Wed Jan 14. Next: Wed Jan 21.');
  });

  it('serves the newest readable list with a notice while the list is missing, and asks the job', async () => {
    await install();
    await keep();
    at(SUN_JAN_11_NOON);
    rmSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-14')));
    service.keepCurrent = async () => {
      throw Object.assign(new Error('disk full'), { code: 'EIO' });
    };
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("Showing Wed Jan 7's list");
    expect(menu.title).toBe('Midweek · Wed Jan 7');
    expect(titles(menu)).toEqual(['Song', 'Video']);
    expect(menu.items.every((item) => !item.disabled)).toBe(true);
    const fallback = logs.find((entry) => entry.event === 'agenda.occurrence.fallback');
    expect(fallback.data).toEqual({ seriesId: 'midweek', date: '2026-01-14', code: null, reason: 'missing' });
    const served = infos.find((entry) => entry.event === 'agenda.occurrence.fallback_served');
    expect(served.data).toMatchObject({ seriesId: 'midweek', served: '2026-01-07' });
    // The job cannot write it either: logged, and the screen keeps the fallback.
    await runRequested();
    expect(logs.find((entry) => entry.event === 'agenda.program.job_failed').data)
      .toMatchObject({ seriesId: 'midweek', reason: 'requested', code: 'EIO' });
    expect((await list('agenda:midweek')).notice).toBe("Showing Wed Jan 7's list");
    // A screen asking again (it polls) is not a new problem: warned once per meeting, then debug.
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.fallback')).toHaveLength(1);
    expect(debugs.filter((entry) => entry.event === 'agenda.occurrence.fallback').map((entry) => entry.data))
      .toEqual([{ seriesId: 'midweek', date: '2026-01-14', code: null, reason: 'missing' }]);
  });

  it('has the job rewrite tonight\'s list when it was broken by hand, and starts', async () => {
    await install();
    await keep();
    writeFileSync(path.join(seriesDir(), 'plans', writtenListFile('2026-01-07')), 'rows: [');
    expect((await list('agenda:midweek')).notice).toBe("Showing Wed Jan 14's list");
    await runRequested();
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Tonight');
    expect(titles(menu)).toEqual(['Song', 'Video']);
  });

  it('serves a list even when the program cannot be read', async () => {
    await install();
    await keep();
    writeFileSync(path.join(seriesDir(), 'program.yml'), 'rows: [');
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("Showing Wed Jan 7's list");
  });

  it('resolves a retired plan id through the history aliases', async () => {
    await install();
    writeFileSync(path.join(seriesDir(), 'history.yml'), yaml.dump({ held: {}, aliases: { 'ap-old': '2026-01-14' } }));
    at(SUN_JAN_11_NOON);
    await keep();
    const menu = await list('agenda:midweek/plans/ap-old');
    expect(menu.title).toBe('Midweek · Wed Jan 14');
    expect(menu.preview).toBe(false);
  });

  it('shows a future meeting as a preview', async () => {
    await install();
    await keep();
    const menu = await list('agenda:midweek/plans/occ-2026-01-14');
    expect(menu.preview).toBe(true);
    expect(menu.title).toBe('Midweek · Wed Jan 14 (Preview)');
    expect(menu.notice).toMatch(/Preview only/);
    expect(menu.items.every((item) => item.disabled)).toBe(true);
  });

  it('reads an occurrence by its content id, and by the spelling links used before (Phase 8)', async () => {
    await install();
    await keep();
    const canonical = await list('agenda:midweek/2026-01-14');
    expect(canonical.id).toBe('agenda:midweek/2026-01-14');
    expect(canonical.title).toBe('Midweek · Wed Jan 14 (Preview)');
    const old = await list('agenda:midweek/plans/occ-2026-01-14');
    expect(old.id).toBe(canonical.id);
    expect(titles(old)).toEqual(titles(canonical));
    // Without the prefix, as the list route passes it.
    expect((await list('midweek/2026-01-14')).id).toBe(canonical.id);
    // A date with no list, and a further meeting of a day (no written list yet), answer a notice, not a crash.
    expect((await list('agenda:midweek/2026-03-04')).notice).toMatch(/No list/);
    expect((await list('agenda:midweek/2026-01-14-1')).notice).toMatch(/No list/);
  });

  it('lists past weeks by meeting date, newest first, opening as previews', async () => {
    await install();
    await keep();
    at(THU_JAN_15_NOON);
    await keep();
    const weeks = await list('agenda:midweek/weeks');
    expect(weeks.title).toBe('Midweek — Past weeks');
    expect(titles(weeks)).toEqual(['Wed Jan 14', 'Wed Jan 7']);
    expect(weeks.items.map((item) => item.id)).toEqual(['agenda:midweek/2026-01-14', 'agenda:midweek/2026-01-07']);
    const past = await list(weeks.items[1].id);
    expect(past.preview).toBe(true);
    expect(past.title).toBe('Midweek · Wed Jan 7 (Preview)');
  });

  it('leaves out of the menu a row with nothing to play, and still starts', async () => {
    await install();
    const document = (await store.readProgram(ids)).document;
    document.sections[0].rows.push('c');
    document.rows.c = { title: 'Unpicked', item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span };
    await store.writeProgram({ ...ids, document });
    await keep();
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Tonight');
    expect(titles(menu)).toEqual(['Song', 'Video']);
    const written = await store.readOccurrence({ ...ids, date: '2026-01-07' });
    const rowIds = written.document.list.sections[0].items.map((item) => item.uid);
    expect(rowIds).toEqual(['a', 'b', 'c']);
    await list('agenda:midweek');
    const notes = infos.filter((entry) => entry.event === 'agenda.occurrence.rows_left_out');
    expect(notes).toHaveLength(1);
    expect(notes[0].data).toMatchObject({ seriesId: 'midweek', date: '2026-01-07', rowIds: ['c'] });
  });

  /** Rows that play only on Jan 7 and are off on every other date. */
  async function onlyOnJan7() {
    const document = (await store.readProgram(ids)).document;
    document.rows.a = { ...document.rows.a, item: {}, rule: { kind: 'pick', when_empty: 'off' } };
    document.rows.a.cells = { '2026-01-07': { input: 'src:song/1' } };
    document.rows.b = { ...document.rows.b, rule: { kind: 'pick', when_empty: 'off' } };
    document.rows.b.cells = { '2026-01-07': { input: 'src:video/1' } };
    await store.writeProgram({ ...ids, document });
  }

  it('falls back to an earlier list when nothing of tonight\'s can be shown', async () => {
    await install();
    await onlyOnJan7();
    await keep();
    at(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("Showing Wed Jan 7's list");
    expect(titles(menu)).toEqual(['Song', 'Video']);
  });

  it('ends on a menu with past weeks when no list can be shown at all', async () => {
    await install();
    await onlyOnJan7();
    at(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe('No list is available.');
    expect(menu.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
  });

  it('ends on a menu with past weeks when reading the lists fails', async () => {
    await install();
    store.listOccurrences = async () => {
      throw Object.assign(new Error('EACCES: /secret/path'), { code: 'EACCES' });
    };
    service.keepCurrent = async () => {
      throw Object.assign(new Error('EACCES: /secret/path'), { code: 'EACCES' });
    };
    store.readHistory = store.listOccurrences;
    const current = await list('agenda:midweek');
    expect(current.notice).toBe('No list is available.');
    expect(current.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
    const weeks = await list('agenda:midweek/weeks');
    expect(weeks.notice).toBe('No list is available.');
    const byId = await list('agenda:midweek/plans/ap-old');
    expect(byId.notice).toBe('No list is available.');
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain('/secret/path');
    expect(logs.find((entry) => entry.event === 'agenda.occurrence.fallback_failed').data.code).toBe('EACCES');
  });

  it('keeps past weeks reachable on an archived series', async () => {
    await install();
    await keep();
    at(THU_JAN_15_NOON);
    await keep();
    writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump({ ...series, status: 'archived' }));
    expect((await list('agenda:midweek')).notice).toBe('This series is archived.');
    const weeks = await list('agenda:midweek/weeks');
    expect(titles(weeks)).toEqual(['Wed Jan 14', 'Wed Jan 7']);
    expect((await list(weeks.items[1].id)).preview).toBe(true);
  });

  it('serves a notice with past weeks when the series file is broken by hand', async () => {
    await install();
    await keep();
    at(THU_JAN_15_NOON);
    await keep();
    writeFileSync(path.join(seriesDir(), 'series.yml'), 'calendar: [');
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("This list can't be read right now.");
    expect(menu.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
    const warning = logs.find((entry) => entry.event === 'agenda.series.unreadable');
    expect(warning.data).toEqual({ seriesId: 'midweek', code: 'invalid_document' });
    expect(titles(await list('agenda:midweek/weeks'))).toEqual(['Wed Jan 14', 'Wed Jan 7']);
  });

  it('still refuses a viewer without authority, and an invalid address', async () => {
    await install();
    adapter.resolveHousehold = async () => {
      throw Object.assign(new Error('Agenda authority required'), { code: 'authorization_denied' });
    };
    await expect(list('agenda:midweek')).rejects.toMatchObject({ code: 'authorization_denied' });
    await expect(list('agenda:midweek/nowhere')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('reads a weekly-plan series exactly as before', async () => {
    cpSync(fixtures, seriesDir('together'), { recursive: true });
    at('2026-12-08T20:00:00Z');
    const menu = await list('agenda:together');
    expect(menu.title).toBe('Together — 2026-12-07');
    expect(menu.preview).toBe(false);
    expect(existsSync(path.join(seriesDir('together'), 'plans', writtenListFile('2026-12-13')))).toBe(false);
  });
});

describe('the series picture', () => {
  it('is the picture of every list of the series', async () => {
    await install({ image: '/media/img/lists/series-art.jpg' });
    expect((await list('agenda:midweek')).thumbnail).toBe('/media/img/lists/series-art.jpg');
    expect((await list('agenda:midweek/current')).thumbnail).toBe('/media/img/lists/series-art.jpg');
  });

  it('answers a menu tile asking for it, without a viewer', async () => {
    await install({ image: '/media/img/lists/series-art.jpg' });
    expect(await adapter.getThumbnailUrl('midweek')).toBe('/media/img/lists/series-art.jpg');
    expect(await adapter.getThumbnailUrl('midweek/current')).toBe('/media/img/lists/series-art.jpg');
    expect(await adapter.getThumbnailUrl('nowhere')).toBeNull();
  });

  it('is absent when the series has none', async () => {
    await install();
    expect((await list('agenda:midweek')).thumbnail).toBeUndefined();
    expect(await adapter.getThumbnailUrl('midweek')).toBeNull();
  });
});
