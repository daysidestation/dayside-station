import { it, expect, afterEach } from 'vitest';
import step from './2026-12-22-remove-runtime-launch-ledgers.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';

let h;
afterEach(() => h?.cleanup());

const closed = 'schema: agenda-occurrence/v1\nstatus: held\nclosed:\n  at: 2030-01-07T03:00:00.000Z\n  on: 2030-01-07\n';
const clock = () => new Date('2030-01-14T12:00:00Z');
const open = 'schema: agenda-occurrence/v1\nstatus: planned\nlaunchedAt: 2030-01-13T18:00:00.000Z\n';

it('archives and deletes every ledger no open occurrence references, then runtime itself', async () => {
  h = await stepHarness(step, { clock });
  h.write('series-a/20300106.yml', closed);
  h.write('runtime/series-a.occ-2030-01-06/a.yml', 'launches: {}\n');
  h.write('runtime/ap_0123/b.yml', 'launches: {}\n');
  h.write('runtime/migration-0123/c.yml', 'launches: {}\n');
  // A date with no file before the last closed one can never close: nothing open references it.
  h.write('runtime/series-a.occ-2029-12-30/d.yml', 'launches: {}\n');
  const first = await h.run();
  expect(first.outcome).toBe('done');
  expect(first.deleted.sort()).toEqual(['runtime', 'runtime/ap_0123', 'runtime/migration-0123', 'runtime/series-a.occ-2029-12-30', 'runtime/series-a.occ-2030-01-06']);
  expect(h.exists('runtime')).toBe(false);
  expect(h.read('_archive/2026-12-22-remove-runtime-launch-ledgers/runtime/ap_0123/b.yml')).toBe('launches: {}\n');
  expect(h.exists('series-a/20300106.yml')).toBe(true);
  // Idempotent: a second run finds nothing.
  expect((await h.run()).outcome).toBe('noop');
});

it('keeps a ledger an open occurrence references and stays pending, then removes it once the date closes', async () => {
  h = await stepHarness(step, { clock });
  h.write('series-a/20300106.yml', closed);
  h.write('series-a/20300113.yml', open);
  h.write('runtime/series-a.occ-2030-01-06/a.yml', 'launches: {}\n');
  h.write('runtime/series-a.occ-2030-01-13/b.yml', 'launches: {}\n');
  // Next week's date has no file yet and nothing after it is closed: it may still launch and close.
  h.write('runtime/series-a.occ-2030-01-20/c.yml', 'launches: {}\n');
  const first = await h.run();
  expect(first.outcome).toBe('pending');
  expect(first.deleted).toEqual(['runtime/series-a.occ-2030-01-06']);
  expect(h.exists('runtime/series-a.occ-2030-01-13/b.yml')).toBe(true);
  expect(h.exists('runtime/series-a.occ-2030-01-20/c.yml')).toBe(true);
  expect(h.logs.filter((line) => line.event === 'agenda.housekeeping.pending').map((line) => line.data.occurrenceId))
    .toEqual(['series-a/2030-01-13', 'series-a/2030-01-20']);
  h.write('series-a/20300113.yml', closed);
  h.write('series-a/20300120.yml', closed);
  const second = await h.run();
  expect(second.outcome).toBe('done');
  expect(h.exists('runtime')).toBe(false);
});

it('a pending step is not recorded as completed, so the next pass runs it again', async () => {
  h = await stepHarness(step, { clock });
  h.write('series-a/20300113.yml', open);
  h.write('runtime/series-a.occ-2030-01-13/b.yml', 'launches: {}\n');
  const home = h.root.slice(0, -'/agendas'.length);
  const runner = new YamlAgendaHousekeeping({ pathForHousehold: () => home, steps: [step], logger: { info() {}, warn() {}, error() {} } });
  expect((await runner.runPending({ householdId: 'h' })).ran.map((r) => r.outcome)).toEqual(['pending']);
  expect(await runner.completed({ householdId: 'h', stepId: step.id })).toBe(false);
  h.write('series-a/20300113.yml', closed);
  expect((await runner.runPending({ householdId: 'h' })).ran.map((r) => r.outcome)).toEqual(['done']);
  expect(await runner.completed({ householdId: 'h', stepId: step.id })).toBe(true);
  expect((await runner.runPending({ householdId: 'h' })).ran).toEqual([]);
});

it('a household with no runtime folder has nothing to do', async () => {
  h = await stepHarness(step, { clock });
  expect((await h.run()).outcome).toBe('noop');
});

it('a scope of a series with no folder is unreferenced, and so is an old date that never closed', async () => {
  h = await stepHarness(step, { clock: () => new Date('2030-03-01T12:00:00Z') });
  h.write('runtime/series-gone.occ-2030-02-28/a.yml', 'launches: {}\n');
  // Open in its file, but weeks past its date: abandoned, so the step does not wait on it forever.
  h.write('series-a/20300113.yml', open);
  h.write('runtime/series-a.occ-2030-01-13/b.yml', 'launches: {}\n');
  const result = await h.run();
  expect(result.outcome).toBe('done');
  expect(result.deleted.sort()).toEqual(['runtime', 'runtime/series-a.occ-2030-01-13', 'runtime/series-gone.occ-2030-02-28']);
  expect(h.logs.filter((line) => line.event === 'agenda.housekeeping.pending')).toEqual([]);
});
