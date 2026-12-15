/** A temp household and a runner for one housekeeping step, for the step tests. */
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createTempDir, deleteDir, deleteFile, ensureDir, fileExists, dirExists, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';

export async function stepHarness(step, { facts } = {}) {
  const home = await createTempDir(path.join(tmpdir(), 'agenda-step-'));
  const root = path.join(home, 'agendas');
  ensureDir(root);
  const logger = { info() {}, warn() {}, error() {} };
  return {
    root,
    write(rel, text = 'x: 1\n') { ensureDir(path.dirname(path.join(root, rel))); writeFile(path.join(root, rel), text); },
    exists: (rel) => fileExists(path.join(root, rel)) || dirExists(path.join(root, rel)),
    read: (rel) => readTextFromPath(path.join(root, rel)),
    /** Runs the step on a fresh runner (no ledger skip), as a re-run after a crash would. */
    async run() {
      deleteFile(path.join(root, '_housekeeping.yml'));
      const { ran } = await new YamlAgendaHousekeeping({ pathForHousehold: () => home, steps: [step], logger, facts }).runPending({ householdId: 'h' });
      return ran[0];
    },
    cleanup() { deleteDir(home); },
  };
}
