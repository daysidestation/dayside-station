/**
 * The agenda's housekeeping runner (IAgendaHousekeeping): the only way live
 * agenda data is cleaned up. Every primitive a step gets is scoped to the
 * household's `agendas/` root and refuses a path that escapes it.
 *
 * - remove(rel) copies to `_archive/<step-id>/<rel>`, checks that the copy has
 *   the same files with the same sizes, and only then deletes. A mismatch
 *   deletes nothing, logs `agenda.housekeeping.archive_mismatch` and fails the
 *   step, which is retried on the next pass. An archive left by a run that
 *   crashed mid-delete is accepted when it still holds every remaining file.
 * - A completed step is recorded in `_housekeeping.yml` and never runs again;
 *   a step re-run after a crash finds less to do and finishes.
 * - Archives older than ARCHIVE_RETENTION_DAYS (dated by the step's record)
 *   are expired on each pass.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import {
  copyDirectoryOnce, copyFileOnce, deleteDir, deleteFileStrict, getStats, readDirectory,
  readTextFromPath, saveYamlToPathAtomic,
} from '#system/utils/FileIO.mjs';
import { ARCHIVE_RETENTION_DAYS } from '../../domain/agendaPolicy.mjs';

const LEDGER = '_housekeeping.yml';
const ARCHIVE = '_archive';
const LEDGER_SCHEMA = 'agenda-housekeeping/v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const STEP_ID = /^\d{4}-\d\d-\d\d-[a-z0-9]+(?:-[a-z0-9]+)*$/;

const failure = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** Entries of a directory, or [] when it does not exist. */
function entriesOf(dir) {
  try {
    return readDirectory(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

/** Every file under `target` (or `target` itself) as relative path -> size. */
function inventory(target) {
  const stats = getStats(target);
  if (!stats) return null;
  if (!stats.isDirectory()) return new Map([['', stats.size]]);
  const files = new Map();
  const walk = (dir, prefix) => {
    for (const entry of entriesOf(dir)) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else files.set(rel, getStats(full)?.size ?? -1);
    }
  };
  walk(target, '');
  return files;
}

/** Whether `copy` holds every file of `original` at the same size (it may hold more). */
function covers(copy, original) {
  if (!original || !copy) return false;
  for (const [rel, size] of original) {
    if (copy.get(rel) !== size) return false;
  }
  return true;
}

function sameInventory(a, b) {
  return Boolean(a && b && a.size === b.size && covers(b, a));
}

const totalBytes = (files) => [...files.values()].reduce((sum, size) => sum + Math.max(size, 0), 0);

export class YamlAgendaHousekeeping {
  /**
   * @param {object} deps
   * @param {(householdId: string) => string} deps.pathForHousehold
   * @param {Array<{id: string, describe: string, run: Function}>} deps.steps  ordered
   * @param {() => Date} [deps.clock]
   * @param {object} [deps.logger]
   * @param {{copyDirectory?: Function, copyFile?: Function}} [deps.io]  archive copies (tests inject faults)
   * @param {object} [deps.facts]  what this process knows that a step may need (`migrationSettledAtBoot`)
   */
  constructor({ pathForHousehold, steps, clock = () => new Date(), logger = console, io = {}, facts = {} }) {
    if (typeof pathForHousehold !== 'function' || !Array.isArray(steps)) {
      throw new Error('YamlAgendaHousekeeping requires pathForHousehold and steps');
    }
    const ids = new Set();
    for (const step of steps) {
      if (!STEP_ID.test(step?.id ?? '') || typeof step.run !== 'function' || ids.has(step.id)) {
        throw new Error(`Invalid housekeeping step: ${step?.id}`);
      }
      ids.add(step.id);
    }
    this.pathForHousehold = pathForHousehold;
    this.steps = steps;
    this.clock = clock;
    this.logger = logger;
    this.copyDirectory = io.copyDirectory ?? copyDirectoryOnce;
    this.copyFile = io.copyFile ?? copyFileOnce;
    this.facts = Object.freeze({ ...facts });
    this.running = null;
  }

  /** One pass at a time; a call while a pass runs shares it. */
  runPending({ householdId }) {
    if (!this.running) {
      this.running = this.pass({ householdId }).finally(() => { this.running = null; });
    }
    return this.running;
  }

  async pass({ householdId }) {
    const root = path.join(this.pathForHousehold(householdId), 'agendas');
    if (!getStats(root)?.isDirectory()) return { ran: [], expired: [] };
    const ledger = this.readLedger(root);
    const ran = [];
    for (const step of this.steps) {
      if (ledger.steps[step.id]) continue;
      const result = await this.runStep(root, step);
      ran.push(result);
      if (result.outcome !== 'failed') {
        ledger.steps[step.id] = {
          at: this.clock().toISOString(),
          outcome: result.outcome,
          counts: { archived: result.archived.length, deleted: result.deleted.length, rewritten: result.rewritten.length },
        };
        this.writeLedger(root, ledger);
      }
    }
    const expired = this.expireArchives(root, ledger);
    return { ran, expired };
  }

  readLedger(root) {
    let text;
    try {
      text = readTextFromPath(path.join(root, LEDGER));
    } catch (error) {
      if (error.code === 'ENOENT') return { schema: LEDGER_SCHEMA, steps: {}, expired: {} };
      throw error;
    }
    const doc = yaml.load(text);
    if (doc?.schema !== LEDGER_SCHEMA || !doc.steps || typeof doc.steps !== 'object') {
      throw failure('invalid_document', 'Invalid housekeeping ledger', { field: LEDGER });
    }
    return { expired: {}, ...doc };
  }

  writeLedger(root, ledger) {
    saveYamlToPathAtomic(path.join(root, LEDGER), ledger, { durable: true });
  }

  async runStep(root, step) {
    const result = { stepId: step.id, archived: [], deleted: [], rewritten: [] };
    const ctx = this.context(root, step.id, result);
    try {
      const outcome = (await step.run(ctx))?.outcome;
      const done = outcome === 'done' || result.deleted.length > 0 || result.rewritten.length > 0;
      result.outcome = done ? 'done' : 'noop';
      this.logger.info?.('agenda.housekeeping.step', {
        stepId: step.id, outcome: result.outcome,
        archived: result.archived.length, deleted: result.deleted.length, rewritten: result.rewritten.length,
      });
    } catch (error) {
      result.outcome = 'failed';
      result.code = error.code ?? null;
      this.logger.error?.('agenda.housekeeping.step_failed', { stepId: step.id, code: error.code ?? null, message: error.message, field: error.field });
    }
    return result;
  }

  /** The primitives a step may use, each scoped to `root`. */
  context(root, stepId, result) {
    const resolve = (rel) => {
      if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).some((part) => part === '..' || part === '')) {
        throw failure('path_refused', 'Housekeeping path escapes the agendas root', { field: 'path' });
      }
      const full = path.resolve(root, rel);
      const first = rel.split(/[\\/]/)[0];
      if (!full.startsWith(root + path.sep) || first === ARCHIVE || first === LEDGER) {
        throw failure('path_refused', 'Housekeeping path escapes the agendas root', { field: 'path' });
      }
      return full;
    };
    const log = (action, rel, bytes) => this.logger.info?.('agenda.housekeeping.step', { stepId, action, path: rel, bytes });

    const archive = (rel) => {
      const source = resolve(rel);
      const original = inventory(source);
      if (!original) return null;
      const destination = path.join(root, ARCHIVE, stepId, rel);
      // An archive already there was made, whole, by an earlier run of this step
      // (the copy is staged and renamed into place) that then crashed part-way
      // through the delete. It must still hold everything that remains; a fresh
      // copy must match the original exactly.
      const existed = Boolean(getStats(destination));
      if (!existed) {
        if (original.has('') && original.size === 1) this.copyFile(source, destination);
        else this.copyDirectory(source, destination);
      }
      const copy = inventory(destination);
      if (!(existed ? covers(copy, original) : sameInventory(original, copy))) {
        this.logger.error?.('agenda.housekeeping.archive_mismatch', { stepId, path: rel, files: original.size, copied: copy?.size ?? 0 });
        throw failure('archive_mismatch', 'Archive copy does not match the original', { field: rel });
      }
      const archivedTo = `${ARCHIVE}/${stepId}/${rel}`;
      result.archived.push(rel);
      log('archive', rel, totalBytes(original));
      return { archivedTo, bytes: totalBytes(original), files: original.size };
    };

    return {
      stepId,
      log: this.logger,
      exists: (rel) => Boolean(getStats(resolve(rel))),
      /** Entries directly under `rel`: [{name, directory}]; [] when it does not exist. */
      list: (rel) => entriesOf(resolve(rel)).map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
      /** A YAML file, strictly: a malformed file throws, a missing one is null. */
      readYaml: (rel) => {
        let text;
        try {
          text = readTextFromPath(resolve(rel));
        } catch (error) {
          if (error.code === 'ENOENT') return null;
          throw error;
        }
        try {
          return yaml.load(text);
        } catch {
          throw failure('invalid_document', 'Malformed YAML', { field: rel });
        }
      },
      readJson: (rel) => {
        let text;
        try {
          text = readTextFromPath(resolve(rel));
        } catch (error) {
          if (error.code === 'ENOENT') return null;
          throw error;
        }
        try {
          return JSON.parse(text);
        } catch {
          throw failure('invalid_document', 'Malformed JSON', { field: rel });
        }
      },
      facts: this.facts,
      archive,
      /** Archive, verify, then delete `rel`. Null when it is already gone. */
      remove: (rel) => {
        const full = resolve(rel);
        const archived = archive(rel);
        if (!archived) return null;
        if (getStats(full)?.isDirectory()) {
          deleteDir(full);
          if (getStats(full)) throw failure('delete_failed', 'Could not delete', { field: rel });
        } else {
          deleteFileStrict(full, { durable: true });
        }
        result.deleted.push(rel);
        log('delete', rel, archived.bytes);
        return archived;
      },
      /**
       * Rewrite a YAML file with `fn(document)`: strict read, original archived
       * first, atomic save. Null (nothing written) when `fn` changes nothing.
       */
      rewriteYaml: (rel, fn) => {
        const full = resolve(rel);
        const text = readTextFromPath(full);
        let document;
        try {
          document = yaml.load(text);
        } catch {
          throw failure('invalid_document', 'Malformed YAML', { field: rel });
        }
        const next = fn(structuredClone(document));
        if (JSON.stringify(next) === JSON.stringify(document)) return null;
        archive(rel);
        saveYamlToPathAtomic(full, next, { durable: true });
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
      },
    };
  }

  /** Delete `_archive/<step-id>/` folders whose step completed more than the retention ago. */
  expireArchives(root, ledger) {
    const expired = [];
    const now = this.clock().getTime();
    for (const entry of entriesOf(path.join(root, ARCHIVE))) {
      if (!entry.isDirectory()) continue;
      const at = Date.parse(ledger.steps[entry.name]?.at ?? '');
      // An archive no completed step dates is kept: never expire what cannot be dated.
      if (!Number.isFinite(at) || now - at <= ARCHIVE_RETENTION_DAYS * DAY_MS) continue;
      const full = path.join(root, ARCHIVE, entry.name);
      deleteDir(full);
      if (getStats(full)) {
        this.logger.error?.('agenda.housekeeping.step_failed', { stepId: entry.name, code: 'delete_failed', message: 'Could not expire archive' });
        continue;
      }
      expired.push(entry.name);
      ledger.expired[entry.name] = new Date(now).toISOString();
      this.logger.info?.('agenda.housekeeping.step', { stepId: entry.name, action: 'expire', path: `${ARCHIVE}/${entry.name}` });
    }
    if (expired.length) this.writeLedger(root, ledger);
    return expired;
  }
}
