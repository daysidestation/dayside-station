import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { housekeepingSteps } from './index.mjs';
import { YamlSeriesRepository } from '../../yaml/YamlSeriesRepository.mjs';
import { SeriesSerialization } from '../../../application/SeriesSerialization.mjs';
import { ARCHIVE_RETENTION_DAYS } from '../../../domain/agendaPolicy.mjs';
import seriesOptions from './2026-12-31-series-options.mjs';
import seriesOnlySince from './2026-12-31-series-only-since.mjs';
import removeWrittenLists from './2026-12-31-remove-written-lists.mjs';
import removeProgramFiles from './2026-12-31-remove-program-files.mjs';
import removeLegacyBackups from './2026-12-31-remove-legacy-backups.mjs';
import removeLegacyPurged from './2026-12-31-remove-legacy-purged.mjs';
import removeLegacySeriesFiles from './2026-12-31-remove-legacy-series-files.mjs';
import removeLegacySeriesFolder from './2026-12-31-remove-legacy-series-folder.mjs';

const STEPS = [seriesOptions, seriesOnlySince, removeWrittenLists, removeProgramFiles, removeLegacyBackups, removeLegacyPurged, removeLegacySeriesFiles, removeLegacySeriesFolder];
const DELETES = STEPS.slice(2).map((step) => step.id);

const SERIES = {
  schema: 'agenda-series/v3', version: 3, id: 'series-a', title: 'Series A', status: 'active',
  recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }] },
  sections: [{ id: 'main', title: '', items: [] }], items: [], standing: ['user:parent-1'],
};
const LEGACY = {
  'series/series-a/program.yml': yaml.dump({ schema: 'agenda-program/v1', metadata: { resume: false, seconds: 0, fixed_order: true }, rows: {} }),
  'series/series-a/history.yml': 'held: {}\n',
  'series/series-a/program.digest': 'sha256:abc\n',
  'series/series-a/series.yml': 'schema: agenda-series/v2\n',
  'series/series-a/plans/occ-2030-01-06.yml': 'plan_id: occ-2030-01-06\n',
  'series/series-a/plans/_backups/ap_1.yml.bak': 'old\n',
  'series/series-a/plans/_rescheduled/occ-2030-01-13.yml': 'moved\n',
  'series/series-a/_backups/series.yml.bak': 'old\n',
  'series/series-a/journal/2030-01.ndjson': '{"op":1}\n',
  '_backups/ledger.before.yml': 'old\n',
  '_purged/series-b/series.yml': 'schema: agenda-series/v2\n',
  '_purged/series-b/program.yml': 'rows: {}\n',
};

let home;
let root;
let at;
let logs;
let serialization;
const write = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => existsSync(path.join(root, rel));
const runner = (steps = STEPS) => new YamlAgendaHousekeeping({
  agendasDir: () => path.join(home, 'agendas'), householdDir: () => home, steps, clock: () => at,
  logger: { info() {}, warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) },
  seriesModel: new YamlSeriesRepository({ agendasDir: () => path.join(home, 'agendas') }), serialization,
});
const DAY_MS = 24 * 60 * 60 * 1000;
const pass = async (steps) => Object.fromEntries((await runner(steps).pass({ householdId: 'h' })).ran.map((result) => [result.stepId, result]));
/** The meeting of `date` closes at `closedAt`, as the job closes it. */
const closeMeeting = (date, closedAt) => write(`series-a/${date.replaceAll('-', '')}.yml`, yaml.dump({
  schema: 'agenda-occurrence/v1', version: 1, id: `series-a/${date}`, origin: 'recurring', status: 'lapsed', closed: { at: closedAt, on: closedAt.slice(0, 10) },
}));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'agenda-retire-'));
  root = path.join(home, 'agendas');
  mkdirSync(root);
  at = new Date('2030-01-08T10:00:00Z');
  logs = [];
  serialization = new SeriesSerialization();
  write('series-a.yml', yaml.dump(SERIES));
  for (const [rel, text] of Object.entries(LEGACY)) write(rel, text);
  // A meeting closed before this build ran does not start the deletes.
  closeMeeting('2030-01-06', '2030-01-07T03:00:00.000Z');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('Phase 10 legacy-file retirement', () => {
  it('copies the program play options into the series file at once, keeping what the series already says', async () => {
    write('series-a.yml', yaml.dump({ ...SERIES, options: { seconds: 30 } }));
    const ran = await pass();
    expect(ran['2026-12-31-series-options'].outcome).toBe('done');
    // Saved as a planner save is: through the repository, at the next version.
    expect(yaml.load(read('series-a.yml'))).toMatchObject({ version: SERIES.version + 1, options: { resume: false, seconds: 30, fixed_order: true } });
    expect(read('_archive/2026-12-31-series-options/series-a.yml')).toBe(yaml.dump({ ...SERIES, options: { seconds: 30 } }));
  });

  it('saves the options under the series lock: it waits for a planner save in progress, and saves after it', async () => {
    const order = [];
    let release;
    const held = serialization.run({ householdId: 'h', seriesId: 'series-a' }, () => new Promise((resolve) => { release = () => { order.push('planner'); resolve(); }; }));
    const running = pass([seriesOptions]).then((ran) => { order.push('options'); return ran; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(yaml.load(read('series-a.yml')).version).toBe(SERIES.version);
    release();
    await held;
    expect((await running)['2026-12-31-series-options'].outcome).toBe('done');
    expect(order).toEqual(['planner', 'options']);
    expect(yaml.load(read('series-a.yml')).version).toBe(SERIES.version + 1);
  });

  it('refuses to save over a series that changed since it was read (stale version), and writes nothing', async () => {
    const repository = new YamlSeriesRepository({ agendasDir: () => path.join(home, 'agendas') });
    const racing = {
      get: (input) => repository.get(input),
      exists: (input) => repository.exists(input),
      save: async (input) => {
        write('series-a.yml', yaml.dump({ ...SERIES, version: SERIES.version + 1, title: 'Renamed' }));
        return repository.save(input);
      },
    };
    const housekeeping = new YamlAgendaHousekeeping({
      agendasDir: () => path.join(home, 'agendas'), householdDir: () => home, steps: [seriesOptions], clock: () => at, seriesModel: racing, serialization,
      logger: { info() {}, warn() {}, error: (event, data) => logs.push({ event, data }) },
    });
    const { ran } = await housekeeping.pass({ householdId: 'h' });
    expect(ran[0]).toMatchObject({ outcome: 'failed', code: 'stale_version' });
    expect(yaml.load(read('series-a.yml'))).toMatchObject({ title: 'Renamed', version: SERIES.version + 1 });
  });

  it('deletes nothing until a meeting closes after the marker, and never warns of the wait', async () => {
    const first = await pass();
    expect(first[seriesOnlySince.id].outcome).toBe('done');
    for (const id of DELETES) expect(first[id].outcome).toBe('pending');
    for (const rel of Object.keys(LEGACY)) expect(exists(rel)).toBe(true);
    at = new Date('2030-01-12T10:00:00Z');
    await pass();
    expect(logs.filter((line) => line.event === 'agenda.housekeeping.still_pending')).toEqual([]);
    for (const rel of Object.keys(LEGACY)) expect(exists(rel)).toBe(true);
  });

  it('once a meeting has closed since, archives every legacy file byte for byte and deletes it; a re-run is a noop', async () => {
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    const ran = await pass();
    for (const id of DELETES) expect(ran[id].outcome, id).toBe('done');
    expect(readdirSync(root).sort()).toEqual(['_archive', '_housekeeping.yml', '_purged', 'series-a', 'series-a.yml']);
    expect(readdirSync(path.join(root, '_purged'))).toEqual([]);
    const archived = (step, rel) => read(`_archive/${step}/${rel}`);
    expect(archived(removeWrittenLists.id, 'series/series-a/plans/occ-2030-01-06.yml')).toBe(LEGACY['series/series-a/plans/occ-2030-01-06.yml']);
    expect(archived(removeWrittenLists.id, 'series/series-a/plans/_rescheduled/occ-2030-01-13.yml')).toBe(LEGACY['series/series-a/plans/_rescheduled/occ-2030-01-13.yml']);
    for (const name of ['program.yml', 'history.yml', 'program.digest']) {
      expect(archived(removeProgramFiles.id, `series/series-a/${name}`)).toBe(LEGACY[`series/series-a/${name}`]);
    }
    expect(archived(removeLegacyBackups.id, 'series/series-a/_backups/series.yml.bak')).toBe(LEGACY['series/series-a/_backups/series.yml.bak']);
    expect(archived(removeLegacyBackups.id, '_backups/ledger.before.yml')).toBe(LEGACY['_backups/ledger.before.yml']);
    expect(archived(removeLegacyPurged.id, '_purged/series-b/program.yml')).toBe(LEGACY['_purged/series-b/program.yml']);
    expect(archived(removeLegacySeriesFiles.id, 'series/series-a/series.yml')).toBe(LEGACY['series/series-a/series.yml']);
    expect(archived(removeLegacySeriesFolder.id, 'series/series-a/journal/2030-01.ndjson')).toBe(LEGACY['series/series-a/journal/2030-01.ndjson']);
    // The series file and its date files are untouched (apart from the options).
    expect(exists('series-a/20300113.yml')).toBe(true);
    // A fresh ledger (a crash before it was saved) finds nothing left to do.
    rmSync(path.join(root, '_housekeeping.yml'));
    const again = await pass();
    for (const step of STEPS.filter((step) => step !== seriesOnlySince)) expect(again[step.id].outcome, step.id).toBe('noop');
  });

  it('keeps a purged series of the new shape', async () => {
    write('_purged/series-c-20300101T000000Z/series-c.yml', yaml.dump({ ...SERIES, id: 'series-c' }));
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    await pass();
    expect(readdirSync(path.join(root, '_purged'))).toEqual(['series-c-20300101T000000Z']);
  });

  it('a household without the legacy tree has nothing to wait for', async () => {
    rmSync(path.join(root, 'series'), { recursive: true });
    rmSync(path.join(root, '_backups'), { recursive: true });
    rmSync(path.join(root, '_purged'), { recursive: true });
    const ran = await pass();
    for (const id of DELETES) expect(ran[id].outcome, id).toBe('noop');
  });

  it('a close in the marker\'s own pass does not start the deletes; a meeting dated after the marker\'s day does', async () => {
    const first = await pass();
    expect(first[seriesOnlySince.id].outcome).toBe('done');
    // The job closes the day's meeting right after the housekeeping of the same pass.
    closeMeeting('2030-01-08', '2030-01-08T10:00:05.000Z');
    at = new Date('2030-01-08T10:15:00Z');
    for (const id of DELETES) expect((await pass())[id].outcome, id).toBe('pending');
    for (const rel of Object.keys(LEGACY)) expect(exists(rel)).toBe(true);
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    expect((await pass())[removeWrittenLists.id].outcome).toBe('done');
  });

  it('keeps a step pending while a legacy series has no series file, reminds daily, and retires it once it is adopted', async () => {
    write('series/series-z/program.yml', yaml.dump({ schema: 'agenda-program/v1', metadata: { resume: true }, rows: {} }));
    write('series/series-z/series.yml', 'schema: agenda-series/v2\n');
    write('series/series-z/plans/occ-2030-01-06.yml', 'plan_id: occ-2030-01-06\n');
    write('series/series-z/_backups/series.yml.bak', 'old\n');
    const Z = ['series/series-z/program.yml', 'series/series-z/series.yml', 'series/series-z/plans/occ-2030-01-06.yml', 'series/series-z/_backups/series.yml.bak'];
    const TOUCHING_Z = [removeWrittenLists.id, removeProgramFiles.id, removeLegacyBackups.id, removeLegacySeriesFiles.id];
    const reminders = () => logs.filter((line) => line.event === 'agenda.housekeeping.still_pending' && line.data.reason === 'orphan_series');
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    let ran = await pass();
    for (const id of TOUCHING_Z) expect(ran[id].outcome, id).toBe('pending');
    expect(ran[removeLegacySeriesFolder.id].outcome).toBe('pending');
    for (const rel of Z) expect(exists(rel), rel).toBe(true);
    // The other series' legacy files go meanwhile.
    for (const rel of ['series/series-a/program.yml', 'series/series-a/series.yml', 'series/series-a/plans']) expect(exists(rel), rel).toBe(false);
    // Nothing is recorded while one is left: no step reads "completed" with series/ still there.
    let ledger = yaml.load(read('_housekeeping.yml'));
    for (const id of [...TOUCHING_Z, removeLegacySeriesFolder.id]) expect(ledger.steps[id], id).toBeUndefined();
    expect(reminders()).toHaveLength(TOUCHING_Z.length);
    expect(reminders().every((line) => JSON.stringify(line.data.seriesIds) === '["series-z"]')).toBe(true);
    // Not every pass: once a day.
    at = new Date('2030-01-14T03:20:00Z');
    await pass();
    expect(reminders()).toHaveLength(TOUCHING_Z.length);
    at = new Date('2030-01-15T03:30:00Z');
    await pass();
    expect(reminders()).toHaveLength(2 * TOUCHING_Z.length);
    // Adopted later: its legacy files go, and only then is each step recorded.
    write('series-z.yml', yaml.dump({ ...SERIES, id: 'series-z', title: 'Series Z' }));
    at = new Date('2030-01-15T03:45:00Z');
    ran = await pass();
    for (const id of TOUCHING_Z) expect(ran[id].outcome, id).toBe('done');
    // Its program's options were copied before its program went.
    expect(yaml.load(read('series-z.yml')).options).toEqual({ resume: true });
    ledger = yaml.load(read('_housekeeping.yml'));
    for (const id of [...TOUCHING_Z, removeLegacySeriesFolder.id]) expect(ledger.steps[id]?.outcome, id).toBe('done');
    for (const rel of Z) expect([...TOUCHING_Z, removeLegacySeriesFolder.id].some((id) => exists(`_archive/${id}/${rel}`)), rel).toBe(true);
    expect(exists('series')).toBe(false);
  });

  it('takes the marker\'s day in the series timezone, not in UTC', async () => {
    // UTC+14: the marker runs at 02:00 on Jan 8 local (12:00 on Jan 7 UTC). Jan 8's meeting is its own day.
    write('series-a.yml', yaml.dump({ ...SERIES, recurrence: { ...SERIES.recurrence, timezone: 'Pacific/Kiritimati' } }));
    at = new Date('2030-01-07T12:00:00Z');
    await pass();
    closeMeeting('2030-01-08', '2030-01-07T13:00:00.000Z');
    at = new Date('2030-01-07T13:15:00Z');
    expect((await pass())[removeWrittenLists.id].outcome).toBe('pending');
  });

  it('counts a meeting dated the day after the marker\'s local day, west of UTC', async () => {
    // UTC-8: the marker runs at 19:00 on Jan 7 local (03:00 on Jan 8 UTC). Jan 8's meeting is a later day.
    write('series-a.yml', yaml.dump({ ...SERIES, recurrence: { ...SERIES.recurrence, timezone: 'America/Los_Angeles' } }));
    at = new Date('2030-01-08T03:00:00Z');
    await pass();
    closeMeeting('2030-01-08', '2030-01-09T11:00:00.000Z');
    at = new Date('2030-01-09T11:15:00Z');
    expect((await pass())[removeWrittenLists.id].outcome).toBe('done');
  });

  it('writes the step\'s retain into a ledger entry recorded without it, so the archive outlives the step\'s code', async () => {
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    await pass();
    // A ledger written before steps recorded their retain.
    const ledger = yaml.load(read('_housekeeping.yml'));
    for (const id of [seriesOptions.id, ...DELETES]) delete ledger.steps[id].retain;
    write('_housekeeping.yml', yaml.dump(ledger));
    // A pass with the code still there names it in the record.
    at = new Date(at.getTime() + DAY_MS);
    await pass();
    const written = yaml.load(read('_housekeeping.yml'));
    for (const id of [seriesOptions.id, ...DELETES]) expect(written.steps[id].retain, id).toBe('forever');
    // The code gone, past the retention: the archives stay.
    at = new Date(at.getTime() + (ARCHIVE_RETENTION_DAYS + 2) * DAY_MS);
    expect((await runner([]).pass({ householdId: 'h' })).expired).toEqual([]);
    for (const id of [seriesOptions.id, ...DELETES]) expect(exists(`_archive/${id}`), id).toBe(true);
  });

  it('copies a late series\' options only right before its program goes, and never brings back an option removed by hand', async () => {
    await pass();
    // Removed by hand in the grace week, after the options step copied it.
    const copied = yaml.load(read('series-a.yml'));
    delete copied.options.seconds;
    write('series-a.yml', yaml.dump(copied));
    at = new Date('2030-01-08T11:00:00Z');
    expect((await pass())[removeProgramFiles.id].outcome).toBe('pending');
    expect(yaml.load(read('series-a.yml')).options).not.toHaveProperty('seconds');
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    expect((await pass())[removeProgramFiles.id].outcome).toBe('done');
    expect(yaml.load(read('series-a.yml')).options).toEqual({ resume: false, fixed_order: true });
  });

  it('never brings back the options when every one of them was removed by hand', async () => {
    await pass();
    const copied = yaml.load(read('series-a.yml'));
    expect(copied.options).toBeDefined();
    delete copied.options;
    write('series-a.yml', yaml.dump(copied));
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    expect((await pass())[removeProgramFiles.id].outcome).toBe('done');
    expect(yaml.load(read('series-a.yml'))).not.toHaveProperty('options');
    // The options step noted the series it reached, in its ledger entry.
    expect(yaml.load(read('_housekeeping.yml')).steps[seriesOptions.id].noted).toEqual({ seriesIds: ['series-a'] });
  });

  it('writes the ledger for a daily reminder only when it warns or the step first changes something', async () => {
    write('series/series-z/plans/occ-2030-01-06.yml', 'plan_id: occ-2030-01-06\n');
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    await pass();
    const quiet = runner();
    let writes = 0;
    const save = quiet.writeLedger.bind(quiet);
    quiet.writeLedger = (...args) => { writes += 1; return save(...args); };
    at = new Date('2030-01-14T03:20:00Z');
    await quiet.pass({ householdId: 'h' });
    expect(writes).toBe(0);
  });

  it('keeps what a pending step did across a failed pass, so it is recorded done', async () => {
    write('junk/a.yml', 'a: 1\n');
    let turn = 0;
    const flaky = { id: '2030-01-01-flaky', describe: 'test', run: (ctx) => {
      turn += 1;
      if (turn === 1) { ctx.remove('junk'); return { outcome: 'pending', reason: 'later', expected: true }; }
      if (turn === 2) throw Object.assign(new Error('down'), { code: 'EIO' });
      return { outcome: 'noop' };
    } };
    // A later step that completes in the failed pass writes the ledger in that pass.
    const later = { id: '2030-01-02-later', describe: 'test', run: () => ({ outcome: turn >= 2 ? 'noop' : 'pending', reason: 'wait', expected: true }) };
    await pass([flaky, later]);
    expect((await pass([flaky, later]))[flaky.id].outcome).toBe('failed');
    expect((await pass([flaky, later]))[flaky.id].outcome).toBe('noop');
    expect(yaml.load(read('_housekeeping.yml')).steps[flaky.id].outcome).toBe('done');
  });

  it('names a series file it cannot read, and a timezone it cannot use, for what they are', async () => {
    write('series-b.yml', 'recurrence: [');
    write('series-c.yml', yaml.dump({ ...SERIES, id: 'series-c', recurrence: { ...SERIES.recurrence, timezone: 'Not/A_Zone' } }));
    mkdirSync(path.join(root, 'series-b'));
    mkdirSync(path.join(root, 'series-c'));
    await pass();
    at = new Date('2030-01-08T11:00:00Z');
    await pass();
    const reasons = logs.filter((line) => line.event === 'agenda.housekeeping.skip').map((line) => `${line.data.path}:${line.data.reason}`);
    expect(reasons).toContain('series-b.yml:unreadable_series_file');
    expect(reasons).toContain('series-c.yml:invalid_timezone');
    expect(reasons.some((reason) => reason.endsWith('unreadable_date_file'))).toBe(false);
  });

  it('passes over a date file that cannot be read, warning once a pass, and fails no step for it', async () => {
    await pass();
    write('series-a/20300120.yml', 'closed: [');
    at = new Date('2030-01-08T11:00:00Z');
    let ran = await pass();
    for (const id of DELETES) expect(ran[id].outcome, id).toBe('pending');
    const warned = () => logs.filter((line) => line.event === 'agenda.housekeeping.skip' && line.data.reason === 'unreadable_date_file');
    expect(warned()).toHaveLength(1);
    expect(logs.filter((line) => line.event === 'agenda.housekeeping.step_failed')).toEqual([]);
    // The next pass says it once more, not once a step.
    at = new Date('2030-01-08T11:15:00Z');
    await pass();
    expect(warned()).toHaveLength(2);
    // A good close still counts, past the broken file.
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    ran = await pass();
    expect(ran[removeWrittenLists.id].outcome).toBe('done');
  });

  it('retires leftover _purged and _backups at once in a household with no series to wait for', async () => {
    rmSync(path.join(root, 'series'), { recursive: true });
    rmSync(path.join(root, 'series-a'), { recursive: true });
    rmSync(path.join(root, 'series-a.yml'));
    const ran = await pass();
    expect(ran[removeLegacyBackups.id].outcome).toBe('done');
    expect(ran[removeLegacyPurged.id].outcome).toBe('done');
    expect(exists('_backups')).toBe(false);
    expect(read(`_archive/${removeLegacyPurged.id}/_purged/series-b/program.yml`)).toBe(LEGACY['_purged/series-b/program.yml']);
  });

  it(`keeps every retirement archive past ${ARCHIVE_RETENTION_DAYS} days, while an ordinary step's archive expires`, async () => {
    const ordinary = { id: '2030-01-01-ordinary', describe: 'test', run: (ctx) => ({ outcome: ctx.remove('junk') ? 'done' : 'noop' }) };
    write('junk/a.yml', 'a: 1\n');
    await pass([ordinary, ...STEPS]);
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    await pass([ordinary, ...STEPS]);
    const ledger = yaml.load(read('_housekeeping.yml'));
    for (const id of [seriesOptions.id, ...DELETES]) expect(ledger.steps[id].retain, id).toBe('forever');
    at = new Date(at.getTime() + (ARCHIVE_RETENTION_DAYS + 2) * DAY_MS);
    const { expired } = await runner([ordinary, ...STEPS]).pass({ householdId: 'h' });
    expect(expired).toEqual([ordinary.id]);
    for (const id of [seriesOptions.id, ...DELETES]) expect(exists(`_archive/${id}`), id).toBe(true);
    // The record alone keeps them, once the steps' code is gone.
    expect((await runner([]).pass({ householdId: 'h' })).expired).toEqual([]);
    for (const id of [seriesOptions.id, ...DELETES]) expect(exists(`_archive/${id}`), id).toBe(true);
  });

  it('runs after every earlier step, in order', () => {
    const ids = housekeepingSteps.map((step) => step.id);
    expect(ids.slice(ids.indexOf(seriesOptions.id), ids.indexOf(seriesOptions.id) + STEPS.length)).toEqual(STEPS.map((step) => step.id));
    // Steps appended later (append only) may follow; every earlier step runs before these.
    expect(ids.indexOf(seriesOptions.id)).toBeGreaterThan(0);
  });
});
