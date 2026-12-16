/**
 * The screen host's housekeeping runner: the only way the screen host changes a
 * live screen config. Owned by the screen host, not by any app that a screen opens.
 *
 * - A step may rewrite only `screens/<name>.yml` (top level of the household's
 *   `screens/` folder; nothing else is listed to it, nothing else is written).
 * - Before a file is rewritten it is archived to
 *   `screens/_housekeeping/<step-id>/<name>.yml` and the copy is checked byte for
 *   byte. An archive already there (a run that stopped after archiving) is kept
 *   when it equals the live file; otherwise the live file is archived beside it
 *   as `<name>.yml.1`, `.2`, … No archive is ever replaced.
 * - A finished step is recorded in `screens/_housekeeping/ledger.yml` and never
 *   runs again. A step re-run after a crash finds nothing left to do (steps are
 *   idempotent) and finishes.
 * - Every pass logs one line per step: `screens.housekeeping.step`.
 *
 * The folder is `_housekeeping/`, not a `.yml` beside the screens, so the
 * screens repository (which lists `screens/*.yml`) never sees it as a screen.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import {
  buildContainedPath, copyFileOnce, dirExists, fileExists, readDirectory, readTextFromPath, writeFileAtomic,
} from '#system/utils/FileIO.mjs';

const SCREENS = 'screens';
const FOLDER = '_housekeeping';
const LEDGER = 'ledger.yml';
const LEDGER_SCHEMA = 'screen-housekeeping/v1';
const SCREEN_FILE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\.yml$/;
const STEP_ID = /^\d{4}-\d\d-\d\d-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class FilesystemScreenHousekeeping {
  #screensDir;
  #steps;
  #clock;
  #logger;

  /** @param {{householdDir: string, steps: Array<{id: string, rewriteScreen: (text: string) => object}>, clock?: () => Date, logger?: object}} deps */
  constructor({ householdDir, steps, clock = () => new Date(), logger = console } = {}) {
    if (!householdDir) throw new Error('FilesystemScreenHousekeeping requires householdDir');
    for (const step of steps ?? []) {
      if (!STEP_ID.test(step?.id ?? '') || typeof step.rewriteScreen !== 'function') throw new Error(`Invalid screen housekeeping step: ${step?.id}`);
    }
    this.#screensDir = buildContainedPath(householdDir, SCREENS);
    this.#steps = steps ?? [];
    this.#clock = clock;
    this.#logger = logger;
  }

  #folder(...parts) {
    return path.join(this.#screensDir, FOLDER, ...parts);
  }

  #readLedger() {
    const file = this.#folder(LEDGER);
    if (!fileExists(file)) return { schema: LEDGER_SCHEMA, steps: {} };
    const ledger = yaml.load(readTextFromPath(file)) || {};
    if (ledger.schema !== LEDGER_SCHEMA) throw Object.assign(new Error('Unknown screen housekeeping ledger'), { code: 'ledger_schema' });
    return { schema: LEDGER_SCHEMA, steps: ledger.steps || {} };
  }

  #writeLedger(ledger) {
    writeFileAtomic(this.#folder(LEDGER), yaml.dump(ledger, { lineWidth: -1 }));
  }

  /** The screen config files a step may rewrite: `screens/<name>.yml`, sorted. */
  #screenFiles() {
    if (!dirExists(this.#screensDir)) return [];
    return readDirectory(this.#screensDir).filter((name) => SCREEN_FILE.test(name)).sort()
      .filter((name) => fileExists(path.join(this.#screensDir, name)));
  }

  /** Archive `name` for `stepId`, verified byte for byte; returns the archive's name. */
  #archive(stepId, name) {
    const live = path.join(this.#screensDir, name);
    const liveText = readTextFromPath(live);
    for (let n = 0; ; n += 1) {
      const archiveName = n === 0 ? name : `${name}.${n}`;
      const target = this.#folder(stepId, archiveName);
      if (fileExists(target)) {
        if (readTextFromPath(target) === liveText) return archiveName;
        continue;
      }
      copyFileOnce(live, target);
      if (readTextFromPath(target) !== liveText) {
        throw Object.assign(new Error(`Archive of ${name} does not match`), { code: 'archive_mismatch' });
      }
      return archiveName;
    }
  }

  async #runStep(step) {
    const rewritten = [];
    const refused = [];
    for (const name of this.#screenFiles()) {
      const file = path.join(this.#screensDir, name);
      const result = step.rewriteScreen(readTextFromPath(file));
      if (result?.refused) {
        refused.push({ file: name, reason: result.refused });
        continue;
      }
      if (result?.text == null) continue;
      const archive = this.#archive(step.id, name);
      writeFileAtomic(file, result.text, { preserveMode: true });
      rewritten.push({ file: name, archive, declared: result.declared ?? [] });
    }
    return { rewritten, refused };
  }

  /** Run every step not yet recorded. Never throws: a failed step is logged and retried next pass. */
  async runPending() {
    let ledger;
    try {
      ledger = this.#readLedger();
    } catch (error) {
      this.#logger.error?.('screens.housekeeping.ledger_unreadable', { code: error.code ?? null, message: error.message });
      return { ran: [] };
    }
    const ran = [];
    for (const step of this.#steps) {
      if (ledger.steps[step.id]) continue;
      try {
        const { rewritten, refused } = await this.#runStep(step);
        const outcome = refused.length ? 'refused' : rewritten.length ? 'done' : 'noop';
        this.#logger[refused.length ? 'warn' : 'info']?.('screens.housekeeping.step', {
          stepId: step.id, outcome, rewritten, refused,
        });
        ran.push({ id: step.id, outcome, rewritten, refused });
        // A refused file is left for the owner; the step is not recorded, so it is retried.
        if (refused.length) continue;
        ledger.steps[step.id] = { at: this.#clock().toISOString(), outcome, files: rewritten.map((entry) => entry.file) };
        this.#writeLedger(ledger);
      } catch (error) {
        this.#logger.error?.('screens.housekeeping.step', { stepId: step.id, outcome: 'failed', code: error.code ?? null, message: error.message });
        ran.push({ id: step.id, outcome: 'failed' });
      }
    }
    return { ran };
  }
}

export default FilesystemScreenHousekeeping;
