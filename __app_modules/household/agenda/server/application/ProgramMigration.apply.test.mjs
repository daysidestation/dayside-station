import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  mkdtempSync, rmSync, cpSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { ProgramMigration, reviewDigestOf } from './ProgramMigration.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'program-migration');
const ids = { householdId: 'home', seriesId: 'together' };
// A Tuesday; the series will meet on Sundays, the next one on 2026-12-13.
const TUESDAY = new Date('2026-12-08T20:00:00Z');
// A Saturday: the next meeting is tomorrow.
const SATURDAY = new Date('2026-12-12T20:00:00Z');

let dir;
let store;
let writer;
let migration;
let logs;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'together');
const planFile = (planId) => path.join(seriesDir(), 'plans', `${planId}.yml`);
const schemaOf = () => yaml.load(readFileSync(path.join(seriesDir(), 'series.yml'), 'utf8')).schema;

/** sha256 over every path and file under the series, backups left out. */
function treeHash() {
  const hash = createHash('sha256');
  const walk = (folder, top) => {
    for (const name of readdirSync(folder).sort()) {
      if (top && name === '_backups') {
        continue;
      }
      const full = path.join(folder, name);
      hash.update(path.relative(seriesDir(), full));
      if (statSync(full).isDirectory()) {
        walk(full, false);
      } else {
        hash.update(readFileSync(full));
      }
    }
  };
  walk(seriesDir(), true);
  return hash.digest('hex');
}

async function reviewed(now = TUESDAY) {
  const result = await migration.plan({ ...ids, meetingDay: 'sunday', now });
  return reviewDigestOf(JSON.parse(JSON.stringify(result)));
}

async function apply(now = TUESDAY, digest) {
  const reviewDigest = digest ?? await reviewed(now);
  return migration.apply({ ...ids, meetingDay: 'sunday', reviewDigest, now });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  cpSync(fixtures, seriesDir(), { recursive: true });
  logs = [];
  const logger = {
    info: (event, data) => logs.push({ event, data }),
    warn: (event, data) => logs.push({ event, data }),
    error: (event, data) => logs.push({ event, data }),
  };
  const lanes = new AgendaWriteLanes();
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes });
  const sequenceSource = { sequence: async () => ({ ids: [] }) };
  const clock = () => TUESDAY;
  writer = new OccurrenceWriter({ store, directory: { resolve: async () => null }, sequenceSource, clock, logger });
  migration = new ProgramMigration({ store, writer, clock, logger });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ProgramMigration.apply', () => {
  it('moves the series onto one program and writes the upcoming meeting', async () => {
    const result = await apply();
    expect(result).toMatchObject({ seriesId: 'together', held: 3, converted: 1, backup: 'pre-program-2026-12-08' });
    const series = yaml.load(readFileSync(path.join(seriesDir(), 'series.yml'), 'utf8'));
    expect(series.schema).toBe('agenda-series/v2');
    expect(existsSync(path.join(seriesDir(), 'program.yml'))).toBe(true);
    expect(existsSync(planFile('plan-d'))).toBe(false);
    expect(existsSync(path.join(seriesDir(), 'plans', writtenListFile('2026-12-13')))).toBe(true);
    const migrated = logs.find((entry) => entry.event === 'agenda.program.migrated');
    expect(migrated.data).toEqual({ seriesId: 'together', held: 3, converted: 1 });
  });

  it('keeps the held plans byte for byte and backs up every file with a receipt', async () => {
    const planIds = ['plan-a', 'plan-b', 'plan-c', 'plan-d'];
    const before = Object.fromEntries(planIds.map((id) => [id, readFileSync(planFile(id))]));
    await apply();
    for (const id of ['plan-a', 'plan-b', 'plan-c']) {
      expect(readFileSync(planFile(id)).equals(before[id])).toBe(true);
    }
    const backup = path.join(seriesDir(), '_backups', 'pre-program-2026-12-08');
    expect(readFileSync(path.join(backup, 'plans', 'plan-d.yml')).equals(before['plan-d'])).toBe(true);
    const receipt = yaml.load(readFileSync(path.join(backup, 'receipt.yml'), 'utf8'));
    const digest = createHash('sha256').update(before['plan-a']).digest('hex');
    expect(receipt.files['plans/plan-a.yml']).toBe(`sha256:${digest}`);
    expect(Object.keys(receipt.files)).toContain('series.yml');
  });

  it('resolves the retired plan id to its meeting date', async () => {
    await apply();
    const history = await store.readHistory(ids);
    expect(history.aliases).toEqual({ 'plan-d': '2026-12-13' });
    expect(history.held['2026-12-06'].plan_id).toBe('plan-c');
  });

  it('refuses a second apply', async () => {
    await apply();
    await expect(apply(TUESDAY, 'any')).rejects.toMatchObject({ code: 'already_migrated' });
  });

  it('refuses a dry run other than the one reviewed, and writes nothing', async () => {
    const before = treeHash();
    await expect(apply(TUESDAY, 'f'.repeat(64))).rejects.toMatchObject({ code: 'review_mismatch' });
    expect(treeHash()).toBe(before);
    expect(existsSync(path.join(seriesDir(), '_backups'))).toBe(false);
  });

  it('names the backup by the household\'s local date', async () => {
    // 05:00 UTC on Dec 9 is still the evening of Dec 8 in Los Angeles.
    const lateEvening = new Date('2026-12-09T05:00:00Z');
    const result = await apply(lateEvening);
    expect(result.backup).toBe('pre-program-2026-12-08');
  });

  it('refuses when the backup the dry run named already exists, writing nothing', async () => {
    mkdirSync(path.join(seriesDir(), '_backups', 'pre-program-2026-12-08'), { recursive: true });
    const before = treeHash();
    await expect(apply()).rejects.toMatchObject({ code: 'backup_exists' });
    expect(treeHash()).toBe(before);
  });

  it('asks for a dry run again the same day when the review does not match', async () => {
    await expect(apply(TUESDAY, 'f'.repeat(64))).rejects.toThrow(/dry run again the same day/);
  });

  it('refuses within a day of a meeting', async () => {
    const before = treeHash();
    await expect(apply(SATURDAY)).rejects.toMatchObject({ code: 'too_close' });
    expect(treeHash()).toBe(before);
  });

  it('refuses while the dry run has blockers', async () => {
    const document = yaml.load(readFileSync(planFile('plan-b'), 'utf8'));
    document.list.sections[0].items[0].title = 'Something else';
    writeFileSync(planFile('plan-b'), yaml.dump(document));
    await expect(apply()).rejects.toMatchObject({ code: 'blocked' });
  });

  it('puts the series back exactly when the check after the move fails', async () => {
    const before = treeHash();
    const realWrite = writer.writeOpen.bind(writer);
    writer.writeOpen = async (args) => {
      const written = await realWrite(args);
      writeFileSync(planFile('plan-b'), 'title: changed\n');
      return written;
    };
    await expect(apply()).rejects.toMatchObject({ code: 'verify_failed' });
    expect(treeHash()).toBe(before);
    expect(logs.some((entry) => entry.event === 'agenda.program.migration_failed')).toBe(true);
  });

  it('puts the series back when a held meeting no longer reads back as played', async () => {
    const before = treeHash();
    const realWrite = writer.writeOpen.bind(writer);
    writer.writeOpen = async (args) => {
      const written = await realWrite(args);
      const file = path.join(seriesDir(), 'history.yml');
      const history = yaml.load(readFileSync(file, 'utf8'));
      history.held['2026-11-29'].rows['row-open'] = 'plan-b-close';
      writeFileSync(file, yaml.dump(history));
      return written;
    };
    await expect(apply()).rejects.toMatchObject({ code: 'verify_failed' });
    expect(treeHash()).toBe(before);
  });

  it('says so when the backup cannot be put back either', async () => {
    writer.writeOpen = async () => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    };
    store.restoreBackup = async () => {
      throw Object.assign(new Error('read-only'), { code: 'EROFS' });
    };
    await expect(apply()).rejects.toMatchObject({ code: 'restore_failed', backup: 'pre-program-2026-12-08' });
    const failed = logs.find((entry) => entry.event === 'agenda.program.restore_failed');
    const expected = { seriesId: 'together', backup: 'pre-program-2026-12-08', code: 'ENOSPC', restoreCode: 'EROFS' };
    expect(failed.data).toMatchObject(expected);
  });

  it('rolls back to a named backup', async () => {
    const before = treeHash();
    const { backup } = await apply();
    expect(treeHash()).not.toBe(before);
    const result = await migration.rollback({ ...ids, backup, now: TUESDAY });
    expect(result.backup).toBe(backup);
    expect(treeHash()).toBe(before);
    const unknown = migration.rollback({ ...ids, backup: '../x', now: TUESDAY });
    await expect(unknown).rejects.toMatchObject({ code: 'backup_not_found' });
  });

  it('keeps a later edit in a safety backup and lists what the rollback discards', async () => {
    const { backup } = await apply();
    const programFile = path.join(seriesDir(), 'program.yml');
    const edited = readFileSync(programFile, 'utf8').replace('revision: 0', 'revision: 0\n# a later edit');
    writeFileSync(programFile, edited);
    const result = await migration.rollback({ ...ids, backup, now: TUESDAY });
    expect(result.safetyBackup).toBe('pre-rollback-2026-12-08');
    const kept = path.join(seriesDir(), '_backups', result.safetyBackup, 'program.yml');
    expect(readFileSync(kept, 'utf8')).toBe(edited);
    expect(result.discarded).toEqual(expect.arrayContaining([
      'program.yml',
      'history.yml',
      'series.yml',
      'plans/occ-2026-12-13.yml',
    ]));
    expect(result.discarded).not.toContain('plans/plan-a.yml');
  });

  it('refuses to roll back within a day of a meeting unless forced', async () => {
    const { backup } = await apply();
    const close = migration.rollback({ ...ids, backup, now: SATURDAY });
    await expect(close).rejects.toMatchObject({ code: 'too_close' });
    expect(schemaOf()).toBe('agenda-series/v2');
    await migration.rollback({ ...ids, backup, now: SATURDAY, force: true });
    expect(schemaOf()).toBe('agenda-series/v1');
  });

  it('reads the moved series through the plan repository', async () => {
    await apply();
    const repository = new YamlAgendaRepository({ pathForHousehold: () => dir, listCodec: EmbeddedListCodec });
    const plans = await repository.listPlans(ids);
    const planIds = plans.map((plan) => plan.document.plan_id).sort();
    expect(planIds).toEqual([writtenPlanId('2026-12-13'), writtenPlanId('2026-12-20'), 'plan-a', 'plan-b', 'plan-c']);
  });
});
