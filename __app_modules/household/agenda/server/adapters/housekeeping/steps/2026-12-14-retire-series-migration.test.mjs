import { it, expect, afterEach } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-14-retire-series-migration.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h.cleanup());

const CONFIG = 'enabled: true\nmigration:\n  series_id: series-a\n  legacy_list_id: list-a\n  game_definition_id: game-a\nprogram_jobs: true\n';
const migration = (phase) => {
  h.write('migrations/series-a.json', JSON.stringify({ schema: 'agenda-migration-ownership/v1', phase }));
  h.write('migrations/series-a.json.transactions/abc/review.json', '{"big":true}');
  h.write('migrations/series-a.json.transactions/abc/backups/profile-a', 'name: a\n');
};

it('drops only the migration key, then archives and deletes migrations/', async () => {
  h = await stepHarness(step, { facts: { migrationSettledAtBoot: true } });
  h.write('config.yml', CONFIG);
  migration('complete');
  const first = await h.run();
  expect(first).toMatchObject({ outcome: 'done', rewritten: ['config.yml'], deleted: ['migrations'] });
  expect(yaml.load(h.read('config.yml'))).toEqual({ enabled: true, program_jobs: true });
  expect(h.read('config.yml')).toBe(yaml.dump(yaml.load('enabled: true\nprogram_jobs: true\n'), { lineWidth: -1 }));
  expect(h.exists('migrations')).toBe(false);
  expect(h.read(`_archive/${step.id}/config.yml`)).toBe(CONFIG);
  expect(h.exists(`_archive/${step.id}/migrations/series-a.json.transactions/abc/review.json`)).toBe(true);
  expect((await h.run()).outcome).toBe('noop');
});

it('a malformed config.yml fails the step and touches nothing', async () => {
  h = await stepHarness(step, { facts: { migrationSettledAtBoot: true } });
  h.write('config.yml', 'enabled: [true\n');
  migration('complete');
  expect(await h.run()).toMatchObject({ outcome: 'failed', code: 'invalid_document' });
  expect(h.read('config.yml')).toBe('enabled: [true\n');
  expect(h.exists('migrations/series-a.json')).toBe(true);
  expect(h.exists('_archive')).toBe(false);
});

it('an unfinished migration is refused and nothing is touched', async () => {
  h = await stepHarness(step, { facts: { migrationSettledAtBoot: true } });
  h.write('config.yml', CONFIG);
  migration('installed');
  expect(await h.run()).toMatchObject({ outcome: 'failed', code: 'migration_unfinished' });
  expect(h.read('config.yml')).toBe(CONFIG);
  expect(h.exists('migrations/series-a.json')).toBe(true);
});

it('a household that never migrated is a no-op', async () => {
  h = await stepHarness(step, { facts: { migrationSettledAtBoot: true } });
  h.write('config.yml', 'enabled: true\n');
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [], deleted: [] });
});

it('refuses, touching nothing, when this process did not settle the migration at boot', async () => {
  for (const facts of [{ migrationSettledAtBoot: false }, {}]) {
    h = await stepHarness(step, { facts });
    h.write('config.yml', CONFIG);
    migration('complete');
    expect(await h.run()).toMatchObject({ outcome: 'failed', code: 'migration_unsettled' });
    expect(h.read('config.yml')).toBe(CONFIG);
    expect(h.exists('migrations/series-a.json')).toBe(true);
    expect(h.exists('_archive')).toBe(false);
    h.cleanup();
  }
  h = await stepHarness(step);
});
