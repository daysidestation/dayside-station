/**
 * Test rig for one housekeeping step: a temp household and a runner for that
 * step alone, re-run from a fresh ledger each time, as a run after a crash would.
 */
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createTempDir, deleteDir, deleteFile, ensureDir, fileExists, dirExists, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { YamlAgendaHousekeeping } from './YamlAgendaHousekeeping.mjs';

export const RIG_HOUSEHOLD = 'household-a';

/** An item type's file layout (IItemTypeFiles), with invented folders, as an owner would hand it in. */
export const RIG_ITEM_TYPE_FILES = Object.freeze({
  definitions: Object.freeze({ folder: 'item-type-a/definitions', file: 'rules.yml', segment: /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/ }),
  manifests: Object.freeze({ folder: 'item-type-a/manifests', file: /\.ya?ml$/i }),
});

export async function stepRig(step, { itemTypes = null, itemTypeFiles = RIG_ITEM_TYPE_FILES } = {}) {
  const home = await createTempDir(path.join(tmpdir(), 'agenda-step-'));
  const root = path.join(home, 'agendas');
  ensureDir(root);
  const logs = [];
  const logger = {
    info: (event, data) => logs.push({ level: 'info', event, data }),
    warn: (event, data) => logs.push({ level: 'warn', event, data }),
    error: (event, data) => logs.push({ level: 'error', event, data }),
  };
  return {
    home,
    root,
    logs,
    /** A file relative to the household folder. */
    write(rel, text) { ensureDir(path.dirname(path.join(home, rel))); writeFile(path.join(home, rel), text); },
    read: (rel) => readTextFromPath(path.join(home, rel)),
    exists: (rel) => fileExists(path.join(home, rel)) || dirExists(path.join(home, rel)),
    /**
     * Runs the step on a fresh runner (no ledger skip), as a re-run after a crash would.
     * `completed` lists steps the ledger records done first, for a step that waits on one.
     */
    async run({ completed = [] } = {}) {
      deleteFile(path.join(root, '_housekeeping.yml'));
      if (completed.length) {
        writeFile(path.join(root, '_housekeeping.yml'), `schema: agenda-housekeeping/v1\nsteps:\n${completed.map((id) => `  ${id}:\n    outcome: done\n`).join('')}`);
      }
      const runner = new YamlAgendaHousekeeping({ agendasDir: () => path.join(home, 'agendas'), householdDir: () => home, steps: [step], logger, itemTypes, itemTypeFiles });
      const { ran } = await runner.runPending({ householdId: RIG_HOUSEHOLD });
      return ran[0];
    },
    cleanup() { deleteDir(home); },
  };
}
