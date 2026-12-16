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
 * - A rewrite archives the file first too. An archive already there (a run that
 *   stopped after archiving, before or during the rewrite) is accepted when the
 *   newest one is byte-identical to the live file; otherwise the live file, which
 *   the step would still change, is archived BESIDE it as `<name>.1`, `.2`, …
 *   (verified byte for byte), and only then rewritten. No archive is ever
 *   replaced, so the true original survives, and nothing is written over a live
 *   file without a verified archive.
 * - A completed step is recorded in `_housekeeping.yml` and never runs again;
 *   a step re-run after a crash finds less to do and finishes.
 * - Archives older than ARCHIVE_RETENTION_DAYS (dated by the step's record)
 *   are expired on each pass, except a step's that declares `retain: 'forever'`
 *   (recorded in its ledger entry, so it holds after its code is gone).
 * - Steps that change what the planner owns go through the program store's
 *   own writes (`ctx.programs`), so its digest and revisions stay its own; a
 *   step outside `agendas/` may touch only DEFINITION_FILE files and the
 *   experience manifests in MANIFEST_FOLDER (`ctx.householdFiles`), archived
 *   under `_archive/<step-id>/` as well.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import YAML from 'yaml';
import {
  copyDirectoryOnce, copyFileOnce, deleteDir, deleteFile, deleteFileStrict, getStats, readBinaryFromPath,
  readDirectory, readTextFromPath, renameFile, saveYamlToPathAtomic, writeFileAtomic,
} from '#system/utils/FileIO.mjs';
import { ARCHIVE_RETENTION_DAYS } from '../../domain/agendaPolicy.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';

const LEDGER = '_housekeeping.yml';
// A step pending this long is warned of once.
const PENDING_WARN_MS = 60 * 60 * 1000;
const ARCHIVE = '_archive';
const LEDGER_SCHEMA = 'agenda-housekeeping/v1';
// A step's `retain`: its archive is never expired.
const RETAIN_FOREVER = 'forever';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A pending answer's `remind`: warned of at once, then once a day. */
const REMIND_DAILY = 'daily';
const STEP_ID = /^\d{4}-\d\d-\d\d-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// The only household files outside `agendas/` a step may read or rewrite: an
// item type's definition document that once named people.
const DEFINITION_FOLDER = 'gaming/games';
const DEFINITION_FILE = 'rules.yml';
const DEFINITION_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/;
// And an item type's experience manifests, which gain what they declare: exactly the
// files the gaming manifest store loads (any name ending `.yml`/`.yaml`, either case;
// mirrored, as the agenda may not import the store). The path stays one segment of
// that folder: `resolve` splits on `/`, and a NUL or `..` is refused.
const MANIFEST_FOLDER = 'gaming/manifests';
const MANIFEST_FILE = /\.ya?ml$/i;
const manifestName = (name) => typeof name === 'string' && MANIFEST_FILE.test(name) && !name.includes('\0') && !name.includes('\\') && name !== '..';

/**
 * `text` with `key: value` appended as the last top-level pair, so every existing
 * byte (comments, anchors, indentation) is kept; or null when the appended text
 * does not parse to exactly `edited`, in which case the caller writes the edited
 * document.
 */
function appended(text, key, value, edited) {
  const original = YAML.parseDocument(text, { uniqueKeys: true });
  if (!YAML.isMap(original.contents) || original.contents.flow) return null;
  const out = `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${YAML.stringify({ [key]: value })}`;
  try {
    return JSON.stringify(YAML.parse(out, { uniqueKeys: true })) === JSON.stringify(edited.toJS()) ? out : null;
  } catch {
    return null;
  }
}

/**
 * `text` with the whole lines of each removed block-map pair cut out, so every
 * other byte (indentation, aligned comments) is kept; or null when that cannot be
 * done safely (a flow map, a pair sharing a line), in which case the caller writes
 * the edited document. The cut text must parse to exactly the edited document.
 */
function spliced(text, removedPaths, edited) {
  const original = YAML.parseDocument(text, { uniqueKeys: true });
  const cuts = [];
  for (const keys of removedPaths) {
    const parent = keys.length > 1 ? original.getIn(keys.slice(0, -1), true) : original.contents;
    if (!YAML.isMap(parent) || parent.flow) return null;
    const pair = parent.items.find((item) => YAML.isScalar(item.key) && item.key.value === keys.at(-1));
    const start = pair?.key?.range?.[0];
    const end = (pair?.value ?? pair?.key)?.range?.[2];
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    if (text.slice(lineStart, start).trim()) return null;
    const newline = text.indexOf('\n', Math.max(end - 1, start));
    cuts.push([lineStart, newline < 0 ? text.length : newline + 1]);
  }
  // A map emptied by its removals is cut whole, and its keys' own cuts sit inside
  // that range: merge overlapping ranges so no byte is cut twice.
  cuts.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of cuts) {
    const last = merged.at(-1);
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  let out = text;
  for (const [from, to] of merged.reverse()) out = out.slice(0, from) + out.slice(to);
  try {
    return JSON.stringify(YAML.parse(out)) === JSON.stringify(edited.toJS()) ? out : null;
  } catch {
    return null;
  }
}
const LIST_FILE = '.yml';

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

/** Whether two files hold the same bytes. */
function sameBytes(a, b) {
  try {
    return readBinaryFromPath(a).equals(readBinaryFromPath(b));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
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
   * @param {object} [deps.programStore]  the program store (YamlProgramStore): `ctx.programs` writes through it
   * @param {object} [deps.itemTypes]  item-type port for legacy parameters (`ctx.itemTypes`)
   * @param {{createGuest: Function}} [deps.people]  the people directory's guest creation (`ctx.people`)
   * @param {(list: object) => string} [deps.listDigest]  a written list's content digest, as the list writer computes it
   * @param {object} [deps.occurrences]  the occurrence repository (YamlOccurrenceRepository): `ctx.occurrences` creates date files through it
   * @param {object} [deps.seriesModel]  the series repository (YamlSeriesRepository): `ctx.seriesModel` creates and updates series files through it
   * @param {object} [deps.serialization]  the per-series lock the planner's saves take (SeriesSerialization): `ctx.seriesModel.update` holds it
   */
  constructor({
    pathForHousehold, steps, clock = () => new Date(), logger = console, io = {}, facts = {},
    programStore = null, itemTypes = null, people = null, listDigest = null, occurrences = null, seriesModel = null,
    serialization = null,
  }) {
    if (typeof pathForHousehold !== 'function' || !Array.isArray(steps)) {
      throw new Error('YamlAgendaHousekeeping requires pathForHousehold and steps');
    }
    const ids = new Set();
    for (const step of steps) {
      if (!STEP_ID.test(step?.id ?? '') || typeof step.run !== 'function' || ids.has(step.id)
        || (step.retain !== undefined && step.retain !== RETAIN_FOREVER)) {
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
    this.programStore = programStore;
    this.itemTypes = itemTypes;
    this.people = people;
    this.listDigest = listDigest;
    this.occurrences = occurrences;
    this.seriesModel = seriesModel;
    this.serialization = serialization;
    this.running = null;
  }

  /**
   * Set one agenda setting (`agendas/config.yml`) by hand — the materializer
   * switch (Phase 8 rollback) — through the steps' own `setYamlKey`: comments
   * kept, the old file archived under `_archive/settings-<stamp>/`, logged as
   * `agenda.settings.set`. `{changed, archivedTo}`.
   */
  async setSetting({ householdId, key, value, actor = null }) {
    const root = path.join(this.pathForHousehold(householdId), 'agendas');
    const stamp = this.clock().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const stepId = `settings-${stamp}`;
    const result = { stepId, archived: [], deleted: [], rewritten: [], written: [] };
    const ctx = this.context(root, stepId, result, householdId);
    const done = ctx.setYamlKey('config.yml', key, value);
    if (!done) return { changed: false, archivedTo: null };
    this.logger.info?.('agenda.settings.set', { key, value, actor });
    return { changed: true, archivedTo: `_archive/${stepId}/config.yml` };
  }

  /**
   * Archive a series' own files before a switch changes who writes them (the
   * planner switch, both ways): the series file `<series>.yml` and its date
   * folder `<series>/`, copied and verified under `_archive/<reason>-<stamp>/`.
   * Deletes nothing. `{archivedTo, archived}`.
   */
  async archiveSeriesFiles({ householdId, seriesId, reason = 'planner' }) {
    const root = path.join(this.pathForHousehold(householdId), 'agendas');
    const stamp = this.clock().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    // A second switch within the same second archives beside the first, never over it.
    let stepId = `${reason}-${stamp}`;
    for (let n = 1; getStats(path.join(root, ARCHIVE, stepId)); n += 1) stepId = `${reason}-${stamp}.${n}`;
    const result = { stepId, archived: [], deleted: [], rewritten: [], written: [] };
    const ctx = this.context(root, stepId, result, householdId);
    ctx.archive(`${seriesId}.yml`);
    ctx.archive(seriesId);
    return { archivedTo: `_archive/${stepId}`, archived: result.archived };
  }

  /** One pass at a time; a call while a pass runs shares it. */
  runPending({ householdId }) {
    if (!this.running) {
      this.running = this.pass({ householdId }).finally(() => { this.running = null; });
    }
    return this.running;
  }

  /** Whether `stepId` is recorded as completed (done or noop) in the household's ledger. */
  async completed({ householdId, stepId }) {
    const root = path.join(this.pathForHousehold(householdId), 'agendas');
    if (!getStats(root)?.isDirectory()) return false;
    return Boolean(this.readLedger(root).steps[stepId]);
  }

  async pass({ householdId }) {
    const root = path.join(this.pathForHousehold(householdId), 'agendas');
    if (!getStats(root)?.isDirectory()) return { ran: [], expired: [] };
    const ledger = this.readLedger(root);
    const ran = [];
    // What the steps of one pass share (a warning said once per pass).
    const passMemo = new Map();
    for (const step of this.steps) {
      if (ledger.steps[step.id]) continue;
      const result = await this.runStep(root, step, householdId, passMemo);
      ran.push(result);
      const acted = result.deleted.length > 0 || result.rewritten.length > 0 || result.written.length > 0;
      // A step that changed files in an earlier pending pass is done when it completes, even if this pass found nothing left.
      const actedBefore = ledger.pending?.[step.id]?.acted === true;
      // A `pending` step did what it could and runs again next pass (it waits on live data, such as an open date).
      if (result.outcome === 'pending') {
        this.notePending(root, ledger, step.id, result.reason ?? null, {
          expected: result.expected === true, remind: result.remind ?? null, details: result.details ?? null, acted,
        });
      } else if (result.outcome === 'failed') {
        // A failed pass keeps the wait, and what the step did before it: it is still recorded done later.
        if (acted && ledger.pending?.[step.id] && !ledger.pending[step.id].acted) {
          ledger.pending[step.id].acted = true;
          this.writeLedger(root, ledger);
        } else if (acted && !ledger.pending?.[step.id]) {
          ledger.pending = { ...(ledger.pending ?? {}), [step.id]: { since: this.clock().toISOString(), acted: true } };
          this.writeLedger(root, ledger);
        }
      } else if (ledger.pending?.[step.id]) delete ledger.pending[step.id];
      if (result.outcome !== 'failed' && result.outcome !== 'pending') {
        ledger.steps[step.id] = {
          at: this.clock().toISOString(),
          outcome: result.outcome === 'noop' && actedBefore ? 'done' : result.outcome,
          counts: {
            archived: result.archived.length, deleted: result.deleted.length, rewritten: result.rewritten.length,
            ...(result.written.length ? { written: result.written.length } : {}),
          },
          ...(step.retain === RETAIN_FOREVER ? { retain: RETAIN_FOREVER } : {}),
          ...(result.noted ? { noted: result.noted } : {}),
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

  /**
   * A step still pending an hour after it first was is warned of once
   * (`agenda.housekeeping.still_pending`, with the reason it gave): a wait that
   * never ends would otherwise show only as info lines every pass. A wait the
   * step expects to last days (`expected: true`, such as a delete that waits
   * for a meeting to close first) is recorded and never warned of. A wait only
   * someone can end (`remind: 'daily'`, such as a legacy series with no series
   * file) is warned of at once and then once a day, with the step's `details`.
   * A pending pass that changed files is noted (`acted`), so the step is
   * recorded `done` when it completes.
   */
  notePending(root, ledger, stepId, reason, { expected = false, remind = null, details = null, acted = false } = {}) {
    const now = this.clock();
    ledger.pending ??= {};
    const waiting = ledger.pending[stepId];
    if (remind === REMIND_DAILY) {
      // Written only when something changed: the first wait, a warning, or the step's first change.
      let changed = !waiting;
      const entry = waiting ?? (ledger.pending[stepId] = { since: now.toISOString() });
      if (acted && !entry.acted) {
        entry.acted = true;
        changed = true;
      }
      const last = Date.parse(entry.warned ?? '');
      if (!Number.isFinite(last) || now.getTime() - last >= DAY_MS) {
        this.logger.warn?.('agenda.housekeeping.still_pending', { stepId, since: entry.since, reason, ...(details ?? {}) });
        entry.warned = now.toISOString();
        changed = true;
      }
      if (changed) this.writeLedger(root, ledger);
      return;
    }
    if (!waiting) {
      ledger.pending[stepId] = { since: now.toISOString(), ...(acted ? { acted: true } : {}) };
      this.writeLedger(root, ledger);
      return;
    }
    if (acted && !waiting.acted) {
      waiting.acted = true;
      this.writeLedger(root, ledger);
    }
    if (expected || waiting.warned || now.getTime() - Date.parse(waiting.since) < PENDING_WARN_MS) return;
    this.logger.warn?.('agenda.housekeeping.still_pending', { stepId, since: waiting.since, reason });
    waiting.warned = now.toISOString();
    this.writeLedger(root, ledger);
  }

  writeLedger(root, ledger) {
    saveYamlToPathAtomic(path.join(root, LEDGER), ledger, { durable: true });
  }

  async runStep(root, step, householdId, passMemo = new Map()) {
    const result = { stepId: step.id, archived: [], deleted: [], rewritten: [], written: [] };
    const ctx = this.context(root, step.id, result, householdId, passMemo);
    try {
      const answer = await step.run(ctx);
      const outcome = answer?.outcome;
      if (outcome === 'pending' && typeof answer.reason === 'string') result.reason = answer.reason;
      if (outcome === 'pending' && answer.expected === true) result.expected = true;
      // A wait that needs someone (`remind: 'daily'`) is warned of at once and then once a day, with its `details`.
      // A completed step may note a small fact a later step reads (`ctx.noteOf(id)`): kept in its ledger entry.
      if (outcome !== 'pending' && answer?.noted && typeof answer.noted === 'object' && !Array.isArray(answer.noted)) {
        result.noted = structuredClone(answer.noted);
      }
      if (outcome === 'pending' && answer.remind === REMIND_DAILY) {
        result.remind = REMIND_DAILY;
        if (answer.details && typeof answer.details === 'object') result.details = answer.details;
      }
      const done = outcome === 'done' || result.deleted.length > 0 || result.rewritten.length > 0 || result.written.length > 0;
      result.outcome = outcome === 'pending' ? 'pending' : done ? 'done' : 'noop';
      this.logger.info?.('agenda.housekeeping.step', {
        stepId: step.id, outcome: result.outcome,
        archived: result.archived.length, deleted: result.deleted.length, rewritten: result.rewritten.length,
        ...(result.written.length ? { written: result.written.length } : {}),
      });
    } catch (error) {
      result.outcome = 'failed';
      result.code = error.code ?? null;
      this.logger.error?.('agenda.housekeeping.step_failed', { stepId: step.id, code: error.code ?? null, message: error.message, field: error.field });
    }
    return result;
  }

  /** The primitives a step may use, each scoped to `root`. */
  context(root, stepId, result, householdId, passMemo = new Map()) {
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

    const mismatch = (rel, files, copied) => {
      this.logger.error?.('agenda.housekeeping.archive_mismatch', { stepId, path: rel, files, copied });
      return failure('archive_mismatch', 'Archive copy does not match the original', { field: rel });
    };
    /** The archives of one file, oldest first: `<name>`, then `<name>.1`, `<name>.2`, … */
    const archivesOf = (destination) => {
      const found = [];
      for (let n = 0; getStats(n ? `${destination}.${n}` : destination); n += 1) found.push(n ? `${destination}.${n}` : destination);
      return found;
    };
    /**
     * Archive the live file beside the archives a run that stopped before its
     * rewrite left: staged, verified byte for byte, then renamed to the next free
     * number. An earlier archive is never replaced.
     */
    const rearchive = (source, destination, rel, bytes) => {
      const next = `${destination}.${archivesOf(destination).length}`;
      const staged = `${destination}.rearchive-${process.pid}-${Date.now()}`;
      try {
        this.copyFile(source, staged);
        if (!sameBytes(source, staged)) throw mismatch(rel, 1, getStats(staged) ? 1 : 0);
        if (getStats(next)) throw mismatch(rel, 1, 0);
        renameFile(staged, next, { durable: true });
      } finally {
        if (getStats(staged)) deleteFile(staged);
      }
      log('rearchive', rel, bytes);
    };

    /**
     * Copy `source` to `_archive/<step-id>/<archiveRel>` and verify the copy; `rel` is what the step names.
     * `rewrite`: the caller is about to rewrite this file (so it still has its pre-step shape).
     */
    const archiveAt = (source, archiveRel, rel, { rewrite = false } = {}) => {
      const original = inventory(source);
      if (!original) return null;
      const destination = path.join(root, ARCHIVE, stepId, archiveRel);
      const archivedTo = `${ARCHIVE}/${stepId}/${archiveRel}`;
      if (rewrite && original.has('') && original.size === 1 && getStats(destination)) {
        // An earlier run archived this file and stopped before (or during) its
        // rewrite. Accept the newest archive when it is the same bytes as the live
        // file, else archive the live file beside the earlier ones.
        if (!sameBytes(source, archivesOf(destination).at(-1))) rearchive(source, destination, rel, totalBytes(original));
        result.archived.push(rel);
        log('archive', rel, totalBytes(original));
        return { archivedTo, bytes: totalBytes(original), files: 1 };
      }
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
        throw mismatch(rel, original.size, copy?.size ?? 0);
      }
      result.archived.push(rel);
      log('archive', rel, totalBytes(original));
      return { archivedTo, bytes: totalBytes(original), files: original.size };
    };
    const archive = (rel) => archiveAt(resolve(rel), rel, rel);
    const archiveForRewrite = (rel) => archiveAt(resolve(rel), rel, rel, { rewrite: true });

    return {
      stepId,
      householdId,
      /** The runner's clock, for steps that judge data by its age. */
      now: () => this.clock(),
      log: this.logger,
      /** One line for something a step leaves as it is on purpose: `agenda.housekeeping.skip`. */
      skip: (rel, reason, fields = {}) => this.logger.warn?.('agenda.housekeeping.skip', { stepId, path: rel, reason, ...fields }),
      itemTypes: this.itemTypes,
      people: this.people,
      programs: this.programStore ? this.programContext({ householdId, stepId, result, archive: archiveForRewrite, log }) : null,
      occurrences: this.occurrences ? this.occurrenceContext({ householdId, result, log, archive: archiveForRewrite }) : null,
      seriesModel: this.seriesModel ? this.seriesContext({ householdId, result, log, archive: archiveForRewrite }) : null,
      /** Shared by the steps of one pass. */
      passMemo,
      householdFiles: this.householdFiles({ householdId, stepId, result, archiveAt, log }),
      exists: (rel) => Boolean(getStats(resolve(rel))),
      /** Whether another step is recorded completed (done or noop) in the ledger, for a step that must follow it. */
      completed: (id) => Boolean(this.readLedger(root).steps[id]),
      /** When another step was recorded completed (an ISO instant), or null. */
      completedAt: (id) => this.readLedger(root).steps[id]?.at ?? null,
      /** What another completed step noted in its ledger entry (`noted`), or null. */
      noteOf: (id) => this.readLedger(root).steps[id]?.noted ?? null,
      /** Entries directly under `rel`: [{name, directory}]; [] when it does not exist. */
      list: (rel) => entriesOf(resolve(rel)).map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
      /** Entries directly under the agendas root, without the archive and the ledger. */
      listRoot: () => entriesOf(root).filter((entry) => entry.name !== ARCHIVE && entry.name !== LEDGER)
        .map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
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
       * Set one top-level key of a YAML map file, keeping every comment and the
       * rest of the text (YAML.parseDocument): strict read, original archived
       * first, atomic save. Null (nothing written) when it already holds `value`.
       */
      setYamlKey: (rel, key, value) => {
        const full = resolve(rel);
        const text = readTextFromPath(full);
        const doc = YAML.parseDocument(text, { uniqueKeys: true });
        if (doc.errors.length || !YAML.isMap(doc.contents)) throw failure('invalid_document', 'Malformed YAML', { field: rel });
        if (JSON.stringify(doc.get(key)) === JSON.stringify(value)) return null;
        doc.set(key, value);
        archiveForRewrite(rel);
        writeFileAtomic(full, doc.toString());
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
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
        archiveForRewrite(rel);
        saveYamlToPathAtomic(full, next, { durable: true });
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
      },
    };
  }

  /**
   * The occurrence repository, for one household, for steps that only add date
   * files: `get(occurrenceId)`, and `create(occurrence)`, which writes a date
   * that has no file yet (a file already there refuses it as stale, so nothing
   * is ever overwritten) and records it as written.
   */
  occurrenceContext({ householdId, result, log, archive }) {
    const repository = this.occurrences;
    return {
      get: (occurrenceId) => repository.get({ householdId, occurrenceId }),
      /** Rewrite a date that has a file, at the version it was read at: archived first. */
      update: async (occurrence) => {
        const rel = `${occurrence.id.seriesId}/${occurrence.id.fileStem()}${LIST_FILE}`;
        archive(rel);
        await repository.save({ householdId, occurrence, expectedVersion: occurrence.version });
        result.rewritten.push(rel);
        log('rewrite', rel, null);
        return rel;
      },
      create: async (occurrence) => {
        await repository.save({ householdId, occurrence, expectedVersion: 0 });
        const rel = `${occurrence.id.seriesId}/${occurrence.id.fileStem()}${LIST_FILE}`;
        result.written.push(rel);
        log('write', rel, null);
        return rel;
      },
    };
  }

  /**
   * The series repository, for one household: `exists(seriesId)`, `get(seriesId)` (a strict read),
   * `create(series)`, which writes a series that has no file yet (a file already there refuses it as
   * stale, so nothing is ever overwritten) and records it as written, and `update(seriesId, change)`:
   * under the series lock the planner's saves take, `change(series)` answers the next Series (or null
   * for no change), the file is archived, and the repository saves it at the read version (a version
   * bump; a save in between refuses it as stale).
   */
  seriesContext({ householdId, result, log, archive }) {
    const repository = this.seriesModel;
    const locked = (seriesId, work) => (this.serialization ? this.serialization.run({ householdId, seriesId }, work) : work());
    return {
      update: (seriesId, change) => locked(seriesId, async () => {
        const current = await repository.get({ householdId, seriesId });
        const next = change(current);
        if (!next) return null;
        const rel = `${seriesId}${LIST_FILE}`;
        archive(rel);
        await repository.save({ householdId, series: next, expectedVersion: current.version });
        result.rewritten.push(rel);
        log('rewrite', rel, null);
        return rel;
      }),
      exists: (seriesId) => repository.exists({ householdId, seriesId }),
      get: (seriesId) => repository.get({ householdId, seriesId }),
      create: async (series) => {
        await repository.save({ householdId, series, expectedVersion: 0 });
        const rel = `${series.id}${LIST_FILE}`;
        result.written.push(rel);
        log('write', rel, null);
        return rel;
      },
    };
  }

  /**
   * The program store, for one household: strict reads, and rewrites that
   * archive the file first and then go through the store's own write, which
   * records program.digest (so the planner sees no hand edit) and bumps the
   * revision. A caller holds the series lane (`inLane`) across its read and write.
   */
  programContext({ householdId, stepId, result, archive, log }) {
    const store = this.programStore;
    const ids = (seriesId) => ({ householdId, seriesId });
    const seriesRel = (seriesId, ...parts) => ['series', seriesId, ...parts].join('/');
    const listRel = (seriesId, date) => seriesRel(seriesId, 'plans', `${OccurrenceId.of(seriesId, date).legacyPlanId()}${LIST_FILE}`);
    const located = (rel) => (error) => {
      if (error.code === 'invalid_document' && !error.field) error.field = rel;
      throw error;
    };
    const readStrict = (rel) => {
      let text;
      try {
        text = readTextFromPath(path.join(this.pathForHousehold(householdId), 'agendas', rel));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      try {
        return yaml.load(text);
      } catch {
        throw failure('invalid_document', 'Malformed YAML', { field: rel });
      }
    };
    const bytesOf = (rel) => getStats(path.join(this.pathForHousehold(householdId), 'agendas', rel))?.size ?? 0;
    return {
      seriesIds: () => store.listSeriesIds({ householdId }),
      inLane: (seriesId, fn) => store.withSeriesLane(ids(seriesId), fn),
      programPath: (seriesId) => seriesRel(seriesId, 'program.yml'),
      listPath: (seriesId, date) => listRel(seriesId, date),
      /** The program, validated; null when the series has none. A malformed one throws. */
      read: async (seriesId) => (await store.readProgram(ids(seriesId)).catch(located(seriesRel(seriesId, 'program.yml'))))?.document ?? null,
      /**
       * Every open written list of the series: [{date, path, document}]. Held
       * lists are history and are not returned. A list file that is not YAML, or
       * an open one that is not a valid list, throws.
       */
      openLists: async (seriesId) => {
        const open = [];
        for (const entry of await store.listOccurrences(ids(seriesId))) {
          const rel = listRel(seriesId, entry.date);
          if (entry.broken) {
            const raw = readStrict(rel);
            if (raw?.status === 'open') throw failure('invalid_document', 'Invalid open list', { field: rel });
            continue;
          }
          if (entry.document.status === 'open') open.push({ date: entry.date, path: rel, document: entry.document });
        }
        return open;
      },
      /** Archive program.yml (and its digest), then write `document` at the next revision. */
      writeProgram: async (seriesId, document) => {
        const rel = seriesRel(seriesId, 'program.yml');
        const current = await store.readProgram(ids(seriesId)).catch(located(rel));
        if (!current) throw failure('not_found', 'Program not found', { field: rel });
        const next = { ...document, revision: current.document.revision + 1 };
        archive(rel);
        archive(seriesRel(seriesId, 'program.digest'));
        const bytes = bytesOf(rel);
        await store.writeProgram({ ...ids(seriesId), document: next });
        result.rewritten.push(rel);
        log('rewrite', rel, bytes);
        return next;
      },
      /**
       * Archive an open list, then write `document` at the next revision, with
       * its content digest recomputed so the writer does not read it as a hand edit.
       */
      writeList: async (seriesId, document, { programRevision } = {}) => {
        const rel = listRel(seriesId, document.meeting_on);
        if (typeof this.listDigest !== 'function') throw failure('port_unavailable', 'List digest unavailable', { field: 'listDigest' });
        const current = await store.readOccurrence({ ...ids(seriesId), date: document.meeting_on }).catch(located(rel));
        if (current?.document.status !== 'open') throw failure('invalid_document', 'Only an open list is rewritten', { field: rel });
        const next = {
          ...document,
          revision: current.document.revision + 1,
          written_from: {
            program_revision: programRevision ?? current.document.written_from.program_revision,
            digest: '',
          },
        };
        next.written_from.digest = this.listDigest(next);
        archive(rel);
        const bytes = bytesOf(rel);
        await store.writeOccurrence({ ...ids(seriesId), plan: next });
        result.rewritten.push(rel);
        log('rewrite', rel, bytes);
        return next;
      },
      stepId,
    };
  }

  /**
   * Household files outside `agendas/`, for exactly `gaming/games/<id>/DEFINITION_FILE`
   * and `MANIFEST_FOLDER/<id>.yml`: list them, read strictly, rewrite atomically
   * after archiving to `_archive/<step-id>/<the same path>`. Any other path is refused.
   */
  householdFiles({ householdId, stepId, result, archiveAt, log }) {
    const home = () => this.pathForHousehold(householdId);
    const resolve = (rel) => {
      const parts = typeof rel === 'string' ? rel.split('/') : [];
      const folder = DEFINITION_FOLDER.split('/');
      const manifests = MANIFEST_FOLDER.split('/');
      const definition = parts.length === folder.length + 2
        && folder.every((part, index) => parts[index] === part)
        && DEFINITION_SEGMENT.test(parts[folder.length])
        && parts[folder.length + 1] === DEFINITION_FILE;
      const manifest = parts.length === manifests.length + 1
        && manifests.every((part, index) => parts[index] === part)
        && manifestName(parts[manifests.length]);
      if (!definition && !manifest) throw failure('path_refused', 'Housekeeping may not touch this household file', { field: 'path' });
      return path.join(home(), ...parts);
    };
    const parse = (rel, text) => {
      try {
        return YAML.parse(text, { uniqueKeys: true });
      } catch {
        throw failure('invalid_document', 'Malformed YAML', { field: rel });
      }
    };
    return {
      /** `gaming/games/<id>/DEFINITION_FILE` for every definition folder that has one. */
      definitionPaths: () => entriesOf(path.join(home(), DEFINITION_FOLDER))
        .filter((entry) => entry.isDirectory() && DEFINITION_SEGMENT.test(entry.name))
        .map((entry) => [DEFINITION_FOLDER, entry.name, DEFINITION_FILE].join('/'))
        .filter((rel) => getStats(resolve(rel))?.isFile())
        .sort(),
      /** `MANIFEST_FOLDER/<id>.yml` for every experience manifest file. */
      manifestPaths: () => entriesOf(path.join(home(), MANIFEST_FOLDER))
        .filter((entry) => entry.isFile() && manifestName(entry.name))
        .map((entry) => `${MANIFEST_FOLDER}/${entry.name}`)
        .sort(),
      /** The id of the definition a path names. */
      definitionId: (rel) => { resolve(rel); return rel.split('/').at(-2); },
      readYaml: (rel) => {
        const full = resolve(rel);
        let text;
        try {
          text = readTextFromPath(full);
        } catch (error) {
          if (error.code === 'ENOENT') return null;
          throw error;
        }
        return parse(rel, text);
      },
      /** Rewrite with `fn(document)`; null (nothing written) when `fn` changes nothing. */
      rewriteYaml: (rel, fn) => {
        const full = resolve(rel);
        const text = readTextFromPath(full);
        const document = parse(rel, text);
        const next = fn(structuredClone(document));
        if (JSON.stringify(next) === JSON.stringify(document)) return null;
        archiveAt(full, rel, rel, { rewrite: true });
        writeFileAtomic(full, YAML.stringify(next), { preserveMode: true });
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
      },
      /**
       * Add top-level `key: value` to a YAML map file that does not have it,
       * keeping every comment and the rest of its text (`YAML.parseDocument`; the
       * pair is appended, so every existing byte stays). Archived and verified
       * first; null (nothing written) when the file already holds exactly `value`.
       * A key holding null counts as absent and is filled (the whole document is
       * then written with its comments; a comment on the null line itself moves to
       * the key, so it stays on that line). A file holding another value for `key` is
       * refused (`key_present`), untouched, as is a malformed one.
       */
      addYamlKey: (rel, key, value) => {
        const full = resolve(rel);
        const text = readTextFromPath(full);
        parse(rel, text);
        const document = YAML.parseDocument(text, { uniqueKeys: true });
        if (document.errors.length || !YAML.isMap(document.contents)) throw failure('invalid_document', 'Malformed YAML', { field: rel });
        if (document.has(key) && document.get(key) != null) {
          if (JSON.stringify(document.toJS()[key]) === JSON.stringify(value)) return null;
          throw failure('key_present', 'The file already holds another value for this key', { field: rel });
        }
        const filled = document.contents.items.find((item) => YAML.isScalar(item.key) && item.key.value === key);
        if (filled) {
          // A null being filled: keep the comment written on its line, on the key.
          const comment = YAML.isNode(filled.value) ? filled.value.comment : null;
          filled.value = document.createNode(value);
          if (comment) filled.key.comment = [filled.key.comment, comment].filter(Boolean).join('\n');
        } else {
          document.set(key, value);
        }
        archiveAt(full, rel, rel, { rewrite: true });
        writeFileAtomic(full, appended(text, key, value, document) ?? document.toString(), { preserveMode: true });
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
      },
      /**
       * Remove the key paths (`[['a', 'b'], …]`) that the file has, keeping every
       * comment and the rest of its text (a YAML document edit, not a re-dump). A
       * map left empty by a removal goes too. Archived first; null (nothing written)
       * when the file has none of the paths. A malformed file throws, untouched.
       */
      removeYamlPaths: (rel, paths) => {
        const full = resolve(rel);
        const text = readTextFromPath(full);
        parse(rel, text);
        const document = YAML.parseDocument(text, { uniqueKeys: true });
        if (document.errors.length) throw failure('invalid_document', 'Malformed YAML', { field: rel });
        const removedPairs = [];
        for (const keys of paths) {
          if (!Array.isArray(keys) || !keys.length || !document.hasIn(keys)) continue;
          let target = keys;
          document.deleteIn(keys);
          for (let depth = keys.length - 1; depth > 0; depth -= 1) {
            const parent = document.getIn(keys.slice(0, depth), true);
            if (!YAML.isMap(parent) || parent.items.length) break;
            document.deleteIn(keys.slice(0, depth));
            target = keys.slice(0, depth);
          }
          removedPairs.push(target);
        }
        if (!removedPairs.length) return null;
        archiveAt(full, rel, rel, { rewrite: true });
        writeFileAtomic(full, spliced(text, removedPairs, document) ?? document.toString(), { preserveMode: true });
        result.rewritten.push(rel);
        log('rewrite', rel, Buffer.byteLength(text));
        return { rewritten: rel };
      },
      stepId,
    };
  }

  /** Delete `_archive/<step-id>/` folders whose step completed more than the retention ago. */
  expireArchives(root, ledger) {
    const expired = [];
    const now = this.clock().getTime();
    // A record written before its step declared `retain` is given it while the code is here,
    // so the archive outlives the step's code.
    let named = false;
    for (const step of this.steps) {
      const record = ledger.steps[step.id];
      if (step.retain !== RETAIN_FOREVER || !record || record.retain === RETAIN_FOREVER) continue;
      record.retain = RETAIN_FOREVER;
      named = true;
    }
    if (named) this.writeLedger(root, ledger);
    for (const entry of entriesOf(path.join(root, ARCHIVE))) {
      if (!entry.isDirectory()) continue;
      const record = ledger.steps[entry.name];
      // A step that keeps its archive (its record says so, or its code does) never has it expired.
      if (record?.retain === RETAIN_FOREVER || this.steps.find((step) => step.id === entry.name)?.retain === RETAIN_FOREVER) continue;
      const at = Date.parse(record?.at ?? '');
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
