import { afterEach, beforeEach, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTempDir, deleteDir, ensureDir, fileExists, readTextFromPath, writeFile } from '#system/utils/FileIO.mjs';
import step from './2026-12-23-held-reads-closed.mjs';
import reconcileAgain from './2026-12-23-reconcile-lapsed-legacy-held-again.mjs';
import { housekeepingSteps } from './index.mjs';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { YamlOccurrenceRepository } from '../../yaml/YamlOccurrenceRepository.mjs';

const CONFIG = '# agenda settings\nenabled: true # on\nmaterializer: series\n';
let home;
let logs;
const root = () => path.join(home, 'agendas');
const read = (rel) => readTextFromPath(path.join(root(), rel));
const write = (rel, text) => { ensureDir(path.dirname(path.join(root(), rel))); writeFile(path.join(root(), rel), text); };

/** One pass of the two steps in order, as a deploy runs them; `wired: false` makes the reconcile fail. */
async function pass({ wired = true, steps = [reconcileAgain, step] } = {}) {
  const occurrences = wired ? new YamlOccurrenceRepository({ pathForHousehold: () => home }) : null;
  const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
  return (await new YamlAgendaHousekeeping({ pathForHousehold: () => home, steps, logger, occurrences }).runPending({ householdId: 'h' })).ran;
}

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-held-reads-'));
  ensureDir(root());
  logs = [];
});
afterEach(() => deleteDir(home));

it('after the reconcile once more, sets held_reads: closed, keeping every comment and key and archiving first; it then never runs again', async () => {
  write('config.yml', CONFIG);
  const ran = await pass();
  expect(ran.map((entry) => [entry.stepId, entry.outcome])).toEqual([[reconcileAgain.id, 'noop'], [step.id, 'done']]);
  expect(ran[1]).toMatchObject({ rewritten: ['config.yml'], archived: ['config.yml'] });
  expect(read('config.yml')).toBe(`${CONFIG}held_reads: closed\n`);
  expect(read(`_archive/${step.id}/config.yml`)).toBe(CONFIG);
  expect(await pass()).toEqual([]);
});

it('waits, pending, while the reconcile once more has not completed: a failed reconcile leaves held reads on legacy', async () => {
  write('config.yml', CONFIG);
  const failed = await pass({ wired: false });
  expect(failed.map((entry) => [entry.stepId, entry.outcome])).toEqual([[reconcileAgain.id, 'failed'], [step.id, 'pending']]);
  expect(read('config.yml')).toBe(CONFIG);
  expect(logs.some((line) => line.event === 'agenda.housekeeping.pending' && line.data.stepId === step.id && line.data.waitsFor === reconcileAgain.id)).toBe(true);
  // The next pass, with the reconcile succeeding, turns the flag on.
  const next = await pass();
  expect(next.map((entry) => [entry.stepId, entry.outcome])).toEqual([[reconcileAgain.id, 'noop'], [step.id, 'done']]);
  expect(read('config.yml')).toBe(`${CONFIG}held_reads: closed\n`);
});

it('a household with no agenda settings is left alone', async () => {
  const ran = await pass();
  expect(ran[1]).toMatchObject({ outcome: 'noop', rewritten: [] });
  expect(fileExists(path.join(root(), 'config.yml'))).toBe(false);
});

it('runs after the reconcile once more, which reuses the reconcile step', () => {
  const ids = housekeepingSteps.map((entry) => entry.id);
  expect(ids.indexOf('2026-12-23-reconcile-lapsed-legacy-held-again')).toBeGreaterThan(ids.indexOf('2026-12-21-reconcile-lapsed-legacy-held'));
  expect(ids.indexOf('2026-12-23-held-reads-closed')).toBeGreaterThan(ids.indexOf('2026-12-23-reconcile-lapsed-legacy-held-again'));
  expect(new Set(ids).size).toBe(ids.length);
});
